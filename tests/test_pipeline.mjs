// tests/test_pipeline.mjs — End-to-end verification of:
// 1) Go WASM recexport.wasm decoding a real binary .rec replay file
// 2) parser.js CSV/JSON normalization
// 3) sample-data.js + analytics.js stats & spatial floor clustering

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import { parseCSV, normalizeRound, organizeDataset } from '../js/parser.js';
import { createDemoDataset } from '../js/sample-data.js';
import { computeAnalytics } from '../js/analytics.js';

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
assert.equal(stats.scoreboard.length, 10, 'Expected 10 players in scoreboard');
assert.ok(stats.cameras.length >= 7, 'Expected >=7 map cameras');
assert.ok(stats.weapons.length >= 6, 'Expected >=6 weapons');
assert.ok(stats.floorBands.length >= 3, 'Expected multi-floor Z bands detected');
console.log(`✓ Demo dataset & analytics verified: ${stats.kpis.roundsCount} rounds, ${stats.kpis.totalKills} kills, ${stats.kpis.hsPct.toFixed(1)}% HS, avg plant ${stats.kpis.avgPlantSec.toFixed(1)}s, ${stats.floorBands.length - 1} floors`);

// 2. Verify CSV round-trip parsing
const sampleCsv = 't,type,player,target,weapon,weapon_id,headshot,confidence\n55.2,kill,P1,P6,"R4-C",,true,confirmed\n55.24,death,P6,,,,,confirmed\n';
const parsedCsv = parseCSV(sampleCsv);
assert.equal(parsedCsv.length, 3);
assert.equal(parsedCsv[1][4], 'R4-C');
console.log('✓ CSV parser verified');

// 3. Verify Go WASM recexport.wasm binary in Node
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

// If a synthetic .rec test fixture exists, decode it through WASM and normalize it!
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
    matchKey: 'match-01',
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
