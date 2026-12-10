// storage.js — Local browser persistence for Tracked Player Profiles (localStorage)
// and imported match rounds (IndexedDB, 100% client-side).

const PROFILES_KEY = 'siege-rec-lab::tracked-profiles-v1';
const DEFAULT_TRACKED = ['Flary.RJCT'];

export function loadTrackedProfiles() {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((s) => typeof s === 'string' && s.trim());
    }
  } catch {}
  return [...DEFAULT_TRACKED];
}

export function saveTrackedProfiles(list) {
  try {
    const clean = [];
    const seen = new Set();
    for (const s of list) {
      const t = String(s || '').trim();
      if (!t) continue;
      const k = t.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      clean.push(t);
    }
    localStorage.setItem(PROFILES_KEY, JSON.stringify(clean));
    return clean;
  } catch {
    return list;
  }
}

// Lightweight IndexedDB store for parsed rounds so Match Log survives refreshes
// while keeping a 1-click "Clear Matches" reset.
const DB_NAME = 'siege-rec-lab-db-v2';
const STORE_NAME = 'rounds';

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function dehydrateRound(r) {
  // Strip Map instances (rebuilt cleanly on hydrate) to keep structured clone compact
  const { playerMap, posByPlayer, ...plain } = r;
  return plain;
}

export function hydrateRound(plain) {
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

export async function saveRoundsToDB(rounds) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      for (const r of rounds) store.put(dehydrateRound(r));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Graceful fallback if private browsing / quota exceeded
  }
}

export async function loadRoundsFromDB() {
  try {
    const db = await openDB();
    const rows = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows.map(hydrateRound);
  } catch {
    return [];
  }
}

export async function clearRoundsFromDB() {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {}
}
