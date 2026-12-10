// Siege Rec Lab — Cloudflare Worker API
// Provides:
//   1) Website Cloud Match Log & Profile persistence (backed by Cloudflare KV: SIEGE_KV)
//   2) Live Rainbow Six Siege Ranked 2.0 / 3.0 Rank & RP lookups + RP delta snapshots
//      Supported Rank providers (auto-selected in priority order):
//        - STATSCC_API_KEY  (Recommended: official stats.cc v2 API — https://developers.stats.cc)
//        - ARENYZE_API_KEY  (Fallback: Arenyze R6 API — https://docs.arenyze.com)
//        - UBI_EMAIL + UBI_PASSWORD (Direct Ubisoft Connect fallback)
//
// Secrets (set via `npx wrangler secret put`):
//   SYNC_SECRET      — passphrase required to save/delete matches on the website (read is public)
//   STATSCC_API_KEY  — secret key from https://developers.stats.cc (Kind: Secret, Expires: Never)

const STATSCC_BASE = 'https://api.stats.cc/siege';
const ARENYZE_BASE = 'https://public-api.arenyze.com/r6/api';

const UBI_BASE_APPID = '4391c956-8943-48eb-8859-07b0778f47b9';
const UBI_ADV_APPID = 'e3d5ea9e-50bd-43b7-88bf-39794f4e3d40';
const UBI_XPLAY_SPACEID = '0d2ae42d-4c27-4cb7-af6c-2099062302bb';
const UBI_UA = 'UbiServices_SDK_2020.Release.58_PC64_ansi_static';

function corsHeaders(env, req) {
  const allowed = env.ALLOWED_ORIGIN || '*';
  const reqOrigin = req.headers.get('Origin') || '*';
  const origin = allowed === '*' ? '*' : allowed.split(',').map((s) => s.trim()).includes(reqOrigin) ? reqOrigin : allowed.split(',')[0].trim();
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Sync-Secret',
    'Access-Control-Max-Age': '86400',
  };
}

function jsonResp(data, status, env, req) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(env, req),
    },
  });
}

function requireWriteAuth(req, env) {
  const expected = (env.SYNC_SECRET || '').trim();
  if (!expected) return true;
  const provided = (req.headers.get('X-Sync-Secret') || '').trim();
  return provided === expected;
}

function getRankProvider(env) {
  if (env.STATSCC_API_KEY) return 'stats.cc';
  if (env.ARENYZE_API_KEY) return 'arenyze';
  if (env.UBI_EMAIL && env.UBI_PASSWORD) return 'ubisoft';
  return null;
}

async function recordRpSnapshot(kv, pid, { seasonId, rp, wins, losses, abandons, nowIso }) {
  let snapshots = [];
  let lastDelta = null;
  if (!kv || !pid) return { snapshots, lastDelta };
  const snapKey = `ubi:rp_snaps:${pid}`;
  const prev = await kv.get(snapKey, 'json');
  if (Array.isArray(prev)) snapshots = prev;
  const last = snapshots[snapshots.length - 1];
  const matchesPlayed = (wins || 0) + (losses || 0) + (abandons || 0);
  if (!last || String(last.seasonId) !== String(seasonId) || last.rp !== rp || last.matchesPlayed !== matchesPlayed) {
    const delta = last && String(last.seasonId) === String(seasonId) ? rp - last.rp : null;
    snapshots.push({ t: nowIso, seasonId, rp, delta, wins, losses, matchesPlayed });
    if (snapshots.length > 100) snapshots = snapshots.slice(-100);
    await kv.put(snapKey, JSON.stringify(snapshots));
  }
  const lastWithDelta = [...snapshots].reverse().find((s) => s.delta !== null && s.delta !== 0);
  lastDelta = lastWithDelta ? lastWithDelta.delta : null;
  return { snapshots: snapshots.slice(-25), lastDelta };
}

