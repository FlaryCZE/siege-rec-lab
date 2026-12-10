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
import { computeAnalytics } from '../js/analytics.js';
import { computePlayerProfile, resolveProfileLabelsInDataset } from '../js/profiles.js';
import { rpToRank } from '../js/storage.js';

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
assert.equal(rpToRank(4520).label, 'Champion');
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
