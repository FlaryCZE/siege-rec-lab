import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createDemoDataset } from '../js/sample-data.js';
import { summarize, selectGames, lineup } from '../js/team-stats.js';
import { overview, details, library, reviewHeader } from '../js/team-views.js';
import { replayKey, pack, unpack, sharedStore } from '../js/team-store.js';
import worker from '../worker/src/teams.js';

const games = createDemoDataset().matches.map((match, team) => ({
  match, team, opponent: team ? 'Red' : 'Blue', kind: team ? 'Official' : 'Scrim',
}));
const [a,b] = games;
a.id = await replayKey(a.match);
assert.ok(lineup(a.match,0).includes('Flary.RJCT'));
assert.equal(selectGames(games,{ kind:'Scrim', opponent:'Blue' }).length,1);
assert.equal(selectGames(games,{ kind:'Official', map:'No map' }).length,0);
const all = summarize(games);
assert.equal(all.totals.won,6);
assert.equal(all.totals.played,12);
assert.equal(all.totals.attack + all.totals.defense,12);
assert.equal(all.sites.reduce((n,r) => n+r.played,0),12);
assert.equal(all.entries.played + all.recoveries.played,12);
assert.equal(summarize(games,'attack').totals.played,all.totals.attack);
assert.equal(summarize([a]).players.length,5);
assert.ok(!summarize([b]).players.some(p => p.name === 'Flary.RJCT'));
assert.equal(summarize([a,{...b,team:0}]).players.find(p=>p.name==='Flary.RJCT').rounds,12);
assert.throws(()=>summarize([{ ...a, team:null }]));
const partial = structuredClone(a);
partial.match.rounds[0].info.winner_team = null;
partial.match.rounds[1].isStatsCcFill = true;
assert.equal(summarize([partial]).totals.played,2);
assert.equal((await unpack(await pack(partial),a.id)).match.rounds.length,3);
await assert.rejects(unpack(await pack(a),'wrong'));
assert.match(overview(games),/Lineup performance/);
assert.match(overview(games,'',true),/Bomb sites/);
assert.match(reviewHeader(a,'2D replay'),/data-action="round"/);
assert.doesNotMatch(library([{...a,opponent:'<bad>'}],false,false),/<bad>|data-action="edit"/);
assert.match(details(a,0,false),/Ranked or unknown/);
assert.doesNotMatch(details(a,0,false),/type="checkbox" checked/);
console.log('✓ Perspective, side swaps, filters, gaps, ratings, views and compressed replay round trip');

// Run the actual D1 statements on SQLite and use memory storage at the R2 boundary.
const db = new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../worker/teams.sql',import.meta.url),'utf8'));
const objects = new Map();
const env = {
  APP_ORIGIN:'https://test.example', SUPABASE_URL:'https://auth.example', SUPABASE_PUBLISHABLE_KEY:'test',
  TEAM_DB:{
    prepare(query) {
      const stmt = db.prepare(query);
      return { bind:(...values) => ({
        first:()=>stmt.get(...values),
        all:()=>({results:stmt.all(...values)}),
        run:()=>({meta:stmt.run(...values)}),
      }) };
    },
    batch(stmts) {
      db.exec('BEGIN');
      try { const result=stmts.map(stmt=>stmt.run()); db.exec('COMMIT'); return result; }
      catch(e) { db.exec('ROLLBACK'); throw e; }
    },
  },
  REPLAY_BUCKET:{
    async put(key,body) { objects.set(key,await new Response(body).arrayBuffer()); },
    get(key) { return objects.has(key) ? {body:objects.get(key)} : null; },
    delete(key) { objects.delete(key); },
  },
};

const users = Object.fromEntries(['owner','editor','viewer','other'].map(name =>
  [name,{ id:crypto.randomUUID(), email:name+'@example.com', email_confirmed_at:'confirmed' }]));
const auth = globalThis.fetch;
globalThis.fetch = async (url,options) => {
  if (url === env.SUPABASE_URL + '/auth/v1/user') {
    const user = users[options.headers.authorization.split(' ')[1]];
    return Response.json(user || {},{status:user ? 200 : 401});
  }
  const headers = new Headers(options.headers);
  headers.set('Origin',env.APP_ORIGIN);
  if (options.body instanceof Blob) headers.set('Content-Length',String(options.body.size));
  return worker.fetch(new Request(env.APP_ORIGIN + url,{...options,headers}),env);
};

try {
  const [owner,editor,viewer,other] = ['owner','editor','viewer','other'].map(sharedStore);
  const denied = (promise,status=403) => assert.rejects(promise,e=>e.status===status);
  await denied(sharedStore('invalid').list(),401);
  assert.equal((await worker.fetch(new Request(env.APP_ORIGIN+'/teams',{headers:{'X-Sync-Secret':'legacy'}}),env)).status,401);
  const team = await owner.create('Nixed');
  const second = await other.create('Second team');
  await denied(other.load(team));
  await denied(owner.invite(team,users.editor.email,'owner'),400);
  await owner.invite(team,users.viewer.email,'viewer');
  await denied(other.join(team));
  assert.equal((await viewer.list()).invites[0].id,team);
  await viewer.join(team);
  await denied(viewer.join(team));
  await denied(viewer.invite(team,users.other.email,'editor'));
  await denied(viewer.write(team,a));
  await owner.invite(team,users.editor.email,'editor');
  db.exec('UPDATE invites SET expires=0');
  await denied(editor.join(team));
  await owner.invite(team,users.editor.email,'editor');
  await editor.join(team);
  await owner.invite(team,users.other.email,'viewer');
  await owner.revoke(team,'invites',(await owner.load(team)).invites[0].id);
  await denied(other.join(team));
  const version = await editor.write(team,a);
  assert.equal(objects.size,1);
  const [copy] = (await viewer.load(team)).games;
  assert.equal(copy.version,version);
  assert.deepEqual(summarize([copy]).totals,summarize([a]).totals);
  assert.equal((await other.load(second)).games.length,0);
  await denied(other.write(team,a));
  await denied(viewer.write(team,copy,true));
  await denied(editor.write(team,a),409);
  const next = await owner.write(team,{...copy,team:1});
  assert.equal(objects.size,1);
  assert.equal((await viewer.load(team,[copy])).games[0].team,1);
  await denied(editor.write(team,copy,true),409);
  await denied(editor.revoke(team,'members',users.owner.id));
  await owner.revoke(team,'members',users.viewer.id);
  await denied(viewer.load(team));
  await editor.write(team,{...copy,version:next},true);
  assert.equal(objects.size,0);
  assert.equal((await owner.load(team)).games.length,0);
  console.log('✓ Auth, membership isolation, invites, expiration, revocation, roles, R2 writes, conflicts and deletion');
} finally {
  globalThis.fetch = auth;
  db.close();
}
