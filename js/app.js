// app.js — Main state controller, global filters, privacy anonymizer, drag-and-drop ingestion, and tab routing.

import { collectDroppedFiles, ingestFiles } from './parser.js';
import { RecExportWasmBridge } from './wasm-bridge.js';
import { createDemoDataset } from './sample-data.js';
import { computeAnalytics } from './analytics.js';
import { renderOverview } from './render-overview.js';
import { renderHeatmapView } from './render-heatmap.js';
import { renderReplayView, stopReplayLoop } from './render-replay.js';
import { renderWeaponsView } from './render-weapons.js';
import { renderPacingView } from './render-pacing.js';
import { renderIntelView } from './render-intel.js';

const wasmBridge = new RecExportWasmBridge('./wasm/recexport.wasm');

const state = {
  dataset: null,
  isDemo: true,
  activeTab: 'overview',
  matchFilter: 'all',
  sideFilter: 'all',
  playerFilter: 'all',
  anonymize: false, // false = show identity.json names when available; true = force P1..P10
  scoreboardSort: { key: 'kostPct', dir: 'desc' },
  heatmap: {
    map: null,
    layer: 'deaths',
    floor: 'all',
    radius: 34,
    intensity: 0.95,
    showMarkers: true,
    showSightlines: true,
    showPanels: true,
    showCameras: true,
  },
  replay: {
    roundId: null,
    floor: 'all',
    t: null,
    playing: false,
    speed: 1,
    showTrails: true,
    showCones: true,
  },
  healthRoundId: null,
};

function getActiveMatchObj() {
  if (!state.dataset) return null;
  if (state.matchFilter === 'all') return state.dataset.matches[0] || null;
  return state.dataset.matches.find((m) => m.key === state.matchFilter) || null;
}

function getFilteredRounds() {
  if (!state.dataset) return [];
  if (state.matchFilter === 'all') return state.dataset.rounds;
  return state.dataset.rounds.filter((r) => r.matchKey === state.matchFilter);
}

function getDisplayName(playerLabel) {
  if (!playerLabel) return 'Unknown';
  if (state.anonymize) return playerLabel;
  // Look up name in active match or across matches
  const m = getActiveMatchObj();
  if (m && m.identities.has(playerLabel)) return m.identities.get(playerLabel);
  if (state.matchFilter === 'all' && state.dataset) {
    for (const match of state.dataset.matches) {
      if (match.identities.has(playerLabel)) return match.identities.get(playerLabel);
    }
  }
  return playerLabel;
}

function isRecordedBy(playerLabel) {
  const m = getActiveMatchObj();
  return Boolean(m && m.recordedBy && m.recordedBy === playerLabel);
}

function syncSelectors() {
  const matchSel = document.getElementById('filter-match');
  const playerSel = document.getElementById('filter-player');
  const privacyBtn = document.getElementById('btn-privacy');
  const datasetPill = document.getElementById('dataset-pill');
  const banner = document.getElementById('status-banner');

  const matches = state.dataset?.matches || [];
  matchSel.innerHTML = `<option value="all">All Matches (${matches.length})</option>` +
    matches.map((m) => {
      const score = m.finalScore ? `${m.finalScore.team0}-${m.finalScore.team1}` : `${m.rounds.length}R`;
      return `<option value="${m.key}" ${state.matchFilter === m.key ? 'selected' : ''}>${m.key} · ${m.map} (${score})</option>`;
    }).join('');
  if (state.matchFilter !== 'all' && !matches.some((m) => m.key === state.matchFilter)) {
    state.matchFilter = 'all';
  }
  matchSel.value = state.matchFilter;

  // Players in filtered rounds
  const rounds = getFilteredRounds();
  const playerSet = new Set();
  for (const r of rounds) for (const p of r.players) if (p.player) playerSet.add(p.player);
  const players = Array.from(playerSet).sort((a, b) => {
    const na = parseInt(a.replace(/\D/g, ''), 10) || 99;
    const nb = parseInt(b.replace(/\D/g, ''), 10) || 99;
    return na - nb || a.localeCompare(b);
  });

  playerSel.innerHTML = `<option value="all">All Players</option>` +
    players.map((pl) => `<option value="${pl}" ${state.playerFilter === pl ? 'selected' : ''}>${getDisplayName(pl)}${isRecordedBy(pl) ? ' (You)' : ''}</option>`).join('');
  if (state.playerFilter !== 'all' && !playerSet.has(state.playerFilter)) state.playerFilter = 'all';
  playerSel.value = state.playerFilter;

  privacyBtn.classList.toggle('active', state.anonymize);
  privacyBtn.textContent = state.anonymize ? 'Privacy: P1–P10' : (state.dataset?.hasIdentity ? 'Names: Visible' : 'Privacy: P1–P10');

  datasetPill.innerHTML = state.isDemo
    ? `<span class="tag tag-warn">DEMO DATA</span><span>${matches.length} matches · ${state.dataset.rounds.length} rounds</span>`
    : `<span class="tag tag-good">LOCAL REPLAYS</span><span>${matches.length} matches · ${state.dataset.rounds.length} rounds</span>`;

  if (state.isDemo) {
    banner.style.display = 'flex';
  } else {
    banner.style.display = 'none';
  }
}