// ---- Provider 1: Official stats.cc Siege v2 API ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function statsCcFetch(env, path, { method = 'GET', body = null, allowRetry = true } = {}) {
  const headers = {
    'Accept': 'application/json',
    'x-api-key': env.STATSCC_API_KEY,
    'x-locale': 'en',
    'User-Agent': 'siege-rec-lab-worker/1.1',
  };
  if (body !== null) headers['Content-Type'] = 'application/json';

  const resp = await fetch(`${STATSCC_BASE}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  if (resp.status === 429 && allowRetry) {
    const retrySec = Number(resp.headers.get('Retry-After') || 1);
    const waitMs = Math.min(3500, Math.max(800, retrySec * 1000));
    await sleep(waitMs);
    return statsCcFetch(env, path, { method, body, allowRetry: false });
  }

  if (resp.status === 204) return { ok: true, status: 204 };

  const text = await resp.text();
  if (!resp.ok) {
    const err = new Error(`stats.cc API ${resp.status}: ${text.slice(0, 220)}`);
    err.status = resp.status;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}

function prettifySlug(slug) {
  if (!slug) return '';
  return String(slug)
    .replace(/^v\d+-/i, '')
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => (/^[ivx]+$/i.test(part) ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');
}

function normalizeSide(side) {
  const s = String(side || '').toLowerCase();
  if (s.startsWith('att')) return 'attack';
  if (s.startsWith('def')) return 'defense';
  return null;
}

function seasonCodeForTimestamp(iso, config, fallbackCode = '') {
  const ts = iso ? Date.parse(iso) : NaN;
  if (Number.isFinite(ts) && config?.seasons) {
    for (const [slug, s] of Object.entries(config.seasons)) {
      if (!s?.started_at) continue;
      const start = Date.parse(s.started_at);
      const end = s.ended_at ? Date.parse(s.ended_at) : Infinity;
      if (Number.isFinite(start) && ts >= start && ts <= end) {
        return s.year && s.season ? `Y${s.year}S${s.season}` : slug;
      }
    }
  }
  return fallbackCode || '';
}

async function getStatsCcConfig(env) {
  const kv = env.SIEGE_KV;
  if (kv) {
    const cached = await kv.get('statscc:config:v5', 'json');
    if (cached && cached.seasons && cached.ranks && cached.maps && cached.operators) return cached;
  }
  const cfg = await statsCcFetch(env, '/v2/config');
  const compact = {
    currentSeason: cfg?.constants?.current_season || null,
    seasons: {},
    ranks: {},
    maps: {},
    operators: {},
    roundEndReasons: {},
    endGameReasons: {},
    datacenters: {},
    banReasons: {},
  };
  for (const src of [cfg?.seasons, cfg?.upcoming_seasons]) {
    for (const [slug, s] of Object.entries(src || {})) {
      compact.seasons[slug] = {
        year: s.year,
        season: s.season,
        display: s.display,
        started_at: s.started_at,
        ended_at: s.ended_at || null,
      };
    }
  }
  for (const [slug, r] of Object.entries(cfg?.ranks || {})) {
    compact.ranks[slug] = {
      display: r.display,
      tier: r.tier,
      min_points: r.min_points ?? null,
    };
  }
  for (const [slug, m] of Object.entries(cfg?.maps || {})) {
    if (m?.display) compact.maps[slug] = m.display;
  }
  for (const [slug, op] of Object.entries(cfg?.operators || {})) {
    if (op?.display) {
      compact.operators[slug] = {
        display: op.display,
        side: normalizeSide(op.side),
      };
    }
  }
  for (const [slug, rr] of Object.entries(cfg?.round_end_reasons || {})) {
    if (rr?.display) compact.roundEndReasons[slug] = rr.display;
  }
  for (const [slug, er] of Object.entries(cfg?.end_game_reasons || {})) {
    if (er?.display) compact.endGameReasons[slug] = er.display;
  }
  for (const [slug, dc] of Object.entries(cfg?.datacenters || {})) {
    if (dc?.display) compact.datacenters[slug] = dc.display;
  }
  for (const [slug, br] of Object.entries(cfg?.ban_reasons || {})) {
    if (br?.display) compact.banReasons[slug] = br.display;
  }
  if (kv) {
    await kv.put('statscc:config:v5', JSON.stringify(compact), { expirationTtl: 3600 });
  }
  return compact;
}

function mapPlatformToStatsCc(platform) {
  const p = String(platform || 'pc').toLowerCase();
  if (p === 'uplay' || p === 'ubi' || p === 'pc') return 'pc';
  if (p === 'psn' || p === 'playstation') return 'playstation';
  if (p === 'xbl' || p === 'xbox') return 'xbox';
  return 'pc';
}

function statsCcSeasonScore(slug, config) {
  if (!slug) return -1;
  if (config?.currentSeason && slug === config.currentSeason) return 99999;
  const s = config?.seasons?.[slug];
  if (s && s.year) return (s.year || 0) * 100 + (s.season || 0);
  // Unknown brand-new season slug not yet in cached config should sort ABOVE older seasons
  return 9999;
}

function seasonCodeForSlug(slug, config) {
  if (!slug) return '';
  const meta = config?.seasons?.[slug];
  if (meta && meta.year && meta.season) return `Y${meta.year}S${meta.season}`;
  return slug;
}

function formatRankSlug(slug, config) {
  if (!slug) return null;
  const fromCfg = config?.ranks?.[slug]?.display;
  if (fromCfg) return fromCfg;
  return prettifySlug(slug);
}

function sumRankedModes(modeMap) {
  let wins = 0, losses = 0, abandons = 0, kills = 0, deaths = 0;
  for (const [modeSlug, rec] of Object.entries(modeMap || {})) {
    if (!rec || /unranked/i.test(modeSlug) || !/ranked/i.test(modeSlug)) continue;
    wins += Number(rec.wins ?? 0);
    losses += Number(rec.losses ?? 0);
    abandons += Number(rec.abandons ?? 0);
    kills += Number(rec.kills ?? 0);
    deaths += Number(rec.deaths ?? 0);
  }
  return { wins, losses, abandons, kills, deaths };
}

async function fetchLiveRanksStatsCc(env, names, platform = 'pc', { refresh = false } = {}) {
  const kv = env.SIEGE_KV;
  const plat = mapPlatformToStatsCc(platform);
  const config = await getStatsCcConfig(env).catch(() => ({ currentSeason: null, seasons: {}, ranks: {} }));
  const nowIso = new Date().toISOString();
  const warnings = [];

  // 1. Check cached profile UUIDs so known accounts can be fetched in ONE single batch request!
  const cachedIds = [];
  const uncachedNames = [];
  for (const name of names) {
    const pid = kv ? await kv.get(`statscc:pid:${plat}:${name.toLowerCase()}`) : null;
    if (pid) cachedIds.push({ name, pid });
    else uncachedNames.push(name);
  }

  const fetchedProfiles = [];
  let rateLimited = false;

  // 2. Fetch all cached-UUID profiles in ONE batch API call (counts as 1 request!)
  if (cachedIds.length > 0) {
    try {
      const batch = await statsCcFetch(env, '/v2/profiles/batch', {
        method: 'POST',
        body: { profile_ids: cachedIds.slice(0, 10).map((x) => x.pid) },
      });
      if (Array.isArray(batch)) {
        for (const p of batch) if (p && (p.id || p.user_id)) fetchedProfiles.push(p);
      }
    } catch (err) {
      if (err.status === 429) {
        rateLimited = true;
        warnings.push('stats.cc rate limit hit on batch lookup; wait a few seconds and retry.');
      } else {
        // Fall back to individual username lookup if batch endpoint fails
        for (const x of cachedIds) uncachedNames.push(x.name);
      }
    }
  }

  // 3. Resolve any uncached usernames individually (and cache their UUIDs in KV!)
  for (let i = 0; i < uncachedNames.length && !rateLimited; i++) {
    const rawName = uncachedNames[i];
    if (i > 0) await sleep(350);
    try {
      const profile = await statsCcFetch(env, `/v2/profiles/${encodeURIComponent(plat)}/${encodeURIComponent(rawName)}?increment_views=false`);
      if (profile && (profile.id || profile.user_id)) {
        fetchedProfiles.push(profile);
        if (kv) {
          const pid = profile.id || profile.user_id;
          await kv.put(`statscc:pid:${plat}:${rawName.toLowerCase()}`, pid);
          if (profile.username && profile.username.toLowerCase() !== rawName.toLowerCase()) {
            await kv.put(`statscc:pid:${plat}:${profile.username.toLowerCase()}`, pid);
          }
        }
      }
    } catch (err) {
      if (err.status === 404) continue;
      if (err.status === 429) {
        rateLimited = true;
        warnings.push(`Rate limited before fetching ${rawName}; wait ~5s and click Refresh again.`);
        break;
      }
      throw err;
    }
  }

  const results = [];

  for (const profile of fetchedProfiles) {
    const pid = profile.id || profile.user_id;
    const flexRecords = profile.ranked_season_records || {};
    const soloRecords = profile.ranked_solo_season_records || {};
    const modeRecords = profile.season_mode_records || {};

    // Consider UNION of all seasons across Flex, Solo/Duo, and ranked mode records, sorted newest first
    const allSeasonSlugs = Array.from(new Set([
      ...Object.keys(flexRecords),
      ...Object.keys(soloRecords),
      ...Object.keys(modeRecords).filter((slug) => {
        const s = sumRankedModes(modeRecords[slug]);
        return s.wins + s.losses + s.abandons > 0;
      }),
    ])).sort((a, b) => statsCcSeasonScore(b, config) - statsCcSeasonScore(a, config));

    const seasonSlug = allSeasonSlugs[0] || config?.currentSeason || null;
    const flexRec = seasonSlug ? flexRecords[seasonSlug] : null;
    const soloRec = seasonSlug ? soloRecords[seasonSlug] : null;

    // Pick whichever queue has the higher active RP in this season (tie-break on max_rank_points)
    const soloRp = Number(soloRec?.rank_points ?? 0);
    const flexRp = Number(flexRec?.rank_points ?? 0);
    const soloMaxRp = Number(soloRec?.max_rank_points ?? 0);
    const flexMaxRp = Number(flexRec?.max_rank_points ?? 0);
    const primaryIsSolo = Boolean(soloRec && (!flexRec || soloRp > flexRp || (soloRp === flexRp && soloMaxRp > flexMaxRp)));
    const primaryRec = primaryIsSolo ? soloRec : (flexRec || soloRec || {});
    const secondaryRec = primaryIsSolo ? flexRec : soloRec;
    const peakRec = soloMaxRp >= flexMaxRp ? (soloRec || flexRec || {}) : (flexRec || soloRec || {});

    const seasonMeta = seasonSlug ? config?.seasons?.[seasonSlug] : null;
    const seasonCode = seasonCodeForSlug(seasonSlug, config);
    const { wins, losses, abandons, kills, deaths } = sumRankedModes(seasonSlug ? modeRecords[seasonSlug] : {});

    const rp = Number(primaryRec.rank_points ?? 0);
    const maxRp = Math.max(rp, Number(peakRec.max_rank_points ?? 0));
    const maxRankSlug = Number(peakRec.max_rank_points ?? 0) >= rp ? peakRec.max_rank : primaryRec.rank;
    const topPos = Number(
      primaryRec.rank_position ??
      (primaryIsSolo ? profile.ranked_solo_leaderboard_position : profile.leaderboard_position) ??
      0,
    );

    // Build compact multi-season Ranked summary (last 4 seasons)
    const seasonRanks = allSeasonSlugs.slice(0, 4).map((slug) => {
      const f = flexRecords[slug];
      const s = soloRecords[slug];
      const best = (f && Number(f.rank_points ?? 0) >= Number(s?.rank_points ?? 0)) ? f : (s || f);
      return {
        season: seasonCodeForSlug(slug, config),
        rankLabel: formatRankSlug(best?.rank, config),
        rankPoints: Number(best?.rank_points ?? 0),
        maxRankLabel: formatRankSlug(best?.max_rank, config),
        maxRankPoints: Number(best?.max_rank_points ?? 0),
      };
    });

    // Record KV snapshot
    const snapRes = await recordRpSnapshot(env.SIEGE_KV, pid, {
      seasonId: seasonCode || seasonSlug || 'current',
      rp,
      wins,
      losses,
      abandons,
      nowIso,
    });

    let lastDelta = snapRes.lastDelta !== null && Math.abs(snapRes.lastDelta) < 500 ? snapRes.lastDelta : null;
    let snapshots = snapRes.snapshots;
    let recentMatches = [];
    let sessErr = null;
    let matchErr = null;

    // 1) Fetch official current-season Ranked sessions FIRST (supports Ranked Solo/Duo & Flex, returns real RP deltas!)
    if (!rateLimited) {
      await sleep(250);
      try {
        const primarySessPath = `/v2/profiles/${encodeURIComponent(pid)}/sessions${primaryIsSolo ? '?playlist=ranked-solo' : ''}`;
        let sessions = await statsCcFetch(env, primarySessPath, { allowRetry: true });
        if ((!Array.isArray(sessions) || sessions.length === 0) && primaryIsSolo) {
          await sleep(250);
          sessions = await statsCcFetch(env, `/v2/profiles/${encodeURIComponent(pid)}/sessions`, { allowRetry: false }).catch(() => []);
        }
        if (Array.isArray(sessions) && sessions.length > 0) {
          const mapped = sessions
            .filter((s) => s && s.rank_points !== null && s.rank_points !== undefined)
            .map((s) => ({
              t: s.created_at || nowIso,
              seasonId: seasonCode || seasonSlug,
              rp: Number(s.rank_points),
              delta: s.rank_points_delta !== null && s.rank_points_delta !== undefined ? Number(s.rank_points_delta) : null,
              wins: Number(s.wins ?? 0),
              losses: Number(s.losses ?? 0),
            }));
          if (mapped.length > 0) {
            mapped.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
            // Backfill delta from consecutive session RPs if rank_points_delta wasn't set
            for (let idx = 1; idx < mapped.length; idx++) {
              if (mapped[idx].delta === null && mapped[idx - 1].rp > 0 && mapped[idx].rp !== mapped[idx - 1].rp) {
                mapped[idx].delta = mapped[idx].rp - mapped[idx - 1].rp;
              }
            }
            snapshots = mapped.slice(-15);
            const latestWithDelta = [...mapped].reverse().find((s) => s.delta !== null && s.delta !== 0 && Math.abs(s.delta) < 500);
            if (latestWithDelta) lastDelta = latestWithDelta.delta;
          }
        }
      } catch (err) {
        sessErr = err.status || err.message;
        if (err.status === 429) rateLimited = true;
      }
    }

    // 2) Fetch recent matches across ALL playlists (Solo/Duo `ranked-solo` AND Flex `ranked`!)
    if (!rateLimited) {
      await sleep(250);
      try {
        const rawMatches = await statsCcFetch(env, `/v2/profiles/${encodeURIComponent(pid)}/matches?limit=20`, { allowRetry: true });
        if (Array.isArray(rawMatches) && rawMatches.length > 0) {
          const seenSessions = new Set();
          const matchSnaps = [];
          for (const m of rawMatches) {
            const isSoloMatch = m.playlist === 'ranked-solo' || (!m.ranked_session && Boolean(m.ranked_solo_session));
            const sess = isSoloMatch
              ? (m.ranked_solo_session || m.ranked_session || null)
              : (m.ranked_session || m.ranked_solo_session || null);
            const isRanked = Boolean(sess) || (/ranked/i.test(`${m.playlist || ''} ${m.mode || ''}`) && !/unranked/i.test(`${m.playlist || ''} ${m.mode || ''}`));
            if (!isRanked) continue;
            const ps = m.player_summary || {};
            const sessGames = sess ? (Number(sess.wins ?? 0) + Number(sess.losses ?? 0) + Number(sess.abandons ?? 0)) : 0;
            const rpAfter = sess && sess.rank_points !== null && sess.rank_points !== undefined ? Number(sess.rank_points) : null;
            const rpDelta = sess && sess.rank_points_delta !== null && sess.rank_points_delta !== undefined ? Number(sess.rank_points_delta) : null;
            const isPlacement = rpDelta !== null && Math.abs(rpDelta) >= 500;
            recentMatches.push({
              id: m.id,
              map: m.map || '',
              season: seasonCodeForTimestamp(m.started_at || m.ended_at, config, seasonCode),
              playlist: m.playlist || (isSoloMatch ? 'ranked-solo' : 'ranked'),
              queue: isSoloMatch ? 'solo' : 'flex',
              startedAt: m.started_at || null,
              endedAt: m.ended_at || null,
              scores: Array.isArray(m.scores) ? m.scores : null,
              outcome: ps.outcome || '',
              kills: Number(ps.kills ?? 0),
              deaths: Number(ps.deaths ?? 0),
              rpAfter,
              rpDelta,
              isPlacement,
              rankLabel: formatRankSlug(sess?.rank, config),
              sessionMatches: sessGames,
            });
            if (sess && rpAfter !== null) {
              const sid = `${sess.created_at || m.started_at}::${rpAfter}`;
              if (!seenSessions.has(sid)) {
                seenSessions.add(sid);
                matchSnaps.push({
                  t: sess.created_at || m.ended_at || m.started_at || nowIso,
                  seasonId: seasonCode || seasonSlug,
                  rp: rpAfter,
                  delta: rpDelta,
                  wins: Number(sess.wins ?? 0),
                  losses: Number(sess.losses ?? 0),
                });
              }
            }
          }
          if (matchSnaps.length > 0 && (lastDelta === null || snapshots.length <= 2)) {
            matchSnaps.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
            snapshots = matchSnaps.slice(-15);
            const latestWithDelta = [...matchSnaps].reverse().find((s) => s.delta !== null && s.delta !== 0 && Math.abs(s.delta) < 500);
            if (latestWithDelta) lastDelta = latestWithDelta.delta;
          }
        }
      } catch (err) {
        matchErr = err.status || err.message;
        if (err.status === 429) rateLimited = true;
      }
    }

    // 3) Queue a background Ubisoft refresh AFTER reading sessions & matches (so a 409/429 never skips RP data!)
    let updateQueued = false;
    const fetchedAgeMs = profile.fetched_at ? Date.now() - Date.parse(profile.fetched_at) : Infinity;
    const missingCurrent = Boolean(config?.currentSeason && seasonSlug !== config.currentSeason);
    if (!rateLimited && (refresh || missingCurrent || fetchedAgeMs > 30 * 60_000)) {
      await sleep(200);
      try {
        const upRes = await statsCcFetch(env, `/v2/profiles/${encodeURIComponent(pid)}/update`, {
          method: 'POST',
          allowRetry: false,
        });
        if (upRes?.status === 204) updateQueued = true;
      } catch (err) {
        if (err.status === 429) rateLimited = true;
      }
    }

    const seasonModes = (seasonSlug && modeRecords[seasonSlug]) || {};
    const formatQueueRec = (rec, lbPos, modeRec) => {
      const mWins = Number(modeRec?.wins ?? 0);
      const mLosses = Number(modeRec?.losses ?? 0);
      if (!rec && mWins + mLosses === 0) return null;
      return {
        rankLabel: formatRankSlug(rec?.rank, config),
        maxRankLabel: formatRankSlug(rec?.max_rank, config),
        rankPoints: Number(rec?.rank_points ?? 0),
        maxRankPoints: Number(rec?.max_rank_points ?? 0),
        topRankPosition: Number(rec?.rank_position ?? lbPos ?? 0),
        wins: mWins,
        losses: mLosses,
        kills: Number(modeRec?.kills ?? 0),
        deaths: Number(modeRec?.deaths ?? 0),
      };
    };

    results.push({
      source: 'stats.cc',
      profileId: pid,
      name: profile.username || '',
      platform: plat,
      level: Number(profile.level ?? 0),
      seasonId: seasonCode || seasonSlug || '',
      seasonName: seasonMeta?.display || seasonCode || '',
      queueType: primaryIsSolo ? 'Solo/Duo' : 'Flex',
      rankLabel: formatRankSlug(primaryRec.rank, config),
      maxRankLabel: formatRankSlug(maxRankSlug, config),
      rankPoints: rp,
      maxRankPoints: maxRp,
      topRankPosition: topPos,
      queues: {
        solo: formatQueueRec(soloRec, profile.ranked_solo_leaderboard_position, seasonModes['ranked-solo']),
        flex: formatQueueRec(flexRec, profile.leaderboard_position, seasonModes['ranked']),
      },
      soloRankPoints: secondaryRec && Number(secondaryRec.rank_points ?? 0) > 0 ? Number(secondaryRec.rank_points) : null,
      soloRankLabel: secondaryRec && Number(secondaryRec.rank_points ?? 0) > 0
        ? `${primaryIsSolo ? 'Flex' : 'Solo'} ${formatRankSlug(secondaryRec.rank, config) || ''}`.trim()
        : null,
      seasonRanks,
      wins,
      losses,
      abandons,
      kills,
      deaths,
      lastDelta,
      snapshots,
      recentMatches,
      isCheatingBanned: Boolean(profile.is_cheating_banned),
      isCheatingFlagged: Boolean(profile.is_cheating_flagged),
      bansCount: Array.isArray(profile.bans) ? profile.bans.length : 0,
      updateQueued,
      statsCcFetchedAt: profile.fetched_at || null,
      fetchedAt: nowIso,
      syncMeta: { sessionsCount: snapshots.length, matchesCount: recentMatches.length, sessErr, matchErr },
    });
  }

  // If rate-limited on any requested name, include its cached KV entry so the UI stays populated
  if (kv && rateLimited && results.length < names.length) {
    const cachedMap = (await kv.get('ubi:ranks:latest', 'json')) || {};
    const haveSet = new Set(results.map((r) => r.name.toLowerCase()));
    for (const rawName of names) {
      const k = rawName.toLowerCase();
      if (!haveSet.has(k) && cachedMap[k]) {
        results.push(cachedMap[k]);
      }
    }
  }

  return { ranks: results, warning: warnings.join(' ') || null };
}

function compactStatsCcMatch(raw, config) {
  const isSoloPlaylist = raw?.playlist === 'ranked-solo';
  const isRankedPlaylist = isSoloPlaylist || (/ranked/i.test(`${raw?.playlist || ''} ${raw?.mode || ''}`) && !/unranked/i.test(`${raw?.playlist || ''} ${raw?.mode || ''}`));

  // Map profiles by id and user_id for rank sessions, platform, level, and ban flags
  const profileMap = new Map();
  for (const prof of raw?.profiles || []) {
    if (!prof) continue;
    if (prof.id) profileMap.set(prof.id, prof);
    if (prof.user_id) profileMap.set(prof.user_id, prof);
  }

  // Assign 1-based party index for squads of 2+ players
  const partyByPid = new Map();
  const multiParties = [];
  for (const grp of raw?.parties || []) {
    if (Array.isArray(grp) && grp.length >= 2) {
      const idx = multiParties.length + 1;
      multiParties.push(grp);
      for (const pid of grp) partyByPid.set(pid, idx);
    }
  }

  // Normalize rounds & count operator picks per player
  const rawRounds = Array.isArray(raw?.rounds) ? [...raw.rounds] : [];
  rawRounds.sort((a, b) => Number(a?.index ?? 0) - Number(b?.index ?? 0));
  const minRoundIdx = rawRounds.length > 0 ? Math.min(...rawRounds.map((r, i) => Number(r?.index ?? i))) : 1;
  const roundOffset = minRoundIdx === 0 ? 1 : 0;

  // stats.cc round.scores are per-round point deltas ([1,0] or [0,1]); convert to cumulative running score
  const scoresAreDeltas = rawRounds.length > 1 && rawRounds.every((r) => {
    if (!Array.isArray(r?.scores) || r.scores.length < 2) return true;
    return Number(r.scores[0] ?? 0) + Number(r.scores[1] ?? 0) <= 1;
  });
  let run0 = 0;
  let run1 = 0;

  const opCountsByPid = new Map();
  const rounds = rawRounds.map((r, idx) => {
    const rPlayers = (r?.player_summaries || []).map((rp) => {
      const opSlug = rp?.operator || '';
      const opCfg = opSlug ? config?.operators?.[opSlug] : null;
      const opName = opCfg?.display || (opSlug ? prettifySlug(opSlug) : '');
      const opSide = normalizeSide(opCfg?.side);
      if (rp?.profile_id && opName) {
        if (!opCountsByPid.has(rp.profile_id)) opCountsByPid.set(rp.profile_id, new Map());
        const m = opCountsByPid.get(rp.profile_id);
        const prev = m.get(opName) || { name: opName, side: opSide, count: 0 };
        prev.count += 1;
        m.set(opName, prev);
      }
      return {
        profileId: rp?.profile_id || '',
        operator: opName,
        side: opSide,
        outcome: rp?.outcome || '',
        kills: Number(rp?.kills ?? 0),
        deaths: Number(rp?.deaths ?? 0),
        assists: Number(rp?.assists ?? 0),
        headshots: Number(rp?.headshots ?? 0),
        openingKills: Number(rp?.opening_kills ?? 0),
        openingDeaths: Number(rp?.opening_deaths ?? 0),
        trades: Number(rp?.trades ?? 0),
        clutch: Number(rp?.clutch ?? 0),
      };
    });
    const winnerTeam = r?.winner_team !== null && r?.winner_team !== undefined ? Number(r.winner_team) : null;
    let cumScores = null;
    if (scoresAreDeltas) {
      if (Array.isArray(r?.scores) && r.scores.length >= 2) {
        run0 += Number(r.scores[0] ?? 0);
        run1 += Number(r.scores[1] ?? 0);
      } else if (winnerTeam === 0) {
        run0 += 1;
      } else if (winnerTeam === 1) {
        run1 += 1;
      }
      cumScores = [run0, run1];
    } else if (Array.isArray(r?.scores)) {
      cumScores = r.scores.map((s) => Number(s ?? 0));
    }
    return {
      roundNum: Number(r?.index ?? idx) + roundOffset,
      winnerTeam,
      endReason: config?.roundEndReasons?.[r?.end_reason] || prettifySlug(r?.end_reason),
      scores: cumScores,
      killsCount: Array.isArray(r?.kill_feed) ? r.kill_feed.length : 0,
      players: rPlayers,
    };
  });

  // Determine whether any profile uses solo session when playlist wasn't explicit
  const players = (raw?.player_summaries || []).map((ps) => {
    const pid = ps?.profile_id || '';
    const prof = profileMap.get(pid) || null;
    const isHidden = Boolean(ps?.hidden || prof?.hidden);
    const username = isHidden && ps?.privacy_username
      ? ps.privacy_username
      : (ps?.username || prof?.username || ps?.privacy_username || 'Unknown');

    const sess = isSoloPlaylist
      ? (prof?.ranked_solo_session || prof?.ranked_session || null)
      : (prof?.ranked_session || prof?.ranked_solo_session || null);
    const rpAfter = sess && sess.rank_points !== null && sess.rank_points !== undefined ? Number(sess.rank_points) : null;
    const rpDelta = sess && sess.rank_points_delta !== null && sess.rank_points_delta !== undefined ? Number(sess.rank_points_delta) : null;
    const isPlacement = rpDelta !== null && Math.abs(rpDelta) >= 500;

    const clutchesWon =
      Number(ps?.clutch_1v1_wins ?? 0) +
      Number(ps?.clutch_1v2_wins ?? 0) +
      Number(ps?.clutch_1v3_wins ?? 0) +
      Number(ps?.clutch_1v4_wins ?? 0) +
      Number(ps?.clutch_1v5_wins ?? 0);
    const clutchesLost =
      Number(ps?.clutch_1v1_losses ?? 0) +
      Number(ps?.clutch_1v2_losses ?? 0) +
      Number(ps?.clutch_1v3_losses ?? 0) +
      Number(ps?.clutch_1v4_losses ?? 0) +
      Number(ps?.clutch_1v5_losses ?? 0);

    const opsMap = opCountsByPid.get(pid);
    const operators = opsMap
      ? Array.from(opsMap.values()).sort((a, b) => b.count - a.count)
      : [];

    return {
      profileId: pid,
      username,
      hidden: isHidden,
      platform: prof?.platform || '',
      level: Number(prof?.level ?? 0),
      team: Number(ps?.team ?? 0),
      outcome: ps?.outcome || '',
      rounds: Number(ps?.rounds ?? rounds.length),
      kills: Number(ps?.kills ?? 0),
      deaths: Number(ps?.deaths ?? 0),
      assists: Number(ps?.assists ?? 0),
      headshots: Number(ps?.headshots ?? 0),
      openingKills: Number(ps?.opening_kills ?? 0),
      openingDeaths: Number(ps?.opening_deaths ?? 0),
      closingKills: Number(ps?.closing_kills ?? 0),
      trades: Number(ps?.trades ?? 0),
      survivals: Number(ps?.round_survivals ?? 0),
      clutchesWon,
      clutchesLost,
      multikills: {
        k2: Number(ps?.kills_2k ?? 0),
        k3: Number(ps?.kills_3k ?? 0),
        k4: Number(ps?.kills_4k ?? 0),
        k5: Number(ps?.kills_5k ?? 0),
      },
      teamKills: Number(ps?.team_kills ?? 0),
      partyIndex: partyByPid.get(pid) || null,
      operators,
      rankLabel: formatRankSlug(sess?.rank, config),
      rpAfter,
      rpDelta,
      isPlacement,
      isCheatingBanned: Boolean(prof?.is_cheating_banned),
      isCheatingFlagged: Boolean(prof?.is_cheating_flagged),
    };
  });

  players.sort((a, b) => a.team - b.team || b.kills - a.kills || a.deaths - b.deaths || b.assists - a.assists);

  const startedMs = raw?.started_at ? Date.parse(raw.started_at) : NaN;
  const endedMs = raw?.ended_at ? Date.parse(raw.ended_at) : NaN;
  const durationSec = Number.isFinite(startedMs) && Number.isFinite(endedMs) && endedMs > startedMs
    ? Math.round((endedMs - startedMs) / 1000)
    : null;

  return {
    id: raw?.id || '',
    source: 'stats.cc',
    mapSlug: raw?.map || '',
    map: config?.maps?.[raw?.map] || prettifySlug(raw?.map) || 'Unknown',
    playlist: raw?.playlist || '',
    queue: isSoloPlaylist ? 'solo' : isRankedPlaylist ? 'flex' : 'other',
    mode: raw?.mode || '',
    datacenter: config?.datacenters?.[raw?.datacenter] || raw?.datacenter || '',
    endReason: config?.endGameReasons?.[raw?.end_reason] || prettifySlug(raw?.end_reason),
    scores: Array.isArray(raw?.scores) ? raw.scores.map((s) => Number(s ?? 0)) : [0, 0],
    startedAt: raw?.started_at || null,
    endedAt: raw?.ended_at || null,
    durationSec,
    partyCount: multiParties.length,
    players,
    rounds,
  };
}

async function fetchStatsCcMatchDetails(env, matchId) {
  const cleanId = String(matchId || '').trim();
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(cleanId)) {
    const err = new Error('Invalid match ID format');
    err.status = 400;
    err.code = 'invalid_match_id';
    throw err;
  }

  const kv = env.SIEGE_KV;
  const cacheKey = `statscc:match:v2:${cleanId}`;
  if (kv) {
    const cached = await kv.get(cacheKey, 'json');
    if (cached && cached.id && Array.isArray(cached.players)) {
      return { match: cached, cached: true };
    }
  }

  if (!env.STATSCC_API_KEY) {
    const err = new Error('STATSCC_API_KEY is not configured on this Worker.');
    err.status = 501;
    err.code = 'missing_api_key';
    throw err;
  }

  const config = await getStatsCcConfig(env).catch(() => ({
    seasons: {}, ranks: {}, maps: {}, operators: {}, roundEndReasons: {}, endGameReasons: {}, datacenters: {},
  }));
  const raw = await statsCcFetch(env, `/v2/matches/${encodeURIComponent(cleanId)}`, { allowRetry: true });
  const compacted = compactStatsCcMatch(raw, config);
  if (!compacted.id) compacted.id = cleanId;

  if (kv && Array.isArray(compacted.players) && compacted.players.length > 0) {
    await kv.put(cacheKey, JSON.stringify(compacted), { expirationTtl: 60 * 60 * 24 * 30 });
  }
  return { match: compacted, cached: false };
}

// ---- Provider 2: Arenyze R6 Public API ----
async function fetchLiveRanksArenyze(env, names, platform = 'uplay') {
  const platType = platform === 'pc' || platform === 'ubi' ? 'uplay' : platform;
  const fam = platType === 'uplay' ? 'pc' : platType;
  const nowIso = new Date().toISOString();
  const results = [];

  for (const rawName of names) {
    const url = `${ARENYZE_BASE}/v2/profile?nameOnPlatform=${encodeURIComponent(rawName)}&platformType=${encodeURIComponent(platType)}&platform_families=${encodeURIComponent(fam)}`;
    const resp = await fetch(url, {
      headers: {
        'Accept': 'application/json',
        'api-key': env.ARENYZE_API_KEY,
        'User-Agent': 'siege-rec-lab-worker/1.0',
      },
    });
    const text = await resp.text();
    if (resp.status === 404) continue;
    if (!resp.ok) throw new Error(`Arenyze API ${resp.status}: ${text.slice(0, 220)}`);
    const data = JSON.parse(text);

    const famObj = (data?.stats?.platform_families_full_profiles || [])[0];
    const boards = famObj?.board_ids_full_profiles || [];
    const rankedBoard = boards.find((b) => b.board_id === 'ranked') || boards.find((b) => b.board_id === 'pvp_ranked');
    const fp = rankedBoard?.full_profiles?.[0] || {};
    const prof = fp.profile || {};
    const stats = fp.season_statistics || {};
    const outcomes = stats.match_outcomes || {};

    const pid = prof.id || data?.player?.profileId || rawName.toLowerCase();
    const rp = Number(prof.rank_points ?? 0);
    const maxRp = Number(prof.max_rank_points ?? 0);
    const wins = Number(outcomes.wins ?? 0);
    const losses = Number(outcomes.losses ?? 0);
    const abandons = Number(outcomes.abandons ?? 0);
    const kills = Number(stats.kills ?? 0);
    const deaths = Number(stats.deaths ?? 0);
    const seasonId = Number(prof.season_id ?? 0);
    const topPos = Number(prof.top_rank_position ?? 0);

    const { snapshots, lastDelta } = await recordRpSnapshot(env.SIEGE_KV, pid, {
      seasonId,
      rp,
      wins,
      losses,
      abandons,
      nowIso,
    });

    results.push({
      source: 'arenyze',
      profileId: pid,
      name: data?.player?.nameOnPlatform || rawName,
      platform: platType,
      level: Number(data?.account?.level ?? 0),
      seasonId,
      rankPoints: rp,
      maxRankPoints: maxRp,
      topRankPosition: topPos,
      wins,
      losses,
      abandons,
      kills,
      deaths,
      lastDelta,
      snapshots,
      fetchedAt: nowIso,
    });
  }
  return results;
}

// ---- Provider 3: Direct Ubisoft Connect Fallback ----
async function ubiLogin(env, advanced = false) {
  const kv = env.SIEGE_KV;
  const cacheKey = advanced ? 'ubi:auth:adv' : 'ubi:auth:base';

  if (kv) {
    const cached = await kv.get(cacheKey, 'json');
    if (cached && cached.ticket && cached.expiration && Date.parse(cached.expiration) - Date.now() > 120_000) {
      return cached;
    }
  }

  if (!env.UBI_EMAIL || !env.UBI_PASSWORD) {
    throw new Error('No Rank API configured. Set STATSCC_API_KEY (recommended) or ARENYZE_API_KEY via wrangler secret put.');
  }

  let authHeader;
  let appId;
  if (advanced) {
    const base = await ubiLogin(env, false);
    authHeader = `Ubi_v1 t=${base.ticket}`;
    appId = UBI_ADV_APPID;
  } else {
    authHeader = `Basic ${btoa(`${env.UBI_EMAIL}:${env.UBI_PASSWORD}`)}`;
    appId = UBI_BASE_APPID;
  }

  const resp = await fetch('https://public-ubiservices.ubi.com/v3/profiles/sessions', {
    method: 'POST',
    headers: {
      'Authorization': authHeader,
      'Ubi-AppId': appId,
      'User-Agent': UBI_UA,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ rememberMe: true }),
  });

  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`Ubisoft auth failed (${resp.status}): ${text.slice(0, 200)}`);
  }
  const data = JSON.parse(text);
  if (data.twoFactorAuthenticationTicket && !data.ticket) {
    throw new Error('Ubisoft account has 2FA enabled; use STATSCC_API_KEY instead.');
  }

  const session = {
    ticket: data.ticket,
    sessionId: data.sessionId,
    expiration: data.expiration,
    appId,
  };
  if (kv && session.ticket) {
    await kv.put(cacheKey, JSON.stringify(session), { expirationTtl: 3600 });
  }
  return session;
}

async function ubiGet(env, url, advanced = false) {
  const auth = await ubiLogin(env, advanced);
  const resp = await fetch(url, {
    headers: {
      'Authorization': `Ubi_v1 t=${auth.ticket}`,
      'Ubi-AppId': auth.appId,
      'Ubi-SessionId': auth.sessionId,
      'Ubi-LocaleCode': 'en-us',
      'User-Agent': UBI_UA,
    },
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`Ubisoft API ${resp.status}: ${text.slice(0, 220)}`);
  }
  return JSON.parse(text);
}

async function fetchLiveRanksUbisoft(env, names, platform = 'uplay') {
  const platformGroup = platform === 'uplay' || platform === 'pc' ? 'pc' : 'console';
  const ubiPlatform = platform === 'pc' ? 'uplay' : platform;
  const lookupUrl = `https://public-ubiservices.ubi.com/v3/profiles?namesOnPlatform=${encodeURIComponent(names.join(','))}&platformType=${encodeURIComponent(ubiPlatform)}`;
  const lookup = await ubiGet(env, lookupUrl, false);
  const profiles = Array.isArray(lookup?.profiles) ? lookup.profiles : [];
  if (!profiles.length) return [];

  const ids = profiles.map((p) => p.profileId || p.userId).filter(Boolean);
  const skillUrl = `https://public-ubiservices.ubi.com/v2/spaces/${UBI_XPLAY_SPACEID}/title/r6s/skill/full_profiles?profile_ids=${encodeURIComponent(ids.join(','))}&platform_families=${platformGroup}`;
  const skillData = await ubiGet(env, skillUrl, true);

  const fam = (skillData?.platform_families_full_profiles || [])[0];
  const boards = fam?.board_ids_full_profiles || [];
  const rankedBoard = boards.find((b) => b.board_id === 'ranked') || boards.find((b) => b.board_id === 'pvp_ranked');
  const fullById = new Map();
  for (const fp of rankedBoard?.full_profiles || []) {
    const pid = fp?.profile?.id;
    if (pid) fullById.set(pid, fp);
  }

  const nowIso = new Date().toISOString();
  const results = [];

  for (const p of profiles) {
    const pid = p.profileId || p.userId;
    const fp = fullById.get(pid);
    const prof = fp?.profile || {};
    const stats = fp?.season_statistics || {};
    const outcomes = stats?.match_outcomes || {};

    const rp = Number(prof.rank_points ?? 0);
    const maxRp = Number(prof.max_rank_points ?? 0);
    const wins = Number(outcomes.wins ?? 0);
    const losses = Number(outcomes.losses ?? 0);
    const abandons = Number(outcomes.abandons ?? 0);
    const kills = Number(stats.kills ?? 0);
    const deaths = Number(stats.deaths ?? 0);
    const seasonId = Number(prof.season_id ?? 0);
    const topPos = Number(prof.top_rank_position ?? 0);

    const { snapshots, lastDelta } = await recordRpSnapshot(env.SIEGE_KV, pid, {
      seasonId,
      rp,
      wins,
      losses,
      abandons,
      nowIso,
    });

    results.push({
      source: 'ubisoft',
      profileId: pid,
      name: p.nameOnPlatform || '',
      platform: ubiPlatform,
      seasonId,
      rankId: Number(prof.rank ?? 0),
      rankPoints: rp,
      maxRankId: Number(prof.max_rank ?? 0),
      maxRankPoints: maxRp,
      topRankPosition: topPos,
      wins,
      losses,
      abandons,
      kills,
      deaths,
      lastDelta,
      snapshots,
      fetchedAt: nowIso,
    });
  }

  return results;
}

