// cloud.js — Cloudflare Worker Cloud Sync API client, Live Ubisoft Ranked 2.0 Rank fetcher,
// and 1-click JSON Backup / Restore for Siege Rec Lab.

import { allProfileHandles, dehydrateRound, hydrateRound, rpToRank } from './storage.js?v=25';

export function normalizeApiUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

export async function loadSiteConfig() {
  try {
    const resp = await fetch('./config.json?v=25', { cache: 'no-store' });
    if (!resp.ok) return { apiUrl: '', teamsUrl: '' };
    const data = await resp.json();
    return {
      apiUrl: normalizeApiUrl(data?.apiUrl || ''),
      teamsUrl: String(data?.teamsUrl || '').trim(),
    };
  } catch {
    return { apiUrl: '', teamsUrl: '' };
  }
}

async function apiFetch(apiUrl, path, { method = 'GET', syncSecret = '', body = null } = {}) {
  const base = normalizeApiUrl(apiUrl);
  if (!base) throw new Error('Cloud API URL is not configured.');

  const headers = {};
  if (syncSecret) headers['X-Sync-Secret'] = syncSecret;
  if (body !== null) headers['Content-Type'] = 'application/json';

  const resp = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  const text = await resp.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${resp.status}: ${text.slice(0, 160)}`);
  }
  if (!resp.ok || json?.ok === false) {
    const err = new Error(json?.error || `HTTP ${resp.status}`);
    err.status = resp.status;
    err.code = json?.code || null;
    throw err;
  }
  return json;
}

export async function testConnection(apiUrl) {
  return apiFetch(apiUrl, '/api/health');
}

export async function pullFromCloud(apiUrl, { existingKeys = null, onProgress = null } = {}) {
  const stateRes = await apiFetch(apiUrl, '/api/state');
  const index = Array.isArray(stateRes.matchesIndex) ? stateRes.matchesIndex : [];
  const have = existingKeys instanceof Set ? existingKeys : new Set();
  const missing = index.filter((item) => item?.key && !have.has(item.key));

  const rounds = [];
  let loaded = 0;
  let failed = 0;

  // Fetch missing matches in small batches of 2 so Worker stays well under 128 MB RAM
  const CONCURRENCY = 2;
  for (let i = 0; i < missing.length; i += CONCURRENCY) {
    const chunk = missing.slice(i, i + CONCURRENCY);
    const results = await Promise.all(chunk.map(async (item) => {
      try {
        const res = await apiFetch(apiUrl, `/api/matches/${encodeURIComponent(item.key)}`);
        return Array.isArray(res.rounds) ? res.rounds : [];
      } catch {
        failed++;
        return [];
      }
    }));
    for (const rList of results) {
      for (const r of rList) rounds.push(hydrateRound(r));
      loaded++;
      onProgress?.({ loaded, total: missing.length, totalOnServer: index.length });
    }
  }

  return {
    ok: true,
    matchCount: index.length,
    fetchedMatches: loaded - failed,
    failedMatches: failed,
    rounds,
    storage: stateRes.storage || null,
    trackedProfiles: Array.isArray(stateRes.trackedProfiles) ? stateRes.trackedProfiles : null,
    rpStore: stateRes.rpStore || null,
    liveRanks: stateRes.liveRanks && typeof stateRes.liveRanks === 'object' ? stateRes.liveRanks : {},
  };
}

// Keep full telemetry if payload is compact; if a match exceeds ~4 MB JSON, gently thin
// high-frequency 10 Hz position ticks to ~3 Hz per player for cloud storage (local IndexedDB keeps full 10 Hz).
function downsamplePositions(positions, stride = 3) {
  if (!Array.isArray(positions) || positions.length < 300) return positions;
  const counts = new Map();
  const out = [];
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i];
    const c = counts.get(p.player) || 0;
    counts.set(p.player, c + 1);
    if (c % stride === 0) out.push(p);
  }
  return out;
}

export function prepareMatchPayload(match) {
  let plainRounds = (match.rounds || []).filter((r) => r && !r.isStatsCcFill).map((r) => dehydrateRound(r));
  const summary = {
    map: match.map || plainRounds[0]?.info?.map || 'Unknown',
    season: match.season || plainRounds[0]?.info?.season || '',
    timestamp: match.timestamp || 0,
    dateLabel: match.dateLabel || '',
    matchType: match.matchType || '',
  };
  let payload = { summary, rounds: plainRounds };
  if (JSON.stringify(payload).length > 4_000_000) {
    plainRounds = plainRounds.map((r) => ({
      ...r,
      positions: downsamplePositions(r.positions, 3),
    }));
    payload = { summary, rounds: plainRounds };
  }
  return payload;
}

export async function pushMatchToCloud(apiUrl, syncSecret, match) {
  const payload = prepareMatchPayload(match);
  return apiFetch(apiUrl, `/api/matches/${encodeURIComponent(match.key)}`, {
    method: 'PUT',
    syncSecret,
    body: payload,
  });
}

export async function deleteMatchFromCloud(apiUrl, syncSecret, matchKey) {
  return apiFetch(apiUrl, `/api/matches/${encodeURIComponent(matchKey)}`, {
    method: 'DELETE',
    syncSecret,
  });
}

export async function clearCloudMatches(apiUrl, syncSecret) {
  return apiFetch(apiUrl, '/api/matches', {
    method: 'DELETE',
    syncSecret,
  });
}

export async function pushMetaToCloud(apiUrl, syncSecret, { trackedProfiles, rpStore }) {
  return apiFetch(apiUrl, '/api/meta', {
    method: 'PUT',
    syncSecret,
    body: { trackedProfiles, rpStore },
  });
}

export async function syncLiveRanks(apiUrl, names, platform = 'uplay', { refresh = true } = {}) {
  const clean = Array.from(new Set((names || []).map((s) => String(s || '').trim()).filter(Boolean)));
  if (!clean.length) return { ok: true, ranks: [] };
  const qs = `names=${encodeURIComponent(clean.join(','))}&platform=${encodeURIComponent(platform)}${refresh ? '&refresh=1' : ''}`;
  return apiFetch(apiUrl, `/api/rank?${qs}`);
}

const matchDetailCache = new Map();

export function getCachedStatsCcMatch(apiUrl, matchId) {
  const base = normalizeApiUrl(apiUrl);
  const id = String(matchId || '').trim();
  if (!id) return null;
  if (base && matchDetailCache.has(`${base}::${id}`)) return matchDetailCache.get(`${base}::${id}`);
  for (const [k, v] of matchDetailCache.entries()) {
    if (k.endsWith(`::${id}`)) return v;
  }
  return null;
}

export function getAllCachedStatsCcMatches() {
  const out = {};
  for (const [k, v] of matchDetailCache.entries()) {
    const id = v?.id || k.split('::')[1];
    if (id) out[id] = v;
  }
  return out;
}

export async function fetchStatsCcMatch(apiUrl, matchId, { force = false } = {}) {
  const base = normalizeApiUrl(apiUrl);
  const id = String(matchId || '').trim();
  if (!base) throw new Error('Cloud Worker URL is not configured.');
  if (!id) throw new Error('Missing match ID.');
  const cacheKey = `${base}::${id}`;
  if (!force && matchDetailCache.has(cacheKey)) {
    return { match: matchDetailCache.get(cacheKey), cached: true };
  }
  const res = await apiFetch(base, `/api/statscc/matches/${encodeURIComponent(id)}`);
  if (res?.match) {
    matchDetailCache.set(cacheKey, res.match);
  }
  return { match: res?.match || null, cached: Boolean(res?.cached) };
}

export async function compressCloudMatches(apiUrl, syncSecret, { onProgress = null, force = false } = {}) {
  let totalCompressed = 0;
  let totalSavedBytes = 0;
  let lastStorage = null;
  for (let pass = 0; pass < 30; pass++) {
    const qs = force && pass === 0 ? '?force=1&limit=12' : '?limit=12';
    const res = await apiFetch(apiUrl, `/api/admin/compress${qs}`, {
      method: 'POST',
      syncSecret,
    });
    totalCompressed += Number(res.compressedNow || 0);
    totalSavedBytes += Number(res.savedBytes || 0);
    lastStorage = res.storage || lastStorage;
    onProgress?.({
      compressedNow: totalCompressed,
      remaining: Number(res.remainingUncompressed || 0),
      savedBytes: totalSavedBytes,
      storage: lastStorage,
    });
    if (!res.remainingUncompressed || Number(res.compressedNow || 0) === 0) break;
  }
  return { ok: true, compressedTotal: totalCompressed, savedBytes: totalSavedBytes, storage: lastStorage };
}

export async function checkCloudBans(apiUrl, profileIds, { includeTimeline = true, force = false } = {}) {
  const clean = Array.from(new Set((profileIds || []).map((s) => String(s || '').trim().toLowerCase()).filter(Boolean)));
  if (!clean.length) {
    return { ok: true, checked: 0, bannedCount: 0, flaggedCount: 0, results: {}, timeline: null };
  }
  const merged = {};
  let timeline = null;
  let rateLimited = false;
  for (let i = 0; i < clean.length; i += 40) {
    const chunk = clean.slice(i, i + 40);
    const res = await apiFetch(apiUrl, '/api/statscc/bans/check', {
      method: 'POST',
      body: { profileIds: chunk, includeTimeline: includeTimeline && i === 0, force },
    });
    Object.assign(merged, res.results || {});
    if (res.timeline) timeline = res.timeline;
    if (res.rateLimited) { rateLimited = true; break; }
  }
  const vals = Object.values(merged);
  return {
    ok: true,
    checked: vals.length,
    bannedCount: vals.filter((r) => r.isCheatingBanned).length,
    flaggedCount: vals.filter((r) => !r.isCheatingBanned && r.isCheatingFlagged).length,
    rateLimited,
    results: merged,
    timeline,
    checkedAt: new Date().toISOString(),
  };
}

export async function getCloudBanTimeline(apiUrl) {
  return apiFetch(apiUrl, '/api/statscc/bans/timeline');
}

// ---- 1-Click Full Backup / Restore (.json) ----
export function buildBackupPayload({ rounds, trackedProfiles, rpStore, liveRanks }) {
  return {
    schema: 'siege-rec-lab-backup-v1',
    exportedAt: new Date().toISOString(),
    trackedProfiles: trackedProfiles || [],
    rpStore: rpStore || { matchRp: {}, seasonStartRp: {} },
    liveRanks: liveRanks || {},
    rounds: (rounds || []).filter((r) => r && !r.isStatsCcFill).map((r) => dehydrateRound(r)),
  };
}

export function downloadBackupJSON(data) {
  const payload = buildBackupPayload(data);
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json;charset=utf-8' });
  const stamp = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `siege-rec-lab-backup-${stamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function parseBackupJSON(text) {
  const parsed = JSON.parse(text);
  if (!parsed || parsed.schema !== 'siege-rec-lab-backup-v1' || !Array.isArray(parsed.rounds)) {
    throw new Error('Not a valid Siege Rec Lab backup JSON file.');
  }
  return {
    rounds: parsed.rounds.filter((r) => r && !r.isStatsCcFill).map((r) => hydrateRound(r)),
    trackedProfiles: Array.isArray(parsed.trackedProfiles) ? parsed.trackedProfiles : null,
    rpStore: parsed.rpStore && typeof parsed.rpStore === 'object' ? parsed.rpStore : null,
    liveRanks: parsed.liveRanks && typeof parsed.liveRanks === 'object' ? parsed.liveRanks : null,
  };
}

// ---- Auto-match imported .rec replays against stats.cc recent Ranked matches to auto-fill ±RP & verify accuracy ----
function normMapName(s) {
  return String(s || '').toLowerCase().replace(/y\d+$/i, '').replace(/[^a-z0-9]/g, '');
}

function normSide(s) {
  const v = String(s || '').toLowerCase();
  if (v.startsWith('att')) return 'attack';
  if (v.startsWith('def')) return 'defense';
  return '';
}

function scoresCompatible(recScore, ccScores) {
  if (!recScore || !Array.isArray(ccScores) || ccScores.length < 2) return true;
  const a = [Number(recScore.team0 || 0), Number(recScore.team1 || 0)].sort((x, y) => x - y);
  const b = [Number(ccScores[0] || 0), Number(ccScores[1] || 0)].sort((x, y) => x - y);
  return Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1;
}

export function autoMatchStatsCcRp({ dataset, trackedProfiles, liveRanks, rpStore }) {
  const matches = dataset?.matches || [];
  const matchMetaMap = {}; // matchKey -> { queue: 'solo'|'flex'|null, statsCcMatchId, byProfile: { [profLower]: meta } }
  const ccToRecKey = {};   // statsCcMatchId -> matchKey

  if (!matches.length || !trackedProfiles?.length || !liveRanks) {
    return { matchedCount: 0, rpStore: rpStore || { matchRp: {}, seasonStartRp: {} }, matchMetaMap, ccToRecKey };
  }

  const nextStore = {
    matchRp: {},
    seasonStartRp: { ...(rpStore?.seasonStartRp || {}) },
  };
  let matchedCount = 0;

  for (const prof of trackedProfiles) {
    const handles = allProfileHandles(prof);
    const ccPool = [];
    for (const h of handles) {
      const lr = liveRanks[h.toLowerCase()];
      if (lr && Array.isArray(lr.recentMatches)) {
        for (const m of lr.recentMatches) ccPool.push(m);
      }
    }
    if (!ccPool.length) continue;

    const profKey = prof.name.toLowerCase();
    const handleSet = new Set(handles.map((h) => h.toLowerCase()));
    const usedCcIds = new Set();
    const matchedRecKeys = new Set();

    const eligibleMatches = matches.filter((recMatch) => {
      if (!recMatch.identities || recMatch.identities.size === 0) return true;
      for (const nm of recMatch.identities.values()) {
        if (nm && handleSet.has(String(nm).toLowerCase())) return true;
      }
      return false;
    });

    const recordPair = (recMatch, best) => {
      usedCcIds.add(best.id);
      matchedRecKeys.add(recMatch.key);
      const queue = best.queue || (best.playlist === 'ranked-solo' ? 'solo' : 'flex');
      const hasDelta = best.rpDelta !== null && best.rpDelta !== undefined && Number.isFinite(Number(best.rpDelta));
      const rawDelta = hasDelta ? Math.round(Number(best.rpDelta)) : null;
      const isPlacement = Boolean(best.isPlacement) || (rawDelta !== null && Math.abs(rawDelta) >= 500);
      const usableDelta = (!isPlacement && best.sessionMatches <= 1 && rawDelta !== null && (rawDelta !== 0 || (best.rpAfter || 0) > 0))
        ? rawDelta
        : null;

      if (!matchMetaMap[recMatch.key]) {
        matchMetaMap[recMatch.key] = { queue, statsCcMatchId: best.id, byProfile: {} };
      }
      if (!matchMetaMap[recMatch.key].queue) matchMetaMap[recMatch.key].queue = queue;
      if (!matchMetaMap[recMatch.key].statsCcMatchId && best.id) matchMetaMap[recMatch.key].statsCcMatchId = best.id;

      matchMetaMap[recMatch.key].byProfile[profKey] = {
        statsCcMatchId: best.id,
        queue,
        queueLabel: queue === 'solo' ? 'Solo/Duo' : 'Flex',
        playlist: best.playlist || (queue === 'solo' ? 'ranked-solo' : 'ranked'),
        rpDelta: usableDelta,
        rawDelta,
        rpAfter: best.rpAfter !== null && best.rpAfter !== undefined ? Number(best.rpAfter) : null,
        rankLabel: best.rankLabel || null,
        isPlacement,
        sessionMatches: best.sessionMatches || 1,
        ccKills: Number(best.kills ?? 0),
        ccDeaths: Number(best.deaths ?? 0),
        ccOutcome: best.outcome || '',
        ccScores: Array.isArray(best.scores) ? best.scores : null,
        ccStartedAt: best.startedAt || best.endedAt || null,
      };
      if (best.id) ccToRecKey[best.id] = recMatch.key;

      if (usableDelta !== null) {
        nextStore.matchRp[`${profKey}::${recMatch.key}`] = usableDelta;
      }
      matchedCount++;
    };

    // Pass 1: Exact Ubisoft matchId UUID match across ALL replays first (100% deterministic)
    for (const recMatch of eligibleMatches) {
      const recUuid = String(recMatch.matchId || '').toLowerCase();
      if (!recUuid) continue;
      const exact = ccPool.find((cm) => cm?.id && !usedCcIds.has(cm.id) && String(cm.id).toLowerCase() === recUuid);
      if (exact) recordPair(recMatch, exact);
    }

    // Pass 2: Fallback map + score + timestamp match for legacy exports without UUID matchId
    for (const recMatch of eligibleMatches) {
      if (matchedRecKeys.has(recMatch.key)) continue;
      const recMap = normMapName(recMatch.map);
      if (!recMap) continue;
      const recTs = Number(recMatch.timestamp || 0);
      let best = null;
      let bestDiff = Infinity;
      for (const cm of ccPool) {
        if (!cm || usedCcIds.has(cm.id)) continue;
        if (normMapName(cm.map) !== recMap) continue;
        if (!scoresCompatible(recMatch.finalScore, cm.scores)) continue;
        const ccTs = Date.parse(cm.startedAt || cm.endedAt || '');
        if (!Number.isFinite(ccTs)) continue;
        const diff = recTs > 0 ? Math.abs(recTs - ccTs) : 0;
        if (diff <= 15 * 3600_000 && diff < bestDiff) {
          best = cm;
          bestDiff = diff;
        }
      }
      if (best) recordPair(recMatch, best);
    }
  }

  return { matchedCount, rpStore: nextStore, matchMetaMap, ccToRecKey };
}

// Normalize stats.cc round scores to cumulative running totals (handles both delta [0,1]/[1,0] and cumulative formats)
export function normalizeStatsCcRoundScores(rounds) {
  const list = Array.isArray(rounds) ? rounds : [];
  if (!list.length) return [];
  const areDeltas = list.length > 1 && list.every((r) => {
    if (!Array.isArray(r?.scores) || r.scores.length < 2) return true;
    return Number(r.scores[0] ?? 0) + Number(r.scores[1] ?? 0) <= 1;
  });
  let run0 = 0;
  let run1 = 0;
  return list.map((r) => {
    if (areDeltas) {
      if (Array.isArray(r?.scores) && r.scores.length >= 2) {
        run0 += Number(r.scores[0] ?? 0);
        run1 += Number(r.scores[1] ?? 0);
      } else if (r.winnerTeam === 0) {
        run0 += 1;
      } else if (r.winnerTeam === 1) {
        run1 += 1;
      }
      return [run0, run1];
    }
    if (Array.isArray(r?.scores) && r.scores.length >= 2) {
      return [Number(r.scores[0] ?? 0), Number(r.scores[1] ?? 0)];
    }
    return null;
  });
}

// Synthesize missing disconnected rounds (e.g. Oregon R2 & R3) from official stats.cc match details
// so stitched replays have complete 6-round progression, accurate scores, and accurate teammate/enemy stats.
export function buildStatsCcFillRounds(recMatch, ccMatch) {
  if (!recMatch || !ccMatch || !Array.isArray(ccMatch.rounds) || !ccMatch.rounds.length) return [];
  const haveRoundNums = new Set((recMatch.rounds || []).filter((r) => !r.isStatsCcFill).map((r) => Number(r.roundNum)));
  const missingNums = new Set(recMatch.missingRoundNums || []);
  for (const cr of ccMatch.rounds) {
    if (cr.roundNum && !haveRoundNums.has(Number(cr.roundNum))) missingNums.add(Number(cr.roundNum));
  }
  if (missingNums.size === 0) return [];

  // Build lookups from existing .rec rounds: profile_id -> label, usernameLower -> label, label -> team, label -> opByRound
  const recPidToLabel = new Map();
  const recNameToLabel = new Map();
  const recLabelToTeam = new Map();
  const recOpsByLabelRound = new Map();

  for (const [label, name] of (recMatch.identities || new Map()).entries()) {
    if (name) recNameToLabel.set(String(name).toLowerCase(), label);
  }
  for (const r of recMatch.rounds || []) {
    if (r.isStatsCcFill) continue;
    for (const ip of r.identity?.players || []) {
      if (ip.profile_id && ip.player) recPidToLabel.set(String(ip.profile_id).toLowerCase(), ip.player);
      if (ip.name && ip.player) recNameToLabel.set(String(ip.name).toLowerCase(), ip.player);
    }
    for (const p of r.players || []) {
      if (p.player && (p.team === 0 || p.team === 1)) recLabelToTeam.set(p.player, p.team);
      if (p.player && p.operator) {
        if (!recOpsByLabelRound.has(p.player)) recOpsByLabelRound.set(p.player, new Map());
        recOpsByLabelRound.get(p.player).set(r.roundNum, String(p.operator).toLowerCase().replace(/[^a-z0-9]/g, ''));
      }
    }
  }

  // Tier 1 & 2: Match ccMatch.players by profile_id, then exact username
  const ccPidToLabel = new Map();
  const usedRecLabels = new Set();
  const ccPlayers = Array.isArray(ccMatch.players) ? ccMatch.players : [];

  for (const cp of ccPlayers) {
    const pidLow = String(cp.profileId || '').toLowerCase();
    const nameLow = String(cp.username || '').toLowerCase();
    const byPid = pidLow ? recPidToLabel.get(pidLow) : null;
    const byName = nameLow ? recNameToLabel.get(nameLow) : null;
    const matched = byPid || byName || null;
    if (matched && !usedRecLabels.has(matched)) {
      ccPidToLabel.set(cp.profileId, matched);
      usedRecLabels.add(matched);
    }
  }

  // Detect whether stats.cc team indices match .rec team indices or are flipped
  let sameTeamVotes = 0;
  let flipTeamVotes = 0;
  for (const cp of ccPlayers) {
    const lbl = ccPidToLabel.get(cp.profileId);
    if (!lbl || !recLabelToTeam.has(lbl)) continue;
    if (recLabelToTeam.get(lbl) === cp.team) sameTeamVotes++;
    else flipTeamVotes++;
  }
  const teamSwapped = flipTeamVotes > sameTeamVotes;
  const mapTeam = (t) => (t === 0 || t === 1 ? (teamSwapped ? 1 - t : t) : 0);

  // Tier 3: Match remaining crossplay/privacy players (e.g. PSN soycamzz <-> Ubisoft Camzzinho.) by shared-round operator overlap!
  const normOp = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const unmatchedCc = ccPlayers.filter((cp) => !ccPidToLabel.has(cp.profileId));
  const unmatchedRec = Array.from(recLabelToTeam.keys()).filter((lbl) => !usedRecLabels.has(lbl));

  for (const cp of unmatchedCc) {
    const targetTeam = mapTeam(cp.team);
    const ccRoundOps = new Map();
    for (const cr of ccMatch.rounds) {
      const rp = (cr.players || []).find((x) => x.profileId === cp.profileId);
      if (rp?.operator) ccRoundOps.set(cr.roundNum, normOp(rp.operator));
    }
    let bestLbl = null;
    let bestScore = -1;
    for (const lbl of unmatchedRec) {
      if (usedRecLabels.has(lbl)) continue;
      if (recLabelToTeam.get(lbl) !== targetTeam) continue;
      const recOps = recOpsByLabelRound.get(lbl) || new Map();
      let overlap = 0;
      for (const [rn, op] of recOps.entries()) {
        if (ccRoundOps.get(rn) === op) overlap++;
      }
      if (overlap > bestScore) {
        bestScore = overlap;
        bestLbl = lbl;
      }
    }
    if (bestLbl) {
      ccPidToLabel.set(cp.profileId, bestLbl);
      usedRecLabels.add(bestLbl);
    } else {
      ccPidToLabel.set(cp.profileId, `CC_${cp.profileId.slice(0, 6)}`);
    }
  }

  const ccPlayerByPid = new Map(ccPlayers.map((p) => [p.profileId, p]));
  const cumScores = normalizeStatsCcRoundScores(ccMatch.rounds);

  const filled = [];
  for (let i = 0; i < ccMatch.rounds.length; i++) {
    const cr = ccMatch.rounds[i];
    if (!missingNums.has(cr.roundNum)) continue;

    const rawAfter = cumScores[i];
    const rawBefore = i > 0 ? cumScores[i - 1] : [0, 0];
    const scoreAfter = rawAfter
      ? { team0: teamSwapped ? rawAfter[1] : rawAfter[0], team1: teamSwapped ? rawAfter[0] : rawAfter[1] }
      : null;
    const scoreBefore = rawBefore
      ? { team0: teamSwapped ? rawBefore[1] : rawBefore[0], team1: teamSwapped ? rawBefore[0] : rawBefore[1] }
      : null;

    // Infer each team's ATK/DEF side for this round from non-abandoned players' operators
    const teamSide = new Map();
    for (const rp of cr.players || []) {
      const cp = ccPlayerByPid.get(rp.profileId);
      const s = normSide(rp.side);
      if (cp && s) teamSide.set(mapTeam(cp.team), s);
    }
    if (teamSide.has(0) && !teamSide.has(1)) teamSide.set(1, teamSide.get(0) === 'attack' ? 'defense' : 'attack');
    if (teamSide.has(1) && !teamSide.has(0)) teamSide.set(0, teamSide.get(1) === 'attack' ? 'defense' : 'attack');

    const players = [];
    const ccRoundStats = new Map();
    const idPlayers = [];

    for (const rp of cr.players || []) {
      const cp = ccPlayerByPid.get(rp.profileId);
      const lbl = ccPidToLabel.get(rp.profileId) || `CC_${String(rp.profileId || '').slice(0, 6)}`;
      const team = cp ? mapTeam(cp.team) : (recLabelToTeam.get(lbl) ?? 0);
      const abandoned = rp.outcome === 'abandon' || (!rp.operator && rp.kills === 0 && rp.deaths === 0 && rp.assists === 0);
      const side = normSide(rp.side) || teamSide.get(team) || 'attack';
      const opName = rp.operator ? rp.operator.toUpperCase() : (abandoned ? 'Disconnected' : 'Unknown');

      players.push({
        player: lbl,
        team,
        side,
        operator: opName,
        portrait_id: '',
        primary_weapon: '',
        secondary_weapon: '',
        primary_gadget: '',
        secondary_gadget: '',
        primary_weapon_id: '',
        secondary_weapon_id: '',
      });
      ccRoundStats.set(lbl, {
        kills: Number(rp.kills ?? 0),
        deaths: Number(rp.deaths ?? 0),
        assists: Number(rp.assists ?? 0),
        headshots: Number(rp.headshots ?? 0),
        openingKills: Number(rp.openingKills ?? 0),
        openingDeaths: Number(rp.openingDeaths ?? 0),
        trades: Number(rp.trades ?? 0),
        clutch: Number(rp.clutch ?? 0),
        outcome: rp.outcome || '',
        abandoned,
        survived: !abandoned && Number(rp.deaths ?? 0) === 0,
        operator: opName,
        side,
        team,
      });
      if (cp?.username && !recMatch.identities?.has(lbl)) {
        idPlayers.push({ player: lbl, name: cp.username, profile_id: cp.profileId });
      }
    }

    const playerMap = new Map(players.map((p) => [p.player, p]));
    filled.push({
      id: `${recMatch.key}::cc-round-${String(cr.roundNum).padStart(2, '0')}`,
      matchKey: recMatch.key,
      sourceMatchKey: recMatch.key,
      matchId: recMatch.matchId,
      roundKey: `round-${String(cr.roundNum).padStart(2, '0')}`,
      roundNum: cr.roundNum,
      isStatsCcFill: true,
      info: {
        season: recMatch.season || '',
        game_version: '',
        map: recMatch.map || ccMatch.map || 'UnknownMap',
        mode: recMatch.mode || 'Bomb',
        match_type: recMatch.matchType || 'Ranked',
        round: cr.roundNum,
        score_before: scoreBefore,
        score_after: scoreAfter,
        winner_team: cr.winnerTeam !== null && cr.winnerTeam !== undefined ? mapTeam(cr.winnerTeam) : null,
        winCondition: cr.endReason || 'Elimination',
        ccKillsCount: Number(cr.killsCount ?? 0),
        phases: [],
        bans: recMatch.bans || [],
        confidence: {},
        warnings: [],
      },
      identity: idPlayers.length ? { players: idPlayers, match_id: recMatch.matchId } : null,
      duration: 0,
      players,
      playerMap,
      ccRoundStats,
      events: [],
      positions: [],
      posByPlayer: new Map(),
      health: [],
      shots: [],
      hits: [],
      holes: [],
      panels: [],
      objects: [],
      object_states: [],
      watching: [],
      effects: [],
      pings: [],
      posture: [],
      reloads: [],
      timer: [],
      impacts: [],
      actions: [],
    });
  }

  return filled;
}

function rankColorForSlugLabel(label) {
  const s = String(label || '').toLowerCase();
  if (s.includes('champion') || s.includes('legend')) return '#e24b75';
  if (s.includes('diamond')) return '#7f8ff4';
  if (s.includes('emerald')) return '#2ec27e';
  if (s.includes('platinum')) return '#45c5d4';
  if (s.includes('gold')) return '#e6b83a';
  if (s.includes('silver')) return '#aeb8c4';
  if (s.includes('bronze')) return '#c4864b';
  if (s.includes('copper')) return '#b86842';
  return '#8a98a9';
}

export function shortRankLabel(label) {
  const s = String(label || '').trim();
  if (!s) return '';
  return s
    .replace(/^Champion\b/i, 'Champ')
    .replace(/^Diamond\b/i, 'Dia')
    .replace(/^Emerald\b/i, 'Em')
    .replace(/^Platinum\b/i, 'Plat')
    .replace(/^Bronze\b/i, 'Brz')
    .replace(/^Silver\b/i, 'Sil')
    .replace(/^Copper\b/i, 'Cop');
}

// Extract all 10 lobby players' logged ranks + average/peak lobby rank from a stats.cc match details object
export function computeLobbyRanksFromCcMatch(ccMatch, matchObj = null) {
  const ccPlayers = Array.isArray(ccMatch?.players) ? ccMatch.players : [];
  if (!ccPlayers.length) return null;

  const entries = [];
  const byProfileId = {};
  const byName = {};
  const byLabel = {};

  let rpSum = 0;
  let rankedCount = 0;
  let peakRp = 0;
  let peakLabel = null;
  const teamSums = { 0: { sum: 0, count: 0 }, 1: { sum: 0, count: 0 } };

  for (const p of ccPlayers) {
    const rpAfter = p.rpAfter !== null && p.rpAfter !== undefined && Number.isFinite(Number(p.rpAfter))
      ? Math.round(Number(p.rpAfter))
      : null;
    const rawLabel = p.rankLabel && !/^no rank$/i.test(p.rankLabel) ? p.rankLabel : null;
    const derived = rpAfter && rpAfter > 0 ? rpToRank(rpAfter) : null;
    const rankLabel = rawLabel || derived?.label || null;
    const color = rankLabel ? rankColorForSlugLabel(rankLabel) : '#8a98a9';
    const entry = {
      profileId: p.profileId || '',
      username: p.username || '',
      team: Number.isFinite(Number(p.team)) ? Number(p.team) : 0,
      rankLabel,
      shortLabel: shortRankLabel(rankLabel),
      rpAfter,
      rpDelta: p.rpDelta !== null && p.rpDelta !== undefined && Number.isFinite(Number(p.rpDelta))
        ? Math.round(Number(p.rpDelta))
        : null,
      isPlacement: Boolean(p.isPlacement),
      color,
    };
    entries.push(entry);
    if (entry.profileId) byProfileId[entry.profileId.toLowerCase()] = entry;
    if (entry.username) byName[entry.username.toLowerCase()] = entry;

    if (rpAfter && rpAfter > 0) {
      rpSum += rpAfter;
      rankedCount++;
      if (rpAfter > peakRp) {
        peakRp = rpAfter;
        peakLabel = rankLabel;
      }
      if (entry.team === 0 || entry.team === 1) {
        teamSums[entry.team].sum += rpAfter;
        teamSums[entry.team].count++;
      }
    }
  }

  // Also map local .rec player labels ("P1".."P10") via profile_id first, then username
  if (matchObj) {
    const labelToPid = new Map();
    for (const r of matchObj.rounds || []) {
      for (const ip of r.identity?.players || []) {
        if (ip.player && ip.profile_id && !labelToPid.has(ip.player)) {
          labelToPid.set(ip.player, String(ip.profile_id).toLowerCase());
        }
      }
      for (const pl of r.players || []) {
        if (pl.player && pl.profile_id && !labelToPid.has(pl.player)) {
          labelToPid.set(pl.player, String(pl.profile_id).toLowerCase());
        }
      }
    }
    const allLabels = new Set([
      ...labelToPid.keys(),
      ...(matchObj.identities ? matchObj.identities.keys() : []),
    ]);
    for (const lbl of allLabels) {
      const pid = labelToPid.get(lbl);
      const rawName = matchObj.identities?.get(lbl) || '';
      const hit = (pid && byProfileId[pid]) || (rawName && byName[rawName.toLowerCase()]) || null;
      if (hit) byLabel[lbl] = hit;
    }
  }

  if (rankedCount === 0 && !entries.some((e) => e.rankLabel)) return null;

  const avgRp = rankedCount > 0 ? Math.round(rpSum / rankedCount) : null;
  const avgRankObj = avgRp ? rpToRank(avgRp) : null;
  const peakRankObj = peakRp > 0
    ? { ...(rpToRank(peakRp) || {}), label: peakLabel || rpToRank(peakRp)?.label, rp: peakRp, color: rankColorForSlugLabel(peakLabel || rpToRank(peakRp)?.label) }
    : null;

  const buildTeamAvg = (tIdx) => {
    const b = teamSums[tIdx];
    if (!b || b.count === 0) return null;
    const rp = Math.round(b.sum / b.count);
    const rk = rpToRank(rp);
    return { avgRp: rp, label: rk?.label || '', shortLabel: shortRankLabel(rk?.label), color: rk?.color || '#8a98a9', count: b.count };
  };

  return {
    avgRp,
    avgRank: avgRankObj ? { ...avgRankObj, shortLabel: shortRankLabel(avgRankObj.label) } : null,
    peakRp: peakRp || null,
    peakRank: peakRankObj ? { ...peakRankObj, shortLabel: shortRankLabel(peakRankObj.label) } : null,
    rankedCount,
    totalPlayers: entries.length,
    teamAvg: { 0: buildTeamAvg(0), 1: buildTeamAvg(1) },
    byLabel,
    byName,
    byProfileId,
    entries,
  };
}

// Create a non-destructive enriched dataset with stats.cc-filled missing rounds and logged lobby ranks
export function enrichDatasetWithStatsCc(baseDataset, ccMatchDetailsMap, matchMetaMap = {}) {
  if (!baseDataset || !Array.isArray(baseDataset.matches) || !baseDataset.matches.length) return baseDataset;
  const hasCcMap = Boolean(ccMatchDetailsMap && Object.keys(ccMatchDetailsMap).length > 0);

  let anyChanged = false;
  const enrichedMatches = baseDataset.matches.map((m) => {
    const ccId = matchMetaMap[m.key]?.statsCcMatchId || m.matchId;
    const ccMatch = hasCcMap && ccId ? ccMatchDetailsMap[ccId] : null;
    const savedLobbyRanks = m.lobbyRanks || m.rounds?.[0]?.info?.lobbyRanks || null;

    if (!ccMatch) {
      if (savedLobbyRanks && !m.lobbyRanks) {
        anyChanged = true;
        return { ...m, lobbyRanks: savedLobbyRanks };
      }
      return m;
    }

    const lobbyRanks = computeLobbyRanksFromCcMatch(ccMatch, m) || savedLobbyRanks;
    const hasMissing = (m.missingRoundNums && m.missingRoundNums.length > 0)
      || (Array.isArray(ccMatch.rounds) && ccMatch.rounds.length > m.rounds.length);

    if (!hasMissing) {
      if (lobbyRanks) {
        anyChanged = true;
        return { ...m, lobbyRanks };
      }
      return m;
    }

    const fillRounds = buildStatsCcFillRounds(m, ccMatch);
    if (!fillRounds.length) {
      if (lobbyRanks) {
        anyChanged = true;
        return { ...m, lobbyRanks };
      }
      return m;
    }

    anyChanged = true;
    const combinedRounds = [...m.rounds, ...fillRounds].sort((a, b) => a.roundNum - b.roundNum);
    const identities = new Map(m.identities);
    for (const fr of fillRounds) {
      for (const ip of fr.identity?.players || []) {
        if (ip.player && ip.name && !identities.has(ip.player)) identities.set(ip.player, ip.name);
      }
    }
    const filledNums = new Set(fillRounds.map((r) => r.roundNum));
    const remainingMissing = (m.missingRoundNums || []).filter((rn) => !filledNums.has(rn));

    let bestScore = m.finalScore;
    let bestSum = (bestScore?.team0 || 0) + (bestScore?.team1 || 0);
    for (const fr of fillRounds) {
      const sa = fr.info?.score_after;
      if (sa && sa.team0 + sa.team1 > bestSum) {
        bestSum = sa.team0 + sa.team1;
        bestScore = sa;
      }
    }

    const enrichedMatch = {
      ...m,
      rounds: combinedRounds,
      identities,
      finalScore: bestScore,
      missingRoundNums: remainingMissing,
      ccFillRoundCount: combinedRounds.filter((r) => r.isStatsCcFill).length,
      recRoundCount: combinedRounds.filter((r) => !r.isStatsCcFill).length,
    };
    const finalLobbyRanks = computeLobbyRanksFromCcMatch(ccMatch, enrichedMatch) || lobbyRanks;
    return finalLobbyRanks ? { ...enrichedMatch, lobbyRanks: finalLobbyRanks } : enrichedMatch;
  });

  if (!anyChanged) return baseDataset;
  return {
    matches: enrichedMatches,
    rounds: enrichedMatches.flatMap((m) => m.rounds),
    hasIdentity: baseDataset.hasIdentity,
  };
}

