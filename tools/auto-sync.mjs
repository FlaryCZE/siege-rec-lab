#!/usr/bin/env node
// Siege Rec Lab — Hands-Free Windows MatchReplay Auto-Sync Watcher
// Zero npm dependencies (requires Node.js 18+).
// Watches your Rainbow Six Siege MatchReplay/ folder, decodes new .rec rounds locally
// using the bundled Go WebAssembly decoder, uploads gzip-compressed matches to your
// Cloudflare Worker, and refreshes live stats.cc Ranked RP automatically.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import { normalizeRound, organizeDataset } from '../js/parser.js';
import { prepareMatchPayload, normalizeApiUrl } from '../js/cloud.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const ENV_FILE = path.join(__dirname, '.auto-sync.env');
const STATE_FILE = path.join(__dirname, '.auto-sync-state.json');

function loadEnvFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function parseArgs(argv) {
  const opts = {
    dir: '',
    apiUrl: '',
    syncSecret: '',
    names: '',
    once: false,
    dryRun: false,
    settleMs: 8000,
    intervalMs: 5000,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--once') opts.once = true;
    else if (a === '--dry-run') { opts.dryRun = true; opts.once = true; }
    else if (a === '--dir' && argv[i + 1]) opts.dir = argv[++i];
    else if (a === '--api' && argv[i + 1]) opts.apiUrl = argv[++i];
    else if (a === '--secret' && argv[i + 1]) opts.syncSecret = argv[++i];
    else if (a === '--names' && argv[i + 1]) opts.names = argv[++i];
    else if (a === '--settle' && argv[i + 1]) opts.settleMs = Math.max(0, Number(argv[++i]) || 0);
    else if (a === '--interval' && argv[i + 1]) opts.intervalMs = Math.max(1000, Number(argv[++i]) || 5000);
    else if (a === '--help' || a === '-h') {
      console.log(`
Siege Rec Lab — Windows MatchReplay Auto-Sync Watcher

Usage:
  node tools/auto-sync.mjs [options]

Options:
  --dir <path>       Path to Siege MatchReplay folder (auto-detected on Windows if omitted)
  --api <url>        Cloudflare Worker API URL (defaults to config.json)
  --secret <secret>  Worker SYNC_SECRET passphrase (or set SYNC_SECRET in tools/.auto-sync.env)
  --names <csv>      Comma-separated Ubisoft names to auto-refresh live rank after uploads
  --once             Scan once, upload any new matches, then exit
  --dry-run          Decode & validate new matches locally without uploading (implies --once)
  --settle <ms>      Wait time after last .rec write before uploading (default: 8000)
  --interval <ms>    Polling interval in watch mode (default: 5000)
`);
      process.exit(0);
    }
  }
  return opts;
}

function detectWindowsReplayDir() {
  const drives = ['C:', 'D:', 'E:', 'F:', 'G:'];
  const relPaths = [
    'Program Files (x86)/Ubisoft/Ubisoft Game Launcher/games/Tom Clancy\'s Rainbow Six Siege/MatchReplay',
    'Program Files (x86)/Steam/steamapps/common/Tom Clancy\'s Rainbow Six Siege/MatchReplay',
    'SteamLibrary/steamapps/common/Tom Clancy\'s Rainbow Six Siege/MatchReplay',
    'Games/Steam/steamapps/common/Tom Clancy\'s Rainbow Six Siege/MatchReplay',
    'Games/Ubisoft/Tom Clancy\'s Rainbow Six Siege/MatchReplay',
    'Ubisoft/Tom Clancy\'s Rainbow Six Siege/MatchReplay',
  ];
  for (const drv of drives) {
    for (const rel of relPaths) {
      const candidate = path.join(`${drv}${path.sep}`, ...rel.split('/'));
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) return candidate;
      } catch {}
    }
  }
  return '';
}

function loadDefaultConfigUrl() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(appRoot, 'config.json'), 'utf8'));
    return normalizeApiUrl(cfg?.apiUrl || '');
  } catch {
    return '';
  }
}

function loadSyncState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return { uploaded: {} };
}

function saveSyncState(state) {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  } catch (err) {
    console.warn(`[warn] Could not write state file: ${err.message}`);
  }
}

async function initWasmDecoder() {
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
  return globalThis.recExportVersion();
}

