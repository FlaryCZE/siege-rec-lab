// app.js — Main state controller: Season separation, Match Log, Multi-Alias Player Profiles
// (Flary.RJCT + UncleRemix/TotallyNotRemix), Manual Ranked 2.0 RP/Rank tracking, and bulk folder import.

import { collectDroppedFiles, ingestFiles, mergeDatasets, organizeDataset, removeMatchFromDataset } from './parser.js?v=4';
import { RecExportWasmBridge } from './wasm-bridge.js?v=4';
import { createDemoDataset } from './sample-data.js?v=4';
import { computeAnalytics } from './analytics.js?v=4';
import {
  loadTrackedProfiles, saveTrackedProfiles,
  loadRpStore, setMatchRpDelta, setSeasonStartRp, seasonSortKey,
  loadRoundsFromDB, saveRoundsToDB, clearRoundsFromDB,
} from './storage.js?v=4';
import { resolveProfileLabelsInDataset } from './profiles.js?v=4';
import { renderMatchLogView } from './render-matchlog.js?v=4';
import { renderProfilesView } from './render-profiles.js?v=4';
import { renderOverview } from './render-overview.js?v=4';
import { renderHeatmapView } from './render-heatmap.js?v=4';
import { renderReplayView, stopReplayLoop } from './render-replay.js?v=4';
import { renderWeaponsView } from './render-weapons.js?v=4';
import { renderPacingView } from './render-pacing.js?v=4';
import { renderIntelView } from './render-intel.js?v=4';

const wasmBridge = new RecExportWasmBridge('./wasm/recexport.wasm');

const emptyDataset = () => ({ matches: [], rounds: [], hasIdentity: false });

const state = {
  dataset: emptyDataset(),
  isDemo: false,
  activeTab: 'matchlog',
  seasonFilter: 'all',
  matchFilter: 'all',
  sideFilter: 'all',
  playerFilter: 'all', // 'all', 'P#', or 'profile:<name>'
  resolvedPlayerFilter: 'all', // 'all', 'P#', or Set<string>
  anonymize: false,
  trackedProfiles: loadTrackedProfiles(), // Pre-seeded: Flary.RJCT + UncleRemix (aka TotallyNotRemix)
  rpStore: loadRpStore(),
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

state.activeProfile = state.trackedProfiles[0]?.name || 'Flary.RJCT';
state.matchLog.perspective = state.trackedProfiles[0]?.name || 'Flary.RJCT';

function getSeasonFilteredMatches() {
  const all = state.dataset?.matches || [];
  if (state.seasonFilter === 'all') return all;
  return all.filter((m) => (m.season || 'Unknown') === state.seasonFilter);
}

function getActiveMatchObj() {
  const matches = getSeasonFilteredMatches();
  if (state.matchFilter === 'all') return matches[0] || null;
  return matches.find((m) => m.key === state.matchFilter) || null;
}

function getFilteredRounds() {
  const matches = getSeasonFilteredMatches();
  if (state.matchFilter === 'all') return matches.flatMap((m) => m.rounds);
  const m = matches.find((x) => x.key === state.matchFilter);
  return m ? m.rounds : [];
}

function resolveCurrentPlayerFilter() {
  const pf = state.playerFilter;
  if (!pf || pf === 'all') return 'all';
  if (pf.startsWith('profile:')) {
    const profName = pf.slice('profile:'.length);
    const profObj = state.trackedProfiles.find((p) => p.name.toLowerCase() === profName.toLowerCase()) || { name: profName, aliases: [] };
    const labels = resolveProfileLabelsInDataset(state.dataset, profObj);
    return labels.size > 0 ? labels : new Set(['__none__']);
  }
  return pf;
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
    return getSeasonFilteredMatches().some((mx) => mx.recordedBy === playerLabel);
  }
  return false;
}

function findTrackedProfile(name) {
  if (!name) return null;
  const q = String(name).trim().toLowerCase();
  return state.trackedProfiles.find((p) =>
    p.name.toLowerCase() === q ||
    (p.aliases || []).some((a) => a.toLowerCase() === q)) || null;
}

function isTracked(name) {
  return Boolean(findTrackedProfile(name));
}

function toggleTrackPlayer(name) {
  const clean = String(name || '').trim();
  if (!clean) return;
  const existing = findTrackedProfile(clean);
  if (existing) {
    state.trackedProfiles = saveTrackedProfiles(
      state.trackedProfiles.filter((p) => p.name.toLowerCase() !== existing.name.toLowerCase()),
    );
  } else {
    state.trackedProfiles = saveTrackedProfiles([...state.trackedProfiles, { name: clean, aliases: [] }]);
  }
  syncSelectors();
  renderActiveView();
}

function addProfileAlias(profileName, alias) {
  const cleanAlias = String(alias || '').trim();
  if (!cleanAlias) return;
  state.trackedProfiles = saveTrackedProfiles(state.trackedProfiles.map((p) => {
    if (p.name.toLowerCase() !== profileName.toLowerCase()) return p;
    return { name: p.name, aliases: [...(p.aliases || []), cleanAlias] };
  }));
  syncSelectors();
  renderActiveView();
}