async function fetchLiveRanks(env, names, platform = 'uplay', opts = {}) {
  const cleanNames = names.map((s) => s.trim()).filter(Boolean).slice(0, 15);
  if (!cleanNames.length) return { ranks: [], warning: null };

  if (env.STATSCC_API_KEY) {
    return fetchLiveRanksStatsCc(env, cleanNames, platform, opts);
  }
  if (env.ARENYZE_API_KEY) {
    return { ranks: await fetchLiveRanksArenyze(env, cleanNames, platform), warning: null };
  }
  return { ranks: await fetchLiveRanksUbisoft(env, cleanNames, platform), warning: null };
}

// ---- Cloud Match Storage in Cloudflare KV (Transparent Gzip ~10x Capacity) ----
const KV_FREE_LIMIT_BYTES = 1024 * 1024 * 1024; // 1 GB Cloudflare KV free tier

async function gzipString(str) {
  const rawBytes = new TextEncoder().encode(str);
  if (typeof CompressionStream === 'undefined') {
    return { bytes: rawBytes, rawBytes: rawBytes.byteLength, gzBytes: rawBytes.byteLength, compressed: false };
  }
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  const writePromise = writer.write(rawBytes).then(() => writer.close());
  const gzBuf = await new Response(cs.readable).arrayBuffer();
  await writePromise;
  const gz = new Uint8Array(gzBuf);
  return { bytes: gz, rawBytes: rawBytes.byteLength, gzBytes: gz.byteLength, compressed: true };
}

