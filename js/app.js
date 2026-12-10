// app.js — Main state controller: Match Log, Player Profiles (Flary.RJCT pre-pinned),
// bulk multi-folder import with additive merging & progress bar, IndexedDB persistence, and tab routing.

import { collectDroppedFiles, ingestFiles, mergeDatasets, organizeDataset, removeMatchFromDataset } from './parser.js?v=3';
import { RecExportWasmBridge } from './wasm-bridge.js?v=3';
import { createDemoDataset } from './sample-data.js?v=3';
import { computeAnalytics } from './analytics.js?v=3';
import { loadTrackedProfiles, saveTrackedProfiles, loadRoundsFromDB, saveRoundsToDB, clearRoundsFromDB } from './storage.js?v=3';
import { renderMatchLogView } from './render-matchlog.js?v=3';
import { renderProfilesView } from './render-profiles.js?v=3';
import { renderOverview } from './render-overview.js?v=3';
import { renderHeatmapView } from './render-heatmap.js?v=3';
import { renderReplayView, stopReplayLoop } from './render-replay.js?v=3';
import { renderWeaponsView } from './render-weapons.js?v=3';
import { renderPacingView } from './render-pacing.js?v=3';
import { renderIntelView } from './render-intel.js?v=3';

const wasmBridge = new RecExportWasmBridge('./wasm/recexport.wasm');

const emptyDataset = () => ({ matches: [], rounds: [], hasIdentity: false });

const state = {
  dataset: emptyDataset(),
  isDemo: false,
  activeTab: 'matchlog',
  matchFilter: 'all',
  sideFilter: 'all',
  playerFilter: 'all',
  anonymize: false,
  trackedProfiles: loadTrackedProfiles(), // Pre-seeded with ['Flary.RJCT']
  activeProfile: null,
  matchLog: {
    search: '',
    map: 'all',
    result: 'all',
    sort: 'newest',
    perspective: '',
    expandedKey: null,
  },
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
  importCancelRequested: false,
};

state.activeProfile = state.trackedProfiles[0] || 'Flary.RJCT';
state.matchLog.perspective = state.trackedProfiles[0] || 'Flary.RJCT';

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

function getRawName(playerLabel) {
  if (!playerLabel) return '';
  const m = getActiveMatchObj();
  if (m && m.identities.has(playerLabel)) return m.identities.get(playerLabel);
  if (state.dataset) {
    for (const match of state.dataset.matches) {
      if (match.identities.has(playerLabel)) return match.identities.get(playerLabel);
    }
  }
  return playerLabel;
}

function getDisplayName(playerLabel) {
  if (!playerLabel) return 'Unknown';
  if (state.anonymize) return playerLabel;
  return getRawName(playerLabel) || playerLabel;
}

function isRecordedBy(playerLabel) {
  if (!state.dataset) return false;
  const m = getActiveMatchObj();
  if (m && m.recordedBy && m.recordedBy === playerLabel) return true;
  if (state.matchFilter === 'all') {
    return state.dataset.matches.some((mx) => mx.recordedBy === playerLabel);
  }
  return false;
}

function isTracked(name) {
  if (!name) return false;
  const q = String(name).trim().toLowerCase();
  return state.trackedProfiles.some((t) => t.toLowerCase() === q);
}

function toggleTrackPlayer(name) {
  const clean = String(name || '').trim();
  if (!clean) return;
  if (isTracked(clean)) {
    state.trackedProfiles = saveTrackedProfiles(state.trackedProfiles.filter((t) => t.toLowerCase() !== clean.toLowerCase()));
  } else {
    state.trackedProfiles = saveTrackedProfiles([...state.trackedProfiles, clean]);
  }
  renderActiveView();
}

function openProfile(name) {
  state.activeProfile = name;
  state.activeTab = 'profiles';
  renderActiveView();
}

