// storage.js — Local browser persistence for Multi-Alias Tracked Player Profiles,
// Ranked 2.0 manual RP/Rank entries (localStorage), and imported rounds (IndexedDB).

const PROFILES_KEY_V1 = 'siege-rec-lab::tracked-profiles-v1';
const PROFILES_KEY_V2 = 'siege-rec-lab::tracked-profiles-v2';
const RP_STORAGE_KEY = 'siege-rec-lab::rp-log-v1';

const DEFAULT_TRACKED_PROFILES = [
  { name: 'Flary.RJCT', aliases: [] },
  { name: 'UncleRemix', aliases: ['TotallyNotRemix'] },
];

export function normalizeProfileEntry(entry) {
  if (typeof entry === 'string') {
    const name = entry.trim();
    return name ? { name, aliases: [] } : null;
  }
  if (!entry || typeof entry.name !== 'string') return null;
  const name = entry.name.trim();
  if (!name) return null;
  const seen = new Set([name.toLowerCase()]);
  const aliases = [];
  for (const a of Array.isArray(entry.aliases) ? entry.aliases : []) {
    const clean = String(a || '').trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    aliases.push(clean);
  }
  return { name, aliases };
}

export function allProfileHandles(profile) {
  if (!profile) return [];
  if (typeof profile === 'string') return [profile];
  return [profile.name, ...(profile.aliases || [])].filter(Boolean);
}

export function loadTrackedProfiles() {
  try {
    const rawV2 = localStorage.getItem(PROFILES_KEY_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (Array.isArray(parsed)) {
        return parsed.map(normalizeProfileEntry).filter(Boolean);
      }
    }
    // Migrate from v1 string array and merge required default profiles (Flary.RJCT + UncleRemix / TotallyNotRemix)
    const merged = DEFAULT_TRACKED_PROFILES.map((p) => ({ name: p.name, aliases: [...p.aliases] }));
    const rawV1 = localStorage.getItem(PROFILES_KEY_V1);
    if (rawV1) {
      const old = JSON.parse(rawV1);
      if (Array.isArray(old)) {
        for (const item of old) {
          const norm = normalizeProfileEntry(item);
          if (!norm) continue;
          const exists = merged.some((m) =>
            m.name.toLowerCase() === norm.name.toLowerCase() ||
            m.aliases.some((a) => a.toLowerCase() === norm.name.toLowerCase()));
          if (!exists) merged.push(norm);
        }
      }
    }
    saveTrackedProfiles(merged);
    return merged;
  } catch {
    return DEFAULT_TRACKED_PROFILES.map((p) => ({ name: p.name, aliases: [...p.aliases] }));
  }
}

export function saveTrackedProfiles(list) {
  const clean = [];
  const seen = new Set();
  for (const item of list || []) {
    const norm = normalizeProfileEntry(item);
    if (!norm) continue;
    const key = norm.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(norm);
  }
  try {
    localStorage.setItem(PROFILES_KEY_V2, JSON.stringify(clean));
  } catch {}
  return clean;
}

// ---- Manual Ranked 2.0 RP & Rank Tracking (100% local) ----
// Schema: { matchRp: { "profileLower::matchKey": number }, seasonStartRp: { "profileLower::season": number } }
export function loadRpStore() {
  try {
    const raw = localStorage.getItem(RP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        matchRp: parsed?.matchRp && typeof parsed.matchRp === 'object' ? parsed.matchRp : {},
        seasonStartRp: parsed?.seasonStartRp && typeof parsed.seasonStartRp === 'object' ? parsed.seasonStartRp : {},
      };
    }
  } catch {}
  return { matchRp: {}, seasonStartRp: {} };
}

export function saveRpStore(store) {
  try {
    localStorage.setItem(RP_STORAGE_KEY, JSON.stringify(store));
  } catch {}
  return store;
}