function renderActiveView() {
  const rounds = getFilteredRounds();
  const analytics = computeAnalytics(rounds, {
    sideFilter: state.sideFilter,
    playerFilter: state.playerFilter,
  });

  if (state.activeTab !== 'replay') stopReplayLoop();

  document.querySelectorAll('.view-section').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${state.activeTab}`);
  });
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });

  const openReplay = (roundId) => {
    state.replay.roundId = roundId;
    state.replay.t = null;
    state.replay.playing = false;
    state.activeTab = 'replay';
    renderActiveView();
  };

  const container = document.getElementById(`view-${state.activeTab}`);
  if (!container) return;

  if (state.activeTab === 'overview') {
    renderOverview(container, { analytics, rounds, state, getDisplayName, isRecordedBy, onOpenReplay: openReplay });
  } else if (state.activeTab === 'heatmap') {
    renderHeatmapView(container, { analytics, rounds, state, getDisplayName });
  } else if (state.activeTab === 'replay') {
    renderReplayView(container, { rounds, state, getDisplayName });
  } else if (state.activeTab === 'weapons') {
    renderWeaponsView(container, { analytics, rounds, state, getDisplayName });
  } else if (state.activeTab === 'pacing') {
    renderPacingView(container, { analytics, getDisplayName, onOpenReplay: openReplay });
  } else if (state.activeTab === 'intel') {
    renderIntelView(container, { analytics, rounds, getDisplayName });
  }
}

function loadDataset(dataset, isDemo = false) {
  state.dataset = dataset;
  state.isDemo = isDemo;
  state.matchFilter = 'all';
  state.playerFilter = 'all';
  state.heatmap.map = null;
  state.heatmap.floor = 'all';
  state.replay.roundId = dataset.rounds[0]?.id || null;
  state.replay.t = null;
  state.replay.playing = false;
  state.healthRoundId = dataset.rounds[0]?.id || null;
  // Show real names automatically when identity.json / .rec names are present; anonymous otherwise
  state.anonymize = !dataset.hasIdentity;
  syncSelectors();
  renderActiveView();
}

function appendImportLog(msg) {
  const el = document.getElementById('import-log');
  if (!el) return;
  el.classList.add('visible');
  const line = document.createElement('div');
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  el.appendChild(line);
  el.scrollTop = el.scrollHeight;
}

async function handleIncomingFiles(files) {
  const logEl = document.getElementById('import-log');
  if (logEl) {
    logEl.innerHTML = '';
    logEl.classList.add('visible');
  }
  openModal();
  appendImportLog(`Scanning ${files.length} file(s) locally (zero upload)...`);
  const includeRecNames = Boolean(document.getElementById('chk-rec-names')?.checked);

  try {
    const dataset = await ingestFiles(files, {
      wasmBridge,
      includeRecNames,
      onLog: appendImportLog,
    });
    if (dataset.rounds.length === 0) {
      appendImportLog('No valid recexport CSV/JSON/XLSX or .rec replay rounds were found.');
      return;
    }
    appendImportLog(`Done! Imported ${dataset.matches.length} match(es), ${dataset.rounds.length} round(s).`);
    loadDataset(dataset, false);
    setTimeout(() => closeModal(), 650);
  } catch (err) {
    appendImportLog(`Error: ${err.message || err}`);
  }
}

function exportScoreboardCSV() {
  const rounds = getFilteredRounds();
  const analytics = computeAnalytics(rounds, {
    sideFilter: state.sideFilter,
    playerFilter: state.playerFilter,
  });
  const header = ['player', 'team', 'rounds', 'kills', 'deaths', 'kd', 'headshots', 'hs_pct', 'kost_pct', 'opening_kills', 'opening_deaths', 'trades', 'clutches_won', 'plants', 'disables', 'ads_kill_pct', 'reloads_per_round'];
  const lines = [header.join(',')];
  for (const p of analytics.scoreboard) {
    lines.push([
      `"${getDisplayName(p.player).replace(/"/g, '""')}"`,
      p.team, p.rounds, p.kills, p.deaths, p.kd.toFixed(2),
      p.headshots, p.hsPct.toFixed(1), p.kostPct.toFixed(1),
      p.openingKills, p.openingDeaths, p.trades, p.clutchesWon,
      p.plants, p.disables, p.adsPct.toFixed(1), p.reloadsPerRound.toFixed(2),
    ].join(','));
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `siege-rec-lab-scoreboard.csv`;
  a.click();
}

