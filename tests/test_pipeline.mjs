// tests/test_pipeline.mjs — End-to-end verification of:
// 1) Go WASM recexport.wasm decoding a real binary .rec replay file
// 2) parser.js CSV/JSON normalization, date parsing, additive merging & deduplication
// 3) profiles.js Player Profile tracking (Flary.RJCT) across multiple matches
// 4) sample-data.js + analytics.js stats & spatial floor clustering

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import { parseCSV, normalizeRound, organizeDataset, mergeDatasets, removeMatchFromDataset, parseReplayDateTime } from '../js/parser.js';
import { createDemoDataset } from '../js/sample-data.js';
import {
  computeAnalytics,
  computeSiegeRating,
  computeStatsCcPlayerRating,
  formatRatingTooltip,
  computeMatchAwards,
  computeStatsCcMatchAwards,
  registerRatingPopover,
  getRatingPopoverEntry,
  renderRatingPill,
} from '../js/analytics.js';
import {
  computePlayerProfile,
  resolveProfileLabelsInDataset,
  computeRankedSessions,
  computeSquadChemistry,
  evaluateCheaterRadar,
  detectPlayerRole,
  computeVsLobbyRankBreakdown,
  computeScoutHistoryVsTarget,
} from '../js/profiles.js';
import { rpToRank, rankLabelToIconUrl } from '../js/storage.js';
import { MAP_BLUEPRINTS, getMapBlueprintSpec, getMapFloorBands, pickBlueprintFloor, detectBombSite } from '../js/map-blueprints.js';
import { OPERATOR_SLUGS, normalizeOperatorSlug, operatorIconUrl } from '../js/operators.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');

// 1. Verify demo dataset + analytics
const demo = createDemoDataset();
assert.equal(demo.matches.length, 2, 'Expected 2 demo matches');
assert.equal(demo.rounds.length, 12, 'Expected 12 total demo rounds');
const stats = computeAnalytics(demo.rounds);
assert.equal(stats.kpis.roundsCount, 12);
assert.ok(stats.kpis.totalKills > 40, `Expected >40 kills, got ${stats.kpis.totalKills}`);
assert.ok(stats.kpis.hsPct > 20 && stats.kpis.hsPct < 90, `Unexpected HS%: ${stats.kpis.hsPct}`);
assert.ok(stats.kpis.avgPlantSec > 20 && stats.kpis.avgPlantSec < 170, `Unexpected avgPlantSec: ${stats.kpis.avgPlantSec}`);
assert.equal(stats.scoreboard.length, 11, 'Expected 11 distinct canonical accounts (10 + TotallyNotRemix alt)');
assert.ok(stats.cameras.length >= 7, 'Expected >=7 map cameras');
assert.ok(stats.weapons.length >= 6, 'Expected >=6 weapons');
assert.ok(stats.floorBands.length >= 3, 'Expected multi-floor Z bands detected');
console.log(`✓ Demo dataset & analytics verified: ${stats.kpis.roundsCount} rounds, ${stats.kpis.totalKills} kills, ${stats.kpis.hsPct.toFixed(1)}% HS, avg plant ${stats.kpis.avgPlantSec.toFixed(1)}s, ${stats.floorBands.length - 1} floors`);

// 2. Verify Player Profile tracking for Flary.RJCT & multi-alias UncleRemix + TotallyNotRemix + Season Separation + Ranked 2.0 RP
const rpStore = {
  matchRp: { 'uncleremix::match-01': 38, 'uncleremix::match-02': 34 },
  seasonStartRp: { 'uncleremix::Y11S1': 3480, 'uncleremix::Y11S3': 3500 },
};
const flary = computePlayerProfile(demo, { name: 'Flary.RJCT', aliases: [] });
assert.equal(flary.found, true);
assert.equal(flary.matchesCount, 2);
assert.equal(flary.seasons.length, 2, 'Expected 2 seasons for Flary.RJCT');

const remixObj = { name: 'UncleRemix', aliases: ['TotallyNotRemix'] };
const remixAll = computePlayerProfile(demo, remixObj, { rpStore });
assert.equal(remixAll.found, true, 'Expected UncleRemix profile found');
assert.equal(remixAll.matchesCount, 2, 'Expected UncleRemix + TotallyNotRemix combined across both matches');
assert.equal(remixAll.overall.rounds, 12);
assert.ok(remixAll.handlesSeen.includes('UncleRemix') && remixAll.handlesSeen.includes('TotallyNotRemix'), 'Expected both main and alt handle seen');
assert.equal(remixAll.totalNetRp, 72);
assert.equal(remixAll.latestRank.label, 'Emerald V');

const remixS3 = computePlayerProfile(demo, remixObj, { seasonFilter: 'Y11S3', rpStore });
assert.equal(remixS3.matchesCount, 1, 'Expected season filter Y11S3 to isolate 1 match');
assert.equal(remixS3.matchHistory[0].playedAs, 'TotallyNotRemix');

const remixLabels = resolveProfileLabelsInDataset(demo, remixObj);
assert.equal(remixLabels.size, 2, 'Expected 2 canonical labels (main + alt) resolved for multi-alias heatmap filtering');
assert.equal(rpToRank(4520).label, 'Champion V');
assert.equal(rpToRank(4920).label, 'Champion I');
assert.equal(rpToRank(3518).label, 'Emerald V');
assert.equal(rpToRank(1050).label, 'Copper V');
console.log(`✓ Multi-alias Profiles, Season separation & Ranked 2.0 RP verified: UncleRemix+TotallyNotRemix (${remixAll.matchesCount}M, ${remixAll.seasons.length} seasons, +${remixAll.totalNetRp} RP, ${remixAll.latestRank.label})`);

// 3. Verify additive mergeDatasets + deduplication + removeMatchFromDataset + date parsing
const dt1 = parseReplayDateTime('2026-12-08-20-15-33', '');
const dt2 = parseReplayDateTime('', 'Match-2026-12-09_18-45-00-1234');
assert.ok(dt1.timestamp > 0 && dt2.timestamp > dt1.timestamp, 'Expected chronological date parsing');

