// Siege Rec Lab — Cloudflare Worker API
// Provides:
//   1) Website Cloud Match Log & Profile persistence (backed by Cloudflare KV: SIEGE_KV)
//   2) Live Ubisoft Connect Ranked 2.0 Rank & RP proxy + automatic RP delta snapshots
//
// Required Secrets (set via `wrangler secret put`):
//   SYNC_SECRET  — passphrase required to save/delete matches on the website (read is public)
//   UBI_EMAIL    — Ubisoft account email (use a dedicated/alt account without 2FA for API auth)
//   UBI_PASSWORD — Ubisoft account password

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
  if (!expected) return true; // open if user intentionally left SYNC_SECRET unset
  const provided = (req.headers.get('X-Sync-Secret') || '').trim();
  return provided === expected;
}

// ---- Ubisoft Connect Ranked 2.0 Authentication & Rank Fetching ----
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
    throw new Error('Ubisoft credentials (UBI_EMAIL / UBI_PASSWORD) are not configured on the Worker.');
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
    throw new Error('Ubisoft account has 2FA enabled; use a dedicated Ubisoft account without 2FA for Worker API lookups.');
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

async function fetchLiveRanks(env, names, platform = 'uplay') {
  const cleanNames = names.map((s) => s.trim()).filter(Boolean).slice(0, 15);
  if (!cleanNames.length) return [];

  const platformGroup = platform === 'uplay' ? 'pc' : 'console';
  const lookupUrl = `https://public-ubiservices.ubi.com/v3/profiles?namesOnPlatform=${encodeURIComponent(cleanNames.join(','))}&platformType=${encodeURIComponent(platform)}`;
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

  const kv = env.SIEGE_KV;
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

    // Track RP snapshot history in KV so RP delta (+38 / -19) is recorded automatically after matches!
    let snapshots = [];
    let lastDelta = null;
    if (kv && pid) {
      const snapKey = `ubi:rp_snaps:${pid}`;
      const prev = await kv.get(snapKey, 'json');
      if (Array.isArray(prev)) snapshots = prev;
      const last = snapshots[snapshots.length - 1];
      const matchesPlayed = wins + losses + abandons;
      if (!last || last.seasonId !== seasonId || last.rp !== rp || last.matchesPlayed !== matchesPlayed) {
        const delta = last && last.seasonId === seasonId ? rp - last.rp : null;
        snapshots.push({ t: nowIso, seasonId, rp, delta, wins, losses, matchesPlayed });
        if (snapshots.length > 100) snapshots = snapshots.slice(-100);
        await kv.put(snapKey, JSON.stringify(snapshots));
      }
      const lastWithDelta = [...snapshots].reverse().find((s) => s.delta !== null && s.delta !== 0);
      lastDelta = lastWithDelta ? lastWithDelta.delta : null;
    }

    results.push({
      profileId: pid,
      name: p.nameOnPlatform || '',
      platform,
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
      snapshots: snapshots.slice(-25),
      fetchedAt: nowIso,
    });
  }

  return results;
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
        return jsonResp({
          ok: true,
          service: 'siege-rec-lab-api',
          hasStorage: Boolean(kv),
          hasUbisoftAuth: Boolean(env.UBI_EMAIL && env.UBI_PASSWORD),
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
        return jsonResp({ ok: true, ranks }, 200, env, req);
      }

      return jsonResp({ ok: false, error: 'Not found' }, 404, env, req);
    } catch (err) {
      return jsonResp({ ok: false, error: err?.message || String(err) }, 500, env, req);
    }
  },
};
