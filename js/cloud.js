// cloud.js — Cloudflare Worker Cloud Sync API client, Live Ubisoft Ranked 2.0 Rank fetcher,
// and 1-click JSON Backup / Restore for Siege Rec Lab.

import { allProfileHandles, dehydrateRound, hydrateRound } from './storage.js?v=10';

export function normalizeApiUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

export async function loadSiteConfig() {
  try {
    const resp = await fetch('./config.json?v=10', { cache: 'no-store' });
    if (!resp.ok) return { apiUrl: '' };
    const data = await resp.json();
    return {
      apiUrl: normalizeApiUrl(data?.apiUrl || ''),
    };
  } catch {
    return { apiUrl: '' };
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
  let plainRounds = (match.rounds || []).map((r) => dehydrateRound(r));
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

// ---- 1-Click Full Backup / Restore (.json) ----
export function buildBackupPayload({ rounds, trackedProfiles, rpStore, liveRanks }) {
  return {
    schema: 'siege-rec-lab-backup-v1',
    exportedAt: new Date().toISOString(),
    trackedProfiles: trackedProfiles || [],
    rpStore: rpStore || { matchRp: {}, seasonStartRp: {} },
    liveRanks: liveRanks || {},
    rounds: (rounds || []).map((r) => dehydrateRound(r)),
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
    rounds: parsed.rounds.map((r) => hydrateRound(r)),
    trackedProfiles: Array.isArray(parsed.trackedProfiles) ? parsed.trackedProfiles : null,
    rpStore: parsed.rpStore && typeof parsed.rpStore === 'object' ? parsed.rpStore : null,
    liveRanks: parsed.liveRanks && typeof parsed.liveRanks === 'object' ? parsed.liveRanks : null,
  };
}

// ---- Auto-match imported .rec replays against stats.cc recent Ranked matches to auto-fill ±RP ----
function normMapName(s) {
  return String(s || '').toLowerCase().replace(/y\d+$/i, '').replace(/[^a-z0-9]/g, '');
}

function scoresCompatible(recScore, ccScores) {
  if (!recScore || !Array.isArray(ccScores) || ccScores.length < 2) return true;
  const a = [Number(recScore.team0 || 0), Number(recScore.team1 || 0)].sort((x, y) => x - y);
  const b = [Number(ccScores[0] || 0), Number(ccScores[1] || 0)].sort((x, y) => x - y);
  return Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1;
}

export function autoMatchStatsCcRp({ dataset, trackedProfiles, liveRanks, rpStore }) {
  const matches = dataset?.matches || [];
  const matchMetaMap = {}; // matchKey -> { queue: 'solo'|'flex'|null, byProfile: { [profLower]: meta } }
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

    for (const recMatch of matches) {
      if (recMatch.identities && recMatch.identities.size > 0) {
        let inMatch = false;
        for (const nm of recMatch.identities.values()) {
          if (nm && handleSet.has(String(nm).toLowerCase())) {
            inMatch = true;
            break;
          }
        }
        if (!inMatch) continue;
      }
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
        // Allow up to 15 hours to accommodate local PC clock timezone vs UTC timestamps
        if (diff <= 15 * 3600_000 && diff < bestDiff) {
          best = cm;
          bestDiff = diff;
        }
      }

      if (best) {
        usedCcIds.add(best.id);
        const queue = best.queue || (best.playlist === 'ranked-solo' ? 'solo' : 'flex');
        const hasDelta = best.rpDelta !== null && best.rpDelta !== undefined && Number.isFinite(Number(best.rpDelta));
        const rawDelta = hasDelta ? Math.round(Number(best.rpDelta)) : null;
        const isPlacement = Boolean(best.isPlacement) || (rawDelta !== null && Math.abs(rawDelta) >= 500);
        const usableDelta = (!isPlacement && best.sessionMatches <= 1 && rawDelta !== null && (rawDelta !== 0 || (best.rpAfter || 0) > 0))
          ? rawDelta
          : null;

        if (!matchMetaMap[recMatch.key]) {
          matchMetaMap[recMatch.key] = { queue, byProfile: {} };
        }
        if (!matchMetaMap[recMatch.key].queue) matchMetaMap[recMatch.key].queue = queue;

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
        };
        if (best.id) ccToRecKey[best.id] = recMatch.key;

        if (usableDelta !== null) {
          nextStore.matchRp[`${profKey}::${recMatch.key}`] = usableDelta;
        }
        matchedCount++;
      }
    }
  }

  return { matchedCount, rpStore: nextStore, matchMetaMap, ccToRecKey };
}

