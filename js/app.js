// app.js — Main state controller: Season separation, Match Log, Multi-Alias Player Profiles
// (Flary.RJCT + UncleRemix/TotallyNotRemix), Live Ubisoft Ranked 2.0 RP/Rank, Local IndexedDB & Website Cloud Sync.

import { collectDroppedFiles, ingestFiles, mergeDatasets, organizeDataset, removeMatchFromDataset } from './parser.js?v=25';
import { RecExportWasmBridge } from './wasm-bridge.js?v=25';
import { createDemoDataset } from './sample-data.js?v=25';
import { computeAnalytics, bindRatingPopoverDelegation } from './analytics.js?v=25';
import {
  allProfileHandles,
  loadTrackedProfiles, saveTrackedProfiles, mergeTrackedProfiles,
  loadRpStore, saveRpStore, mergeRpStores, seasonSortKey,
  loadCloudConfig, saveCloudConfig, loadLiveRanks, saveLiveRanks,
  loadBanCache, saveBanCache,
  isDeferred, loadTelemetry, loadRoundsFromDB, saveRoundsToDB, clearRoundsFromDB,
  loadAccentTheme, saveAccentTheme,
} from './storage.js?v=27';
import {
  loadSiteConfig, normalizeApiUrl, testConnection, pullFromCloud,
  pushMatchToCloud, deleteMatchFromCloud, clearCloudMatches, pushMetaToCloud,
  syncLiveRanks, fetchStatsCcMatch, getAllCachedStatsCcMatches,
  compressCloudMatches, checkCloudBans,
  downloadBackupJSON, parseBackupJSON,
  autoMatchStatsCcRp, enrichDatasetWithStatsCc, computeLobbyRanksFromCcMatch,
} from './cloud.js?v=25';
import { resolveProfileLabelsInDataset, collectScanProfileIds, getAllKnownPlayers } from './profiles.js?v=25';
import { renderHomeView } from './render-home.js?v=25';
import { renderMatchLogView } from './render-matchlog.js?v=25';
import { renderProfilesView } from './render-profiles.js?v=25';
import { renderOverview } from './render-overview.js?v=25';
import { renderHeatmapView } from './render-heatmap.js?v=25';
import { renderReplayView, stopReplayLoop } from './render-replay.js?v=27';
import { renderWeaponsView } from './render-weapons.js?v=25';
import { renderPacingView } from './render-pacing.js?v=25';
import { renderIntelView } from './render-intel.js?v=25';
import { renderInfoView } from './render-info.js?v=25';
import { renderCompareView } from './render-compare.js?v=25';
import { openStatsCcMatchModal, closeStatsCcMatchModal, isStatsCcMatchModalOpen } from './render-scoreboard-modal.js?v=25';
import { openScoutModal, closeScoutModal, isScoutModalOpen } from './render-scout-modal.js?v=25';
import { openShareCardModal, closeShareCardModal } from './recap-card.js?v=25';
import { createCommandPalette, buildPaletteItems } from './command-palette.js?v=25';
import { parseHashRoute, buildHashFromState, buildPageTitle } from './router.js?v=25';

const wasmBridge = new RecExportWasmBridge('./wasm/recexport.wasm');

const emptyDataset = () => ({ matches: [], rounds: [], hasIdentity: false });

const state = {
  rawDataset: emptyDataset(), // Pure .rec rounds (saved locally & synced to cloud)
  dataset: emptyDataset(),    // Enriched dataset (with missing disconnected rounds & lobby ranks from stats.cc)
  isDemo: false,
  activeTab: 'home',
  seasonFilter: 'all',
  matchFilter: 'all',
  sideFilter: 'all',
  playerFilter: 'all', // 'all', 'P#', or 'profile:<name>'
  resolvedPlayerFilter: 'all', // 'all', 'P#', or Set<string>
  anonymize: false,
  trackedProfiles: loadTrackedProfiles(), // Pre-seeded: Flary.RJCT + UncleRemix (aka TotallyNotRemix)
  rpStore: loadRpStore(),
  matchMetaMap: {}, // Read-only verified stats.cc match meta (queue, ±RP, rankAfter) per .rec matchKey
  ccToRecKey: {},   // stats.cc match UUID -> local .rec matchKey
  ccMatchDetails: getAllCachedStatsCcMatches(), // statsCcMatchId -> compacted stats.cc MatchDetails (backfill + lobby ranks)
  ccBackfillAttempted: new Set(),
  cloudConfig: loadCloudConfig(),
  siteConfigApiUrl: '',
  effectiveApiUrl: '',
  cloudConnected: false,
  cloudHasUbisoft: false,
  cloudStorage: null,
  cloudSyncing: false,
  cloudPullProgress: '',
  rankSyncing: false,
  banCache: loadBanCache(),
  banScanning: false,
  banScanMessage: '',
  liveRanks: loadLiveRanks(),
  localSaveState: 'idle', // 'idle' | 'saving' | 'saved' | 'error'
  localSaveError: '',
  activeProfile: null,
  profileSubTab: 'overview',
  profileQueueFilter: 'all',
  matchLog: {
    search: '',
    map: 'all',
    queue: 'all',
    result: 'all',
    sort: 'newest',
    perspective: '',
    expandedKey: null,
  },
  scoreboardSort: { key: 'rating', dir: 'desc' },
  heatmap: {
    map: null,
    layer: 'deaths',
    floor: 'all',
    radius: 34,
    intensity: 0.95,
    onlyOpening: false,
    showMarkers: true,
    showSightlines: true,
    showPanels: true,
    showCameras: true,
    showBlueprint: true,
    blueprintOpacity: 0.65,
  },
  pacingSwingFilter: 'all',
  compare: {
    subTab: 'h2h',
    mode: 'players',
    playerA: '',
    playerB: '',
    seasonPlayer: '',
    seasonA: '',
    seasonB: '',
    banStack: [],
    banSharedOnly: false,
  },
  replay: {
    roundId: null,
    floor: 'all',
    t: null,
    playing: false,
    speed: 1,
    showTrails: true,
    showCones: true,
    showMap: true,
    mapOpacity: 0.78,
    zoom: 1,
    panX: 0,
    panY: 0,
    showAlign: false,
  },
  healthRoundId: null,
  importCancelRequested: false,
};

state.effectiveApiUrl = state.cloudConfig.apiUrl || '';
state.activeProfile = state.trackedProfiles[0]?.name || 'Flary.RJCT';
state.matchLog.perspective = state.trackedProfiles[0]?.name || 'Flary.RJCT';

// ---- Hash Sublink Router & Browser Back/Forward History ----
let activeOverlay = null; // null | { type: 'scoreboard', matchId, preview } | { type: 'cloud' } | { type: 'import' }
let overlayPushedInSession = false;
let lastSyncedHash = '';
let isApplyingRoute = false;
let pendingDeepRoute = null;

function syncNavTabHrefs() {
  document.querySelectorAll('.tab-btn[data-tab]').forEach((el) => {
    if (el.tagName !== 'A') return;
    const tab = el.dataset.tab;
    const targetHash = buildHashFromState({
      ...state,
      activeTab: tab,
    });
    el.setAttribute('href', targetHash);
  });
  const brand = document.getElementById('brand-home');
  if (brand && brand.tagName === 'A') {
    brand.setAttribute('href', buildHashFromState({ ...state, activeTab: 'home' }));
  }
}

function syncRoute({ push = false, replace = false } = {}) {
  if (isApplyingRoute) return;
  const nextHash = buildHashFromState(state, activeOverlay);
  document.title = buildPageTitle(state, activeOverlay);
  syncNavTabHrefs();
  if (nextHash === window.location.hash) {
    lastSyncedHash = nextHash;
    return;
  }
  if (push) {
    window.history.pushState({ hash: nextHash }, '', nextHash);
    lastSyncedHash = nextHash;
  } else if (replace) {
    window.history.replaceState({ hash: nextHash }, '', nextHash);
    lastSyncedHash = nextHash;
  }
}

function closeOverlayDomOnly() {
  closeStatsCcMatchModal();
  closeScoutModal();
  document.getElementById('cloud-modal')?.classList.remove('open');
  const banner = document.getElementById('import-target-banner');
  if (banner) banner.style.display = 'none';
  document.getElementById('import-modal')?.classList.remove('open');
}

function closeOverlaySilently() {
  closeOverlayDomOnly();
  activeOverlay = null;
  overlayPushedInSession = false;
}

function syncCachedCcIntoState() {
  const cached = getAllCachedStatsCcMatches();
  let added = false;
  for (const [id, m] of Object.entries(cached)) {
    if (!state.ccMatchDetails[id]) {
      state.ccMatchDetails[id] = m;
      added = true;
    }
  }
  if (added && !state.isDemo) {
    state.dataset = enrichDatasetWithStatsCc(state.rawDataset, state.ccMatchDetails, state.matchMetaMap);
    renderActiveView();
  }
}