function removeProfileAlias(profileName, alias) {
  state.trackedProfiles = saveTrackedProfiles(state.trackedProfiles.map((p) => {
    if (p.name.toLowerCase() !== profileName.toLowerCase()) return p;
    return { name: p.name, aliases: (p.aliases || []).filter((a) => a.toLowerCase() !== alias.toLowerCase()) };
  }));
  syncSelectors();
  renderActiveView();
}

function openProfile(name) {
  const found = findTrackedProfile(name);
  state.activeProfile = found ? found.name : name;
  state.activeTab = 'profiles';
  renderActiveView();
}

function setSeasonFilter(season) {
  state.seasonFilter = season || 'all';
  state.matchFilter = 'all';
  state.heatmap.map = null;
  state.replay.roundId = getFilteredRounds()[0]?.id || null;
  state.replay.t = null;
  syncSelectors();
  renderActiveView();
}

function syncSelectors() {
  const seasonSel = document.getElementById('filter-season');
  const matchSel = document.getElementById('filter-match');
  const playerSel = document.getElementById('filter-player');
  const privacyBtn = document.getElementById('btn-privacy');
  const clearBtn = document.getElementById('btn-clear-matches');
  const datasetPill = document.getElementById('dataset-pill');
  const banner = document.getElementById('status-banner');

  const allMatches = state.dataset?.matches || [];
  const seasons = Array.from(new Set(allMatches.map((m) => m.season || 'Unknown')))
    .sort((a, b) => seasonSortKey(b) - seasonSortKey(a));
  if (state.seasonFilter !== 'all' && !seasons.includes(state.seasonFilter)) {
    state.seasonFilter = 'all';
  }
  if (seasonSel) {
    seasonSel.innerHTML = `<option value="all">All Seasons (${seasons.length})</option>` +
      seasons.map((sn) => {
        const cnt = allMatches.filter((m) => (m.season || 'Unknown') === sn).length;
        return `<option value="${sn}" ${state.seasonFilter === sn ? 'selected' : ''}>${sn} (${cnt}M)</option>`;
      }).join('');
    seasonSel.value = state.seasonFilter;
  }

  const matches = getSeasonFilteredMatches();
  if (matchSel) {
    matchSel.innerHTML = `<option value="all">All Matches (${matches.length})</option>` +
      matches.map((m) => {
        const score = m.finalScore ? `${m.finalScore.team0}-${m.finalScore.team1}` : `${m.rounds.length}R`;
        const mapClean = String(m.map || 'Map').replace(/Y\d+$/, '');
        return `<option value="${m.key}" ${state.matchFilter === m.key ? 'selected' : ''}>${mapClean} (${score}) · ${m.season || ''}</option>`;
      }).join('');
    if (state.matchFilter !== 'all' && !matches.some((m) => m.key === state.matchFilter)) {
      state.matchFilter = 'all';
    }
    matchSel.value = state.matchFilter;
  }

  const rounds = getFilteredRounds();
  const playerSet = new Set();
  for (const r of rounds) for (const p of r.players) if (p.player) playerSet.add(p.player);
  const players = Array.from(playerSet).sort((a, b) => {
    const na = parseInt(a.replace(/\D/g, ''), 10) || 999;
    const nb = parseInt(b.replace(/\D/g, ''), 10) || 999;
    return na - nb || a.localeCompare(b);
  });

  if (playerSel) {
    const profileOpts = state.trackedProfiles.map((tp) => {
      const val = `profile:${tp.name}`;
      const aliasTxt = tp.aliases?.length ? ` (+${tp.aliases.join(', ')})` : '';
      return `<option value="${val}" ${state.playerFilter === val ? 'selected' : ''}>★ ${tp.name}${aliasTxt}</option>`;
    }).join('');
    const lobbyOpts = players.map((pl) => `<option value="${pl}" ${state.playerFilter === pl ? 'selected' : ''}>${getDisplayName(pl)}${isRecordedBy(pl) ? ' (You)' : ''}</option>`).join('');
    playerSel.innerHTML = `<option value="all">All Players</option>` +
      (profileOpts ? `<optgroup label="Tracked Profiles">${profileOpts}</optgroup>` : '') +
      (lobbyOpts ? `<optgroup label="Lobby Players">${lobbyOpts}</optgroup>` : '');

    const validProfile = state.playerFilter.startsWith('profile:') &&
      state.trackedProfiles.some((tp) => `profile:${tp.name}` === state.playerFilter);
    if (state.playerFilter !== 'all' && !validProfile && !playerSet.has(state.playerFilter)) {
      state.playerFilter = 'all';
    }
    playerSel.value = state.playerFilter;
  }

  if (privacyBtn) {
    privacyBtn.classList.toggle('active', state.anonymize);
    privacyBtn.textContent = state.anonymize ? 'Privacy: P1–P10' : (state.dataset?.hasIdentity ? 'Names: Visible' : 'Privacy: P1–P10');
  }

  if (clearBtn) clearBtn.style.display = allMatches.length > 0 ? 'inline-flex' : 'none';

  if (datasetPill) {
    if (allMatches.length === 0) {
      datasetPill.innerHTML = `<span class="tag tag-neutral">EMPTY</span><span>0 matches</span>`;
    } else if (state.isDemo) {
      datasetPill.innerHTML = `<span class="tag tag-warn">SAMPLE DEMO</span><span>${matches.length}M · ${rounds.length}R</span>`;
    } else {
      datasetPill.innerHTML = `<span class="tag tag-good">LOCAL LOG</span><span>${matches.length}M · ${rounds.length}R</span>`;
    }
  }

  if (banner) banner.style.display = state.isDemo && allMatches.length > 0 ? 'flex' : 'none';
}

