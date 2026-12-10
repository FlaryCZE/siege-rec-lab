// cloud.js — Cloudflare Worker Cloud Sync API client, Live Ubisoft Ranked 2.0 Rank fetcher,
// and 1-click JSON Backup / Restore for Siege Rec Lab.

import { dehydrateRound, hydrateRound } from './storage.js?v=5';

export function normalizeApiUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

export async function loadSiteConfig() {
  try {
    const resp = await fetch('./config.json?v=5', { cache: 'no-store' });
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
    throw new Error(json?.error || `HTTP ${resp.status}`);
  }
  return json;
}

export async function testConnection(apiUrl) {
  return apiFetch(apiUrl, '/api/health');
}

export async function pullFromCloud(apiUrl) {
  const [stateRes, matchesRes] = await Promise.all([
    apiFetch(apiUrl, '/api/state'),
    apiFetch(apiUrl, '/api/matches'),
  ]);
  const rawRounds = Array.isArray(matchesRes.rounds) ? matchesRes.rounds : [];
  const rounds = rawRounds.map((r) => hydrateRound(r));
  return {
    ok: true,
    matchCount: matchesRes.matchCount ?? 0,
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

export async function syncLiveRanks(apiUrl, names, platform = 'uplay') {
  const clean = Array.from(new Set((names || []).map((s) => String(s || '').trim()).filter(Boolean)));
  if (!clean.length) return { ok: true, ranks: [] };
  const qs = `names=${encodeURIComponent(clean.join(','))}&platform=${encodeURIComponent(platform)}`;
  return apiFetch(apiUrl, `/api/rank?${qs}`);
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