function requestCloseOverlay(expectedType = null) {
  if (expectedType === 'scoreboard') syncCachedCcIntoState();
  if (expectedType && activeOverlay?.type !== expectedType) {
    closeOverlayDomOnly();
    return;
  }
  if (overlayPushedInSession && activeOverlay) {
    overlayPushedInSession = false;
    window.history.back();
    return;
  }
  closeOverlaySilently();
  syncRoute({ replace: true });
}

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

function getEffectiveApiUrl() {
  const url = normalizeApiUrl(state.cloudConfig?.apiUrl || state.siteConfigApiUrl || '');
  state.effectiveApiUrl = url;
  return url;
}

function canAutoWriteCloud() {
  return Boolean(getEffectiveApiUrl() && state.cloudConfig?.autoSync && !state.isDemo);
}

function appendCloudLog(msg) {
  const el = document.getElementById('cloud-log');
  if (!el) return;
  el.classList.add('visible');
  const line = document.createElement('div');
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  el.appendChild(line);
  el.scrollTop = el.scrollHeight;
}

function updateCloudUI() {
  const dot = document.getElementById('cloud-dot');
  const tag = document.getElementById('cloud-status-tag');
  const localEl = document.getElementById('cloud-local-status');
  const apiUrl = getEffectiveApiUrl();

  if (dot) {
    dot.classList.toggle('syncing', state.cloudSyncing || state.rankSyncing);
    dot.classList.toggle('connected', !state.cloudSyncing && !state.rankSyncing && state.cloudConnected);
  }
  if (tag) {
    if (state.cloudSyncing || state.rankSyncing) {
      tag.className = 'tag tag-warn';
      tag.textContent = 'SYNCING…';
    } else if (state.cloudConnected) {
      tag.className = 'tag tag-good';
      tag.textContent = state.cloudHasUbisoft ? 'CLOUD + LIVE RANK' : 'CLOUD CONNECTED';
    } else if (apiUrl) {
      tag.className = 'tag tag-warn';
      tag.textContent = 'CONFIGURED';
    } else {
      tag.className = 'tag tag-neutral';
      tag.textContent = 'NOT CONNECTED';
    }
  }
  if (localEl) {
    const mCount = state.dataset?.matches?.length || 0;
    const rCount = state.dataset?.rounds?.length || 0;
    if (state.isDemo) {
      localEl.textContent = `Demo mode (${mCount}M · ${rCount}R — not written to storage)`;
    } else if (state.localSaveState === 'saving') {
      localEl.textContent = `Saving ${mCount} match(es) (${rCount} rounds) to browser IndexedDB…`;
    } else if (state.localSaveState === 'error') {
      localEl.textContent = `Browser IndexedDB error: ${state.localSaveError || 'Storage blocked'} — use Export Backup (.json)`;
    } else if (mCount === 0) {
      localEl.textContent = 'Empty — 0 matches saved locally';
    } else {
      localEl.textContent = `Saved in browser IndexedDB · ${mCount} match${mCount === 1 ? '' : 'es'} (${rCount} rounds)`;
    }
  }

  const storageRow = document.getElementById('cloud-storage-row');
  const storageTxt = document.getElementById('cloud-storage-text');
  const storageFill = document.getElementById('cloud-storage-fill');
  const compressBtn = document.getElementById('btn-cloud-compress');
  const st = state.cloudStorage;
  if (storageRow && storageTxt) {
    if (state.cloudConnected && st) {
      storageRow.style.display = 'block';
      const mbStored = st.totalStoredBytes ? (st.totalStoredBytes / (1024 * 1024)).toFixed(2) : null;
      const mbRaw = st.totalRawBytes ? (st.totalRawBytes / (1024 * 1024)).toFixed(2) : null;
      const ratioStr = st.compressionRatio && st.compressionRatio > 1.1 ? ` (${st.compressionRatio}× gzip)` : '';
      const pct = st.estimatedCapacityMatches ? Math.min(100, (st.totalMatches / st.estimatedCapacityMatches) * 100) : 0;
      storageTxt.textContent = mbStored
        ? `Cloud KV: ${st.totalMatches} / ~${st.estimatedCapacityMatches.toLocaleString()} matches · ${mbStored} MB stored${mbRaw ? ` from ${mbRaw} MB` : ''}${ratioStr}`
        : `Cloud KV: ${st.totalMatches} match(es) stored (${st.compressedMatches} gzipped, ${st.uncompressedMatches} legacy)`;
      if (storageFill) {
        storageFill.style.width = `${Math.max(st.totalMatches ? 2 : 0, pct).toFixed(1)}%`;
        storageFill.style.background = pct > 80 ? 'var(--bad)' : pct > 55 ? 'var(--warn)' : 'var(--good)';
      }
      if (compressBtn) {
        compressBtn.style.display = st.uncompressedMatches > 0 ? 'inline-flex' : 'none';
        compressBtn.textContent = `Compress ${st.uncompressedMatches} Legacy Match${st.uncompressedMatches === 1 ? '' : 'es'} (~10×)`;
      }
    } else {
      storageRow.style.display = 'none';
    }
  }
}

let metaSyncTimer = null;
function scheduleCloudMetaSync() {
  if (!canAutoWriteCloud()) return;
  clearTimeout(metaSyncTimer);
  metaSyncTimer = setTimeout(async () => {
    try {
      await pushMetaToCloud(getEffectiveApiUrl(), state.cloudConfig.syncSecret, {
        trackedProfiles: state.trackedProfiles,
        rpStore: state.rpStore,
      });
    } catch (err) {
      appendCloudLog(`Meta sync skipped: ${err.message || err}`);
    }
  }, 500);
}

async function pushMatchesSequential(matches, { logFn = appendCloudLog } = {}) {
  const apiUrl = getEffectiveApiUrl();
  if (!apiUrl) throw new Error('No Worker API URL configured.');
  state.cloudSyncing = true;
  updateCloudUI();
  syncSelectors();
  let pushed = 0;
  try {
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      logFn?.(`Saving to website cloud (${i + 1}/${matches.length}): ${m.map} (${m.rounds.length}R)…`);
      await loadTelemetry(m.rounds);
      await pushMatchToCloud(apiUrl, state.cloudConfig.syncSecret, m);
      pushed++;
    }
    await pushMetaToCloud(apiUrl, state.cloudConfig.syncSecret, {
      trackedProfiles: state.trackedProfiles,
      rpStore: state.rpStore,
    });
    state.cloudConnected = true;
    try {
      const h = await testConnection(apiUrl);
      if (h?.storage) state.cloudStorage = h.storage;
    } catch {}
    logFn?.(`Saved ${pushed} match(es) + tracked profiles to website cloud!`);
    return { ok: true, pushed };
  } finally {
    state.cloudSyncing = false;
    updateCloudUI();
    syncSelectors();
  }
}

async function pullWebsiteCloud({ logFn = appendCloudLog, silent = false } = {}) {
  const apiUrl = getEffectiveApiUrl();
  if (!apiUrl) return { ok: false, error: 'No Worker API URL configured.' };
  state.cloudSyncing = true;
  state.cloudPullProgress = 'Connecting…';
  updateCloudUI();
  syncSelectors();
  try {
    const health = await testConnection(apiUrl);
    state.cloudConnected = Boolean(health.ok);
    state.cloudHasUbisoft = Boolean(health.hasRankApi || health.hasUbisoftAuth);
    if (health.storage) state.cloudStorage = health.storage;

    const existingKeys = new Set();
    if (!state.isDemo) {
      for (const m of state.rawDataset?.matches || []) {
        if (m.key) existingKeys.add(m.key);
        for (const sk of m.sourceMatchKeys || []) existingKeys.add(sk);
      }
    }
    const remote = await pullFromCloud(apiUrl, {
      existingKeys,
      onProgress: ({ loaded, total }) => {
        state.cloudPullProgress = `${loaded}/${total}`;
        syncSelectors();
      },
    });
    if (remote.storage) state.cloudStorage = remote.storage;
    if (remote.trackedProfiles?.length) {
      state.trackedProfiles = saveTrackedProfiles(mergeTrackedProfiles(state.trackedProfiles, remote.trackedProfiles));
    }
    if (remote.rpStore) {
      state.rpStore = saveRpStore(mergeRpStores(state.rpStore, remote.rpStore));
    }
    if (remote.liveRanks && Object.keys(remote.liveRanks).length) {
      state.liveRanks = saveLiveRanks({ ...state.liveRanks, ...remote.liveRanks });
    }

    if (remote.rounds.length > 0) {
      const remoteDs = organizeDataset(remote.rounds);
      const baseDs = state.isDemo ? emptyDataset() : state.rawDataset;
      const merged = mergeDatasets(baseDs, remoteDs);
      await setDataset(merged.dataset, false, true, { preserveRoute: true });
      if (!silent) {
        logFn?.(`Pulled ${remote.fetchedMatches} new match(es) from website cloud (${merged.addedRounds} round(s) merged · ${remote.matchCount} total on website).`);
      }
    } else if (!silent) {
      applyAutoMatchedRp();
      logFn?.(remote.matchCount > 0
        ? `Already up to date (${remote.matchCount} match(es) on website cloud).`
        : 'Connected to website cloud (0 matches stored on server yet).');
      syncSelectors();
      renderActiveView();
    } else {
      applyAutoMatchedRp();
      syncSelectors();
      renderActiveView();
    }
    return { ok: true, matchCount: remote.matchCount };
  } catch (err) {
    if (!silent) logFn?.(`Cloud pull failed: ${err.message || err}`);
    return { ok: false, error: err.message || String(err) };
  } finally {
    state.cloudSyncing = false;
    state.cloudPullProgress = '';
    updateCloudUI();
    syncSelectors();
  }
}