function scanReplayFolders(rootDir) {
  const entries = [];
  if (!rootDir || !fs.existsSync(rootDir)) return entries;

  const listRecs = (dirPath) => {
    const files = [];
    for (const dirent of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (dirent.isFile() && dirent.name.toLowerCase().endsWith('.rec')) {
        const full = path.join(dirPath, dirent.name);
        const st = fs.statSync(full);
        files.push({ name: dirent.name, full, size: st.size, mtimeMs: st.mtimeMs });
      }
    }
    files.sort((a, b) => a.name.localeCompare(b.name));
    return files;
  };

  // Support pointing either at MatchReplay/ (containing Match-* subfolders) OR directly at one Match-* folder
  const directRecs = listRecs(rootDir);
  if (directRecs.length > 0) {
    const folderName = path.basename(rootDir);
    const totalBytes = directRecs.reduce((s, f) => s + f.size, 0);
    const newestMtimeMs = Math.max(...directRecs.map((f) => f.mtimeMs));
    entries.push({ folderName, dirPath: rootDir, recs: directRecs, totalBytes, newestMtimeMs });
    return entries;
  }

  for (const dirent of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue;
    const subPath = path.join(rootDir, dirent.name);
    const recs = listRecs(subPath);
    if (!recs.length) continue;
    const totalBytes = recs.reduce((s, f) => s + f.size, 0);
    const newestMtimeMs = Math.max(...recs.map((f) => f.mtimeMs));
    entries.push({ folderName: dirent.name, dirPath: subPath, recs, totalBytes, newestMtimeMs });
  }
  entries.sort((a, b) => a.newestMtimeMs - b.newestMtimeMs);
  return entries;
}

function decodeMatchFolder(entry) {
  const rounds = [];
  for (let i = 0; i < entry.recs.length; i++) {
    const rec = entry.recs[i];
    const raw = new Uint8Array(fs.readFileSync(rec.full));
    const dec = JSON.parse(globalThis.recExportDecode(raw, entry.folderName, 10, true));
    if (!dec?.ok) {
      console.warn(`  [skip] ${rec.name}: ${dec?.error || 'decode failed'}`);
      continue;
    }
    const rMatch = rec.name.match(/-R(\d+)/i);
    const roundNum = rMatch ? Number(rMatch[1]) : (dec.roundInfo?.round ?? i + 1);
    const roundKey = `round-${String(roundNum).padStart(2, '0')}`;
    rounds.push(normalizeRound({
      matchKey: entry.folderName,
      roundKey,
      roundInfo: dec.roundInfo,
      identity: dec.identity,
      tables: dec.tables,
    }));
  }
  if (!rounds.length) return null;
  const ds = organizeDataset(rounds);
  return ds.matches[0] || null;
}