function openModal() {
  document.getElementById('import-modal').classList.add('open');
}

function closeModal() {
  document.getElementById('import-modal').classList.remove('open');
}

function initUI() {
  // Navigation tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      renderActiveView();
    });
  });

  // Topbar filters
  document.getElementById('filter-match').addEventListener('change', (e) => {
    state.matchFilter = e.target.value;
    state.heatmap.map = null;
    state.replay.roundId = getFilteredRounds()[0]?.id || null;
    state.replay.t = null;
    syncSelectors();
    renderActiveView();
  });

  document.getElementById('filter-player').addEventListener('change', (e) => {
    state.playerFilter = e.target.value;
    renderActiveView();
  });

  document.querySelectorAll('#filter-side button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sideFilter = btn.dataset.side;
      document.querySelectorAll('#filter-side button').forEach((b) => {
        b.className = '';
        if (b === btn) {
          b.classList.add(state.sideFilter === 'attack' ? 'active-atk' : state.sideFilter === 'defense' ? 'active-def' : 'active');
        }
      });
      renderActiveView();
    });
  });

  document.getElementById('btn-privacy').addEventListener('click', () => {
    state.anonymize = !state.anonymize;
    syncSelectors();
    renderActiveView();
  });

  document.getElementById('btn-export-csv').addEventListener('click', exportScoreboardCSV);
  document.getElementById('btn-open-import').addEventListener('click', openModal);
  document.getElementById('btn-banner-import').addEventListener('click', openModal);
  document.getElementById('btn-close-modal').addEventListener('click', closeModal);
  document.getElementById('import-modal').addEventListener('click', (e) => {
    if (e.target.id === 'import-modal') closeModal();
  });
  document.getElementById('btn-load-demo').addEventListener('click', () => {
    loadDataset(createDemoDataset(), true);
    closeModal();
  });

  // File & folder pickers
  const inputRec = document.getElementById('input-rec-files');
  const inputFolder = document.getElementById('input-export-folder');
  const inputLoose = document.getElementById('input-loose-files');

  document.getElementById('pick-rec-btn').addEventListener('click', (e) => { e.stopPropagation(); inputRec.click(); });
  document.getElementById('pick-folder-btn').addEventListener('click', (e) => { e.stopPropagation(); inputFolder.click(); });
  document.getElementById('pick-loose-btn').addEventListener('click', (e) => { e.stopPropagation(); inputLoose.click(); });

  for (const inp of [inputRec, inputFolder, inputLoose]) {
    inp.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length) handleIncomingFiles(e.target.files);
      e.target.value = '';
    });
  }

  // Modal dropzone
  const dz = document.getElementById('modal-dropzone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', async (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    const files = await collectDroppedFiles(e.dataTransfer);
    if (files.length) handleIncomingFiles(files);
  });

  // Full-window drag and drop
  let dragDepth = 0;
  const overlay = document.getElementById('global-drag-overlay');
  window.addEventListener('dragenter', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      dragDepth++;
      overlay.classList.add('active');
    }
  });
  window.addEventListener('dragover', (e) => { e.preventDefault(); });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) overlay.classList.remove('active');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    overlay.classList.remove('active');
    if (e.target.closest('#modal-dropzone')) return;
    const files = await collectDroppedFiles(e.dataTransfer);
    if (files.length) handleIncomingFiles(files);
  });

  // Keyboard shortcuts for replay (Space = Play/Pause)
  window.addEventListener('keydown', (e) => {
    if (state.activeTab === 'replay' && e.code === 'Space' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      document.getElementById('rp-play')?.click();
    }
  });

  // Load initial demo dataset immediately
  loadDataset(createDemoDataset(), true);

  // Initialize Go WASM .rec decoder in background
  const badge = document.getElementById('wasm-badge');
  wasmBridge.init().then((ok) => {
    if (ok) {
      badge.classList.add('ready');
      badge.textContent = 'WASM .rec READY';
      badge.title = `${wasmBridge.version} loaded — drop raw .rec files directly`;
    } else {
      badge.textContent = 'CSV / XLSX MODE';
      badge.title = `WASM unavailable (${wasmBridge.error}). Serve over HTTP to enable direct .rec decoding; CSV/JSON/XLSX works offline.`;
    }
  });
}

document.addEventListener('DOMContentLoaded', initUI);