function isUuidStr(s) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || '').trim());
}

// Automatically fetch cached stats.cc match details for logged matches (missing-round stitching + 10-player lobby ranks)
async function backfillIncompleteMatchesFromStatsCc() {
  if (state.isDemo) return;
  const apiUrl = getEffectiveApiUrl();
  if (!apiUrl) return;

  // Hydrate any newly cached match details from localStorage first
  const localCached = getAllCachedStatsCcMatches();
  for (const [id, m] of Object.entries(localCached)) {
    if (!state.ccMatchDetails[id]) state.ccMatchDetails[id] = m;
  }

  // Collect stats.cc match IDs to fetch: prioritize logged .rec matches, then recent stats.cc-only matches
  const toFetch = [];
  const queuedIds = new Set();
  const enqueue = (ccId) => {
    if (!ccId || queuedIds.has(ccId) || state.ccMatchDetails[ccId] || state.ccBackfillAttempted.has(ccId)) return;
    queuedIds.add(ccId);
    toFetch.push(ccId);
  };

  for (const m of state.rawDataset?.matches || []) {
    const ccId = state.matchMetaMap[m.key]?.statsCcMatchId || (isUuidStr(m.matchId) ? m.matchId : null);
    if (ccId) enqueue(ccId);
  }

  // Also include up to 8 most recent stats.cc-only matches across tracked profiles so their rows show avg lobby rank too
  const ccOnlyCandidates = [];
  for (const tp of state.trackedProfiles || []) {
    for (const h of allProfileHandles(tp)) {
      const lr = state.liveRanks?.[h.toLowerCase()];
      for (const rm of lr?.recentMatches || []) {
        if (rm?.id && !state.ccToRecKey[rm.id]) {
          ccOnlyCandidates.push({ id: rm.id, ts: Date.parse(rm.startedAt || rm.endedAt || '') || 0 });
        }
      }
    }
  }
  ccOnlyCandidates.sort((a, b) => b.ts - a.ts);
  for (const c of ccOnlyCandidates.slice(0, 8)) enqueue(c.id);

  let fetchedAny = false;
  for (const ccId of toFetch.slice(0, 14)) {
    state.ccBackfillAttempted.add(ccId);
    try {
      const res = await fetchStatsCcMatch(apiUrl, ccId);
      if (res?.match) {
        state.ccMatchDetails[ccId] = res.match;
        fetchedAny = true;
      }
    } catch {
      // Silently ignore if match unavailable or offline
    }
  }

  // Log compact lobbyRanks snapshot directly onto the match info (round[0].info.lobbyRanks) so it persists locally
  let loggedNewLobbyRanks = false;
  for (const m of state.rawDataset?.matches || []) {
    const firstR = m.rounds?.[0];
    if (!firstR || firstR.info?.lobbyRanks) continue;
    const ccId = state.matchMetaMap[m.key]?.statsCcMatchId || (isUuidStr(m.matchId) ? m.matchId : null);
    const ccMatch = ccId ? state.ccMatchDetails[ccId] : null;
    if (!ccMatch) continue;
    const lr = computeLobbyRanksFromCcMatch(ccMatch, m);
    if (lr) {
      firstR.info.lobbyRanks = lr;
      loggedNewLobbyRanks = true;
    }
  }

  if (fetchedAny || loggedNewLobbyRanks) {
    state.dataset = enrichDatasetWithStatsCc(state.rawDataset, state.ccMatchDetails, state.matchMetaMap);
    if (loggedNewLobbyRanks && !state.isDemo) {
      saveRoundsToDB(state.rawDataset.rounds).catch(() => {});
    }
    syncSelectors();
    renderActiveView();
  }
}

function applyAutoMatchedRp({ syncMeta = false } = {}) {
  if (state.isDemo) {
    state.matchMetaMap = {};
    state.ccToRecKey = {};
    state.dataset = state.rawDataset;
    return 0;
  }
  const cached = getAllCachedStatsCcMatches();
  for (const [id, cm] of Object.entries(cached)) {
    if (!state.ccMatchDetails[id]) state.ccMatchDetails[id] = cm;
  }
  const { matchedCount, rpStore, matchMetaMap, ccToRecKey } = autoMatchStatsCcRp({
    dataset: state.rawDataset,
    trackedProfiles: state.trackedProfiles,
    liveRanks: state.liveRanks,
    rpStore: state.rpStore,
  });
  state.matchMetaMap = matchMetaMap || {};
  state.ccToRecKey = ccToRecKey || {};
  state.rpStore = saveRpStore(rpStore);
  state.dataset = enrichDatasetWithStatsCc(state.rawDataset, state.ccMatchDetails, state.matchMetaMap);
  if (syncMeta && matchedCount > 0) {
    scheduleCloudMetaSync();
  }
  backfillIncompleteMatchesFromStatsCc();
  return matchedCount;
}

async function handleSyncLiveRanks(targetNames = null, { logFn = appendCloudLog } = {}) {
  const apiUrl = getEffectiveApiUrl();
  if (!apiUrl) {
    openCloudModal();
    appendCloudLog('Connect your Cloudflare Worker URL first to pull live Ranked stats.');
    return;
  }
  const names = Array.isArray(targetNames) && targetNames.length
    ? targetNames
    : state.trackedProfiles.flatMap((p) => allProfileHandles(p));
  const uniqueNames = Array.from(new Set(names.map((n) => String(n || '').trim()).filter(Boolean)));
  if (!uniqueNames.length) return;

  state.rankSyncing = true;
  updateCloudUI();
  renderActiveView();
  try {
    logFn?.(`Fetching live Ranked RP for: ${uniqueNames.join(', ')}…`);
    const res = await syncLiveRanks(apiUrl, uniqueNames, 'uplay', { refresh: true });
    const nextMap = { ...state.liveRanks };
    for (const r of res.ranks || []) {
      if (r?.name) nextMap[r.name.toLowerCase()] = r;
    }
    state.liveRanks = saveLiveRanks(nextMap);
    state.cloudConnected = true;
    state.cloudHasUbisoft = true;
    const matchedRp = applyAutoMatchedRp({ syncMeta: true });
    const queuedCount = (res.ranks || []).filter((r) => r.updateQueued).length;
    logFn?.(`Synced live Ranked data for ${(res.ranks || []).length} account(s)${res.provider ? ` via ${res.provider}` : ''}${matchedRp ? ` · auto-matched ±RP on ${matchedRp} replay(s)` : ''}.${queuedCount ? ' Background Ubisoft refresh queued on stats.cc — click Refresh again in ~10s for newest matches.' : ''}`);
    if (res.warning) logFn?.(`Note: ${res.warning}`);
  } catch (err) {
    logFn?.(`Live rank sync failed: ${err.message || err}`);
  } finally {
    state.rankSyncing = false;
    updateCloudUI();
    renderActiveView();
  }
}

async function handleScanCheaterRadar(profileObj, allCcGames = []) {
  const apiUrl = getEffectiveApiUrl();
  if (!apiUrl) {
    openCloudModal();
    appendCloudLog('Connect your Cloudflare Worker URL first to scan lobbies for bans.');
    return;
  }
  state.banScanning = true;
  state.banScanMessage = 'Collecting lobby players from recent matches & replays…';
  renderActiveView();

  try {
    // Prefetch up to 6 recent stats.cc match scoreboards so we have all 10 lobby player UUIDs + partyIndex
    const cachedMap = getAllCachedStatsCcMatches();
    const uncachedRecent = (allCcGames || [])
      .filter((g) => g?.id && !cachedMap[g.id])
      .slice(0, 6);
    for (let i = 0; i < uncachedRecent.length; i++) {
      state.banScanMessage = `Loading lobby ${i + 1}/${uncachedRecent.length} (${uncachedRecent[i].map || 'Ranked'})…`;
      renderActiveView();
      try {
        await fetchStatsCcMatch(apiUrl, uncachedRecent[i].id);
      } catch {
        // Ignore individual match fetch errors (404 / rate limit) and keep scanning others
      }
    }

    const ids = collectScanProfileIds(state.dataset, getAllCachedStatsCcMatches());
    if (!ids.length) {
      state.banScanMessage = 'No player profile UUIDs found yet. Sync Live Rank or import .rec replays with player names enabled.';
      return;
    }

    state.banScanMessage = `Scanning ${ids.length} unique lobby player(s) via stats.cc…`;
    renderActiveView();
    const res = await checkCloudBans(apiUrl, ids, { includeTimeline: true });
    state.banCache = saveBanCache({
      byProfileId: { ...(state.banCache?.byProfileId || {}), ...(res.results || {}) },
      timeline: res.timeline || state.banCache?.timeline || null,
      lastScanAt: res.checkedAt || new Date().toISOString(),
    });
    state.banScanMessage = `Scanned ${res.checked} player(s): ${res.bannedCount} Ubisoft banned · ${res.flaggedCount} third-party flagged.${res.rateLimited ? ' (Hit rate limit — retry in a few seconds for remaining players.)' : ''}`;
  } catch (err) {
    const isOldWorker = err?.status === 404 && !err?.code;
    state.banScanMessage = isOldWorker
      ? 'Worker update required for Cheater Radar (/api/statscc/bans/check). Redeploy worker/src/index.js.'
      : `Ban radar scan failed: ${err?.message || err}`;
  } finally {
    state.banScanning = false;
    renderActiveView();
  }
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
  scheduleCloudMetaSync();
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
  scheduleCloudMetaSync();
  syncSelectors();
  renderActiveView();
}