function isGzipHeader(u8) {
  return u8 && u8.byteLength >= 2 && u8[0] === 0x1f && u8[1] === 0x8b;
}

async function gunzipToString(bufOrStr) {
  if (typeof bufOrStr === 'string') return bufOrStr;
  const u8 = bufOrStr instanceof Uint8Array
    ? bufOrStr
    : ArrayBuffer.isView(bufOrStr)
      ? new Uint8Array(bufOrStr.buffer, bufOrStr.byteOffset, bufOrStr.byteLength)
      : new Uint8Array(bufOrStr);
  if (isGzipHeader(u8) && typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    const writePromise = writer.write(u8).then(() => writer.close());
    const outBuf = await new Response(ds.readable).arrayBuffer();
    await writePromise;
    return new TextDecoder('utf-8').decode(outBuf);
  }
  return new TextDecoder('utf-8').decode(u8);
}

async function readKvMatchText(kv, kvKey) {
  if (!kv) return null;
  const raw = await kv.get(kvKey, 'arrayBuffer');
  if (raw === null || raw === undefined) return null;
  return gunzipToString(raw);
}

async function putKvMatchCompressed(kv, kvKey, payloadObj) {
  const jsonStr = typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj);
  const { bytes, rawBytes, gzBytes, compressed } = await gzipString(jsonStr);
  await kv.put(kvKey, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), {
    metadata: { encoding: compressed ? 'gzip' : 'utf8', rawBytes, gzBytes },
  });
  return { rawBytes, gzBytes, compressed };
}