const m1Only = organizeDataset(demo.matches[0].rounds);
const m2Only = organizeDataset(demo.matches[1].rounds);
const merged1 = mergeDatasets(m1Only, m2Only);
assert.equal(merged1.dataset.matches.length, 2);
assert.equal(merged1.addedRounds, m2Only.rounds.length);
assert.equal(merged1.skippedDupes, 0);
const mergedDupe = mergeDatasets(merged1.dataset, m2Only);
assert.equal(mergedDupe.addedRounds, 0);
assert.equal(mergedDupe.skippedDupes, m2Only.rounds.length);
const afterDel = removeMatchFromDataset(merged1.dataset, merged1.dataset.matches[0].key);
assert.equal(afterDel.matches.length, 1);
console.log('✓ Multi-match merge, deduplication, deletion & date parsing verified');

// 4. Verify CSV round-trip parsing
const sampleCsv = 't,type,player,target,weapon,weapon_id,headshot,confidence\n55.2,kill,P1,P6,"R4-C",,true,confirmed\n55.24,death,P6,,,,,confirmed\n';
const parsedCsv = parseCSV(sampleCsv);
assert.equal(parsedCsv.length, 3);
assert.equal(parsedCsv[1][4], 'R4-C');
console.log('✓ CSV parser verified');

// 4b. Verify disconnected match stitching by Ubisoft matchId UUID + profile_id reconnect unification
{
  const toRows = (cols, list) => [cols, ...list.map((o) => cols.map((c) => (o[c] === undefined ? '' : String(o[c]))))];
  const pCols = ['player', 'team', 'side', 'operator'];
  const eCols = ['t', 'type', 'player', 'target', 'weapon', 'headshot'];
  const sharedUuid = '3c4b3c00-f754-4288-96de-89d32d8766b5';
  const r1 = normalizeRound({
    matchKey: 'Match-2026-12-10_19-40-51-19808',
    roundKey: 'round-01',
    roundInfo: {
      map: 'Oregon', season: 'Y11S4', round: 1, winner_team: 1,
      score_before: { team0: 0, team1: 0 }, score_after: { team0: 0, team1: 1 },
    },
    identity: {
      match_id: sharedUuid,
      datetime: '2026-12-10-19-40-51',
      recorded_by: { player: 'P4', name: 'Flary.RJCT', profile_id: 'uuid-flary', account_id: '6169228978996833334' },
      players: [
        { player: 'P4', name: 'Flary.RJCT', profile_id: 'uuid-flary', account_id: '6169228978996833334' },
        { player: 'P1', name: 'UncleRemix', profile_id: 'uuid-remix', account_id: '1111' },
        { player: 'P6', name: 'EnemyOne', profile_id: 'uuid-e1', account_id: '2222' },
      ],
    },
    tables: {
      players: toRows(pCols, [
        { player: 'P4', team: 1, side: 'defense', operator: 'MUTE' },
        { player: 'P1', team: 1, side: 'defense', operator: 'AZAMI' },
        { player: 'P6', team: 0, side: 'attack', operator: 'ASH' },
      ]),
      events: toRows(eCols, [{ t: 40, type: 'kill', player: 'P4', target: 'P6', weapon: 'MP5K', headshot: 'true' }]),
    },
  });
  const r4 = normalizeRound({
    matchKey: 'Match-2026-12-10_19-51-27-23940',
    roundKey: 'round-04',
    roundInfo: {
      map: 'Oregon', season: 'Y11S4', round: 4, winner_team: 1,
      score_before: { team0: 2, team1: 1 }, score_after: { team0: 2, team1: 2 },
    },
    identity: {
      match_id: sharedUuid,
      datetime: '2026-12-10-19-51-27',
      recorded_by: { player: 'P5', name: 'Flary.RJCT', profile_id: 'uuid-flary', account_id: '6481009290885603331' },
      players: [
        { player: 'P5', name: 'Flary.RJCT', profile_id: 'uuid-flary', account_id: '6481009290885603331' },
        { player: 'P2', name: 'UncleRemix', profile_id: 'uuid-remix', account_id: '1111' },
        { player: 'P7', name: 'EnemyOne', profile_id: 'uuid-e1', account_id: '2222' },
      ],
    },
    tables: {
      players: toRows(pCols, [
        { player: 'P5', team: 1, side: 'attack', operator: 'BUCK' },
        { player: 'P2', team: 1, side: 'attack', operator: 'ACE' },
        { player: 'P7', team: 0, side: 'defense', operator: 'SMOKE' },
      ]),
      events: toRows(eCols, [{ t: 50, type: 'kill', player: 'P5', target: 'P7', weapon: 'C8-SFW', headshot: 'false' }]),
    },
  });

  const stitched = organizeDataset([r1, r4]);
  assert.equal(stitched.matches.length, 1, 'Split .rec folders sharing match_id UUID must stitch into 1 match');
  const sm = stitched.matches[0];
  assert.equal(sm.stitchedFromCount, 2);
  assert.equal(sm.sourceMatchKeys.length, 2);
  assert.deepEqual(sm.missingRoundNums, [2, 3], 'Expected missing R2 & R3 detected');
  assert.deepEqual(sm.finalScore, { team0: 2, team1: 2 });
  const flaryIds = Array.from(sm.identities.entries()).filter(([, name]) => name === 'Flary.RJCT');
  assert.equal(flaryIds.length, 1, 'Flary must unify into ONE canonical label even when account_id & P# change on reconnect');
  const stStats = computeAnalytics(sm.rounds);
  const flaryRow = stStats.scoreboard.find((p) => sm.identities.get(p.player) === 'Flary.RJCT');
  assert.equal(flaryRow.kills, 2);
  assert.equal(flaryRow.rounds, 2);
  console.log('✓ Disconnected .rec UUID stitching & profile_id reconnect unification verified');
}

