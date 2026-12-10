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

// 7. Verify stats.cc v2 API provider (config cache, Y11S4 newest season priority, POST /batch, POST /update & /sessions RP deltas)
const statsCcKv = createMockKV();
const statsCcEnv = {
  SIEGE_KV: statsCcKv,
  SYNC_SECRET: 'test-secret-123',
  STATSCC_API_KEY: 'scc_test_key_123',
  ALLOWED_ORIGIN: '*',
};

let configCalls = 0;
let batchCalls = 0;
let updateCalls = 0;
const mockFlaryProfile = {
  id: 'uuid-flary',
  user_id: 'uuid-flary',
  username: 'Flary.RJCT',
  platform: 'pc',
  level: 339,
  fetched_at: '2026-12-01T00:00:00Z',
  leaderboard_position: null,
  ranked_season_records: {
    'y11s4-op': { season: 'y11s4-op', rank: 'v7-platinum-i', max_rank: 'v7-platinum-i', rank_points: 3450, max_rank_points: 3450, rank_position: null },
    'split-fire': { season: 'split-fire', rank: 'v7-platinum-i', max_rank: 'v7-platinum-i', rank_points: 3450, max_rank_points: 3450, rank_position: null },
  },
  ranked_solo_season_records: {
    'y11s4-op': { season: 'y11s4-op', rank: 'v7-emerald-iii', max_rank: 'v7-diamond-v', rank_points: 3755, max_rank_points: 4042, rank_position: null },
  },
  season_mode_records: {
    'y11s4-op': {
      'ranked-solo': { wins: 25, losses: 14, abandons: 0, kills: 230, deaths: 160 },
      'ranked': { wins: 6, losses: 5, abandons: 0, kills: 60, deaths: 50 },
      'unranked-bomb': { wins: 5, losses: 5, abandons: 0, kills: 40, deaths: 40 },
    },
    'split-fire': {
      'ranked-bomb': { wins: 4, losses: 1, abandons: 0, kills: 24, deaths: 9 },
    },
  },
};

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  assert.equal(init.headers?.['x-api-key'], 'scc_test_key_123', 'Expected x-api-key header for stats.cc');
  if (u.endsWith('/v2/config')) {
    configCalls++;
    return new Response(JSON.stringify({
      constants: { current_season: 'y11s4-op' },
      seasons: {
        'y11s4-op': { year: 11, season: 4, display: 'Operation Y11S4', started_at: '2026-12-01T00:00:00Z', ended_at: null },
        'split-fire': { year: 11, season: 3, display: 'Split Fire', started_at: '2026-09-01T00:00:00Z', ended_at: '2026-12-01T00:00:00Z' },
      },
      ranks: {
        'v7-emerald-iii': { display: 'Emerald III', tier: 'emerald', min_points: 3700 },
        'v7-diamond-v': { display: 'Diamond V', tier: 'diamond', min_points: 4000 },
        'v7-platinum-i': { display: 'Platinum I', tier: 'platinum', min_points: 3400 },
      },
    }), { status: 200 });
  }
  if (u.includes('/v2/profiles/pc/Flary.RJCT')) {
    return new Response(JSON.stringify(mockFlaryProfile), { status: 200 });
  }
  if (u.endsWith('/v2/profiles/batch')) {
    batchCalls++;
    return new Response(JSON.stringify([mockFlaryProfile]), { status: 200 });
  }
  if (u.includes('/v2/profiles/uuid-flary/update')) {
    updateCalls++;
    return new Response(null, { status: 204 });
  }
  if (u.includes('/v2/profiles/uuid-flary/matches')) {
    return new Response(JSON.stringify([
      {
        id: 'ubi-match-1',
        map: 'consulate',
        playlist: 'ranked-solo',
        started_at: '2026-12-07T22:13:00Z',
        ended_at: '2026-12-07T22:48:00Z',
        scores: [5, 4],
        player_summary: { outcome: 'win', kills: 9, deaths: 5 },
        ranked_solo_session: { created_at: '2026-12-07T22:48:00Z', rank: 'v7-emerald-iii', rank_points: 3755, rank_points_delta: 41, wins: 1, losses: 0, abandons: 0 },
      },
      {
        id: 'ubi-match-2',
        map: 'oregon',
        playlist: 'ranked',
        started_at: '2026-12-07T21:10:00Z',
        ended_at: '2026-12-07T21:40:00Z',
        scores: [2, 4],
        player_summary: { outcome: 'loss', kills: 4, deaths: 5 },
        ranked_session: { created_at: '2026-12-07T21:40:00Z', rank: 'v7-platinum-i', rank_points: 3450, rank_points_delta: -22, wins: 0, losses: 1, abandons: 0 },
      },
      {
        id: 'ubi-match-placement',
        map: 'outback',
        playlist: 'ranked-solo',
        started_at: '2026-12-07T20:00:00Z',
        ended_at: '2026-12-07T20:30:00Z',
        scores: [4, 2],
        player_summary: { outcome: 'win', kills: 7, deaths: 3 },
        ranked_solo_session: { created_at: '2026-12-07T20:30:00Z', rank: 'v7-platinum-i', rank_points: 3300, rank_points_delta: 3300, wins: 1, losses: 0, abandons: 0 },
      },
    ]), { status: 200 });
  }
  if (u.includes('/v2/profiles/uuid-flary/sessions')) {
    return new Response(JSON.stringify([]), { status: 200 });
  }
  throw new Error(`Unexpected stats.cc fetch: ${u}`);
};