function computeStorageStats(index) {
  const list = Array.isArray(index) ? index : [];
  let compressedMatches = 0;
  let uncompressedMatches = 0;
  let totalRawBytes = 0;
  let totalStoredBytes = 0;
  let knownGzBytes = 0;
  let knownGzCount = 0;
  for (const item of list) {
    const isGz = Boolean(item?.compressed);
    if (isGz) compressedMatches++;
    else uncompressedMatches++;
    const raw = Number(item?.rawBytes || 0);
    const stored = Number(item?.gzBytes || item?.rawBytes || 0);
    totalRawBytes += raw;
    totalStoredBytes += stored;
    if (isGz && stored > 0) {
      knownGzBytes += stored;
      knownGzCount++;
    }
  }
  const avgGzBytes = knownGzCount > 0 ? Math.round(knownGzBytes / knownGzCount) : 220_000;
  const estimatedCapacityMatches = Math.max(100, Math.floor(KV_FREE_LIMIT_BYTES / Math.max(20_000, avgGzBytes)));
  const compressionRatio = totalStoredBytes > 0 && totalRawBytes > 0
    ? Number((totalRawBytes / totalStoredBytes).toFixed(2))
    : null;
  return {
    totalMatches: list.length,
    compressedMatches,
    uncompressedMatches,
    totalRawBytes,
    totalStoredBytes,
    avgGzBytes,
    compressionRatio,
    limitBytes: KV_FREE_LIMIT_BYTES,
    estimatedCapacityMatches,
  };
}