// 4c. Verify exact Siege DBNO kill credit, bleedout credit, TK exclusion, and unattributed death handling
{
  const toRows = (cols, list) => [cols, ...list.map((o) => cols.map((c) => (o[c] === undefined ? '' : String(o[c]))))];
  const pCols = ['player', 'team', 'side', 'operator'];
  const eCols = ['t', 'type', 'player', 'target', 'weapon', 'headshot'];
  const accRound = normalizeRound({
    matchKey: 'Match-Accuracy-Test',
    roundKey: 'round-01',
    roundInfo: {
      map: 'Lair', season: 'Y11S4', round: 1, winner_team: 0,
      score_before: { team0: 0, team1: 0 }, score_after: { team0: 1, team1: 0 },
    },
    identity: {
      players: [
        { player: 'P1', name: 'Downer', profile_id: 'pid-downer' },
        { player: 'P2', name: 'Finisher', profile_id: 'pid-finisher' },
        { player: 'P3', name: 'AllyVictim', profile_id: 'pid-allyv' },
        { player: 'P6', name: 'EnemyFinished', profile_id: 'pid-e1' },
        { player: 'P7', name: 'EnemyBledOut', profile_id: 'pid-e2' },
        { player: 'P8', name: 'EnemySelfKill', profile_id: 'pid-e3' },
      ],
    },
    tables: {
      players: toRows(pCols, [
        { player: 'P1', team: 0, side: 'attack', operator: 'ASH' },
        { player: 'P2', team: 0, side: 'attack', operator: 'BUCK' },
        { player: 'P3', team: 0, side: 'attack', operator: 'ACE' },
        { player: 'P6', team: 1, side: 'defense', operator: 'MUTE' },
        { player: 'P7', team: 1, side: 'defense', operator: 'SMOKE' },
        { player: 'P8', team: 1, side: 'defense', operator: 'AZAMI' },
      ]),
      events: toRows(eCols, [
        // 1) Downer (P1) downs EnemyFinished (P6), Finisher (P2) finishes P6 -> P1 gets official kill!
        { t: 40, type: 'dbno', player: 'P1', target: 'P6', weapon: 'R4-C', headshot: 'false' },
        { t: 44, type: 'kill', player: 'P2', target: 'P6', weapon: 'C8-SFW', headshot: 'false' },
        { t: 44.1, type: 'death', player: 'P6' },
        // 2) Downer (P1) downs EnemyBledOut (P7), P7 bleeds out with only a death event -> P1 gets official kill!
        { t: 60, type: 'dbno', player: 'P1', target: 'P7', weapon: 'R4-C', headshot: 'false' },
        { t: 78, type: 'death', player: 'P7' },
        // 3) Finisher (P2) team-kills AllyVictim (P3) -> NOT counted in P2's kills, P3 gets 1 death
        { t: 85, type: 'kill', player: 'P2', target: 'P3', weapon: 'C8-SFW', headshot: 'true' },
        { t: 85.1, type: 'death', player: 'P3' },
        // 4) EnemySelfKill (P8) dies with no killer/dbno -> 1 death, 0 kills credited
        { t: 95, type: 'death', player: 'P8' },
      ]),
    },
  });
  const accDs = organizeDataset([accRound]);
  const accAn = computeAnalytics(accDs.rounds);
  const byName = (nm) => accAn.scoreboard.find((p) => accDs.matches[0].identities.get(p.player) === nm);
  assert.equal(byName('Downer').kills, 2, 'Downer must receive kills for teammate-finished DBNO and bleedout DBNO');
  assert.equal(byName('Finisher').kills, 0, 'Finisher must receive 0 kills (DBNO steal + team-kill excluded)');
  assert.equal(byName('AllyVictim').deaths, 1, 'Team-killed ally must have 1 death');
  assert.equal(byName('EnemyFinished').deaths, 1);
  assert.equal(byName('EnemyBledOut').deaths, 1);
  assert.equal(byName('EnemySelfKill').deaths, 1);

  const downerProf = computePlayerProfile(accDs, { name: 'Downer', aliases: [] });
  const finisherProf = computePlayerProfile(accDs, { name: 'Finisher', aliases: [] });
  assert.equal(downerProf.overall.kills, 2, 'Profile kills must match Siege DBNO credit rule');
  assert.equal(finisherProf.overall.kills, 0, 'Profile kills must exclude teammate DBNO finish and team kills');
  console.log('✓ Siege DBNO kill attribution, bleedout credit, TK exclusion & self-death accuracy verified');
}

