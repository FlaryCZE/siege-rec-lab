// tests/test_worker.mjs — End-to-end verification of Cloudflare Worker API routes,
// KV cloud match persistence, SYNC_SECRET auth, Ubisoft Ranked 2.0 RP snapshot diffing,
// and frontend cloud.js backup/restore & merge helpers.

import assert from 'node:assert/strict';
import worker from '../worker/src/index.js';
import { createDemoDataset } from '../js/sample-data.js';
import { buildBackupPayload, parseBackupJSON, prepareMatchPayload } from '../js/cloud.js';
import { mergeTrackedProfiles, mergeRpStores } from '../js/storage.js';

function createMockKV() {
  const store = new Map();
  return {
    store,
    async get(key, type) {
      if (!store.has(key)) return null;
      const raw = store.get(key);
      return type === 'json' ? JSON.parse(raw) : raw;
    },
    async put(key, val) {
      store.set(key, String(val));
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

const kv = createMockKV();
const env = {
  SIEGE_KV: kv,
  SYNC_SECRET: 'test-secret-123',
  UBI_EMAIL: 'bot@example.com',
  UBI_PASSWORD: 'fake-password',
  ALLOWED_ORIGIN: '*',
};

async function callWorker(path, { method = 'GET', headers = {}, body = null } = {}) {
  const req = new Request(`https://worker.example.com${path}`, {
    method,
    headers: {
      ...(body !== null ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const resp = await worker.fetch(req, env);
  const data = resp.status === 204 ? null : await resp.json();
  return { status: resp.status, data, headers: resp.headers };
}

// 1. CORS preflight & Health check
const opt = await callWorker('/api/health', { method: 'OPTIONS' });
assert.equal(opt.status, 204);
assert.equal(opt.headers.get('Access-Control-Allow-Origin'), '*');

const health = await callWorker('/api/health');
assert.equal(health.status, 200);
assert.equal(health.data.ok, true);
assert.equal(health.data.hasStorage, true);
assert.equal(health.data.hasUbisoftAuth, true);
assert.equal(health.data.writeProtected, true);
assert.equal(health.data.matchCount, 0);
console.log('✓ Worker /api/health & CORS verified');

// 2. Write auth enforcement & Match PUT / GET / DELETE
const demo = createDemoDataset();
const m1 = demo.matches[0];
const m1Payload = prepareMatchPayload(m1);

const unauthPut = await callWorker(`/api/matches/${encodeURIComponent(m1.key)}`, {
  method: 'PUT',
  body: m1Payload,
});
assert.equal(unauthPut.status, 401, 'Expected 401 without X-Sync-Secret');

const okPut = await callWorker(`/api/matches/${encodeURIComponent(m1.key)}`, {
  method: 'PUT',
  headers: { 'X-Sync-Secret': 'test-secret-123' },
  body: m1Payload,
});
assert.equal(okPut.status, 200);
assert.equal(okPut.data.matchCount, 1);

const allMatches = await callWorker('/api/matches');
assert.equal(allMatches.status, 200);
assert.equal(allMatches.data.matchCount, 1);
assert.equal(allMatches.data.rounds.length, m1.rounds.length);

// 3. Meta sync (Tracked Profiles + RP store)
const metaPut = await callWorker('/api/meta', {
  method: 'PUT',
  headers: { 'X-Sync-Secret': 'test-secret-123' },
  body: {
    trackedProfiles: [
      { name: 'Flary.RJCT', aliases: [] },
      { name: 'UncleRemix', aliases: ['TotallyNotRemix'] },
    ],
    rpStore: { matchRp: { 'flary.rjct::match-01': 38 }, seasonStartRp: { 'flary.rjct::Y11S3': 3500 } },
  },
});
assert.equal(metaPut.status, 200);

const stateRes = await callWorker('/api/state');
assert.equal(stateRes.status, 200);
assert.equal(stateRes.data.matchesIndex.length, 1);
assert.equal(stateRes.data.trackedProfiles.length, 2);
assert.equal(stateRes.data.rpStore.matchRp['flary.rjct::match-01'], 38);
console.log('✓ Worker Cloud Match Storage, Meta Sync & X-Sync-Secret auth verified');

// 4. Mock Ubisoft Connect Ranked 2.0 API + Automatic RP Snapshot Delta tracking
let flaryRp = 3620;
let flaryWins = 24;
let authCalls = 0;
const origFetch = globalThis.fetch;

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes('/v3/profiles/sessions')) {
    authCalls++;
    const isAdv = init.headers?.['Ubi-AppId'] === 'e3d5ea9e-50bd-43b7-88bf-39794f4e3d40';
    return new Response(JSON.stringify({
      ticket: isAdv ? 'adv-ticket-xyz' : 'base-ticket-abc',
      sessionId: 'sess-123',
      expiration: new Date(Date.now() + 3600_000).toISOString(),
    }), { status: 200 });
  }
  if (u.includes('/v3/profiles?namesOnPlatform=')) {
    return new Response(JSON.stringify({
      profiles: [
        { profileId: 'pid-flary', nameOnPlatform: 'Flary.RJCT' },
        { profileId: 'pid-remix', nameOnPlatform: 'UncleRemix' },
        { profileId: 'pid-alt', nameOnPlatform: 'TotallyNotRemix' },
      ],
    }), { status: 200 });
  }
  if (u.includes('/skill/full_profiles')) {
    return new Response(JSON.stringify({
      platform_families_full_profiles: [{
        platform_family: 'pc',
        board_ids_full_profiles: [{
          board_id: 'ranked',
          full_profiles: [
            {
              profile: { id: 'pid-flary', season_id: 37, rank: 28, rank_points: flaryRp, max_rank: 30, max_rank_points: 3810, top_rank_position: 0 },
              season_statistics: { kills: 210, deaths: 165, match_outcomes: { wins: flaryWins, losses: 18, abandons: 0 } },
            },
            {
              profile: { id: 'pid-remix', season_id: 37, rank: 32, rank_points: 4120, max_rank: 34, max_rank_points: 4320, top_rank_position: 0 },
              season_statistics: { kills: 300, deaths: 240, match_outcomes: { wins: 35, losses: 25, abandons: 1 } },
            },
            {
              profile: { id: 'pid-alt', season_id: 37, rank: 25, rank_points: 3340, max_rank: 26, max_rank_points: 3450, top_rank_position: 0 },
              season_statistics: { kills: 95, deaths: 80, match_outcomes: { wins: 12, losses: 9, abandons: 0 } },
            },
          ],
        }],
      }],
    }), { status: 200 });
  }
  throw new Error(`Unexpected fetch URL: ${u}`);
};

try {
  // First live sync (records baseline snapshot)
  const r1 = await callWorker('/api/rank?names=Flary.RJCT,UncleRemix,TotallyNotRemix&platform=uplay');
  assert.equal(r1.status, 200);
  assert.equal(r1.data.ranks.length, 3);
  assert.equal(authCalls, 2, 'Expected base + advanced Ubisoft auth calls on cold cache');
  const flary1 = r1.data.ranks.find((x) => x.name === 'Flary.RJCT');
  assert.equal(flary1.rankPoints, 3620);
  assert.equal(flary1.lastDelta, null);

  // Simulate playing a match (+36 RP) and syncing again -> auth tickets should be cached!
  flaryRp = 3656;
  flaryWins = 25;
  const r2 = await callWorker('/api/rank?names=Flary.RJCT,UncleRemix,TotallyNotRemix&platform=uplay');
  assert.equal(r2.status, 200);
  assert.equal(authCalls, 2, 'Expected Ubisoft tickets to be reused from KV cache');
  const flary2 = r2.data.ranks.find((x) => x.name === 'Flary.RJCT');
  assert.equal(flary2.rankPoints, 3656);
  assert.equal(flary2.lastDelta, 36, 'Expected automatic +36 RP delta computed from KV snapshots');
  assert.equal(flary2.snapshots.length, 2);

  // Verify /api/state now returns cached liveRanks
  const stateAfterRank = await callWorker('/api/state');
  assert.equal(stateAfterRank.data.liveRanks['flary.rjct'].rankPoints, 3656);
  assert.equal(stateAfterRank.data.liveRanks['totallynotremix'].rankPoints, 3340);
  console.log('✓ Live Ubisoft Ranked 2.0 Proxy, KV ticket cache & automatic +36 RP snapshot diffing verified');
} finally {
  globalThis.fetch = origFetch;
}

// 5. Delete single match & clear all
const delOne = await callWorker(`/api/matches/${encodeURIComponent(m1.key)}`, {
  method: 'DELETE',
  headers: { 'X-Sync-Secret': 'test-secret-123' },
});
assert.equal(delOne.status, 200);
assert.equal(delOne.data.matchCount, 0);

// 6. Backup JSON round-trip & merge helpers
const backup = buildBackupPayload({
  rounds: demo.rounds,
  trackedProfiles: [{ name: 'UncleRemix', aliases: ['TotallyNotRemix'] }],
  rpStore: { matchRp: { 'uncleremix::match-01': 35 }, seasonStartRp: {} },
  liveRanks: { 'flary.rjct': { name: 'Flary.RJCT', rankPoints: 3656 } },
});
const parsed = parseBackupJSON(JSON.stringify(backup));
assert.equal(parsed.rounds.length, demo.rounds.length);
assert.ok(parsed.rounds[0].playerMap instanceof Map, 'Expected hydrated playerMap');
assert.ok(parsed.rounds[0].posByPlayer instanceof Map, 'Expected hydrated posByPlayer');
assert.equal(parsed.liveRanks['flary.rjct'].rankPoints, 3656);

const mergedProfs = mergeTrackedProfiles(
  [{ name: 'UncleRemix', aliases: ['TotallyNotRemix'] }],
  [{ name: 'UncleRemix', aliases: ['RemixAlt2'] }, { name: 'Flary.RJCT', aliases: [] }],
);
assert.equal(mergedProfs.length, 2);
assert.deepEqual(mergedProfs.find((p) => p.name === 'UncleRemix').aliases, ['RemixAlt2', 'TotallyNotRemix']);

const mergedRp = mergeRpStores(
  { matchRp: { 'a::1': 20 }, seasonStartRp: { 'a::Y11S3': 3500 } },
  { matchRp: { 'a::1': 10, 'a::2': 30 }, seasonStartRp: { 'a::Y11S1': 3000 } },
);
assert.equal(mergedRp.matchRp['a::1'], 20);
assert.equal(mergedRp.matchRp['a::2'], 30);
console.log('✓ Backup JSON round-trip, hydration & profile/RP merge helpers verified');