// ---- Cheater / Rollback Radar via stats.cc v2/profiles/batch + v2/bans/timeline ----
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function compactBanRecord(prof, config, nowIso) {
  const rawBans = Array.isArray(prof?.bans) ? prof.bans : [];
  const rawExt = Array.isArray(prof?.external_bans) ? prof.external_bans : [];
  const bans = rawBans.map((b) => ({
    reason: config?.banReasons?.[b.reason] || prettifySlug(b.reason || 'cheating'),
    reasonSlug: b.reason || '',
    createdAt: b.created_at || null,
    expiredAt: b.expired_at || null,
    active: !b.expired_at,
  }));
  const externalBans = rawExt.map((b) => ({
    provider: b.provider || 'external',
    reason: prettifySlug(b.reason || 'cheating'),
    createdAt: b.created_at || null,
    source: b.source || null,
  }));
  const activeUbisoftCheating = Boolean(prof?.is_cheating_banned) || bans.some((b) => b.active && /cheat|battleye/i.test(`${b.reasonSlug} ${b.reason}`));
  const flaggedExternal = Boolean(prof?.is_cheating_flagged) || externalBans.length > 0;
  return {
    profileId: prof?.id || prof?.user_id || '',
    username: prof?.username || '',
    platform: prof?.platform || '',
    level: Number(prof?.level ?? 0),
    isCheatingBanned: activeUbisoftCheating,
    isCheatingFlagged: flaggedExternal,
    bans,
    externalBans,
    checkedAt: nowIso,
  };
}

async function fetchStatsCcBanTimeline(env) {
  const kv = env.SIEGE_KV;
  const cacheKey = 'statscc:bans:timeline:day:v1';
  if (kv) {
    const cached = await kv.get(cacheKey, 'json');
    if (cached && cached.fetchedAt) return cached;
  }
  if (!env.STATSCC_API_KEY) return null;
  try {
    const raw = await statsCcFetch(env, '/v2/bans/timeline?interval=day', { allowRetry: false });
    const points = Array.isArray(raw?.points) ? raw.points : Array.isArray(raw) ? raw : [];
    const sorted = [...points].sort((a, b) => Date.parse(b.timestamp || b.date || 0) - Date.parse(a.timestamp || a.date || 0));
    const sumCounts = (slice) => {
      let total = 0;
      let cheating = 0;
      for (const pt of slice) {
        const counts = pt?.counts || pt?.reasons || {};
        for (const [k, v] of Object.entries(counts)) {
          const n = Number(v || 0);
          total += n;
          if (/cheat|battleye/i.test(k)) cheating += n;
        }
        if (typeof pt?.total === 'number' && !Object.keys(counts).length) total += pt.total;
      }
      return { total, cheating };
    };
    const last1d = sumCounts(sorted.slice(0, 1));
    const last7d = sumCounts(sorted.slice(0, 7));
    const last30d = sumCounts(sorted.slice(0, 30));
    const summary = {
      fetchedAt: new Date().toISOString(),
      latestBucket: sorted[0]?.timestamp || sorted[0]?.date || null,
      last1d,
      last7d,
      last30d,
    };
    if (kv) await kv.put(cacheKey, JSON.stringify(summary), { expirationTtl: 3600 });
    return summary;
  } catch {
    return null;
  }
}