export function getMatchRpDelta(store, profileName, matchKey) {
  if (!store || !profileName || !matchKey) return null;
  const k = `${String(profileName).toLowerCase()}::${matchKey}`;
  const v = store.matchRp?.[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function setMatchRpDelta(store, profileName, matchKey, delta) {
  const k = `${String(profileName).toLowerCase()}::${matchKey}`;
  if (delta === null || delta === '' || !Number.isFinite(Number(delta))) {
    delete store.matchRp[k];
  } else {
    store.matchRp[k] = Math.round(Number(delta));
  }
  return saveRpStore(store);
}

export function getSeasonStartRp(store, profileName, season) {
  if (!store || !profileName || !season) return null;
  const k = `${String(profileName).toLowerCase()}::${season}`;
  const v = store.seasonStartRp?.[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function setSeasonStartRp(store, profileName, season, rp) {
  const k = `${String(profileName).toLowerCase()}::${season}`;
  if (rp === null || rp === '' || !Number.isFinite(Number(rp))) {
    delete store.seasonStartRp[k];
  } else {
    store.seasonStartRp[k] = Math.max(0, Math.round(Number(rp)));
  }
  return saveRpStore(store);
}

// Official Rainbow Six Siege Ranked 2.0 tiers (100 RP per division from Copper V = 1000 to Diamond I = 4499, Champion = 4500+)
const RANK_TIERS = [
  { name: 'Copper', min: 1000, color: '#b86842' },
  { name: 'Bronze', min: 1500, color: '#c4864b' },
  { name: 'Silver', min: 2000, color: '#aeb8c4' },
  { name: 'Gold', min: 2500, color: '#e6b83a' },
  { name: 'Platinum', min: 3000, color: '#45c5d4' },
  { name: 'Emerald', min: 3500, color: '#2ec27e' },
  { name: 'Diamond', min: 4000, color: '#7f8ff4' },
  { name: 'Champion', min: 4500, color: '#e24b75' },
];
const ROMAN = ['V', 'IV', 'III', 'II', 'I'];

export function rpToRank(rp) {
  if (rp === null || rp === undefined || !Number.isFinite(rp)) return null;
  const val = Math.max(0, Math.round(rp));
  if (val < 1000) {
    return { tier: 'Copper', division: 'V', label: 'Copper V', rp: val, color: '#b86842' };
  }
  let tier = RANK_TIERS[0];
  for (const t of RANK_TIERS) {
    if (val >= t.min) tier = t;
  }
  const divIdx = Math.min(4, Math.floor((val - tier.min) / 100));
  const division = ROMAN[divIdx];
  return {
    tier: tier.name,
    division,
    label: `${tier.name} ${division}`,
    rp: val,
    color: tier.color,
  };
}

export function getRankProgress(rp, explicitLabel = null) {
  if (!Number.isFinite(rp) || rp <= 0) return null;
  const val = Math.round(rp);
  const derived = rpToRank(val);
  const curLabel = explicitLabel && !/^no rank$/i.test(explicitLabel) ? explicitLabel : derived.label;
  const isLegend = /legend/i.test(curLabel);
  if (val >= 4500 || isLegend || /champion/i.test(curLabel)) {
    return {
      curLabel,
      nextLabel: null,
      rp: val,
      floorRp: 4500,
      nextRp: null,
      rpToNext: 0,
      pct: 100,
      color: '#e24b75',
      nextColor: '#e24b75',
      isTopTier: true,
    };
  }
  const baseFloor = val < 1000 ? 0 : Math.floor(val / 100) * 100;
  const nextRp = val < 1000 ? 1000 : baseFloor + 100;
  const span = Math.max(1, nextRp - baseFloor);
  const pct = Math.max(0, Math.min(100, Math.round(((val - baseFloor) / span) * 100)));
  const nextObj = rpToRank(nextRp);
  return {
    curLabel,
    nextLabel: nextObj?.label || 'Next Tier',
    rp: val,
    floorRp: baseFloor,
    nextRp,
    rpToNext: Math.max(1, nextRp - val),
    pct,
    color: derived.color,
    nextColor: nextObj?.color || derived.color,
    isTopTier: false,
  };
}

const ACCENT_THEME_KEY = 'siege-rec-lab::accent-theme-v1';
const VALID_ACCENTS = new Set(['amber', 'ice', 'emerald']);

export function loadAccentTheme() {
  try {
    const v = localStorage.getItem(ACCENT_THEME_KEY);
    if (v && VALID_ACCENTS.has(v)) return v;
  } catch {}
  return 'amber';
}

export function saveAccentTheme(theme) {
  const clean = VALID_ACCENTS.has(theme) ? theme : 'amber';
  try {
    localStorage.setItem(ACCENT_THEME_KEY, clean);
  } catch {}
  return clean;
}

const ROMAN_TO_NUM = { v: 5, iv: 4, iii: 3, ii: 2, i: 1 };

export function rankLabelToIconUrl(label) {
  const s = String(label || '').replace(/\u00a0/g, ' ').trim().toLowerCase();
  if (!s || s === 'unranked' || s === 'no rank' || s === 'unplaced' || s === 'v7-unranked') {
    return './assets/ranks/unranked.webp';
  }
  if (s.includes('legend')) {
    return './assets/ranks/legend.webp';
  }
  const tierMatch = s.match(/(copper|bronze|silver|gold|platinum|emerald|diamond|champion)/);
  if (!tierMatch) return './assets/ranks/unranked.webp';
  const tier = tierMatch[1];
  const after = s.slice(s.indexOf(tier) + tier.length).replace(/[^a-z0-9]+/g, ' ').trim();
  const tok = after.split(/\s+/)[0] || '';
  let div = tier === 'champion' ? 1 : 5;
  if (/^[1-5]$/.test(tok)) div = Number(tok);
  else if (ROMAN_TO_NUM[tok]) div = ROMAN_TO_NUM[tok];
  return `./assets/ranks/${tier}-${div}.webp`;
}

export function renderRankIcon(label, size = 20, extraClass = '') {
  const url = rankLabelToIconUrl(label);
  const alt = String(label || 'Unranked').replace(/\u00a0/g, ' ').replace(/"/g, '&quot;');
  const cls = extraClass ? `rank-icon ${extraClass}` : 'rank-icon';
  return `<img class="${cls}" src="${url}" alt="${alt}" width="${size}" height="${size}" loading="lazy" decoding="async" />`;
}

// Season sort comparator (newest first: Y11S4 > Y11S3 > Y10S4 > Unknown)
export function seasonSortKey(season) {
  const m = String(season || '').match(/^Y(\d{1,2})S(\d)$/i);
  if (!m) return -1;
  return Number(m[1]) * 10 + Number(m[2]);
}

const CLOUD_CONFIG_KEY = 'siege-rec-lab::cloud-config-v1';
const LIVE_RANKS_KEY = 'siege-rec-lab::live-ranks-v1';
const BAN_CACHE_KEY = 'siege-rec-lab::ban-radar-v1';

export function loadCloudConfig() {
  try {
    const raw = localStorage.getItem(CLOUD_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        apiUrl: String(parsed?.apiUrl || '').trim().replace(/\/+$/, ''),
        syncSecret: String(parsed?.syncSecret || ''),
        autoSync: parsed?.autoSync !== false,
      };
    }
  } catch {}
  return { apiUrl: '', syncSecret: '', autoSync: true };
}

export function saveCloudConfig(cfg) {
  const clean = {
    apiUrl: String(cfg?.apiUrl || '').trim().replace(/\/+$/, ''),
    syncSecret: String(cfg?.syncSecret || ''),
    autoSync: cfg?.autoSync !== false,
  };
  try {
    localStorage.setItem(CLOUD_CONFIG_KEY, JSON.stringify(clean));
  } catch {}
  return clean;
}

export function loadLiveRanks() {
  try {
    const raw = localStorage.getItem(LIVE_RANKS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return {};
}

export function saveLiveRanks(ranksMap) {
  const clean = ranksMap && typeof ranksMap === 'object' ? ranksMap : {};
  try {
    localStorage.setItem(LIVE_RANKS_KEY, JSON.stringify(clean));
  } catch {}
  return clean;
}

export function loadBanCache() {
  try {
    const raw = localStorage.getItem(BAN_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          byProfileId: parsed.byProfileId && typeof parsed.byProfileId === 'object' ? parsed.byProfileId : {},
          timeline: parsed.timeline || null,
          lastScanAt: parsed.lastScanAt || null,
        };
      }
    }
  } catch {}
  return { byProfileId: {}, timeline: null, lastScanAt: null };
}

export function saveBanCache(cacheObj) {
  const clean = {
    byProfileId: cacheObj?.byProfileId && typeof cacheObj.byProfileId === 'object' ? cacheObj.byProfileId : {},
    timeline: cacheObj?.timeline || null,
    lastScanAt: cacheObj?.lastScanAt || new Date().toISOString(),
  };
  try {
    localStorage.setItem(BAN_CACHE_KEY, JSON.stringify(clean));
  } catch {}
  return clean;
}

export function mergeTrackedProfiles(localList, remoteList) {
  const byKey = new Map();
  for (const list of [remoteList || [], localList || []]) {
    for (const item of list) {
      const norm = normalizeProfileEntry(item);
      if (!norm) continue;
      const key = norm.name.toLowerCase();
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, { name: norm.name, aliases: [...norm.aliases] });
      } else {
        const merged = normalizeProfileEntry({
          name: prev.name,
          aliases: [...prev.aliases, ...norm.aliases],
        });
        if (merged) byKey.set(key, merged);
      }
    }
  }
  return Array.from(byKey.values());
}

export function mergeRpStores(localStore, remoteStore) {
  return {
    matchRp: { ...(remoteStore?.matchRp || {}), ...(localStore?.matchRp || {}) },
    seasonStartRp: { ...(remoteStore?.seasonStartRp || {}), ...(localStore?.seasonStartRp || {}) },
  };
}

// ---- IndexedDB persistence for parsed match rounds ----
const DB_NAME = 'siege-rec-lab-db-v2';
import { detectBombSite } from './map-blueprints.js?v=25';
const STORE_NAME = 'rounds';
const INDEX = 'summaries';
const deferred = new WeakMap();
const pending = new WeakMap();
export const isDeferred = r => deferred.has(r);
let persistRequested = false;

async function ensurePersistentStorage() {
  if (persistRequested) return;
  persistRequested = true;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {}
}

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore(INDEX, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function dehydrateRound(r) {
  if (isDeferred(r)) throw Error('Replay data must be loaded before export');
  return plainRound(r);
}
function plainRound(r) {
  const { playerMap, posByPlayer, ccRoundStats, ...plain } = r;
  return plain;
}

export function hydrateRound(plain) {
  if (Object.prototype.propertyIsEnumerable.call(plain, "cachedSite")) delete plain.cachedSite;
  const playerMap = new Map();
  for (const p of plain.players || []) playerMap.set(p.player, p);
  const posByPlayer = new Map();
  for (const p of plain.positions || []) {
    let arr = posByPlayer.get(p.player);
    if (!arr) {
      arr = [];
      posByPlayer.set(p.player, arr);
    }
    arr.push(p);
  }
  for (const arr of posByPlayer.values()) arr.sort((a, b) => a.t - b.t);
  return { ...plain, playerMap, posByPlayer };
}

// Keep event interpolation neighbours for kill distances and plant positions.
const heavy = ['positions','object_states','impacts','hits','effects','actions','holes','panels','timer','shots'];
export function summarizeRound(round, token) {
  const row = plainRound(round);
  const old = deferred.get(round);
  if (old) return { id: row.id, row, token: old.token, site: old.site };
  const tracks = round.posByPlayer || hydrateRound(row).posByPlayer;
  const samples = new Set();
  for (const event of row.events || []) {
    for (const id of [event.player, event.target]) {
      const track = tracks.get(id);
      if (!track?.length) continue;
      let a = 0, b = track.length;
      while (a < b) {
        const mid = (a+b) >>> 1;
        if (track[mid].t <= event.t) a = mid+1;
        else b = mid;
      }
      if (a) samples.add(track[a-1]);
      if (a < track.length) samples.add(track[a]);
    }
  }
  for (const k of heavy) if (Array.isArray(row[k])) row[k] = [];
  row.positions = [...samples].sort((a,b) => a.t-b.t);
  row.shots = (round.shots || []).map(({player}) => ({player}));
  return { id: row.id, row, token, site: detectBombSite(round) };
}

function restoreSummary(entry) {
  const round = hydrateRound(entry.row);
  deferred.set(round, { token: entry.token, site: entry.site });
  Object.defineProperty(round, 'cachedSite', { value: entry.site, configurable: true });
  return round;
}

function request(req) {
  return new Promise((resolve,reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function transaction(mode, run) {
  const db = await openDB();
  try {
    const tx = db.transaction([STORE_NAME,INDEX],mode);
    const done = new Promise((resolve,reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || Error('Storage transaction aborted'));
    });
    try {
      const result = await run(tx.objectStore(STORE_NAME),tx.objectStore(INDEX));
      await done;
      return result;
    } catch (err) {
      try { tx.abort(); } catch {}
      await done.catch(() => {});
      throw err;
    }
  } finally { db.close(); }
}

export async function saveRoundsToDB(rounds) {
  const raw = (rounds || []).filter(r => r && !r.isStatsCcFill);
  try {
    await ensurePersistentStorage();
    await transaction('readwrite',async (store,index) => {
      const keep = new Set(raw.map(r => r.id));
      for (const id of await request(store.getAllKeys())) {
        if (!keep.has(id)) { store.delete(id); index.delete(id); }
      }
      for (const r of raw) {
        if (isDeferred(r)) {
          const prev = await request(index.get(r.id));
          if (!prev || prev.token !== deferred.get(r).token) throw Error('Replay changed in another tab. Reload first.');
        } else store.put(dehydrateRound(r));
        index.put(summarizeRound(r,crypto.randomUUID()));
      }
    });
    return { ok:true, count:raw.length };
  } catch (err) { return { ok:false, count:0, error:err.message }; }
}

export async function loadRoundsFromDB() {
  try {
    return await transaction('readwrite', async (store,index) => {
      // Migrate old installations one round at a time without rewriting full replays.
      const keys = await request(store.getAllKeys());
      const rows = new Map((await request(index.getAll())).map(item => [item.id,item]));
      const result = [];
      for (const id of keys) {
        let entry = rows.get(id);
        if (!entry) {
          const full = await request(store.get(id));
          if (full.isStatsCcFill) continue;
          entry = summarizeRound(hydrateRound(full),crypto.randomUUID());
          index.put(entry);
        }
        result.push(restoreSummary(entry));
      }
      return result;
    });
  } catch (err) {
    console.warn('Summary cache unavailable',err);
    try { return (await transaction('readonly',store => request(store.getAll()))).map(hydrateRound); }
    catch { return []; }
  }
}

async function loadOne(round) {
  const meta = deferred.get(round);
  const [full,entry] = await transaction('readonly',(store,index) =>
    Promise.all([request(store.get(round.id)),request(index.get(round.id))]));
  if (!full || entry?.token !== meta.token) throw Error('Replay unavailable. Reload or import the match again.');
  // organizeDataset renumbers player IDs across matches but keeps roster order.
  const ids = new Map(full.players.map((p,i) => [p.player,round.players[i].player]));
  for (const key of heavy) {
    if (!Array.isArray(full[key])) continue;
    for (const item of full[key]) {
      if (ids.has(item?.player)) item.player = ids.get(item.player);
      if (ids.has(item?.player_hit)) item.player_hit = ids.get(item.player_hit);
    }
    round[key] = full[key];
  }
  round.posByPlayer = hydrateRound(round).posByPlayer;
  delete round.cachedSite;
  deferred.delete(round);
}

export async function loadTelemetry(rounds) {
  for (const r of rounds) {
    if (!isDeferred(r)) continue;
    if (!pending.has(r)) pending.set(r,loadOne(r).finally(() => pending.delete(r)));
    await pending.get(r);
  }
}

export async function clearRoundsFromDB() {
  try {
    await transaction('readwrite',(store,index) => { store.clear(); index.clear(); });
    return { ok:true };
  } catch (err) { return { ok:false, error:err.message }; }
}
