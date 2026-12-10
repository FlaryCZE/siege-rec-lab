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
async function statsCcFetch(env, path) {
  const resp = await fetch(`${STATSCC_BASE}${path}`, {
    headers: {
      'Accept': 'application/json',
      'x-api-key': env.STATSCC_API_KEY,
      'x-locale': 'en',
      'User-Agent': 'siege-rec-lab-worker/1.0',
    },
  });
  const text = await resp.text();
  if (!resp.ok) {
    const err = new Error(`stats.cc API ${resp.status}: ${text.slice(0, 220)}`);
    err.status = resp.status;
    throw err;
  }
  return JSON.parse(text);
}

async function getStatsCcConfig(env) {
  const kv = env.SIEGE_KV;
  if (kv) {
    const cached = await kv.get('statscc:config:v2', 'json');
    if (cached && cached.seasons && cached.ranks) return cached;
  }
  const cfg = await statsCcFetch(env, '/v2/config');
  // Store only compact lookup maps (seasons, ranks, constants) to keep KV tiny and fast
  const compact = {
    currentSeason: cfg?.constants?.current_season || null,
    seasons: {},
    ranks: {},
  };
  for (const [slug, s] of Object.entries(cfg?.seasons || {})) {
    compact.seasons[slug] = {
      year: s.year,
      season: s.season,
      display: s.display,
      started_at: s.started_at,
      ended_at: s.ended_at || null,
    };
  }
  for (const [slug, r] of Object.entries(cfg?.ranks || {})) {
    compact.ranks[slug] = {
      display: r.display,
      tier: r.tier,
      min_points: r.min_points ?? null,
    };
  }
  if (kv) {
    await kv.put('statscc:config:v2', JSON.stringify(compact), { expirationTtl: 21600 });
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

function pickLatestSeasonSlug(records, config) {
  const keys = Object.keys(records || {});
  if (!keys.length) return config?.currentSeason || null;
  if (config?.currentSeason && records[config.currentSeason]) return config.currentSeason;
  // Sort by year*10 + season descending using config metadata
  return keys.sort((a, b) => {
    const sa = config?.seasons?.[a];
    const sb = config?.seasons?.[b];
    const ka = sa ? (sa.year || 0) * 10 + (sa.season || 0) : 0;
    const kb = sb ? (sb.year || 0) * 10 + (sb.season || 0) : 0;
    return kb - ka;
  })[0];
}

function formatRankSlug(slug, config) {
  if (!slug) return null;
  const fromCfg = config?.ranks?.[slug]?.display;
  if (fromCfg) return fromCfg;
  // Fallback humanizer: "v7-emerald-iii" -> "Emerald III"
  const clean = String(slug).replace(/^v\d+-/i, '');
  return clean.split('-').map((part) => (/^[ivx]+$/i.test(part) ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1))).join(' ');
}

async function fetchLiveRanksStatsCc(env, names, platform = 'pc') {
  const plat = mapPlatformToStatsCc(platform);
  const config = await getStatsCcConfig(env).catch(() => ({ currentSeason: null, seasons: {}, ranks: {} }));
  const nowIso = new Date().toISOString();
  const results = [];

  for (const rawName of names) {
    let profile;
    try {
      profile = await statsCcFetch(env, `/v2/profiles/${encodeURIComponent(plat)}/${encodeURIComponent(rawName)}?increment_views=false`);
    } catch (err) {
      if (err.status === 404) continue; // skip unknown profile cleanly
      throw err;
    }

    const pid = profile.id || profile.user_id;
    const flexRecords = profile.ranked_season_records || {};
    const soloRecords = profile.ranked_solo_season_records || {};
    const seasonSlug = pickLatestSeasonSlug(flexRecords, config) || pickLatestSeasonSlug(soloRecords, config);
    const flexRec = seasonSlug ? flexRecords[seasonSlug] : null;
    const soloRec = seasonSlug ? soloRecords[seasonSlug] : null;

    // Prefer whichever ranked queue has active points (Flex default, or Solo/Duo if higher/only played)
    const primaryRec = (flexRec && (flexRec.rank_points > 0 || !soloRec)) ? flexRec : (soloRec || flexRec || {});
    const seasonMeta = seasonSlug ? config?.seasons?.[seasonSlug] : null;
    const seasonCode = seasonMeta && seasonMeta.year && seasonMeta.season ? `Y${seasonMeta.year}S${seasonMeta.season}` : (seasonSlug || '');

    // Aggregate Ranked mode stats (wins/losses/kills/deaths) for this season
    const modeMap = (seasonSlug && profile.season_mode_records?.[seasonSlug]) || {};
    let wins = 0, losses = 0, abandons = 0, kills = 0, deaths = 0;
    for (const [modeSlug, rec] of Object.entries(modeMap)) {
      if (!rec || /unranked/i.test(modeSlug) || !/ranked/i.test(modeSlug)) continue;
      wins += Number(rec.wins ?? 0);
      losses += Number(rec.losses ?? 0);
      abandons += Number(rec.abandons ?? 0);
      kills += Number(rec.kills ?? 0);
      deaths += Number(rec.deaths ?? 0);
    }

    const rp = Number(primaryRec.rank_points ?? 0);
    const maxRp = Number(primaryRec.max_rank_points ?? 0);
    const topPos = Number(primaryRec.rank_position ?? profile.leaderboard_position ?? 0);

    // Record KV snapshot + also try fetching recent ranked matches from stats.cc for exact session RP deltas!
    const snapRes = await recordRpSnapshot(env.SIEGE_KV, pid, {
      seasonId: seasonCode || seasonSlug || 'current',
      rp,
      wins,
      losses,
      abandons,
      nowIso,
    });

    let lastDelta = snapRes.lastDelta;
    let snapshots = snapRes.snapshots;

    // Optional: fetch recent ranked match RP sessions if key has `matches` scope
    try {
      const matches = await statsCcFetch(env, `/v2/profiles/${encodeURIComponent(pid)}/matches?playlist=ranked&limit=8`);
      if (Array.isArray(matches) && matches.length > 0) {
        const sessionSnaps = [];
        const seenSessions = new Set();
        for (const m of matches) {
          const sess = m.ranked_session || m.ranked_solo_session;
          if (!sess || sess.rank_points === null || sess.rank_points === undefined) continue;
          const sid = `${sess.created_at || m.started_at}::${sess.rank_points}`;
          if (seenSessions.has(sid)) continue;
          seenSessions.add(sid);
          sessionSnaps.push({
            t: sess.created_at || m.ended_at || m.started_at || nowIso,
            seasonId: seasonCode || seasonSlug,
            rp: Number(sess.rank_points),
            delta: sess.rank_points_delta !== null && sess.rank_points_delta !== undefined ? Number(sess.rank_points_delta) : null,
            wins: Number(sess.wins ?? 0),
            losses: Number(sess.losses ?? 0),
          });
        }
        if (sessionSnaps.length > 0) {
          sessionSnaps.reverse(); // chronological oldest -> newest
          snapshots = sessionSnaps.slice(-15);
          const latestWithDelta = [...sessionSnaps].reverse().find((s) => s.delta !== null && s.delta !== 0);
          if (latestWithDelta) lastDelta = latestWithDelta.delta;
        }
      }
    } catch {
      // Key may only have `profiles` scope without `matches` — KV snapshots still work cleanly!
    }

    results.push({
      source: 'stats.cc',
      profileId: pid,
      name: profile.username || rawName,
      platform: plat,
      level: Number(profile.level ?? 0),
      seasonId: seasonCode || seasonSlug || '',
      seasonName: seasonMeta?.display || seasonCode || '',
      rankLabel: formatRankSlug(primaryRec.rank, config),
      maxRankLabel: formatRankSlug(primaryRec.max_rank, config),
      rankPoints: rp,
      maxRankPoints: maxRp,
      topRankPosition: topPos,
      soloRankPoints: soloRec && soloRec !== primaryRec ? Number(soloRec.rank_points ?? 0) : null,
      soloRankLabel: soloRec && soloRec !== primaryRec ? formatRankSlug(soloRec.rank, config) : null,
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

async function fetchLiveRanks(env, names, platform = 'uplay') {
  const cleanNames = names.map((s) => s.trim()).filter(Boolean).slice(0, 15);
  if (!cleanNames.length) return [];

  if (env.STATSCC_API_KEY) {
    return fetchLiveRanksStatsCc(env, cleanNames, platform);
  }
  if (env.ARENYZE_API_KEY) {
    return fetchLiveRanksArenyze(env, cleanNames, platform);
  }
  return fetchLiveRanksUbisoft(env, cleanNames, platform);
}

// ---- Cloud Match Storage in Cloudflare KV ----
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
      // Health check
      if (req.method === 'GET' && (path === '/' || path === '/api/health')) {
        const index = await getMatchIndex(kv);
        const provider = getRankProvider(env);
        return jsonResp({
          ok: true,
          service: 'siege-rec-lab-api',
          hasStorage: Boolean(kv),
          rankProvider: provider,
          hasRankApi: Boolean(provider),
          hasUbisoftAuth: Boolean(provider),
          writeProtected: Boolean(env.SYNC_SECRET),
          matchCount: index.length,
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
          trackedProfiles: meta?.trackedProfiles || null,
          rpStore: meta?.rpStore || null,
          liveRanks: cachedRanks || {},
        }, 200, env, req);
      }

      // GET /api/matches — returns all saved matches' rounds
      if (req.method === 'GET' && path === '/api/matches') {
        if (!kv) return jsonResp({ ok: false, error: 'SIEGE_KV binding missing' }, 500, env, req);
        const index = await getMatchIndex(kv);
        const payloads = await Promise.all(index.map((item) => kv.get(`match:${item.key}`, 'json')));
        const rounds = [];
        for (const p of payloads) {
          if (p && Array.isArray(p.rounds)) rounds.push(...p.rounds);
        }
        return jsonResp({ ok: true, matchCount: index.length, rounds }, 200, env, req);
      }

      // GET /api/matches/:key — returns one match
      if (req.method === 'GET' && path.startsWith('/api/matches/')) {
        if (!kv) return jsonResp({ ok: false, error: 'SIEGE_KV binding missing' }, 500, env, req);
        const key = decodeURIComponent(path.slice('/api/matches/'.length));
        const data = await kv.get(`match:${key}`, 'json');
        if (!data) return jsonResp({ ok: false, error: 'Match not found' }, 404, env, req);
        return jsonResp({ ok: true, ...data }, 200, env, req);
      }

      // PUT /api/matches/:key — save/upsert one match (rounds array + summary)
      if (req.method === 'PUT' && path.startsWith('/api/matches/')) {
        if (!kv) return jsonResp({ ok: false, error: 'SIEGE_KV binding missing' }, 500, env, req);
        if (!requireWriteAuth(req, env)) return jsonResp({ ok: false, error: 'Invalid Sync Secret' }, 401, env, req);
        const key = decodeURIComponent(path.slice('/api/matches/'.length));
        const body = await req.json();
        if (!body || !Array.isArray(body.rounds) || body.rounds.length === 0) {
          return jsonResp({ ok: false, error: 'Expected { rounds: [...] }' }, 400, env, req);
        }
        await kv.put(`match:${key}`, JSON.stringify({ key, summary: body.summary || {}, rounds: body.rounds }));
        const index = await getMatchIndex(kv);
        const entry = {
          key,
          map: body.summary?.map || body.rounds[0]?.info?.map || 'Unknown',
          season: body.summary?.season || body.rounds[0]?.info?.season || '',
          timestamp: body.summary?.timestamp || 0,
          roundCount: body.rounds.length,
          savedAt: new Date().toISOString(),
        };
        const nextIndex = [entry, ...index.filter((x) => x.key !== key)]
          .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        await saveMatchIndex(kv, nextIndex);
        return jsonResp({ ok: true, key, matchCount: nextIndex.length }, 200, env, req);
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

      // GET /api/rank?names=Flary.RJCT,UncleRemix,TotallyNotRemix&platform=uplay
      if (req.method === 'GET' && path === '/api/rank') {
        const namesParam = url.searchParams.get('names') || '';
        const platform = url.searchParams.get('platform') || 'uplay';
        const names = namesParam.split(',').map((s) => s.trim()).filter(Boolean);
        if (!names.length) return jsonResp({ ok: false, error: 'Missing ?names= parameter' }, 400, env, req);

        const ranks = await fetchLiveRanks(env, names, platform);
        if (kv && ranks.length) {
          const prev = (await kv.get('ubi:ranks:latest', 'json')) || {};
          for (const r of ranks) {
            if (r.name) prev[r.name.toLowerCase()] = r;
          }
          await kv.put('ubi:ranks:latest', JSON.stringify(prev));
        }
        return jsonResp({ ok: true, provider: getRankProvider(env), ranks }, 200, env, req);
      }

      return jsonResp({ ok: false, error: 'Not found' }, 404, env, req);
    } catch (err) {
      return jsonResp({ ok: false, error: err?.message || String(err) }, 500, env, req);
    }
  },
};