async function uploadMatch(apiUrl, syncSecret, match) {
  const payload = prepareMatchPayload(match);
  const resp = await fetch(`${apiUrl}/api/matches/${encodeURIComponent(match.key)}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...(syncSecret ? { 'X-Sync-Secret': syncSecret } : {}),
    },
    body: JSON.stringify(payload),
  });
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!resp.ok || json?.ok === false) {
    throw new Error(json?.error || `HTTP ${resp.status}: ${text.slice(0, 140)}`);
  }
  return json;
}

async function triggerRankRefresh(apiUrl, namesList) {
  if (!namesList.length) return null;
  const qs = `names=${encodeURIComponent(namesList.join(','))}&platform=uplay&refresh=1`;
  const resp = await fetch(`${apiUrl}/api/rank?${qs}`);
  const text = await resp.text();
  try { return JSON.parse(text); } catch { return { ok: resp.ok }; }
}

async function main() {
  const fileEnv = loadEnvFile(ENV_FILE);
  const cli = parseArgs(process.argv.slice(2));

  const apiUrl = normalizeApiUrl(cli.apiUrl || process.env.API_URL || fileEnv.API_URL || loadDefaultConfigUrl());
  const syncSecret = cli.syncSecret || process.env.SYNC_SECRET || fileEnv.SYNC_SECRET || '';
  const replayDir = cli.dir || process.env.REPLAY_DIR || fileEnv.REPLAY_DIR || detectWindowsReplayDir();
  const namesCsv = cli.names || process.env.TRACKED_NAMES || fileEnv.TRACKED_NAMES || 'Flary.RJCT,UncleRemix,TotallyNotRemix';
  const trackedNames = namesCsv.split(',').map((s) => s.trim()).filter(Boolean);

  console.log('====================================================');
  console.log('  Siege Rec Lab — Windows MatchReplay Auto-Sync');
  console.log('====================================================');

  if (!replayDir || !fs.existsSync(replayDir)) {
    console.error('[error] Could not find Rainbow Six Siege MatchReplay folder.');
    console.error('        Pass --dir "C:\\Path\\To\\MatchReplay" or set REPLAY_DIR in tools/.auto-sync.env');
    process.exit(1);
  }
  if (!cli.dryRun && !apiUrl) {
    console.error('[error] Missing Worker API URL. Pass --api https://... or set API_URL in tools/.auto-sync.env');
    process.exit(1);
  }

  const wasmVer = await initWasmDecoder();
  console.log(`[init] WASM decoder ready: ${wasmVer}`);
  console.log(`[init] Watching:  ${replayDir}`);
  console.log(`[init] Worker:    ${apiUrl || '(dry-run)'}`);
  console.log(`[init] Mode:      ${cli.dryRun ? 'DRY RUN (decode only)' : cli.once ? 'SINGLE PASS (--once)' : `WATCH (poll every ${cli.intervalMs / 1000}s)`}`);

  const state = loadSyncState();
  if (!state.uploaded) state.uploaded = {};

  const runPass = async () => {
    const folders = scanReplayFolders(replayDir);
    const now = Date.now();
    let uploadedAny = false;

    for (const entry of folders) {
      const sig = `${entry.recs.length}:${entry.totalBytes}`;
      if (!cli.dryRun && state.uploaded[entry.folderName] === sig) continue;

      const ageMs = now - entry.newestMtimeMs;
      if (!cli.once && ageMs < cli.settleMs) {
        continue; // Wait until Siege finishes writing all round files
      }

      const stamp = new Date().toLocaleTimeString();
      console.log(`[${stamp}] Decoding ${entry.folderName} (${entry.recs.length} .rec file(s))…`);
      const match = decodeMatchFolder(entry);
      if (!match) {
        console.warn(`[${stamp}] No valid rounds decoded in ${entry.folderName}.`);
        continue;
      }

      if (cli.dryRun) {
        const payload = prepareMatchPayload(match);
        const kb = Math.round(JSON.stringify(payload).length / 1024);
        console.log(`[${stamp}] [DRY RUN] OK: ${match.map} (${match.season}) · ${match.rounds.length}R · ${kb} KB JSON · key=${match.key}`);
        uploadedAny = true;
        continue;
      }

      try {
        const res = await uploadMatch(apiUrl, syncSecret, match);
        const ratioStr = res.compressionRatio ? ` (${res.compressionRatio}× gzip, ${Math.round((res.gzBytes || 0) / 1024)} KB stored)` : '';
        console.log(`[${stamp}] Uploaded ${match.map} (${match.rounds.length}R)${ratioStr} · Cloud total: ${res.matchCount} match(es)`);
        state.uploaded[entry.folderName] = sig;
        saveSyncState(state);
        uploadedAny = true;
      } catch (err) {
        console.error(`[${stamp}] Upload failed for ${entry.folderName}: ${err.message}`);
      }
    }

    if (uploadedAny && !cli.dryRun && trackedNames.length) {
      try {
        await triggerRankRefresh(apiUrl, trackedNames);
        console.log(`[${new Date().toLocaleTimeString()}] Triggered live stats.cc rank refresh for: ${trackedNames.join(', ')}`);
      } catch (err) {
        console.warn(`[warn] Live rank refresh failed: ${err.message}`);
      }
    }
    return uploadedAny;
  };

  await runPass();
  if (cli.once) {
    process.exit(0);
  }

  console.log('[watch] Standing by for new Rainbow Six Siege matches… (Ctrl+C to stop)');
  setInterval(() => {
    runPass().catch((err) => console.error(`[error] Watch pass failed: ${err.message}`));
  }, cli.intervalMs);
}

main().catch((err) => {
  console.error(`[fatal] ${err.stack || err.message}`);
  process.exit(1);
});