function removeProfileAlias(profileName, alias) {
  state.trackedProfiles = saveTrackedProfiles(state.trackedProfiles.map((p) => {
    if (p.name.toLowerCase() !== profileName.toLowerCase()) return p;
    return { name: p.name, aliases: (p.aliases || []).filter((a) => a.toLowerCase() !== alias.toLowerCase()) };
  }));
  scheduleCloudMetaSync();
  syncSelectors();
  renderActiveView();
}

function openProfile(name, { subTab = null } = {}) {
  closeOverlaySilently();
  const found = findTrackedProfile(name);
  state.activeProfile = found ? found.name : name;
  if (subTab) state.profileSubTab = subTab;
  state.activeTab = 'profiles';
  syncRoute({ push: true });
  renderActiveView();
}

function setSeasonFilter(season) {
  state.seasonFilter = season || 'all';
  state.matchFilter = 'all';
  state.heatmap.map = null;
  state.replay.roundId = getFilteredRounds()[0]?.id || null;
  state.replay.t = null;
  syncSelectors();
  syncRoute({ replace: true });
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

  document.querySelectorAll('#filter-side button').forEach((b) => {
    b.className = '';
    if (b.dataset.side === state.sideFilter) {
      b.classList.add(state.sideFilter === 'attack' ? 'active-atk' : state.sideFilter === 'defense' ? 'active-def' : 'active');
    }
  });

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
    privacyBtn.textContent = state.anonymize ? 'P1–P10' : (state.dataset?.hasIdentity ? 'Names' : 'P1–P10');
  }

  if (clearBtn) clearBtn.style.display = allMatches.length > 0 ? 'inline-flex' : 'none';

  if (datasetPill) {
    if (state.cloudSyncing && state.cloudPullProgress) {
      datasetPill.innerHTML = `<span class="status-dot warn"></span><span>Syncing ${state.cloudPullProgress}</span>`;
      datasetPill.title = 'Loading saved matches from Website Cloud…';
    } else if (allMatches.length === 0) {
      datasetPill.innerHTML = state.cloudConnected
        ? `<span class="status-dot good"></span><span>Cloud · 0M</span>`
        : `<span class="status-dot"></span><span>Empty</span>`;
      datasetPill.title = state.cloudConnected ? 'Connected to Website Cloud' : 'No matches imported yet';
    } else if (state.isDemo) {
      datasetPill.innerHTML = `<span class="status-dot warn"></span><span>Demo · ${matches.length}M</span>`;
      datasetPill.title = 'Sample demo data (not saved)';
    } else if (state.localSaveState === 'saving' || state.cloudSyncing) {
      datasetPill.innerHTML = `<span class="status-dot warn"></span><span>Saving · ${matches.length}M</span>`;
      datasetPill.title = 'Saving matches…';
    } else if (state.cloudConnected) {
      datasetPill.innerHTML = `<span class="status-dot good"></span><span>Cloud · ${matches.length}M · ${rounds.length}R</span>`;
      datasetPill.title = 'Synced with Website Cloud';
    } else if (state.localSaveState === 'error') {
      datasetPill.innerHTML = `<span class="status-dot bad"></span><span>Save error</span>`;
      datasetPill.title = `Browser IndexedDB error: ${state.localSaveError}. Open Cloud & Sync to export a backup.`;
    } else {
      datasetPill.innerHTML = `<span class="status-dot good"></span><span>Local · ${matches.length}M · ${rounds.length}R</span>`;
      datasetPill.title = 'Saved automatically in this browser (IndexedDB). Open Cloud & Sync for cross-device save.';
    }
  }

  if (banner) banner.style.display = state.isDemo && allMatches.length > 0 ? 'flex' : 'none';
  updateCloudUI();
}

const ANALYSIS_TABS = new Set(['overview', 'heatmap', 'replay', 'weapons', 'pacing', 'intel']);

function openReplay(roundId, jumpTimeSec = null) {
  closeOverlaySilently();
  const targetRound = state.dataset?.rounds?.find((r) => r.id === roundId);
  if (targetRound) {
    const m = state.dataset?.matches?.find((x) => x.key === targetRound.matchKey);
    if (m && state.seasonFilter !== 'all' && (m.season || 'Unknown') !== state.seasonFilter) {
      state.seasonFilter = 'all';
    }
    if (state.matchFilter !== 'all' && state.matchFilter !== targetRound.matchKey) {
      state.matchFilter = targetRound.matchKey;
    }
    syncSelectors();
  }
  state.replay.roundId = roundId;
  state.replay.t = Number.isFinite(jumpTimeSec) ? Math.max(0, jumpTimeSec) : null;
  state.replay.playing = false;
  state.activeTab = 'replay';
  syncRoute({ push: true });
  renderActiveView();
}

function inspectMatch(matchKey) {
  closeOverlaySilently();
  const m = state.dataset?.matches.find((x) => x.key === matchKey);
  if (m && state.seasonFilter !== 'all' && (m.season || 'Unknown') !== state.seasonFilter) {
    state.seasonFilter = 'all';
  }
  state.matchFilter = matchKey;
  state.playerFilter = 'all';
  state.activeTab = 'overview';
  syncSelectors();
  syncRoute({ push: true });
  renderActiveView();
}

function openMatchHeatmap(matchKey) {
  closeOverlaySilently();
  state.matchFilter = matchKey;
  state.heatmap.map = null;
  state.heatmap.onlyOpening = false;
  state.activeTab = 'heatmap';
  syncSelectors();
  syncRoute({ push: true });
  renderActiveView();
}

function openPlayerHeatmap(profileObj, { onlyOpening = false, mapName = null } = {}) {
  closeOverlaySilently();
  state.matchFilter = 'all';
  const tracked = findTrackedProfile(profileObj?.name || profileObj);
  if (tracked) {
    state.playerFilter = `profile:${tracked.name}`;
  } else {
    const labels = resolveProfileLabelsInDataset(state.dataset, profileObj);
    state.playerFilter = labels.size ? Array.from(labels)[0] : 'all';
  }
  state.heatmap.layer = 'deaths';
  state.heatmap.onlyOpening = Boolean(onlyOpening);
  state.heatmap.map = mapName || null;
  state.activeTab = 'heatmap';
  syncSelectors();
  syncRoute({ push: true });
  renderActiveView();
}

function openFirstDeathsHeatmap(profileObj, mapName = null) {
  openPlayerHeatmap(profileObj, { onlyOpening: true, mapName });
}

function handleShareMatchCard(data) {
  const cleanMap = String(data?.map || 'match').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const shareHash = data?.statsCcMatchId
    ? `#/matchlog?sb=${encodeURIComponent(data.statsCcMatchId)}`
    : buildHashFromState(state, activeOverlay);
  const shareUrl = `${window.location.origin}${window.location.pathname}${shareHash}`;
  openShareCardModal({
    kind: 'match',
    data,
    filename: `siege-rec-lab-${cleanMap}-recap.png`,
    shareUrl,
  });
}