// 4d. Verify all 42 Siege Ranked 3.0 (v7) WebP badges, 79 operator SVGs & all 17 Ranked map WebP blueprints exist on disk
{
  const rankLabels = ['Unranked', 'No Rank', 'Legend'];
  for (const tier of ['Copper', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Emerald', 'Diamond', 'Champion']) {
    for (const div of ['V', 'IV', 'III', 'II', 'I']) rankLabels.push(`${tier} ${div}`);
  }
  for (const lbl of rankLabels) {
    const rel = rankLabelToIconUrl(lbl).replace(/^\.\//, '');
    assert.ok(fs.existsSync(path.join(appRoot, rel)), `Missing Ranked 3.0 WebP for ${lbl}: ${rel}`);
  }
  assert.equal(rankLabelToIconUrl('Platinum II'), './assets/ranks/platinum-2.webp');
  assert.equal(rankLabelToIconUrl('v7-emerald-iii'), './assets/ranks/emerald-3.webp');
  assert.equal(rankLabelToIconUrl('Diamond\u00a0III'), './assets/ranks/diamond-3.webp');
  assert.equal(rankLabelToIconUrl('Champion V'), './assets/ranks/champion-5.webp');
  assert.equal(rankLabelToIconUrl('Champion'), './assets/ranks/champion-1.webp');
  assert.equal(rankLabelToIconUrl('Legend Division'), './assets/ranks/legend.webp');

  assert.equal(OPERATOR_SLUGS.size, 79, 'Expected all 79 Y11S4 operator slugs');
  for (const slug of OPERATOR_SLUGS) {
    const rel = operatorIconUrl(slug).replace(/^\.\//, '');
    assert.ok(fs.existsSync(path.join(appRoot, rel)), `Missing operator SVG for ${slug}: ${rel}`);
  }
  assert.equal(normalizeOperatorSlug('Jäger'), 'jager');
  assert.equal(normalizeOperatorSlug('NØKK'), 'nokk');
  assert.equal(normalizeOperatorSlug('CAPITÃO'), 'capitao');
  assert.equal(normalizeOperatorSlug('Tubarão'), 'tubarao');
  assert.equal(normalizeOperatorSlug('Skopós'), 'skopos');
  assert.equal(normalizeOperatorSlug('Solid Snake'), 'solid-snake');
  assert.equal(normalizeOperatorSlug('Noor'), 'noor');
  assert.equal(normalizeOperatorSlug('Denari'), 'denari');
  assert.equal(normalizeOperatorSlug('Rauora'), 'rauora');

  const mapSlugs = Object.keys(MAP_BLUEPRINTS);
  assert.equal(mapSlugs.length, 17, 'Expected all 17 Ranked maps in MAP_BLUEPRINTS');
  let webpCount = 0;
  for (const slug of mapSlugs) {
    const spec = MAP_BLUEPRINTS[slug];
    for (const fl of spec.floors) {
      const p = path.join(appRoot, 'assets', 'maps', slug, fl.file);
      assert.ok(fs.existsSync(p), `Missing blueprint WebP: ${p}`);
      webpCount++;
    }
  }
  const lairSpec = getMapBlueprintSpec('LairY10');
  assert.equal(lairSpec.slug, 'lair');
  assert.equal(lairSpec.calibrated, true);
  const lairBands = getMapFloorBands('LairY10', []);
  assert.equal(lairBands.length, 5, 'Expected All + B, 1F, 2F, Roof for Lair');
  assert.equal(pickBlueprintFloor(lairSpec, lairBands, 'all', [35.0, 35.1, 31.0]).id, '2f');
  assert.equal(getMapBlueprintSpec('NighthavenLabsY10').slug, 'nighthavenlabs');
  assert.equal(getMapBlueprintSpec('Kafe Dostoyevsky').slug, 'kafe');

  // Bomb site auto-detection on Oregon 2F & Basement
  const mockOregon2F = {
    info: { map: 'Oregon' },
    players: [{ player: 'P1', side: 'defense' }],
    events: [],
    positions: Array.from({ length: 10 }, (_, i) => ({ player: 'P1', t: i, x: -8.4, y: -35.8, z: 3.9 })),
  };
  const mockOregonB = {
    info: { map: 'Oregon' },
    players: [{ player: 'P1', side: 'defense' }],
    events: [],
    positions: Array.from({ length: 10 }, (_, i) => ({ player: 'P1', t: i, x: -3.1, y: -29.2, z: -2.6 })),
  };
  assert.equal(detectBombSite(mockOregon2F)?.name, 'Kids / Dorms');
  assert.equal(detectBombSite(mockOregonB)?.name, 'Laundry / Supply');
  assert.ok(Array.isArray(stats.bombSites), 'Expected bombSites array on computeAnalytics');

  // Ranked Sessions & Streak tracker
  const baseT = Date.parse('2026-12-10T18:00:00Z');
  const mockGames = [
    { id: 'g1', queue: 'solo', outcome: 'win', rpDelta: 30, rpAfter: 3230, kills: 7, deaths: 4, startedAt: new Date(baseT).toISOString() },
    { id: 'g2', queue: 'solo', outcome: 'win', rpDelta: 28, rpAfter: 3258, kills: 9, deaths: 3, startedAt: new Date(baseT + 45 * 60_000).toISOString() },
    { id: 'g3', queue: 'flex', outcome: 'loss', rpDelta: -22, rpAfter: 3236, kills: 4, deaths: 6, startedAt: new Date(baseT + 5 * 3600_000).toISOString() },
    { id: 'g4', queue: 'flex', outcome: 'win', rpDelta: 25, rpAfter: 3261, kills: 8, deaths: 5, startedAt: new Date(baseT + 5.6 * 3600_000).toISOString() },
  ];
  const sess = computeRankedSessions(mockGames);
  assert.equal(sess.sessions.length, 2, 'Expected 2 sessions split by >3h gap');
  assert.equal(sess.streak.type, 'W');
  assert.equal(sess.streak.count, 1);
  assert.equal(sess.bestWinStreak, 2);
  assert.equal(sess.sessions[1].netRp, 58);

  // Squad Chemistry & Cheater Radar
  const mockCcDetails = {
    'cc-m1': {
      id: 'cc-m1', map: 'Oregon', queue: 'flex', startedAt: new Date(baseT).toISOString(),
      players: [
        { profileId: '11111111-1111-1111-1111-111111111111', username: 'Flary.RJCT', team: 0, outcome: 'loss', kills: 8, deaths: 5, partyIndex: 1, rpDelta: -24 },
        { profileId: '22222222-2222-2222-2222-222222222222', username: 'UncleRemix', team: 0, outcome: 'loss', kills: 6, deaths: 6, partyIndex: 1 },
        { profileId: '33333333-3333-3333-3333-333333333333', username: 'SuspectEnemy', team: 1, outcome: 'win', kills: 15, deaths: 2, isCheatingBanned: true },
      ],
    },
  };
  const chem = computeSquadChemistry({ matches: [] }, { name: 'Flary.RJCT', aliases: [] }, mockCcDetails, mockGames);
  assert.equal(chem.splits.duo.matches, 1, 'Expected 2-player partyIndex counted as Duo');
  assert.equal(chem.frequentTeammates[0].username, 'UncleRemix');
  const radar = evaluateCheaterRadar({ matches: [] }, { name: 'Flary.RJCT', aliases: [] }, mockGames, mockCcDetails, {});
  assert.equal(radar.totalBannedPlayers, 1);
  assert.equal(radar.refundExpectedMatches, 1);
  assert.equal(radar.estimatedRpRefund, 24);

  // Hash Sublink Router tests (including Compare & Map Bans #4/#5)
  const { parseHashRoute, buildHashFromState, buildPageTitle, profileSubtabHref, compareSubtabHref } = await import('../js/router.js');
  const rDefault = parseHashRoute('');
  assert.equal(rDefault.tab, 'home');
  assert.equal(rDefault.isEmptyHash, true);

  const rProf = parseHashRoute('#/profiles/Flary.RJCT/ranked?season=Y11S4');
  assert.equal(rProf.tab, 'profiles');
  assert.equal(rProf.profile, 'Flary.RJCT');
  assert.equal(rProf.profileSubTab, 'ranked');
  assert.equal(rProf.season, 'Y11S4');

  const rAlias = parseHashRoute('#/radar');
  assert.equal(rAlias.tab, 'profiles');
  assert.equal(rAlias.profileSubTab, 'squad');

  const rCmp = parseHashRoute('#/compare/bans?season=Y11S4');
  assert.equal(rCmp.tab, 'compare');
  assert.equal(rCmp.compareSubTab, 'bans');
  const rBanAlias = parseHashRoute('#/veto');
  assert.equal(rBanAlias.tab, 'compare');
  assert.equal(rBanAlias.compareSubTab, 'bans');
  assert.equal(compareSubtabHref('h2h'), '#/compare');
  assert.equal(compareSubtabHref('bans'), '#/compare/bans');

  const rReplay = parseHashRoute('#/replay?match=Match-2026&round=Match-2026-R05&side=attack&t=82.5');
  assert.equal(rReplay.tab, 'replay');
  assert.equal(rReplay.match, 'Match-2026');
  assert.equal(rReplay.round, 'Match-2026-R05');
  assert.equal(rReplay.side, 'attack');
  assert.equal(rReplay.replayTime, 82.5);

  const rModal = parseHashRoute('#/matchlog?sb=3c4b3c00-f754-4288-96de-89d32d8766b5');
  assert.equal(rModal.tab, 'matchlog');
  assert.equal(rModal.scoreboardId, '3c4b3c00-f754-4288-96de-89d32d8766b5');

  const built = buildHashFromState(
    { activeTab: 'profiles', activeProfile: 'Flary.RJCT', profileSubTab: 'squad', seasonFilter: 'Y11S4' },
    { type: 'scoreboard', matchId: 'uuid-123' },
  );
  assert.equal(built, '#/profiles/Flary.RJCT/squad?season=Y11S4&sb=uuid-123');
  assert.equal(profileSubtabHref('Flary.RJCT', 'overview'), '#/profiles/Flary.RJCT');
  assert.equal(profileSubtabHref('Flary.RJCT', 'ranked'), '#/profiles/Flary.RJCT/ranked');
  assert.ok(buildPageTitle({ activeTab: 'profiles', activeProfile: 'Flary.RJCT', profileSubTab: 'squad' }).includes('Squad & Radar'));

  // Throw & Clutch Audit (#1) + Opening Death Tag (#6)
  const swingRound = normalizeRound({
    matchKey: 'Match-Swing-Test',
    roundKey: 'round-01',
    roundInfo: {
      map: 'Oregon',
      season: 'Y11S4',
      winner_team: 1,
      phases: [{ name: 'prep', t: 0 }, { name: 'action', t: 45 }, { name: 'end', t: 160 }],
    },
    identity: {
      players: [
        { player: 'P1', username: 'Flary.RJCT', team: 0 },
        { player: 'P2', username: 'UncleRemix', team: 0 },
        { player: 'P3', username: 'Mate3', team: 0 },
        { player: 'P4', username: 'Mate4', team: 0 },
        { player: 'P5', username: 'Mate5', team: 0 },
        { player: 'P6', username: 'ClutchKing', team: 1 },
        { player: 'P7', username: 'Def2', team: 1 },
        { player: 'P8', username: 'Def3', team: 1 },
        { player: 'P9', username: 'Def4', team: 1 },
        { player: 'P10', username: 'Def5', team: 1 },
      ],
    },
    tables: {
      players: [
        ['player', 'team', 'side', 'operator'],
        ['P1', 0, 'attack', 'Ash'],
        ['P2', 0, 'attack', 'Thermite'],
        ['P3', 0, 'attack', 'Buck'],
        ['P4', 0, 'attack', 'Ace'],
        ['P5', 0, 'attack', 'Iana'],
        ['P6', 1, 'defense', 'Smoke'],
        ['P7', 1, 'defense', 'Mute'],
        ['P8', 1, 'defense', 'Jager'],
        ['P9', 1, 'defense', 'Bandit'],
        ['P10', 1, 'defense', 'Azami'],
      ],
      events: [
        ['t', 'type', 'player', 'target', 'weapon', 'headshot'],
        // Team 0 gets 4 kills -> 5v1 lead; P6 kills all 5 -> 5v1 throw + 1v5 clutch!
        [55, 'kill', 'P1', 'P7', 'R4-C', 'true'],
        [60, 'kill', 'P2', 'P8', '556XI', 'false'],
        [65, 'kill', 'P3', 'P9', 'C8-SFW', 'false'],
        [70, 'kill', 'P4', 'P10', 'AK-12', 'true'],
        [90, 'kill', 'P6', 'P1', 'SMG-11', 'true'],
        [93, 'kill', 'P6', 'P2', 'SMG-11', 'true'],
        [98, 'kill', 'P6', 'P3', 'SMG-11', 'false'],
        [105, 'kill', 'P6', 'P4', 'SMG-11', 'true'],
        [112, 'kill', 'P6', 'P5', 'SMG-11', 'true'],
      ],
      positions: [
        ['t', 'player', 'x', 'y', 'z'],
        [55, 'P1', 1, 2, 0],
        [55, 'P7', 5, 2, 0],
      ],
    },
  });
  const swingAn = computeAnalytics([swingRound]);
  assert.ok(swingAn.roundSwings.some((s) => s.type === 'throw' && s.situation === '5v1'), 'Expected 5v1 throw detected');
  assert.ok(swingAn.roundSwings.some((s) => s.type === 'clutch' && s.situation === '1v5' && s.player === 'P6'), 'Expected 1v5 clutch detected');
  assert.equal(swingAn.deathPoints[0].isOpening, true, 'Expected first death tagged isOpening=true');

  // Trade & Entry Synergy (#6) + Map Ban Assistant (#4)
  const { computeTradeAndComboSynergy, computeMapBanPool } = await import('../js/profiles.js');
  const syn = computeTradeAndComboSynergy(demo, { name: 'Flary.RJCT', aliases: [] });
  assert.ok(syn.totalRounds > 0, 'Expected synergy rounds computed on demo');
  assert.ok(syn.topCombos.length > 0, 'Expected duo operator combos detected on demo');

  const banPool = computeMapBanPool(
    { matches: [] },
    [{ name: 'Flary.RJCT', aliases: [] }],
    {
      liveRanks: {
        'flary.rjct': {
          recentMatches: [
            { id: 'b1', map: 'oregon', outcome: 'win', kills: 9, deaths: 3, season: 'Y11S4' },
            { id: 'b2', map: 'oregon', outcome: 'win', kills: 8, deaths: 4, season: 'Y11S4' },
            { id: 'b3', map: 'oregon', outcome: 'win', kills: 7, deaths: 4, season: 'Y11S4' },
            { id: 'b4', map: 'lair', outcome: 'loss', kills: 3, deaths: 7, season: 'Y11S4' },
            { id: 'b5', map: 'lair', outcome: 'loss', kills: 4, deaths: 8, season: 'Y11S4' },
          ],
        },
      },
    },
  );
  assert.equal(banPool.comfortPicks[0].map, 'Oregon', 'Expected Oregon as top comfort pick');
  assert.equal(banPool.autoBans[0].map, 'Lair', 'Expected Lair as top auto-ban');

  console.log(`✓ Ranked 3.0 badges (42 WebPs), Operator SVGs (79 ops), 17 Maps (${webpCount} WebPs), Bomb Sites, Sessions, Squad Chemistry, Cheater Radar, Swings, Synergy, Map Bans & Hash Router verified`);
}

// 4e. Verify SiegeGG-style Rating 2.0 (9-factor full mode + stats.cc partial fallback + untraded opening / multikill / TK rules)
{
  const avg = computeSiegeRating({
    rounds: 9, kills: 6, deaths: 6, kostRounds: 6, survivedRounds: 3,
    untradedOpeningKills: 0, untradedOpeningDeaths: 0, k2: 2, k3: 0, k4: 0, k5: 0,
    clutchesWon: 0, tradedDeaths: 1, killsTraded: 1, plants: 1, disables: 0, teamKills: 0,
  });
  assert.ok(avg.rating >= 0.94 && avg.rating <= 1.06, `Expected average player near 1.00, got ${avg.rating}`);
  assert.equal(avg.tier.id, 'avg');
  assert.ok(formatRatingTooltip(avg).includes('Siege Rating'), 'Expected formatted rating tooltip');

  const support = computeSiegeRating({
    rounds: 9, kills: 5, deaths: 5, kostRounds: 7, survivedRounds: 4,
    untradedOpeningKills: 0, untradedOpeningDeaths: 0, k2: 1, k3: 0, k4: 0, k5: 0,
    clutchesWon: 0, tradedDeaths: 1, killsTraded: 0, plants: 2, disables: 0, teamKills: 0,
  });
  assert.ok(support.rating >= 1.08, `Strong support (5-5, 78% KOST, 2 plants) should beat 1.08, got ${support.rating}`);

  const mvp = computeSiegeRating({
    rounds: 9, kills: 12, deaths: 5, kostRounds: 8, survivedRounds: 4,
    untradedOpeningKills: 2, untradedOpeningDeaths: 0, k2: 2, k3: 1, k4: 0, k5: 0,
    clutchesWon: 1, tradedDeaths: 1, killsTraded: 0, plants: 0, disables: 0, teamKills: 0,
  });
  assert.ok(mvp.rating >= 1.40, `MVP carry should exceed 1.40, got ${mvp.rating}`);
  assert.equal(mvp.tier.id, 'elite');

  const rough = computeSiegeRating({
    rounds: 8, kills: 2, deaths: 7, kostRounds: 3, survivedRounds: 1,
    untradedOpeningKills: 0, untradedOpeningDeaths: 2, k2: 0, k3: 0, k4: 0, k5: 0,
    clutchesWon: 0, tradedDeaths: 0, killsTraded: 1, plants: 0, disables: 0, teamKills: 0,
  });
  assert.ok(rough.rating < 0.70 && rough.rating >= 0.05, `Rough game should score <0.70, got ${rough.rating}`);
  assert.equal(rough.tier.id, 'poor');

  const withTk = computeSiegeRating({
    rounds: 9, kills: 6, deaths: 6, kostRounds: 6, survivedRounds: 3,
    untradedOpeningKills: 0, untradedOpeningDeaths: 0, k2: 2, k3: 0, k4: 0, k5: 0,
    clutchesWon: 0, tradedDeaths: 1, killsTraded: 1, plants: 1, disables: 0, teamKills: 2,
  });
  assert.ok(withTk.rating < avg.rating - 0.08, `2 teamkills must meaningfully reduce rating (${withTk.rating} vs ${avg.rating})`);

  const emptyR = computeSiegeRating({ rounds: 0 });
  assert.equal(emptyR.rating, null);

  // Verify untraded vs traded opening kills + multikills + TK tracking directly in computeAnalytics
  const toRows = (cols, list) => [cols, ...list.map((o) => cols.map((c) => (o[c] === undefined ? '' : String(o[c]))))];
  const pCols = ['player', 'team', 'side', 'operator'];
  const eCols = ['t', 'type', 'player', 'target', 'weapon', 'headshot'];
  const tradedOpenRound = normalizeRound({
    matchKey: 'Match-Rating-Test',
    roundKey: 'round-01',
    roundInfo: { map: 'Oregon', season: 'Y11S4', round: 1, winner_team: 0, score_before: { team0: 0, team1: 0 }, score_after: { team0: 1, team1: 0 } },
    identity: {
      players: [
        { player: 'P1', name: 'EntryTraded', profile_id: 'pid-r1' },
        { player: 'P2', name: 'RefragAce', profile_id: 'pid-r2' },
        { player: 'P6', name: 'DefOne', profile_id: 'pid-r6' },
        { player: 'P7', name: 'DefTrader', profile_id: 'pid-r7' },
        { player: 'P8', name: 'DefThree', profile_id: 'pid-r8' },
      ],
    },
    tables: {
      players: toRows(pCols, [
        { player: 'P1', team: 0, side: 'attack', operator: 'ASH' },
        { player: 'P2', team: 0, side: 'attack', operator: 'BUCK' },
        { player: 'P6', team: 1, side: 'defense', operator: 'MUTE' },
        { player: 'P7', team: 1, side: 'defense', operator: 'SMOKE' },
        { player: 'P8', team: 1, side: 'defense', operator: 'AZAMI' },
      ]),
      events: toRows(eCols, [
        // Opening kill by P1 on P6, traded 2s later by P7 -> must NOT count as untraded opening pick!
        { t: 40, type: 'kill', player: 'P1', target: 'P6', weapon: 'R4-C', headshot: 'true' },
        { t: 42, type: 'kill', player: 'P7', target: 'P1', weapon: 'FMG-9', headshot: 'false' },
        // P2 gets a 2K (trades P7 and kills P8)
        { t: 44, type: 'kill', player: 'P2', target: 'P7', weapon: 'C8-SFW', headshot: 'true' },
        { t: 60, type: 'kill', player: 'P2', target: 'P8', weapon: 'C8-SFW', headshot: 'false' },
      ]),
    },
  });
  const rtDs = organizeDataset([tradedOpenRound]);
  const rtAn = computeAnalytics(rtDs.rounds);
  const pEntry = rtAn.scoreboard.find((x) => rtDs.matches[0].identities.get(x.player) === 'EntryTraded');
  const pRefrag = rtAn.scoreboard.find((x) => rtDs.matches[0].identities.get(x.player) === 'RefragAce');
  assert.equal(pEntry.openingKills, 1);
  assert.equal(pEntry.untradedOpeningKills, 0, 'Traded opening kill within 5s must NOT count as untraded opening pick');
  assert.equal(pEntry.killsTraded, 1, 'Traded kill must increment killsTraded');
  assert.equal(pRefrag.k2, 1, '2 kills in one round must increment k2');
  assert.ok(pRefrag.rating > pEntry.rating, '2K round winner must outrate 1-for-1 traded entry');

  // Verify stats.cc partial fallback estimate (omits objectives without penalty)
  const ccEst = computeStatsCcPlayerRating({
    profileId: 'pid-cc', rounds: 8, kills: 8, deaths: 5, survivals: 3,
    openingKills: 2, openingDeaths: 1, trades: 2, clutchesWon: 1,
    multikills: { k2: 2, k3: 0, k4: 0, k5: 0 }, teamKills: 0,
  }, []);
  assert.equal(ccEst.mode, 'statscc');
  assert.ok(ccEst.rating > 1.15, `Expected strong stats.cc rating >1.15, got ${ccEst.rating}`);
  assert.equal(ccEst.components.find((c) => c.key === 'objectives').delta, 0, 'stats.cc estimate must not penalize missing plant telemetry');

  // Verify demo scoreboard sorted by rating & profile/maps/seasons have ratings
  for (let i = 1; i < stats.scoreboard.length; i++) {
    assert.ok(stats.scoreboard[i - 1].rating >= stats.scoreboard[i].rating, 'Demo scoreboard must default-sort descending by Siege Rating');
  }
  assert.ok(flary.overall.rating > 0 && flary.attack.rating > 0 && flary.defense.rating > 0, 'Profile overall/atk/def must have Siege Rating');
  assert.ok(flary.seasons.every((s) => s.rating > 0) && flary.maps.every((m) => m.rating > 0), 'Every season and map row must have Siege Rating');
  console.log(`✓ SiegeGG-style Rating 2.0 verified: Avg=${avg.rating.toFixed(2)}, Support=${support.rating.toFixed(2)}, MVP=${mvp.rating.toFixed(2)}, Rough=${rough.rating.toFixed(2)}, stats.cc est=${ccEst.rating.toFixed(2)}`);
}

// 4f. Verify v24 features (#1 MVP/SVP, #2 Popover Registry, #3 Perf vs. Lobby Rank, #4 Role Detection, #6 Quick-Scout H2H, #7 Per-Operator Rating 2.0)
{
  // #1 MVP / SVP Awards on .rec match & stats.cc match
  const m0 = demo.matches[0];
  const m0An = computeAnalytics(m0.rounds);
  const awards0 = computeMatchAwards(m0An.scoreboard, m0.finalScore);
  assert.ok(awards0.mvp && awards0.svp, 'Expected both MVP and SVP crowned on non-draw demo match');
  assert.notEqual(awards0.mvp, awards0.svp, 'MVP and SVP must be distinct players on opposing teams');
  assert.equal(awards0.byPlayer.get(awards0.mvp), 'MVP');
  assert.equal(awards0.byPlayer.get(awards0.svp), 'SVP');
  assert.equal(typeof flary.mvpCount, 'number');
  assert.equal(typeof flary.svpCount, 'number');

  const ccAwards = computeStatsCcMatchAwards([
    { profileId: 'a1', username: 'WinStar', team: 0, outcome: 'win', rounds: 6, kills: 11, deaths: 3, survivals: 3, openingKills: 2, openingDeaths: 0, trades: 2, clutchesWon: 1, multikills: { k2: 2, k3: 1, k4: 0, k5: 0 } },
    { profileId: 'a2', username: 'WinSupp', team: 0, outcome: 'win', rounds: 6, kills: 4, deaths: 4, survivals: 2, openingKills: 0, openingDeaths: 1, trades: 1, clutchesWon: 0, multikills: {} },
    { profileId: 'b1', username: 'LoseCarry', team: 1, outcome: 'loss', rounds: 6, kills: 9, deaths: 4, survivals: 2, openingKills: 1, openingDeaths: 0, trades: 1, clutchesWon: 0, multikills: { k2: 2 } },
    { profileId: 'b2', username: 'LoseBot', team: 1, outcome: 'loss', rounds: 6, kills: 1, deaths: 6, survivals: 0, openingKills: 0, openingDeaths: 3, trades: 0, clutchesWon: 0, multikills: {} },
  ], [4, 2], []);
  assert.equal(ccAwards.mvp, 'a1', 'Expected WinStar to be stats.cc MVP');
  assert.equal(ccAwards.svp, 'b1', 'Expected LoseCarry to be stats.cc SVP');

  // #2 Rating Popover Registry & pill data-rating-pop attribute
  const popId = registerRatingPopover(flary.overall.ratingDetail, { label: 'Flary.RJCT' });
  assert.ok(popId.startsWith('rp_'), 'Popover ID must start with rp_');
  const entry = getRatingPopoverEntry(popId);
  assert.equal(entry.meta.label, 'Flary.RJCT');
  const pillHtml = renderRatingPill(flary.overall.ratingDetail, { label: 'Flary.RJCT' });
  assert.ok(pillHtml.includes('data-rating-pop="rp_'), 'renderRatingPill must include data-rating-pop');

  // #3 Performance vs. Lobby Rank
  const mockCcDetails = {
    'cc-high': {
      map: 'clubhouse',
      scores: [4, 2],
      players: [
        { username: 'Flary.RJCT', team: 0, outcome: 'win', rounds: 6, kills: 8, deaths: 4, survivals: 2, rpAfter: 3900 },
        { username: 'ChampOpp', team: 1, outcome: 'loss', rounds: 6, kills: 5, deaths: 5, survivals: 1, rpAfter: 4650 },
      ],
    },
    'cc-low': {
      map: 'oregon',
      scores: [2, 4],
      players: [
        { username: 'Flary.RJCT', team: 0, outcome: 'loss', rounds: 6, kills: 5, deaths: 5, survivals: 1, rpAfter: 3900 },
        { username: 'GoldOpp', team: 1, outcome: 'win', rounds: 6, kills: 7, deaths: 4, survivals: 2, rpAfter: 2700 },
      ],
    },
  };
  const vsLobby = computeVsLobbyRankBreakdown(demo, { name: 'Flary.RJCT', aliases: [] }, {
    ccMatchDetailsMap: mockCcDetails,
    liveRanks: { 'flary.rjct': { rankPoints: 3900 } },
  });
  assert.equal(vsLobby.totalRankedMatches, 2, 'Expected 2 ranked matches with lobby RP');
  assert.equal(vsLobby.relative.tougher.matches, 1, 'Expected 1 tougher lobby match (+120 RP above player)');
  assert.equal(vsLobby.relative.lower.matches, 1, 'Expected 1 lower lobby match (-120 RP below player)');
  assert.equal(vsLobby.relative.tougher.winPct, 100);
  assert.equal(vsLobby.relative.lower.winPct, 0);

  // #4 Auto-Detected Playstyle & Role Badges
  assert.ok(flary.role?.primary?.label, 'Player profile must attach auto-detected role');
  const synthSupport = detectPlayerRole({
    found: true,
    overall: { rounds: 20, kills: 12, deaths: 12, kpr: 0.6, kd: 1.0, kostPct: 78, srvPct: 45, rating: 1.08, openingKills: 1, openingDeaths: 1, entryDiff: 0, plants: 8, disables: 3, trades: 2, clutchesWon: 0, camWatchSec: 400 },
    attack: { rounds: 10, kd: 1.0, kostPct: 80, srvPct: 40 },
    defense: { rounds: 10, kd: 1.0, kostPct: 76, srvPct: 50, disables: 3 },
  });
  assert.equal(synthSupport.primary.id, 'support', `Expected Hard Support role, got ${synthSupport.primary.id}`);

  // #6 Opponent Quick-Scout H2H lookup (across both demo .rec and cached stats.cc)
  const scoutHist = computeScoutHistoryVsTarget(demo, { name: 'Flary.RJCT', aliases: [] }, 'ChampOpp', '', mockCcDetails);
  assert.equal(scoutHist.asOpponent.matches, 1, 'Expected 1 H2H opponent encounter vs ChampOpp');
  assert.equal(scoutHist.asOpponent.wins, 1);

  // #7 Per-Operator Siege Rating 2.0 in analytics.js & profiles.js
  assert.ok(stats.operators.length > 0 && stats.operators.every((o) => typeof o.rating === 'number' && o.rating > 0 && o.ratingDetail), 'Every analytics operator row must carry 9-factor Siege Rating 2.0');
  assert.ok(flary.operators.length > 0 && flary.operators.every((o) => typeof o.rating === 'number' && o.rating > 0 && typeof o.kostPct === 'number' && o.ratingDetail), 'Every profile operator row must carry 9-factor Siege Rating 2.0 & KOST%');

  console.log(`✓ v24 features verified: MVP/SVP=${awards0.mvp}/${awards0.svp}, Role=${flary.role.primary.label}, vsLobby=${vsLobby.totalRankedMatches}M, OpsWithRating=${flary.operators.length}`);
}

// 5. Verify Go WASM recexport.wasm binary in Node
const require = createRequire(import.meta.url);
require(path.join(appRoot, 'wasm/wasm_exec.js'));
const wasmBytes = fs.readFileSync(path.join(appRoot, 'wasm/recexport.wasm'));
const go = new globalThis.Go();
const ready = new Promise((resolve) => {
  globalThis.__onRecExportWasmReady = () => resolve();
});
const { instance } = await WebAssembly.instantiate(wasmBytes, go.importObject);
go.run(instance);
await ready;

assert.equal(globalThis.recExportVersion(), 'recexport-wasm-v0.1.2');
console.log(`✓ Go WASM initialized: ${globalThis.recExportVersion()}`);

const recFixture = process.env.REC_FIXTURE;
if (recFixture && fs.existsSync(recFixture)) {
  const raw = new Uint8Array(fs.readFileSync(recFixture));
  const peek = JSON.parse(globalThis.recExportPeek(raw));
  assert.equal(peek.ok, true, `Peek failed: ${peek.error}`);
  const dec = JSON.parse(globalThis.recExportDecode(raw, 'test-match', 10, true));
  assert.equal(dec.ok, true, `Decode failed: ${dec.error}`);
  assert.equal(dec.roundInfo.map, 'Oregon');
  assert.ok(dec.tables.players.length >= 3, 'Expected decoded players');
  assert.ok(dec.tables.events.length >= 2, 'Expected decoded events');
  assert.ok(dec.tables.positions.length >= 2, 'Expected decoded positions');

  const norm = normalizeRound({
    matchKey: 'Match-2031-07-19_20-15-33',
    roundKey: 'round-01',
    roundInfo: dec.roundInfo,
    identity: dec.identity,
    tables: dec.tables,
  });
  const ds = organizeDataset([norm]);
  const recStats = computeAnalytics(ds.rounds);
  assert.equal(recStats.kpis.roundsCount, 1);
  assert.ok(recStats.kpis.totalKills >= 1, 'Expected decoded kill in analytics');
  console.log(`✓ End-to-end .rec -> WASM -> parser -> analytics verified! Map=${norm.info.map}, Season=${norm.info.season}, Players=${norm.players.length}, Kills=${recStats.kpis.totalKills}, Identity=${ds.hasIdentity}`);
}

process.exit(0);
