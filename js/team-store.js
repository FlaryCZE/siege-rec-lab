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

// A 401 occurs before any write. Retry once after a successful renewal.
export function sharedStore(token) {
  const trialTeams = new Set();
  async function request(path, method = 'GET', data, version) {
    const headers = {};
    if (version) headers['X-Version'] = version;
    const binary = data instanceof Blob;
    if (data) headers['Content-Type'] = binary ? data.type : 'application/json';
    const send = () => {
      headers.Authorization = 'Bearer ' + (typeof token === 'string' ? token : token.token);
      return fetch(config.api + '/teams' + path, {
        method, headers, body: binary ? data : JSON.stringify(data), cache: 'no-store', redirect: 'error',
      });
    };
    let response = await send();
    if (response.status === 401 && token.renew && await token.renew()) response = await send();
    if (!response.ok) {
      const err = Error((await response.json().catch(() => null))?.error || 'Team request failed.');
      err.status = response.status;
      throw err;
    }
    return response.headers.get('X-Version') ? response : response.json();
  }
  return {
    logout: () => token.logout(),
    list: () => request(''),
    create: async name => (await request('', 'POST', { name })).id,
    join: id => request('/' + id + '/join', 'POST'),
    invite: (id, discordId, role) => request('/' + id + '/invites', 'POST', { discordId, role }),
    revoke: (id, section, target) => request('/' + id + '/' + section + '/' + target, 'DELETE'),
    async load(workspace, cached = []) {
      const prefix = '/' + workspace;
      const info = await request(prefix);
      if (info.trial) trialTeams.add(workspace);
      else trialTeams.delete(workspace);
      const games = [];
      for (const { id, version } of info.games) {
        const previous = cached.find(g => g.id === id && g.version === version);
        if (previous) { games.push(previous); continue; }
        const res = await request(prefix + '/games/' + id);
        let blob;
        if (info.trial) {
          const encoded = await res.text();
          const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(encoded)
            : Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
          blob = new Blob([bytes],{type:'application/gzip'});
        } else blob = await res.blob();
        games.push(await unpack(blob, id, res.headers.get('X-Version')));
      }
      return { ...info, games };
    },
    async write(workspace, game, remove = false) {
      const path = '/' + workspace + '/games/' + game.id;
      let data;
      if (!remove) {
        data = await pack(game);
        if (trialTeams.has(workspace)) {
          if (data.size > 6 * 1024 * 1024) throw Error('Trial limit is 6 MiB compressed per match. Use a local team for larger matches.');
          const bytes = new Uint8Array(await data.arrayBuffer());
          let str = '';
          if (bytes.toBase64) str = bytes.toBase64();
          else {
            for (let i=0;i<bytes.length;i+=24576) str += btoa(String.fromCharCode(...bytes.subarray(i,i+24576)));
          }
          data = new Blob([str],{type:'text/plain'});
        }
      }
      const result = await request(path, remove ? 'DELETE' : 'PUT',data,game.version || 'new');
      return result.version;
    },
  };
}
