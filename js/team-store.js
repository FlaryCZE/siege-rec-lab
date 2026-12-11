import { teamConfig as config } from './team-config.js?v=25';
import { dehydrateRound, hydrateRound } from './storage.js?v=25';
import { organizeDataset } from './parser.js?v=25';
import { matchId } from './team-stats.js?v=25';

export const configured = Boolean(config.api && config.supabase && config.publishableKey);

export async function replayKey(match) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(matchId(match)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export async function pack({ match, team, opponent, kind }) {
  const rounds = match.rounds.filter(r => !r.isStatsCcFill).map(dehydrateRound);
  const bytes = new Blob([JSON.stringify({ rounds, team, opponent, kind })]);
  if (bytes.size > 64 * 1024 * 1024) throw Error('Replay exceeds 64 MiB decoded.');
  const stream = bytes.stream().pipeThrough(new CompressionStream('gzip'));
  return new Blob([await new Response(stream).arrayBuffer()], { type: 'application/gzip' });
}

export async function unpack(blob, id, version) {
  let size = 0;
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TransformStream({
    transform(chunk, controller) {
      size += chunk.length;
      if (size > 64 * 1024 * 1024) throw Error('Oversized replay.');
      controller.enqueue(chunk);
    },
  }));
  const { rounds, team, opponent, kind } = await new Response(stream).json();
  if (![0,1].includes(team) || !['Scrim','Official'].includes(kind) ||
      typeof opponent !== 'string' || opponent.length > 80 ||
      !Array.isArray(rounds) || !rounds.length || rounds.length > 100 ||
      rounds.some(r => r.isStatsCcFill || !Number.isInteger(r.roundNum) || r.roundNum < 1 || r.roundNum > 100 ||
        !Array.isArray(r.players) || !Number.isFinite(r.duration) ||
        ['team0','team1'].some(t => Math.abs(r.info?.score_after?.[t] || 0) > 100))) {
    throw Error('Invalid team replay.');
  }
  const { matches } = organizeDataset(rounds.map(hydrateRound));
  if (matches.length !== 1 || await replayKey(matches[0]) !== id) throw Error('Replay identity mismatch.');
  return { id, version, match: matches[0], team, opponent, kind };
}

// One transaction per replay. Never open the individual tracker database.
function local(store, mode, action) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('siege-team-workspaces', 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('teams', { keyPath: 'id' });
      open.result.createObjectStore('games', { keyPath: ['workspace','id'] }).createIndex('workspace','workspace');
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(store, mode);
      const req = action(tx.objectStore(store), tx);
      tx.oncomplete = () => { db.close(); resolve(req.result); };
      tx.onabort = () => { db.close(); reject(tx.error || Error('Replay changed. Refresh and retry.')); };
    };
  });
}

export const localStore = {
  async list() {
    return { teams: await local('teams','readonly', s => s.getAll()), invites: [] };
  },
  async create(name) {
    const id = crypto.randomUUID();
    await local('teams','readwrite', s => s.add({ id, name, role: 'owner' }));
    return id;
  },
  async load(workspace) {
    const data = await local('games','readonly', s => s.index('workspace').getAll(workspace));
    const games = [];
    for (const { blob, id, version } of data) games.push(await unpack(blob, id, version));
    return { games, role: 'owner' };
  },
  async write(workspace, game, remove = false) {
    const { id, version } = game;
    const blob = remove ? null : await pack(game);
    const next = crypto.randomUUID();
    await local('games','readwrite', (s, tx) => {
      const read = s.get([workspace,id]);
      read.onsuccess = () => {
        if (read.result?.version !== version) return tx.abort();
        if (remove) s.delete([workspace,id]);
        else s.put({ workspace, id, blob, version: next });
      };
      return read;
    });
    return next;
  },
};

export async function authenticate(email, token) {
  if (!configured) throw Error('Shared teams are disabled.');
  const response = await fetch(config.supabase + '/auth/v1/' + (token ? 'verify' : 'otp'), {
    method: 'POST', headers: { apikey: config.publishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(token ? { email, token, type: 'email' } : { email, create_user: true }),
    redirect: 'error',
  });
  if (!response.ok) throw Error(token ? 'Code invalid or expired.' : 'Unable to send a code. Try again later.');
  if (!token) return;
  const data = await response.json();
  if (!data.access_token) throw Error('Please sign in again.');
  return sharedStore(data.access_token);
}

// The access token stays in this closure. Reloading ends the local session.
export function sharedStore(token) {
  async function request(path, method = 'GET', data, version) {
    const headers = { Authorization: 'Bearer ' + token };
    if (version) headers['X-Version'] = version;
    const binary = data instanceof Blob;
    if (data) headers['Content-Type'] = binary ? 'application/gzip' : 'application/json';
    const response = await fetch(config.api + '/teams' + path, {
      method, headers, body: binary ? data : JSON.stringify(data), cache: 'no-store', redirect: 'error',
    });
    if (!response.ok) {
      const err = Error((await response.json().catch(() => null))?.error || 'Team request failed.');
      err.status = response.status;
      throw err;
    }
    return response.headers.get('X-Version') ? response : response.json();
  }
  return {
    list: () => request(''),
    create: async name => (await request('', 'POST', { name })).id,
    join: id => request('/' + id + '/join', 'POST'),
    invite: (id, email, role) => request('/' + id + '/invites', 'POST', { email, role }),
    revoke: (id, section, target) => request('/' + id + '/' + section + '/' + target, 'DELETE'),
    async load(workspace, cached = []) {
      const prefix = '/' + workspace;
      const info = await request(prefix);
      const games = [];
      for (const { id, version } of info.games) {
        const previous = cached.find(g => g.id === id && g.version === version);
        if (previous) { games.push(previous); continue; }
        const res = await request(prefix + '/games/' + id);
        games.push(await unpack(await res.blob(), id, res.headers.get('X-Version')));
      }
      return { ...info, games };
    },
    async write(workspace, game, remove = false) {
      const path = '/' + workspace + '/games/' + game.id;
      const result = await request(path, remove ? 'DELETE' : 'PUT',
        remove ? undefined : await pack(game), game.version || 'new');
      return result.version;
    },
  };
}