function handleShareProfileCard(profileObj, profile, activeLiveRanks) {
  const name = profileObj?.name || 'Player';
  let bestRp = 0;
  let bestLabel = null;
  let liveWins = 0;
  let liveLosses = 0;
  let liveK = 0;
  let liveD = 0;
  let seasonId = state.seasonFilter !== 'all' ? state.seasonFilter : '';
  for (const { data } of activeLiveRanks || []) {
    if (!seasonId && data.seasonId) seasonId = data.seasonId;
    liveWins += Number(data.wins || 0);
    liveLosses += Number(data.losses || 0);
    liveK += Number(data.kills || 0);
    liveD += Number(data.deaths || 0);
    for (const c of [
      { rp: Number(data.rankPoints || 0), label: data.rankLabel },
      { rp: Number(data.queues?.solo?.rankPoints || 0), label: data.queues?.solo?.rankLabel },
      { rp: Number(data.queues?.flex?.rankPoints || 0), label: data.queues?.flex?.rankLabel },
    ]) {
      if (c.rp > bestRp) { bestRp = c.rp; bestLabel = c.label; }
    }
  }

  const useReplay = Boolean(profile?.found);
  const wins = useReplay ? profile.matchesWon : liveWins;
  const losses = useReplay ? profile.matchesLost : liveLosses;
  const winPct = wins + losses > 0 ? (wins / (wins + losses)) * 100 : 0;
  const kd = useReplay ? profile.overall.kd : (liveD > 0 ? liveK / liveD : liveK);
  const kdSub = useReplay ? `${profile.overall.kills}K / ${profile.overall.deaths}D (${profile.overall.kpr.toFixed(2)} KPR)` : `${liveK}K / ${liveD}D Ranked`;
  const bestMap = useReplay && profile.maps?.length
    ? [...profile.maps].sort((a, b) => b.roundWinPct - a.roundWinPct || b.matches - a.matches)[0]
    : null;

  const rankColor = (lbl) => {
    const s = String(lbl || '').toLowerCase();
    if (s.includes('champion') || s.includes('legend')) return '#e24b75';
    if (s.includes('diamond')) return '#7f8ff4';
    if (s.includes('emerald')) return '#2ec27e';
    if (s.includes('platinum')) return '#45c5d4';
    if (s.includes('gold')) return '#e6b83a';
    if (s.includes('silver')) return '#aeb8c4';
    if (s.includes('bronze')) return '#c4864b';
    return '#b86842';
  };

  const shareHash = buildHashFromState({
    activeTab: 'profiles',
    activeProfile: name,
    profileSubTab: state.profileSubTab || 'overview',
    seasonFilter: state.seasonFilter,
  });
  const shareUrl = `${window.location.origin}${window.location.pathname}${shareHash}`;

  openShareCardModal({
    kind: 'profile',
    data: {
      playerName: name,
      seasonLabel: seasonId ? `${seasonId} SEASON RECAP` : 'CAREER RECAP',
      subtitle: useReplay ? `${profile.matchesCount} Replays · ${profile.overall.rounds} Rounds Analyzed` : 'Verified stats.cc Ranked Profile',
      rankLabel: bestLabel,
      rankColor: bestLabel ? rankColor(bestLabel) : null,
      rankSub: bestRp ? `${bestRp} RP · stats.cc` : '',
      wins,
      losses,
      winPct,
      kd,
      kdSub,
      rating: useReplay ? profile.overall.rating : null,
      roleLabel: useReplay && profile.role?.primary?.label ? profile.role.primary.label : '',
      mvpCount: useReplay ? (profile.mvpCount || 0) : 0,
      hsPct: useReplay ? profile.overall.hsPct : null,
      entrySub: useReplay ? `Entry ${profile.overall.entryDiff >= 0 ? '+' : ''}${profile.overall.entryDiff} (${profile.overall.openingKills}/${profile.overall.openingDeaths})` : '',
      kostPct: useReplay ? profile.overall.kostPct : null,
      clutchSub: useReplay ? `${profile.overall.clutchesWon}× 1vX · ${profile.overall.srvPct.toFixed(0)}% SRV` : '',
      operators: useReplay ? (profile.operators || []).slice(0, 4).map((o) => o.operator) : [],
      bestMapLabel: bestMap ? `${String(bestMap.map).replace(/Y\d+$/i, '')} (${bestMap.wins}W–${bestMap.losses}L · ${bestMap.kd.toFixed(2)} KD)` : '',
    },
    filename: `siege-rec-lab-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-recap.png`,
    shareUrl,
  });
}

function openScoutPlayer(initialQuery = '', platform = 'uplay') {
  openScoutModal({
    initialQuery,
    platform,
    state,
    onInspectMatch: inspectMatch,
    onOpenProfile: openProfile,
    onOpenStatsCcMatch: (id, preview) => openStatsCcMatch(id, preview),
    onOpenCloud: openCloudModal,
  });
}

function showScoreboardModalDom(matchId, preview = null) {
  openStatsCcMatchModal({
    matchId,
    preview,
    state,
    onInspectMatch: inspectMatch,
    onOpenProfile: openProfile,
    onOpenCloud: openCloudModal,
    onUploadReplay: openUploadForMatch,
    onShareMatchCard: handleShareMatchCard,
    onRequestClose: () => requestCloseOverlay('scoreboard'),
  });
}

function openStatsCcMatch(matchId, preview = null) {
  if (!matchId) return;
  closeOverlayDomOnly();
  activeOverlay = { type: 'scoreboard', matchId, preview };
  overlayPushedInSession = true;
  syncRoute({ push: true });
  showScoreboardModalDom(matchId, preview);
}

let lastRenderedTab = null;