function renderActiveView() {
  const rounds = getFilteredRounds();
  state.resolvedPlayerFilter = resolveCurrentPlayerFilter();
  const analytics = computeAnalytics(rounds, {
    sideFilter: state.sideFilter,
    playerFilter: state.resolvedPlayerFilter,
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
    const m = state.dataset?.matches.find((x) => x.key === matchKey);
    if (m && state.seasonFilter !== 'all' && (m.season || 'Unknown') !== state.seasonFilter) {
      state.seasonFilter = 'all';
    }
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

  const openPlayerHeatmap = (profileObj) => {
    state.matchFilter = 'all';
    const tracked = findTrackedProfile(profileObj?.name || profileObj);
    if (tracked) {
      state.playerFilter = `profile:${tracked.name}`;
    } else {
      const labels = resolveProfileLabelsInDataset(state.dataset, profileObj);
      state.playerFilter = labels.size ? Array.from(labels)[0] : 'all';
    }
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
      onSetSeason: setSeasonFilter,
      onSetMatchRp: (profName, matchKey, delta) => {
        state.rpStore = setMatchRpDelta(state.rpStore, profName, matchKey, delta);
        renderActiveView();
      },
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
        const found = findTrackedProfile(name);
        state.activeProfile = found ? found.name : name;
        renderActiveView();
      },
      onAddTracked: (name) => {
        const existing = findTrackedProfile(name);
        if (!existing) {
          state.trackedProfiles = saveTrackedProfiles([...state.trackedProfiles, { name, aliases: [] }]);
        }
        state.activeProfile = existing ? existing.name : name;
        syncSelectors();
        renderActiveView();
      },
      onRemoveTracked: (name) => {
        state.trackedProfiles = saveTrackedProfiles(state.trackedProfiles.filter((t) => t.name.toLowerCase() !== name.toLowerCase()));
        if (state.activeProfile?.toLowerCase() === name.toLowerCase()) {
          state.activeProfile = state.trackedProfiles[0]?.name || '';
        }
        syncSelectors();
        renderActiveView();
      },
      onAddAlias: addProfileAlias,
      onRemoveAlias: removeProfileAlias,
      onSetSeason: setSeasonFilter,
      onSetMatchRp: (profName, matchKey, delta) => {
        state.rpStore = setMatchRpDelta(state.rpStore, profName, matchKey, delta);
        renderActiveView();
      },
      onSetSeasonStartRp: (profName, season, startRp) => {
        state.rpStore = setSeasonStartRp(state.rpStore, profName, season, startRp);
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
  state.seasonFilter = 'all';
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
  if (bar) bar.style.width = `${pct}%`;
  if (txt) txt.textContent = label || (total > 0 ? `Processing ${current} / ${total} (${pct}%)` : 'Preparing…');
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
    playerFilter: resolveCurrentPlayerFilter(),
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
  document.getElementById('import-modal')?.classList.add('open');
}

function closeModal() {
  document.getElementById('import-modal')?.classList.remove('open');
}

async function initUI() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      renderActiveView();
    });
  });

  document.getElementById('filter-season')?.addEventListener('change', (e) => {
    setSeasonFilter(e.target.value);
  });

  document.getElementById('filter-match')?.addEventListener('change', (e) => {
    state.matchFilter = e.target.value;
    state.heatmap.map = null;
    state.replay.roundId = getFilteredRounds()[0]?.id || null;
    state.replay.t = null;
    syncSelectors();
    renderActiveView();
  });

  document.getElementById('filter-player')?.addEventListener('change', (e) => {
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

  const dz = document.getElementById('modal-dropzone');
  const overlay = document.getElementById('global-drag-overlay');
  let dragDepth = 0;

  if (dz) {
    dz.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('input')) return;
      inputFolder?.click();
    });
    dz.addEventListener('dragenter', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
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

  // Restore saved matches from IndexedDB (starts empty if none exist)
  const savedRounds = await loadRoundsFromDB();
  if (savedRounds.length > 0) {
    await setDataset(organizeDataset(savedRounds), false, false);
  } else {
    await setDataset(emptyDataset(), false, false);
  }

  const badge = document.getElementById('wasm-badge');
  wasmBridge.init().then((ok) => {
    if (!badge) return;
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