function syncSelectors() {
  const matchSel = document.getElementById('filter-match');
  const playerSel = document.getElementById('filter-player');
  const privacyBtn = document.getElementById('btn-privacy');
  const clearBtn = document.getElementById('btn-clear-matches');
  const datasetPill = document.getElementById('dataset-pill');
  const banner = document.getElementById('status-banner');

  const matches = state.dataset?.matches || [];
  matchSel.innerHTML = `<option value="all">All Matches (${matches.length})</option>` +
    matches.map((m) => {
      const score = m.finalScore ? `${m.finalScore.team0}-${m.finalScore.team1}` : `${m.rounds.length}R`;
      const mapClean = String(m.map || 'Map').replace(/Y\d+$/, '');
      return `<option value="${m.key}" ${state.matchFilter === m.key ? 'selected' : ''}>${mapClean} (${score}) · ${m.dateLabel || m.key}</option>`;
    }).join('');
  if (state.matchFilter !== 'all' && !matches.some((m) => m.key === state.matchFilter)) {
    state.matchFilter = 'all';
  }
  matchSel.value = state.matchFilter;

  const rounds = getFilteredRounds();
  const playerSet = new Set();
  for (const r of rounds) for (const p of r.players) if (p.player) playerSet.add(p.player);
  const players = Array.from(playerSet).sort((a, b) => {
    const na = parseInt(a.replace(/\D/g, ''), 10) || 999;
    const nb = parseInt(b.replace(/\D/g, ''), 10) || 999;
    return na - nb || a.localeCompare(b);
  });

  playerSel.innerHTML = `<option value="all">All Players</option>` +
    players.map((pl) => `<option value="${pl}" ${state.playerFilter === pl ? 'selected' : ''}>${getDisplayName(pl)}${isRecordedBy(pl) ? ' (You)' : ''}</option>`).join('');
  if (state.playerFilter !== 'all' && !playerSet.has(state.playerFilter)) state.playerFilter = 'all';
  playerSel.value = state.playerFilter;

  privacyBtn.classList.toggle('active', state.anonymize);
  privacyBtn.textContent = state.anonymize ? 'Privacy: P1–P10' : (state.dataset?.hasIdentity ? 'Names: Visible' : 'Privacy: P1–P10');

  clearBtn.style.display = matches.length > 0 ? 'inline-flex' : 'none';

  if (matches.length === 0) {
    datasetPill.innerHTML = `<span class="tag tag-neutral">EMPTY</span><span>0 matches</span>`;
  } else if (state.isDemo) {
    datasetPill.innerHTML = `<span class="tag tag-warn">SAMPLE DEMO</span><span>${matches.length}M · ${state.dataset.rounds.length}R</span>`;
  } else {
    datasetPill.innerHTML = `<span class="tag tag-good">LOCAL LOG</span><span>${matches.length}M · ${state.dataset.rounds.length}R</span>`;
  }

  banner.style.display = state.isDemo && matches.length > 0 ? 'flex' : 'none';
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

  const inspectMatch = (matchKey) => {
    state.matchFilter = matchKey;
    state.playerFilter = 'all';
    state.activeTab = 'overview';
    syncSelectors();
    renderActiveView();
  };

  const openMatchHeatmap = (matchKey) => {
    state.matchFilter = matchKey;
    state.heatmap.map = null;
    state.activeTab = 'heatmap';
    syncSelectors();
    renderActiveView();
  };

  const openPlayerHeatmap = (playerLabel) => {
    state.matchFilter = 'all';
    state.playerFilter = playerLabel || 'all';
    state.heatmap.layer = 'deaths';
    state.activeTab = 'heatmap';
    syncSelectors();
    renderActiveView();
  };

  const pickFolder = () => document.getElementById('input-export-folder')?.click();
  const pickRecFiles = () => document.getElementById('input-rec-files')?.click();

  const container = document.getElementById(`view-${state.activeTab}`);
  if (!container) return;

  if (state.activeTab === 'matchlog') {
    renderMatchLogView(container, {
      dataset: state.dataset,
      state,
      getDisplayName,
      isTracked,
      onToggleTrack: toggleTrackPlayer,
      onOpenProfile: openProfile,
      onInspectMatch: inspectMatch,
      onOpenReplay: openReplay,
      onOpenHeatmap: openMatchHeatmap,
      onDeleteMatch: async (matchKey) => {
        const next = removeMatchFromDataset(state.dataset, matchKey);
        await setDataset(next, state.isDemo && next.matches.length > 0, !state.isDemo);
      },
      onOpenImport: openModal,
      onPickFolder: pickFolder,
      onPickRecFiles: pickRecFiles,
      onClearAll: clearAllMatches,
    });
  } else if (state.activeTab === 'profiles') {
    renderProfilesView(container, {
      dataset: state.dataset,
      state,
      onSelectProfile: (name) => {
        state.activeProfile = name;
        renderActiveView();
      },
      onAddTracked: (name) => {
        state.trackedProfiles = saveTrackedProfiles([...state.trackedProfiles, name]);
        state.activeProfile = name;
        renderActiveView();
      },
      onRemoveTracked: (name) => {
        state.trackedProfiles = saveTrackedProfiles(state.trackedProfiles.filter((t) => t.toLowerCase() !== name.toLowerCase()));
        if (state.activeProfile?.toLowerCase() === name.toLowerCase()) {
          state.activeProfile = state.trackedProfiles[0] || '';
        }
        renderActiveView();
      },
      onInspectMatch: inspectMatch,
      onOpenPlayerHeatmap: openPlayerHeatmap,
      onPickFolder: pickFolder,
    });
  } else if (state.activeTab === 'overview') {
    renderOverview(container, {
      analytics,
      rounds,
      state,
      getDisplayName,
      getRawName,
      isRecordedBy,
      isTracked,
      onToggleTrack: toggleTrackPlayer,
      onOpenProfile: openProfile,
      onOpenReplay: openReplay,
      onPickFolder: pickFolder,
    });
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

async function setDataset(dataset, isDemo = false, persist = true) {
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
  state.anonymize = dataset.matches.length > 0 ? !dataset.hasIdentity : false;
  syncSelectors();
  renderActiveView();

  if (persist && !isDemo) {
    saveRoundsToDB(dataset.rounds);
  }
}

async function clearAllMatches() {
  await clearRoundsFromDB();
  state.matchLog.expandedKey = null;
  await setDataset(emptyDataset(), false, false);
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

function updateProgressUI(visible, current = 0, total = 0, label = '') {
  const wrap = document.getElementById('import-progress');
  const bar = document.getElementById('import-progress-bar');
  const txt = document.getElementById('import-progress-text');
  if (!wrap) return;
  wrap.classList.toggle('visible', visible);
  const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
  bar.style.width = `${pct}%`;
  txt.textContent = label || (total > 0 ? `Processing ${current} / ${total} (${pct}%)` : 'Preparing…');
}

async function handleIncomingFiles(files) {
  const logEl = document.getElementById('import-log');
  if (logEl) {
    logEl.innerHTML = '';
    logEl.classList.add('visible');
  }
  state.importCancelRequested = false;
  openModal();
  updateProgressUI(true, 0, files.length, `Scanning ${files.length} file(s)…`);
  appendImportLog(`Scanning ${files.length} file(s) locally (zero upload)...`);

  const includeRecNames = Boolean(document.getElementById('chk-rec-names')?.checked);
  const appendMode = Boolean(document.getElementById('chk-append')?.checked) && !state.isDemo && state.dataset.rounds.length > 0;

  try {
    const incoming = await ingestFiles(files, {
      wasmBridge,
      includeRecNames,
      onLog: appendImportLog,
      onProgress: ({ current, total, file }) => {
        const shortFile = String(file || '').split('/').pop();
        updateProgressUI(true, current, total, `Decoding ${current}/${total} — ${shortFile}`);
      },
      shouldCancel: () => state.importCancelRequested,
    });

    if (incoming.rounds.length === 0) {
      updateProgressUI(false);
      appendImportLog('No valid .rec replay files or recexport CSV/JSON/XLSX folders were found.');
      return;
    }

    let finalDataset = incoming;
    if (appendMode) {
      const merged = mergeDatasets(state.dataset, incoming);
      finalDataset = merged.dataset;
      appendImportLog(`Merged! Added ${merged.addedRounds} new round(s)${merged.skippedDupes ? `, skipped ${merged.skippedDupes} duplicate(s)` : ''}. Total: ${finalDataset.matches.length} match(es), ${finalDataset.rounds.length} round(s).`);
    } else {
      appendImportLog(`Done! Imported ${finalDataset.matches.length} match(es), ${finalDataset.rounds.length} round(s).`);
    }

    updateProgressUI(true, 1, 1, `Imported ${finalDataset.matches.length} match(es) · ${finalDataset.rounds.length} round(s)`);
    await setDataset(finalDataset, false, true);
    setTimeout(() => {
      updateProgressUI(false);
      closeModal();
    }, 700);
  } catch (err) {
    updateProgressUI(false);
    appendImportLog(`Error: ${err.message || err}`);
  }
}

function exportScoreboardCSV() {
  const rounds = getFilteredRounds();
  if (!rounds.length) return;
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

async function initUI() {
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

  document.getElementById('btn-privacy')?.addEventListener('click', () => {
    state.anonymize = !state.anonymize;
    syncSelectors();
    renderActiveView();
  });

  document.getElementById('btn-export-csv')?.addEventListener('click', exportScoreboardCSV);
  document.getElementById('btn-clear-matches')?.addEventListener('click', clearAllMatches);
  document.getElementById('btn-banner-clear')?.addEventListener('click', clearAllMatches);
  document.getElementById('btn-modal-clear')?.addEventListener('click', async () => {
    await clearAllMatches();
    closeModal();
  });

  document.getElementById('btn-open-import')?.addEventListener('click', openModal);
  document.getElementById('btn-close-modal')?.addEventListener('click', closeModal);
  document.getElementById('btn-cancel-import')?.addEventListener('click', () => {
    state.importCancelRequested = true;
  });
  document.getElementById('import-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'import-modal') closeModal();
  });
  document.getElementById('btn-load-demo')?.addEventListener('click', async () => {
    await setDataset(createDemoDataset(), true, false);
    closeModal();
  });

  // File & folder pickers (clone FileList BEFORE clearing input.value!)
  const inputRec = document.getElementById('input-rec-files');
  const inputFolder = document.getElementById('input-export-folder');
  const inputLoose = document.getElementById('input-loose-files');

  document.getElementById('pick-rec-btn')?.addEventListener('click', (e) => { e.stopPropagation(); inputRec?.click(); });
  document.getElementById('pick-folder-btn')?.addEventListener('click', (e) => { e.stopPropagation(); inputFolder?.click(); });
  document.getElementById('pick-loose-btn')?.addEventListener('click', (e) => { e.stopPropagation(); inputLoose?.click(); });

  for (const inp of [inputRec, inputFolder, inputLoose]) {
    if (!inp) continue;
    inp.addEventListener('change', (e) => {
      const picked = Array.from(e.target.files || []);
      e.target.value = '';
      if (picked.length) handleIncomingFiles(picked);
    });
  }

  // Modal dropzone (clicking background opens folder picker; dropping supports multiple folders!)
  const dz = document.getElementById('modal-dropzone');
  const overlay = document.getElementById('global-drag-overlay');
  let dragDepth = 0;

  if (dz) {
    dz.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('input')) return;
      inputFolder?.click();
    });
    dz.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dz.classList.add('dragover');
    });
    dz.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      dz.classList.add('dragover');
    });
    dz.addEventListener('dragleave', (e) => {
      if (!dz.contains(e.relatedTarget)) dz.classList.remove('dragover');
    });
    dz.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth = 0;
      overlay?.classList.remove('active');
      dz.classList.remove('dragover');
      const files = await collectDroppedFiles(e.dataTransfer);
      if (files.length) handleIncomingFiles(files);
    });
  }

  // Full-window drag and drop (supports dragging multiple Match folders at once!)
  const hasFilesDrag = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  const isModalOpen = () => document.getElementById('import-modal')?.classList.contains('open');

  window.addEventListener('dragenter', (e) => {
    if (hasFilesDrag(e)) {
      dragDepth++;
      if (!isModalOpen()) overlay?.classList.add('active');
    }
  });
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) overlay?.classList.remove('active');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    overlay?.classList.remove('active');
    if (e.target.closest('#modal-dropzone')) return;
    const files = await collectDroppedFiles(e.dataTransfer);
    if (files.length) handleIncomingFiles(files);
  });

  // Keyboard shortcuts: Escape closes modal, Space toggles 2D Replay
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isModalOpen()) {
      closeModal();
      return;
    }
    if (state.activeTab === 'replay' && e.code === 'Space' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      document.getElementById('rp-play')?.click();
    }
  });

  // Restore any user-imported matches from local IndexedDB; start cleanly empty if none exist (no preloaded demo!)
  const savedRounds = await loadRoundsFromDB();
  if (savedRounds.length > 0) {
    await setDataset(organizeDataset(savedRounds), false, false);
  } else {
    await setDataset(emptyDataset(), false, false);
  }

  // Initialize Go WASM .rec decoder in background
  const badge = document.getElementById('wasm-badge');
  wasmBridge.init().then((ok) => {
    if (ok) {
      badge.classList.add('ready');
      badge.textContent = 'WASM .rec READY';
      badge.title = `${wasmBridge.version} loaded — drop raw MatchReplay folders or .rec files directly`;
    } else {
      badge.textContent = 'CSV / XLSX MODE';
      badge.title = `WASM unavailable (${wasmBridge.error}).`;
    }
  });
}

document.addEventListener('DOMContentLoaded', initUI);