async function checkStatsCcBans(env, profileIds, { force = false, includeTimeline = false } = {}) {
  if (!env.STATSCC_API_KEY) {
    const err = new Error('STATSCC_API_KEY is not configured on this Worker.');
    err.status = 501;
    err.code = 'missing_api_key';
    throw err;
  }
  const kv = env.SIEGE_KV;
  const cleanIds = Array.from(new Set(
    (Array.isArray(profileIds) ? profileIds : [])
      .map((id) => String(id || '').trim().toLowerCase())
      .filter((id) => UUID_RE.test(id))
  )).slice(0, 50);

  const nowIso = new Date().toISOString();
  const results = {};
  const toFetch = [];
  let cachedCount = 0;

  if (kv && !force) {
    await Promise.all(cleanIds.map(async (pid) => {
      const cached = await kv.get(`statscc:ban:v1:${pid}`, 'json');
      if (cached && cached.profileId) {
        results[pid] = cached;
        cachedCount++;
      } else {
        toFetch.push(pid);
      }
    }));
  } else {
    toFetch.push(...cleanIds);
  }

  const config = toFetch.length ? await getStatsCcConfig(env).catch(() => ({})) : {};
  let rateLimited = false;
  let fetchedCount = 0;

  for (let i = 0; i < toFetch.length && !rateLimited; i += 10) {
    const chunk = toFetch.slice(i, i + 10);
    if (i > 0) await sleep(300);
    try {
      const batch = await statsCcFetch(env, '/v2/profiles/batch', {
        method: 'POST',
        body: { profile_ids: chunk },
        allowRetry: true,
      });
      const seenInBatch = new Set();
      if (Array.isArray(batch)) {
        for (const prof of batch) {
          const rec = compactBanRecord(prof, config, nowIso);
          const pid = rec.profileId.toLowerCase();
          if (!pid) continue;
          seenInBatch.add(pid);
          results[pid] = rec;
          fetchedCount++;
          if (kv) await kv.put(`statscc:ban:v1:${pid}`, JSON.stringify(rec), { expirationTtl: 60 * 60 * 6 });
        }
      }
      // Cache clean empty records for hidden/unknown IDs so we don't re-query them every click
      for (const pid of chunk) {
        if (!seenInBatch.has(pid)) {
          const clean = {
            profileId: pid,
            username: '',
            platform: '',
            level: 0,
            isCheatingBanned: false,
            isCheatingFlagged: false,
            bans: [],
            externalBans: [],
            checkedAt: nowIso,
          };
          results[pid] = clean;
          if (kv) await kv.put(`statscc:ban:v1:${pid}`, JSON.stringify(clean), { expirationTtl: 60 * 60 * 6 });
        }
      }
    } catch (err) {
      if (err?.status === 429) {
        rateLimited = true;
        break;
      }
      throw err;
    }
  }

  const timeline = includeTimeline ? await fetchStatsCcBanTimeline(env) : null;
  const values = Object.values(results);
  return {
    checked: values.length,
    cachedCount,
    fetchedCount,
    bannedCount: values.filter((r) => r.isCheatingBanned).length,
    flaggedCount: values.filter((r) => !r.isCheatingBanned && r.isCheatingFlagged).length,
    rateLimited,
    results,
    timeline,
    checkedAt: nowIso,
  };
}

async function getMatchIndex(kv) {
  if (!kv) return [];
  const list = await kv.get('matches:index', 'json');
  return Array.isArray(list) ? list : [];
}