let viewVersion = 0;
function renderActiveView() {
  const version = ++viewVersion;
  if (lastRenderedTab && lastRenderedTab !== state.activeTab) {
    try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch { window.scrollTo(0, 0); }
  }
  lastRenderedTab = state.activeTab;

  const rounds = getFilteredRounds();
  state.resolvedPlayerFilter = resolveCurrentPlayerFilter();
  if (state.activeTab !== 'replay') stopReplayLoop();

  // Show contextual match/side/player scope controls ONLY on telemetry tabs that use them (2D Replay has its own Match picker)
  const SCOPE_BAR_TABS = new Set(['overview', 'heatmap', 'weapons', 'pacing', 'intel']);
  const showBar = SCOPE_BAR_TABS.has(state.activeTab) && (state.dataset?.matches?.length || 0) > 0;
  const analysisBar = document.getElementById('analysis-toolbar');
  if (analysisBar) analysisBar.style.display = showBar ? 'flex' : 'none';
  const exportCsvBtn = document.getElementById('btn-export-csv');
  if (exportCsvBtn) exportCsvBtn.style.display = showBar ? 'inline-flex' : 'none';

  const TAB_TITLES = {
    home: 'Home',
    matchlog: 'Match Log',
    profiles: 'Player Profiles',
    compare: 'Compare & Map Bans',
    overview: 'Match Overview',
    replay: '2D Tactical Replay',
    heatmap: 'Spatial Heatmaps',
    weapons: 'Weapons & Combat',
    pacing: 'Pacing & Clutches',
    intel: 'Intel & Cameras',
    info: 'Info & Setup',
  };
  const wsTitle = document.getElementById('workspace-title');
  if (wsTitle) wsTitle.textContent = TAB_TITLES[state.activeTab] || 'Siege Rec Lab';
  const mainCanvas = document.getElementById('main-canvas');
  if (mainCanvas) mainCanvas.dataset.activeTab = state.activeTab;

  document.querySelectorAll('.view-section').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${state.activeTab}`);
  });
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });
  document.title = buildPageTitle(state, activeOverlay);
  syncNavTabHrefs();

  const pickFolder = () => document.getElementById('input-export-folder')?.click();
  const pickRecFiles = () => document.getElementById('input-rec-files')?.click();

  const container = document.getElementById(`view-${state.activeTab}`);
  if (!container) return;
  if (showBar && rounds.some(isDeferred)) {
    container.textContent = 'Loading telemetry for the selected matches…';
    loadTelemetry(rounds).then(() => {
      if (version === viewVersion) renderActiveView();
    }).catch(err => { if (version === viewVersion) container.textContent = err.message; });
    return;
  }
  const analytics = showBar ? computeAnalytics(rounds, {
    sideFilter: state.sideFilter,
    playerFilter: state.resolvedPlayerFilter,
  }) : null;



  if (state.activeTab === 'home') {
    renderHomeView(container, {
      dataset: state.dataset,
      state,
      getDisplayName,
      onNavigate: (target) => {
        closeOverlaySilently();
        if (target === 'bans') {
          state.activeTab = 'compare';
          state.compare.subTab = 'bans';
        } else {
          state.activeTab = target;
        }
        syncRoute({ push: true });
        renderActiveView();
      },
      onOpenProfile: openProfile,
      onOpenReplay: openReplay,
      onInspectMatch: inspectMatch,
      onOpenStatsCcMatch: openStatsCcMatch,
      onUploadReplayForMatch: openUploadForMatch,
      onShareProfileCard: handleShareProfileCard,
      onOpenImport: openModal,
      onPickFolder: pickFolder,
      onPickRecFiles: pickRecFiles,
      onOpenCloud: openCloudModal,
      onLoadDemo: () => setDataset(createDemoDataset(), true, false),
      onSyncLiveRank: (handles) => handleSyncLiveRanks(handles),
    });
  } else if (state.activeTab === 'matchlog') {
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
      onDeleteMatch: async (matchKey) => {
        const target = state.rawDataset?.matches?.find((m) => m.key === matchKey);
        const cloudKeys = target?.sourceMatchKeys?.length ? target.sourceMatchKeys : [matchKey];
        const next = removeMatchFromDataset(state.rawDataset, matchKey);
        await setDataset(next, state.isDemo && next.matches.length > 0, !state.isDemo);
        if (canAutoWriteCloud()) {
          for (const ck of cloudKeys) {
            try {
              await deleteMatchFromCloud(getEffectiveApiUrl(), state.cloudConfig.syncSecret, ck);
            } catch (err) {
              appendCloudLog(`Cloud delete skipped (${ck}): ${err.message || err}`);
            }
          }
        }
      },
      onOpenImport: openModal,
      onPickFolder: pickFolder,
      onPickRecFiles: pickRecFiles,
      onOpenStatsCcMatch: openStatsCcMatch,
      onUploadReplayForMatch: openUploadForMatch,
      onShareMatchCard: handleShareMatchCard,
    });
  } else if (state.activeTab === 'profiles') {
    renderProfilesView(container, {
      dataset: state.dataset,
      state,
      onSelectProfile: (name) => {
        const found = findTrackedProfile(name);
        state.activeProfile = found ? found.name : name;
        syncRoute({ push: true });
        renderActiveView();
      },
      onSelectSubTab: (subTab) => {
        if (!subTab) return;
        state.profileSubTab = subTab;
        syncRoute({ push: true });
        renderActiveView();
      },
      onAddTracked: (name) => {
        const existing = findTrackedProfile(name);
        if (!existing) {
          state.trackedProfiles = saveTrackedProfiles([...state.trackedProfiles, { name, aliases: [] }]);
          scheduleCloudMetaSync();
        }
        state.activeProfile = existing ? existing.name : name;
        syncSelectors();
        syncRoute({ push: true });
        renderActiveView();
      },
      onRemoveTracked: (name) => {
        state.trackedProfiles = saveTrackedProfiles(state.trackedProfiles.filter((t) => t.name.toLowerCase() !== name.toLowerCase()));
        if (state.activeProfile?.toLowerCase() === name.toLowerCase()) {
          state.activeProfile = state.trackedProfiles[0]?.name || '';
        }
        scheduleCloudMetaSync();
        syncSelectors();
        syncRoute({ replace: true });
        renderActiveView();
      },
      onAddAlias: addProfileAlias,
      onRemoveAlias: removeProfileAlias,
      onSetSeason: setSeasonFilter,
      onInspectMatch: inspectMatch,
      onOpenPlayerHeatmap: openPlayerHeatmap,
      onOpenFirstDeathsHeatmap: openFirstDeathsHeatmap,
      onShareProfileCard: handleShareProfileCard,
      onPickFolder: pickFolder,
      onSyncLiveRank: (handles) => handleSyncLiveRanks(handles),
      onOpenCloud: openCloudModal,
      onOpenStatsCcMatch: openStatsCcMatch,
      onUploadReplayForMatch: openUploadForMatch,
      onScanCheaterRadar: handleScanCheaterRadar,
      onScoutPlayer: openScoutPlayer,
    });
  } else if (state.activeTab === 'compare') {
    renderCompareView(container, {
      dataset: state.dataset,
      state,
      onSelectCompareSubTab: (sub) => {
        state.compare.subTab = sub === 'bans' ? 'bans' : 'h2h';
        syncRoute({ push: true });
        renderActiveView();
      },
      onOpenProfile: openProfile,
      onScoutPlayer: openScoutPlayer,
    });
  } else if (state.activeTab === 'overview') {
    const seasonMatches = getSeasonFilteredMatches();
    renderOverview(container, {
      analytics,
      rounds,
      activeMatch: state.matchFilter !== 'all' ? getActiveMatchObj() : (seasonMatches.length === 1 ? seasonMatches[0] : null),
      matches: seasonMatches,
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
    const seasonMatches = getSeasonFilteredMatches();
    renderReplayView(container, {
      rounds: seasonMatches.flatMap((m) => m.rounds),
      matches: seasonMatches,
      preferredMatchKey: state.matchFilter !== 'all' ? state.matchFilter : null,
      state,
      getDisplayName,
      onRoundChange: () => syncRoute({ replace: true }),
      onMatchChange: (matchKey) => {
        if (state.matchFilter !== 'all' && matchKey) {
          state.matchFilter = matchKey;
          syncSelectors();
        }
      },
    });
  } else if (state.activeTab === 'weapons') {
    renderWeaponsView(container, { analytics, rounds, state, getDisplayName });
  } else if (state.activeTab === 'pacing') {
    renderPacingView(container, { analytics, state, getDisplayName, onOpenReplay: openReplay });
  } else if (state.activeTab === 'intel') {
    renderIntelView(container, { analytics, rounds, getDisplayName });
  } else if (state.activeTab === 'info') {
    renderInfoView(container, {
      dataset: state.dataset,
      state,
      onOpenProfile: openProfile,
      onOpenCloud: openCloudModal,
    });
  }
}

async function setDataset(dataset, isDemo = false, persist = true, { preserveRoute = false } = {}) {
  state.rawDataset = dataset;
  state.dataset = dataset;
  state.isDemo = isDemo;

  const firstPlayable = dataset.rounds.find((r) => !r.isStatsCcFill) || dataset.rounds[0];
  if (preserveRoute) {
    if (pendingDeepRoute && dataset.matches.length > 0) {
      const r = pendingDeepRoute;
      if (r.season && r.season !== 'all' && dataset.matches.some((m) => (m.season || 'Unknown') === r.season)) {
        state.seasonFilter = r.season;
      }
      if (r.match && r.match !== 'all' && dataset.matches.some((m) => m.key === r.match)) {
        state.matchFilter = r.match;
      }
      if (r.player && r.player !== 'all') {
        state.playerFilter = r.player;
      }
      if (r.round && dataset.rounds.some((rd) => rd.id === r.round)) {
        state.replay.roundId = r.round;
      }
      pendingDeepRoute = null;
    }
    const keepRound = state.replay.roundId && dataset.rounds.some((rd) => rd.id === state.replay.roundId);
    if (!keepRound) {
      state.replay.roundId = firstPlayable?.id || null;
      state.replay.t = null;
      state.replay.playing = false;
    }
    state.healthRoundId = firstPlayable?.id || null;
  } else {
    state.seasonFilter = 'all';
    state.matchFilter = 'all';
    state.playerFilter = 'all';
    state.heatmap.map = null;
    state.heatmap.floor = 'all';
    state.replay.roundId = firstPlayable?.id || null;
    state.replay.t = null;
    state.replay.playing = false;
    state.healthRoundId = firstPlayable?.id || null;
  }
  state.anonymize = dataset.matches.length > 0 ? !dataset.hasIdentity : false;

  if (persist && !isDemo) {
    state.localSaveState = 'saving';
    state.localSaveError = '';
  } else if (isDemo) {
    state.localSaveState = 'idle';
  }
  applyAutoMatchedRp();
  syncSelectors();
  renderActiveView();

  if (persist && !isDemo) {
    const res = await saveRoundsToDB(state.rawDataset.rounds);
    state.localSaveState = res.ok ? 'saved' : 'error';
    state.localSaveError = res.error || '';
    syncSelectors();
  }
}

async function clearAllMatches() {
  const wasConnectedWithWrite = Boolean(getEffectiveApiUrl() && state.cloudConfig.syncSecret && !state.isDemo);
  await clearRoundsFromDB();
  state.localSaveState = 'saved';
  state.localSaveError = '';
  state.matchLog.expandedKey = null;
  await setDataset(emptyDataset(), false, false);

  if (wasConnectedWithWrite && window.confirm('Also clear all saved matches from the Website Cloud?')) {
    try {
      await clearCloudMatches(getEffectiveApiUrl(), state.cloudConfig.syncSecret);
      appendCloudLog('Cleared all matches from website cloud.');
    } catch (err) {
      appendCloudLog(`Could not clear website cloud: ${err.message || err}`);
    }
  }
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
  appendImportLog(`Scanning ${files.length} file(s) locally...`);

  const includeRecNames = Boolean(document.getElementById('chk-rec-names')?.checked);
  const appendMode = Boolean(document.getElementById('chk-append')?.checked) && !state.isDemo && state.rawDataset.rounds.length > 0;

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
      const merged = mergeDatasets(state.rawDataset, incoming);
      finalDataset = merged.dataset;
      appendImportLog(`Merged! Added ${merged.addedRounds} new round(s)${merged.skippedDupes ? `, skipped ${merged.skippedDupes} duplicate(s)` : ''}. Total: ${finalDataset.matches.length} match(es), ${finalDataset.rounds.length} round(s).`);
    } else {
      appendImportLog(`Done! Imported ${finalDataset.matches.length} match(es), ${finalDataset.rounds.length} round(s).`);
    }

    updateProgressUI(true, 1, 1, `Saving ${finalDataset.matches.length} match(es) locally…`);
    await setDataset(finalDataset, false, true);
    if (state.localSaveState === 'saved') {
      appendImportLog(`Saved locally in browser storage (${finalDataset.matches.length} match(es)).`);
    } else if (state.localSaveState === 'error') {
      appendImportLog(`Warning: browser IndexedDB failed (${state.localSaveError}). Use Cloud & Rank -> Export Backup (.json).`);
    }

    if (canAutoWriteCloud() && incoming.matches.length > 0) {
      // Push the final stitched match objects for every newly imported matchId/key
      const touchedIds = new Set(incoming.matches.map((m) => String(m.matchId || m.key).toLowerCase()));
      const matchesToPush = finalDataset.matches.filter((m) =>
        touchedIds.has(String(m.matchId || m.key).toLowerCase()) ||
        (m.sourceMatchKeys || []).some((sk) => touchedIds.has(sk.toLowerCase())),
      );
      const pushList = matchesToPush.length ? matchesToPush : incoming.matches;
      updateProgressUI(true, 1, 1, `Syncing ${pushList.length} match(es) to website cloud…`);
      try {
        await pushMatchesSequential(pushList, { logFn: appendImportLog });
      } catch (err) {
        appendCloudLog(`Website cloud save skipped: ${err.message || err}`);
        appendImportLog(`Website cloud save skipped: ${err.message || err}`);
      }
    }

    updateProgressUI(true, 1, 1, `Imported ${finalDataset.matches.length} match(es) · ${finalDataset.rounds.length} round(s)`);
    setTimeout(() => {
      updateProgressUI(false);
      closeModal();
    }, 750);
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

function showImportModalDom(matchInfo = null) {
  const banner = document.getElementById('import-target-banner');
  if (banner) {
    if (matchInfo) {
      const chkAppend = document.getElementById('chk-append');
      if (chkAppend) chkAppend.checked = true;
      const parts = [
        matchInfo.map || 'Ranked Match',
        matchInfo.scoreStr ? `(${matchInfo.scoreStr})` : '',
        matchInfo.dateLabel || '',
      ].filter(Boolean).join(' ');
      banner.innerHTML = `
        <div>
          <strong>Upload .rec Replay</strong> for ${parts.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))}
          <span style="color:var(--text-secondary)"> — select your MatchReplay folder or the match's .rec files; it will auto-pair by match ID.</span>
        </div>
      `;
      banner.style.display = 'flex';
    } else {
      banner.style.display = 'none';
      banner.textContent = '';
    }
  }
  document.getElementById('import-modal')?.classList.add('open');
}

function openModal() {
  closeOverlayDomOnly();
  activeOverlay = { type: 'import' };
  overlayPushedInSession = true;
  syncRoute({ push: true });
  showImportModalDom(null);
}

function openUploadForMatch(matchInfo = null) {
  closeOverlayDomOnly();
  activeOverlay = { type: 'import' };
  overlayPushedInSession = true;
  syncRoute({ push: true });
  showImportModalDom(matchInfo);
}

function closeModal() {
  requestCloseOverlay('import');
}

function showCloudModalDom() {
  const urlInp = document.getElementById('input-cloud-url');
  const secInp = document.getElementById('input-cloud-secret');
  const autoChk = document.getElementById('chk-cloud-autosync');
  if (urlInp) urlInp.value = state.cloudConfig.apiUrl || state.siteConfigApiUrl || '';
  if (secInp) secInp.value = state.cloudConfig.syncSecret || '';
  if (autoChk) autoChk.checked = state.cloudConfig.autoSync !== false;
  updateCloudUI();
  document.getElementById('cloud-modal')?.classList.add('open');
}

function openCloudModal() {
  closeOverlayDomOnly();
  activeOverlay = { type: 'cloud' };
  overlayPushedInSession = true;
  syncRoute({ push: true });
  showCloudModalDom();
}

function closeCloudModal() {
  requestCloseOverlay('cloud');
}

function applyRouteFromHash(rawHash, { initial = false } = {}) {
  isApplyingRoute = true;
  try {
    const route = parseHashRoute(rawHash);
    state.activeTab = route.tab;
    if (route.profile) {
      const found = findTrackedProfile(route.profile);
      state.activeProfile = found ? found.name : route.profile;
    }
    if (route.profileSubTab) {
      state.profileSubTab = route.profileSubTab;
    }
    if (route.compareSubTab) {
      state.compare.subTab = route.compareSubTab;
    }
    state.seasonFilter = route.season || 'all';
    state.matchFilter = route.match || 'all';
    state.sideFilter = route.side || 'all';
    state.playerFilter = route.player || 'all';
    if (route.round) {
      state.replay.roundId = route.round;
      state.replay.t = route.replayTime !== null ? route.replayTime : null;
      state.replay.playing = false;
    }

    if (initial && (route.season !== 'all' || route.match !== 'all' || route.player !== 'all' || route.round)) {
      pendingDeepRoute = route;
    }

    if (route.scoreboardId) {
      closeOverlayDomOnly();
      activeOverlay = { type: 'scoreboard', matchId: route.scoreboardId, preview: null };
      overlayPushedInSession = false;
      if (!initial || getEffectiveApiUrl()) {
        showScoreboardModalDom(route.scoreboardId, null);
      }
    } else if (route.modal === 'cloud') {
      closeOverlayDomOnly();
      activeOverlay = { type: 'cloud' };
      overlayPushedInSession = false;
      showCloudModalDom();
    } else if (route.modal === 'import') {
      closeOverlayDomOnly();
      activeOverlay = { type: 'import' };
      overlayPushedInSession = false;
      showImportModalDom(null);
    } else {
      closeOverlaySilently();
    }

    document.title = buildPageTitle(state, activeOverlay);
    if (!initial) {
      syncSelectors();
      renderActiveView();
    }
  } finally {
    isApplyingRoute = false;
  }
}

function handleBrowserNavigation() {
  const cur = window.location.hash || '#/matchlog';
  if (cur === lastSyncedHash) return;
  lastSyncedHash = cur;
  applyRouteFromHash(cur, { initial: false });
}

function readCloudFormIntoConfig() {
  const apiUrl = normalizeApiUrl(document.getElementById('input-cloud-url')?.value || '');
  const syncSecret = document.getElementById('input-cloud-secret')?.value || '';
  const autoSync = Boolean(document.getElementById('chk-cloud-autosync')?.checked);
  state.cloudConfig = saveCloudConfig({ apiUrl, syncSecret, autoSync });
  getEffectiveApiUrl();
  updateCloudUI();
  return state.cloudConfig;
}

async function initUI() {
  const applyAccentTheme = (theme) => {
    const clean = saveAccentTheme(theme);
    document.documentElement.dataset.accent = clean;
    document.querySelectorAll('[data-accent-pick]').forEach((b) => {
      b.classList.toggle('active', b.dataset.accentPick === clean);
    });
  };
  applyAccentTheme(loadAccentTheme());
  document.querySelectorAll('[data-accent-pick]').forEach((btn) => {
    btn.addEventListener('click', () => applyAccentTheme(btn.dataset.accentPick));
  });

  const appShell = document.getElementById('app-shell');
  const setSidebarOpen = (open) => {
    appShell?.classList.toggle('sidebar-open', Boolean(open));
  };
  document.getElementById('btn-mobile-nav')?.addEventListener('click', () => setSidebarOpen(true));
  document.getElementById('btn-close-sidebar')?.addEventListener('click', () => setSidebarOpen(false));
  document.getElementById('sidebar-backdrop')?.addEventListener('click', () => setSidebarOpen(false));

  bindRatingPopoverDelegation();
  document.getElementById('btn-open-scout')?.addEventListener('click', () => openScoutPlayer(''));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isScoutModalOpen()) closeScoutModal();
  });

  const cmdPalette = createCommandPalette({
    getItems: (rawQuery) => buildPaletteItems({
      state,
      rawQuery,
      getAllKnownPlayers,
      actions: {
        goTab: (tab) => {
          setSidebarOpen(false);
          closeOverlaySilently();
          state.activeTab = tab;
          syncRoute({ push: true });
          renderActiveView();
        },
        goBans: () => {
          setSidebarOpen(false);
          closeOverlaySilently();
          state.activeTab = 'compare';
          state.compare.subTab = 'bans';
          syncRoute({ push: true });
          renderActiveView();
        },
        openProfile,
        openReplay,
        inspectMatch,
        openScout: (q) => openScoutPlayer(q || ''),
        openImport: openModal,
        openCloud: openCloudModal,
        togglePrivacy: () => {
          state.anonymize = !state.anonymize;
          syncSelectors();
          renderActiveView();
        },
        setAccent: applyAccentTheme,
      },
    }),
  });
  document.getElementById('btn-cmd-palette')?.addEventListener('click', () => cmdPalette.open());

  document.getElementById('brand-home')?.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    setSidebarOpen(false);
    closeOverlaySilently();
    state.activeTab = 'home';
    syncRoute({ push: true });
    renderActiveView();
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      setSidebarOpen(false);
      closeOverlaySilently();
      state.activeTab = btn.dataset.tab;
      syncRoute({ push: true });
      renderActiveView();
    });
  });

  document.getElementById('filter-season')?.addEventListener('change', (e) => {
    setSeasonFilter(e.target.value);
  });

  document.getElementById('filter-match')?.addEventListener('change', (e) => {
    state.matchFilter = e.target.value;
    state.heatmap.map = null;
    state.replay.roundId = getFilteredRounds().find((r) => !r.isStatsCcFill)?.id || getFilteredRounds()[0]?.id || null;
    state.replay.t = null;
    syncSelectors();
    syncRoute({ replace: true });
    renderActiveView();
  });

  document.getElementById('filter-player')?.addEventListener('change', (e) => {
    state.playerFilter = e.target.value;
    syncRoute({ replace: true });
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
      syncRoute({ replace: true });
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

  // Cloud & Live Rank modal events
  document.getElementById('btn-cloud')?.addEventListener('click', openCloudModal);
  document.getElementById('btn-close-cloud')?.addEventListener('click', closeCloudModal);
  document.getElementById('cloud-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'cloud-modal') closeCloudModal();
  });

  // stats.cc Full Match Scoreboard modal events
  document.getElementById('statscc-match-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'statscc-match-modal') requestCloseOverlay('scoreboard');
  });
  document.getElementById('btn-close-sb-modal')?.addEventListener('click', () => requestCloseOverlay('scoreboard'));

  // Share Recap Card modal events
  document.getElementById('share-card-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'share-card-modal') closeShareCardModal();
  });
  document.getElementById('btn-close-share-card')?.addEventListener('click', closeShareCardModal);

  document.getElementById('btn-export-backup')?.addEventListener('click', async () => {
    try { await loadTelemetry(state.rawDataset.rounds); }
    catch (err) { appendCloudLog('Backup failed - '+err.message); return; }
    downloadBackupJSON({
      rounds: state.rawDataset.rounds,
      trackedProfiles: state.trackedProfiles,
      rpStore: state.rpStore,
      liveRanks: state.liveRanks,
    });
    appendCloudLog(`Downloaded JSON backup (${state.rawDataset.matches.length} match(es), ${state.rawDataset.rounds.length} round(s)).`);
  });

  const inputBackup = document.getElementById('input-backup-file');
  document.getElementById('btn-import-backup')?.addEventListener('click', () => inputBackup?.click());
  inputBackup?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const restored = parseBackupJSON(text);
      if (restored.trackedProfiles) {
        state.trackedProfiles = saveTrackedProfiles(mergeTrackedProfiles(state.trackedProfiles, restored.trackedProfiles));
      }
      if (restored.rpStore) {
        state.rpStore = saveRpStore(mergeRpStores(state.rpStore, restored.rpStore));
      }
      if (restored.liveRanks) {
        state.liveRanks = saveLiveRanks({ ...state.liveRanks, ...restored.liveRanks });
      }
      const incomingDs = organizeDataset(restored.rounds);
      const baseDs = state.isDemo ? emptyDataset() : state.rawDataset;
      const merged = mergeDatasets(baseDs, incomingDs);
      await setDataset(merged.dataset, false, true);
      appendCloudLog(`Restored backup: ${incomingDs.matches.length} match(es) (${merged.addedRounds} new round(s) added).`);
    } catch (err) {
      appendCloudLog(`Backup restore failed: ${err.message || err}`);
    }
  });

  document.getElementById('btn-cloud-save')?.addEventListener('click', async () => {
    const cfg = readCloudFormIntoConfig();
    if (!cfg.apiUrl) {
      appendCloudLog('Please paste your Cloudflare Worker API URL first.');
      return;
    }
    appendCloudLog(`Testing connection to ${cfg.apiUrl}…`);
    const res = await pullWebsiteCloud({ logFn: appendCloudLog, silent: false });
    if (res.ok) {
      renderActiveView();
    }
  });

  document.getElementById('btn-cloud-pull')?.addEventListener('click', async () => {
    readCloudFormIntoConfig();
    await pullWebsiteCloud({ logFn: appendCloudLog, silent: false });
  });

  document.getElementById('btn-cloud-push')?.addEventListener('click', async () => {
    readCloudFormIntoConfig();
    if (!getEffectiveApiUrl()) {
      appendCloudLog('Enter your Worker API URL first.');
      return;
    }
    if (state.isDemo || state.rawDataset.matches.length === 0) {
      try {
        await pushMetaToCloud(getEffectiveApiUrl(), state.cloudConfig.syncSecret, {
          trackedProfiles: state.trackedProfiles,
          rpStore: state.rpStore,
        });
        appendCloudLog('Synced tracked profiles & RP log (no real local matches to upload).');
      } catch (err) {
        appendCloudLog(`Push failed: ${err.message || err}`);
      }
      return;
    }
    try {
      await pushMatchesSequential(state.rawDataset.matches, { logFn: appendCloudLog });
    } catch (err) {
      appendCloudLog(`Push failed: ${err.message || err}`);
    }
  });

  document.getElementById('btn-cloud-ranks')?.addEventListener('click', async () => {
    readCloudFormIntoConfig();
    await handleSyncLiveRanks(null, { logFn: appendCloudLog });
  });

  document.getElementById('btn-cloud-compress')?.addEventListener('click', async () => {
    readCloudFormIntoConfig();
    const apiUrl = getEffectiveApiUrl();
    if (!apiUrl) {
      appendCloudLog('Enter your Worker API URL first.');
      return;
    }
    const btn = document.getElementById('btn-cloud-compress');
    if (btn) { btn.disabled = true; btn.textContent = 'Compressing…'; }
    try {
      appendCloudLog('Compressing legacy KV matches with Gzip…');
      const res = await compressCloudMatches(apiUrl, state.cloudConfig.syncSecret, {
        onProgress: ({ compressedNow, remaining, savedBytes }) => {
          appendCloudLog(`Compressed ${compressedNow} match(es) · saved ${(savedBytes / (1024 * 1024)).toFixed(2)} MB${remaining ? ` (${remaining} left)` : ''}…`);
        },
      });
      if (res.storage) state.cloudStorage = res.storage;
      appendCloudLog(`Done! Compressed ${res.compressedTotal} match(es), saved ${(res.savedBytes / (1024 * 1024)).toFixed(2)} MB in KV.`);
    } catch (err) {
      appendCloudLog(`Compression failed: ${err.message || err}`);
    } finally {
      if (btn) btn.disabled = false;
      updateCloudUI();
    }
  });

  document.getElementById('btn-cloud-disconnect')?.addEventListener('click', () => {
    state.cloudConfig = saveCloudConfig({ apiUrl: '', syncSecret: '', autoSync: true });
    state.cloudConnected = false;
    state.cloudHasUbisoft = false;
    getEffectiveApiUrl();
    const urlInp = document.getElementById('input-cloud-url');
    const secInp = document.getElementById('input-cloud-secret');
    if (urlInp) urlInp.value = state.siteConfigApiUrl || '';
    if (secInp) secInp.value = '';
    appendCloudLog('Disconnected custom cloud URL (local matches remain saved in browser).');
    syncSelectors();
    renderActiveView();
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
  const isImportModalOpen = () => document.getElementById('import-modal')?.classList.contains('open');
  const isCloudModalOpen = () => document.getElementById('cloud-modal')?.classList.contains('open');
  const isShareCardOpen = () => document.getElementById('share-card-modal')?.classList.contains('open');
  const isAnyModalOpen = () => isImportModalOpen() || isCloudModalOpen() || isStatsCcMatchModalOpen() || isShareCardOpen();

  window.addEventListener('dragenter', (e) => {
    if (hasFilesDrag(e)) {
      dragDepth++;
      if (!isAnyModalOpen()) overlay?.classList.add('active');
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
    if (e.key === 'Escape') {
      if (isShareCardOpen()) { closeShareCardModal(); return; }
      if (isStatsCcMatchModalOpen()) { requestCloseOverlay('scoreboard'); return; }
      if (isCloudModalOpen()) { closeCloudModal(); return; }
      if (isImportModalOpen()) { closeModal(); return; }
    }
  });

  // 0. Hydrate initial URL sublink (#/...) and subscribe to browser Back / Forward navigation
  const initialHash = window.location.hash || '';
  applyRouteFromHash(initialHash, { initial: true });
  if (!initialHash || initialHash === '#') {
    syncRoute({ replace: true });
  } else {
    lastSyncedHash = initialHash;
  }
  window.addEventListener('popstate', handleBrowserNavigation);
  window.addEventListener('hashchange', handleBrowserNavigation);

  // 1. Restore locally saved matches from IndexedDB immediately (preserving URL deep-link)
  const savedRounds = await loadRoundsFromDB();
  if (savedRounds.length > 0) {
    state.localSaveState = 'saved';
    await setDataset(organizeDataset(savedRounds), false, false, { preserveRoute: true });
  } else {
    await setDataset(emptyDataset(), false, false, { preserveRoute: true });
  }

  // 2. Load optional site-wide config.json and auto-pull Website Cloud matches if configured
  const siteCfg = await loadSiteConfig();
  state.siteConfigApiUrl = siteCfg.apiUrl || '';
  const teamsLinkEl = document.getElementById('nav-teams-link');
  if (teamsLinkEl) {
    const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
    teamsLinkEl.href = isLocalHost ? './teams.html' : (siteCfg.teamsUrl || 'https://siege-rec-lab-teams.pages.dev/');
  }
  if (getEffectiveApiUrl()) {
    pullWebsiteCloud({ silent: true });
  } else {
    updateCloudUI();
  }
  if (activeOverlay?.type === 'scoreboard' && activeOverlay.matchId && !isStatsCcMatchModalOpen()) {
    showScoreboardModalDom(activeOverlay.matchId, null);
  }


}

document.addEventListener('DOMContentLoaded', initUI);