try {
  const hReq = new Request('https://worker.example.com/api/health');
  const hData = await (await worker.fetch(hReq, statsCcEnv)).json();
  assert.equal(hData.rankProvider, 'stats.cc');
  assert.equal(hData.hasRankApi, true);

  const rReq = new Request('https://worker.example.com/api/rank?names=Flary.RJCT&platform=uplay&refresh=1');
  const rData = await (await worker.fetch(rReq, statsCcEnv)).json();
  assert.equal(rData.ok, true);
  assert.equal(rData.provider, 'stats.cc');
  assert.equal(rData.ranks.length, 1);
  const f = rData.ranks[0];
  assert.equal(f.source, 'stats.cc');
  assert.equal(f.seasonId, 'Y11S4', 'Expected Y11S4 to win over Y11S3');
  assert.equal(f.rankPoints, 3755, 'Expected higher Solo/Duo RP to be primary headline rank');
  assert.equal(f.rankLabel, 'Emerald III');
  assert.equal(f.maxRankPoints, 4042, 'Expected peak RP across Solo/Duo and Flex');
  assert.equal(f.maxRankLabel, 'Diamond V');
  assert.equal(f.queues.solo.rankLabel, 'Emerald III');
  assert.equal(f.queues.solo.rankPoints, 3755);
  assert.equal(f.queues.solo.wins, 25);
  assert.equal(f.queues.flex.rankLabel, 'Platinum I');
  assert.equal(f.queues.flex.rankPoints, 3450);
  assert.equal(f.queues.flex.wins, 6);
  assert.equal(f.wins, 31);
  assert.equal(f.losses, 19);
  assert.equal(f.lastDelta, 41, 'Expected +41 RP delta (ignoring placement jump)');
  assert.equal(f.recentMatches.length, 3, 'Expected 3 recent Ranked matches (Solo/Duo + Flex + Placement)');
  assert.equal(f.recentMatches[0].queue, 'solo');
  assert.equal(f.recentMatches[1].queue, 'flex');
  assert.equal(f.recentMatches[2].isPlacement, true, 'Expected placement jump >= 500 to be flagged');
  assert.equal(f.updateQueued, true);
  assert.equal(f.seasonRanks.length, 2, 'Expected both Y11S4 and Y11S3 in seasonRanks');
  assert.equal(configCalls, 1);
  assert.equal(updateCalls, 1);

  // Verify autoMatchStatsCcRp matches Solo/Duo, Flex, and Placement replays cleanly while rejecting manual overrides & foreign matches
  const { autoMatchStatsCcRp } = await import('../js/cloud.js');
  const autoRes = autoMatchStatsCcRp({
    dataset: {
      matches: [
        {
          key: 'Match-2026-12-07_23-13-20-30896',
          map: 'ConsulateY10',
          timestamp: Date.parse('2026-12-07T23:13:20Z'),
          finalScore: { team0: 4, team1: 5 },
          identities: new Map([['P1', 'Flary.RJCT']]),
        },
        {
          key: 'Match-2026-12-07_22-10-00-11111',
          map: 'Oregon',
          timestamp: Date.parse('2026-12-07T22:10:00Z'),
          finalScore: { team0: 2, team1: 4 },
          identities: new Map([['P1', 'Flary.RJCT']]),
        },
        {
          key: 'Match-2026-12-07_21-00-00-22222',
          map: 'Outback',
          timestamp: Date.parse('2026-12-07T21:00:00Z'),
          finalScore: { team0: 4, team1: 2 },
          identities: new Map([['P1', 'Flary.RJCT']]),
        },
        {
          key: 'Match-OtherPlayer-Oregon',
          map: 'Oregon',
          timestamp: Date.parse('2026-12-07T22:10:00Z'),
          finalScore: { team0: 2, team1: 4 },
          identities: new Map([['P1', 'SomeoneElse']]),
        },
      ],
    },
    trackedProfiles: [{ name: 'Flary.RJCT', aliases: [] }],
    liveRanks: { 'flary.rjct': f },
    rpStore: { matchRp: { 'flary.rjct::stale-manual-entry': 999 }, seasonStartRp: {} },
  });
  assert.equal(autoRes.matchedCount, 3, 'Expected 3 matches linked (skipping foreign match)');
  assert.equal(autoRes.rpStore.matchRp['flary.rjct::stale-manual-entry'], undefined, 'Stale manual RP must be cleared');
  assert.equal(autoRes.rpStore.matchRp['flary.rjct::Match-2026-12-07_23-13-20-30896'], 41);
  assert.equal(autoRes.rpStore.matchRp['flary.rjct::Match-2026-12-07_22-10-00-11111'], -22);
  assert.equal(autoRes.rpStore.matchRp['flary.rjct::Match-2026-12-07_21-00-00-22222'], undefined, 'Placement jump must not pollute numeric rpStore');
  assert.equal(autoRes.matchMetaMap['Match-2026-12-07_23-13-20-30896'].queue, 'solo');
  assert.equal(autoRes.matchMetaMap['Match-2026-12-07_22-10-00-11111'].queue, 'flex');
  assert.equal(autoRes.matchMetaMap['Match-2026-12-07_21-00-00-22222'].byProfile['flary.rjct'].isPlacement, true);
  assert.equal(autoRes.matchMetaMap['Match-OtherPlayer-Oregon'], undefined);
  assert.equal(autoRes.ccToRecKey['ubi-match-1'], 'Match-2026-12-07_23-13-20-30896');
  assert.equal(autoRes.ccToRecKey['ubi-match-2'], 'Match-2026-12-07_22-10-00-11111');

  // Second call reuses KV cached config AND KV cached profile UUID via single POST /v2/profiles/batch!
  await worker.fetch(new Request('https://worker.example.com/api/rank?names=Flary.RJCT&platform=uplay'), statsCcEnv);
  assert.equal(configCalls, 1, 'Expected stats.cc config cached in KV');
  assert.equal(batchCalls, 1, 'Expected second lookup to use 1-call POST /v2/profiles/batch');
  console.log('✓ stats.cc v2 Solo/Duo + Flex queues, placement guard, read-only RP linking & batch cache verified');
} finally {
  globalThis.fetch = origFetch;
}