async function saveMatchIndex(kv, list) {
  await kv.put('matches:index', JSON.stringify(list));
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env, req) });
    }

    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const kv = env.SIEGE_KV;

    try {
      // Health check (includes Gzip KV storage capacity stats)
      if (req.method === 'GET' && (path === '/' || path === '/api/health')) {
        const index = await getMatchIndex(kv);
        const provider = getRankProvider(env);
        const storage = computeStorageStats(index);
        return jsonResp({
          ok: true,
          service: 'siege-rec-lab-api',
          hasStorage: Boolean(kv),
          rankProvider: provider,
          hasRankApi: Boolean(provider),
          hasUbisoftAuth: Boolean(provider),
          hasMatchScoreboard: Boolean(env.STATSCC_API_KEY),
          hasBanRadar: Boolean(env.STATSCC_API_KEY),
          gzipEnabled: typeof CompressionStream !== 'undefined',
          writeProtected: Boolean(env.SYNC_SECRET),
          matchCount: index.length,
          storage,
        }, 200, env, req);
      }

      // GET /api/state — returns matches index + tracked profiles + RP store + cached live ranks
      if (req.method === 'GET' && path === '/api/state') {
        if (!kv) return jsonResp({ ok: false, error: 'SIEGE_KV binding missing' }, 500, env, req);
        const [index, meta, cachedRanks] = await Promise.all([
          getMatchIndex(kv),
          kv.get('meta:state', 'json'),
          kv.get('ubi:ranks:latest', 'json'),
        ]);
        return jsonResp({
          ok: true,
          matchesIndex: index,
          storage: computeStorageStats(index),
          trackedProfiles: meta?.trackedProfiles || null,
          rpStore: meta?.rpStore || null,
          liveRanks: cachedRanks || {},
        }, 200, env, req);
      }

      // GET /api/matches — returns saved match index (and rounds only when <= 3 matches to stay under Worker RAM limit)
      if (req.method === 'GET' && path === '/api/matches') {
        if (!kv) return jsonResp({ ok: false, error: 'SIEGE_KV binding missing' }, 500, env, req);
        const index = await getMatchIndex(kv);
        if (index.length > 3) {
          return jsonResp({
            ok: true,
            matchCount: index.length,
            matchesIndex: index,
            rounds: [],
            note: 'Fetch individual matches via GET /api/matches/:key',
          }, 200, env, req);
        }
        const texts = await Promise.all(index.map((item) => readKvMatchText(kv, `match:${item.key}`)));
        const rounds = [];
        for (const txt of texts) {
          if (!txt) continue;
          try {
            const p = JSON.parse(txt);
            if (p && Array.isArray(p.rounds)) rounds.push(...p.rounds);
          } catch {}
        }
        return jsonResp({ ok: true, matchCount: index.length, rounds }, 200, env, req);
      }

      // GET /api/matches/:key — reads legacy UTF-8 or gzip-compressed match seamlessly
      if (req.method === 'GET' && path.startsWith('/api/matches/')) {
        if (!kv) return jsonResp({ ok: false, error: 'SIEGE_KV binding missing' }, 500, env, req);
        const key = decodeURIComponent(path.slice('/api/matches/'.length));
        const raw = await readKvMatchText(kv, `match:${key}`);
        if (!raw) return jsonResp({ ok: false, error: 'Match not found' }, 404, env, req);
        const bodyStr = raw.startsWith('{') && !raw.startsWith('{"ok":') ? `{"ok":true,${raw.slice(1)}` : raw;
        return new Response(bodyStr, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            ...corsHeaders(env, req),
          },
        });
      }

      // PUT /api/matches/:key — save/upsert one match (gzip-compressed in KV for ~10x capacity)
      if (req.method === 'PUT' && path.startsWith('/api/matches/')) {
        if (!kv) return jsonResp({ ok: false, error: 'SIEGE_KV binding missing' }, 500, env, req);
        if (!requireWriteAuth(req, env)) return jsonResp({ ok: false, error: 'Invalid Sync Secret' }, 401, env, req);
        const key = decodeURIComponent(path.slice('/api/matches/'.length));
        const body = await req.json();
        if (!body || !Array.isArray(body.rounds) || body.rounds.length === 0) {
          return jsonResp({ ok: false, error: 'Expected { rounds: [...] }' }, 400, env, req);
        }
        const { rawBytes, gzBytes, compressed } = await putKvMatchCompressed(kv, `match:${key}`, {
          key,
          summary: body.summary || {},
          rounds: body.rounds,
        });
        const index = await getMatchIndex(kv);
        const entry = {
          key,
          map: body.summary?.map || body.rounds[0]?.info?.map || 'Unknown',
          season: body.summary?.season || body.rounds[0]?.info?.season || '',
          timestamp: body.summary?.timestamp || 0,
          roundCount: body.rounds.length,
          rawBytes,
          gzBytes,
          compressed,
          savedAt: new Date().toISOString(),
        };
        const nextIndex = [entry, ...index.filter((x) => x.key !== key)]
          .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        await saveMatchIndex(kv, nextIndex);
        return jsonResp({
          ok: true,
          key,
          matchCount: nextIndex.length,
          rawBytes,
          gzBytes,
          compressed,
          compressionRatio: gzBytes > 0 ? Number((rawBytes / gzBytes).toFixed(2)) : 1,
        }, 200, env, req);
      }

      // POST /api/admin/compress — in-place gzip migration for legacy uncompressed matches in KV
      if (req.method === 'POST' && path === '/api/admin/compress') {
        if (!kv) return jsonResp({ ok: false, error: 'SIEGE_KV binding missing' }, 500, env, req);
        if (!requireWriteAuth(req, env)) return jsonResp({ ok: false, error: 'Invalid Sync Secret' }, 401, env, req);
        const force = url.searchParams.get('force') === '1';
        const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit') || 12)));
        const index = await getMatchIndex(kv);
        const targets = index.filter((item) => force || !item.compressed || !item.gzBytes);
        const batch = targets.slice(0, limit);
        let compressedNow = 0;
        let savedBytes = 0;
        const updatedMap = new Map();

        for (const item of batch) {
          const text = await readKvMatchText(kv, `match:${item.key}`);
          if (!text) continue;
          const { rawBytes, gzBytes, compressed } = await putKvMatchCompressed(kv, `match:${item.key}`, text);
          updatedMap.set(item.key, { ...item, rawBytes, gzBytes, compressed });
          compressedNow++;
          savedBytes += Math.max(0, rawBytes - gzBytes);
        }

        const nextIndex = index.map((item) => updatedMap.get(item.key) || item);
        if (compressedNow > 0) await saveMatchIndex(kv, nextIndex);
        const storage = computeStorageStats(nextIndex);
        return jsonResp({
          ok: true,
          compressedNow,
          remainingUncompressed: Math.max(0, targets.length - batch.length),
          savedBytes,
          storage,
        }, 200, env, req);
      }

      // DELETE /api/matches/:key — remove one match
      if (req.method === 'DELETE' && path.startsWith('/api/matches/')) {
        if (!kv) return jsonResp({ ok: false, error: 'SIEGE_KV binding missing' }, 500, env, req);
        if (!requireWriteAuth(req, env)) return jsonResp({ ok: false, error: 'Invalid Sync Secret' }, 401, env, req);
        const key = decodeURIComponent(path.slice('/api/matches/'.length));
        await kv.delete(`match:${key}`);
        const nextIndex = (await getMatchIndex(kv)).filter((x) => x.key !== key);
        await saveMatchIndex(kv, nextIndex);
        return jsonResp({ ok: true, matchCount: nextIndex.length }, 200, env, req);
      }

      // DELETE /api/matches — clear all saved cloud matches
      if (req.method === 'DELETE' && path === '/api/matches') {
        if (!kv) return jsonResp({ ok: false, error: 'SIEGE_KV binding missing' }, 500, env, req);
        if (!requireWriteAuth(req, env)) return jsonResp({ ok: false, error: 'Invalid Sync Secret' }, 401, env, req);
        const index = await getMatchIndex(kv);
        await Promise.all(index.map((x) => kv.delete(`match:${x.key}`)));
        await saveMatchIndex(kv, []);
        return jsonResp({ ok: true, matchCount: 0 }, 200, env, req);
      }

      // PUT /api/meta — sync tracked profiles & manual RP entries
      if (req.method === 'PUT' && path === '/api/meta') {
        if (!kv) return jsonResp({ ok: false, error: 'SIEGE_KV binding missing' }, 500, env, req);
        if (!requireWriteAuth(req, env)) return jsonResp({ ok: false, error: 'Invalid Sync Secret' }, 401, env, req);
        const body = await req.json();
        const prev = (await kv.get('meta:state', 'json')) || {};
        const next = {
          trackedProfiles: body.trackedProfiles ?? prev.trackedProfiles ?? null,
          rpStore: body.rpStore ?? prev.rpStore ?? null,
          updatedAt: new Date().toISOString(),
        };
        await kv.put('meta:state', JSON.stringify(next));
        return jsonResp({ ok: true }, 200, env, req);
      }

      // GET /api/rank?names=Flary.RJCT,UncleRemix,TotallyNotRemix&platform=uplay&refresh=1
      if (req.method === 'GET' && path === '/api/rank') {
        const namesParam = url.searchParams.get('names') || '';
        const platform = url.searchParams.get('platform') || 'uplay';
        const refresh = url.searchParams.get('refresh') === '1';
        const names = namesParam.split(',').map((s) => s.trim()).filter(Boolean);
        if (!names.length) return jsonResp({ ok: false, error: 'Missing ?names= parameter' }, 400, env, req);

        const { ranks, warning } = await fetchLiveRanks(env, names, platform, { refresh });
        if (kv && ranks.length) {
          const prev = (await kv.get('ubi:ranks:latest', 'json')) || {};
          for (const r of ranks) {
            if (r.name) prev[r.name.toLowerCase()] = r;
          }
          await kv.put('ubi:ranks:latest', JSON.stringify(prev));
        }
        return jsonResp({ ok: true, provider: getRankProvider(env), ranks, warning }, 200, env, req);
      }

      // POST /api/statscc/bans/check — Cheater / Rollback Radar batch ban status check
      if (req.method === 'POST' && path === '/api/statscc/bans/check') {
        try {
          const body = await req.json();
          const data = await checkStatsCcBans(env, body?.profileIds || [], {
            force: Boolean(body?.force),
            includeTimeline: Boolean(body?.includeTimeline),
          });
          return jsonResp({ ok: true, ...data }, 200, env, req);
        } catch (err) {
          if (err?.code === 'missing_api_key') {
            return jsonResp({ ok: false, code: 'missing_api_key', error: err.message }, 501, env, req);
          }
          if (err?.status === 403) {
            return jsonResp({ ok: false, code: 'missing_scope', error: 'stats.cc API key lacks profiles/bans scope (403).' }, 403, env, req);
          }
          if (err?.status === 429) {
            return jsonResp({ ok: false, code: 'rate_limited', error: 'stats.cc rate limit reached — wait a few seconds and retry.' }, 429, env, req);
          }
          return jsonResp({ ok: false, code: 'upstream_error', error: err?.message || String(err) }, err?.status || 502, env, req);
        }
      }

      // GET /api/statscc/bans/timeline — Global Ubisoft Siege ban wave summary (uses bans scope)
      if (req.method === 'GET' && path === '/api/statscc/bans/timeline') {
        if (!env.STATSCC_API_KEY) {
          return jsonResp({ ok: false, code: 'missing_api_key', error: 'STATSCC_API_KEY is not configured.' }, 501, env, req);
        }
        const timeline = await fetchStatsCcBanTimeline(env);
        return jsonResp({ ok: true, timeline }, 200, env, req);
      }

      // GET /api/statscc/matches/:matchId — full 10-player match scoreboard from stats.cc (KV-cached 30d)
      if (req.method === 'GET' && path.startsWith('/api/statscc/matches/')) {
        const matchId = decodeURIComponent(path.slice('/api/statscc/matches/'.length));
        try {
          const { match, cached } = await fetchStatsCcMatchDetails(env, matchId);
          return jsonResp({ ok: true, cached, match }, 200, env, req);
        } catch (err) {
          if (err?.code === 'invalid_match_id') {
            return jsonResp({ ok: false, code: 'invalid_match_id', error: err.message }, 400, env, req);
          }
          if (err?.code === 'missing_api_key') {
            return jsonResp({ ok: false, code: 'missing_api_key', error: err.message }, 501, env, req);
          }
          if (err?.status === 404) {
            return jsonResp({ ok: false, code: 'match_not_found', error: 'Match scoreboard not found on stats.cc.' }, 404, env, req);
          }
          if (err?.status === 403) {
            return jsonResp({ ok: false, code: 'missing_scope', error: 'stats.cc API key lacks the matches scope (403).' }, 403, env, req);
          }
          if (err?.status === 429) {
            return jsonResp({ ok: false, code: 'rate_limited', error: 'stats.cc rate limit reached — wait a few seconds and retry.' }, 429, env, req);
          }
          return jsonResp({ ok: false, code: 'upstream_error', error: err?.message || String(err) }, err?.status || 502, env, req);
        }
      }

      return jsonResp({ ok: false, error: 'Not found' }, 404, env, req);
    } catch (err) {
      return jsonResp({ ok: false, error: err?.message || String(err) }, 500, env, req);
    }
  },
};
