import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createDemoDataset } from '../js/sample-data.js';
import { lateAttack, scrimReport, summarize, selectGames, lineup } from '../js/team-stats.js';
import { reportPanel, overview, details, library, reviewHeader } from '../js/team-views.js';
import { replayKey, pack, unpack, sharedStore } from '../js/team-store.js';
import { beginDiscord, finishDiscord } from '../js/team-discord.js';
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

{
  const report = scrimReport(games);
  assert.equal(report.totals.played,4);
  assert.equal(scrimReport([b]),null);
  assert.equal(scrimReport([partial]).totals.played,2);
  assert.equal(scrimReport(games,null,'defense').totals.attack,0);
  assert.ok(report.picks.length);
  assert.ok(report.picks.every(p => p.game === a && a.match.rounds.includes(p.round)));
  assert.match(reportPanel(games),/data-action="focus-round"/);
  const old = structuredClone(a);
  old.match.timestamp = 1;
  const recent = structuredClone(a);
  recent.match.timestamp = Date.now();
  assert.equal(scrimReport([old,recent]).picks[0].game,recent);
  const round = {info:{phases:[{name:'action',t:45}]},events:[],duration:225,timer:[]};
  assert.equal(lateAttack(round),false);
  round.timer = [{t:20,seconds:20},{t:195,seconds:30},{t:210,seconds:15}];
  assert.equal(lateAttack(round),true);
  round.events.push({type:'defuser',target:'plant_started',t:203});
  assert.equal(lateAttack(round),false);
  round.events[0].t = 209;
  assert.equal(lateAttack(round),true);
  console.log('Report filters, review links, incomplete rounds and plant timing passed');
}

{
  const original = globalThis.fetch;
  const origin = 'https://test.example';
  const env = {APP_ORIGIN:origin,SUPABASE_URL:'https://test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'public'};
  const call = (data,cookie='',method='POST',site=origin) => worker.fetch(new Request(origin+'/teams/session',{
    method,headers:{Origin:site,Cookie:cookie,'X-Team-Session':'1',Authorization:'Bearer fake'},
    body:JSON.stringify(data),
  }),env);
  try {
    assert.equal((await call({},'','POST','https://other.example')).status,403);
    assert.deepEqual(await (await call({})).json(),{});
    globalThis.fetch = async (url,options) => {
      if (url.endsWith('logout?scope=local')) return new Response(null,{status:204});
      const data = JSON.parse(options.body);
      if (url.endsWith('grant_type=refresh_token')) {
        assert.equal(data.refresh_token,'first');
        return Response.json({access_token:'new',refresh_token:'second'});
      }
      assert.equal(data.code_verifier,'verifier');
      return Response.json({access_token:'access',refresh_token:'first',provider_token:'private'});
    };
    const start = await call({auth_code:'code',code_verifier:'verifier'});
    assert.deepEqual(await start.json(),{access_token:'access'});
    const cookie = start.headers.get('Set-Cookie');
    assert.match(cookie,/Max-Age=2592000; HttpOnly; Secure; SameSite=Strict/);
    const saved = cookie.split(';')[0];
    const restore = await call({},saved);
    assert.deepEqual(await restore.json(),{access_token:'new'});
    assert.match(restore.headers.get('Set-Cookie'),/refresh=second/);
    assert.match((await call({},saved,'DELETE')).headers.get('Set-Cookie'),/Max-Age=0/);
    globalThis.fetch = async () => new Response(null,{status:400});
    assert.match((await call({},saved)).headers.get('Set-Cookie'),/Max-Age=0/);
    let attempts = 0;
    globalThis.fetch = async (_,options) => {
      attempts++;
      return options.headers.Authorization === 'Bearer renewed' ? Response.json({teams:[]}) : Response.json({},{status:401});
    };
    const session = {token:'old',async renew(){this.token='renewed';return true;}};
    assert.deepEqual(await sharedStore(session).list(),{teams:[]});
    assert.equal(attempts,2);
  } finally { globalThis.fetch = original; }
  console.log('Remembered session exchange, rotation, logout, expiry, retry and origin checks passed');
}

// Simulate the round trip in one browser tab, including cancellation and stale callbacks.
{
  const config = { supabase:'https://test.supabase.co', publishableKey:'public' };
  const page = 'https://test.example/subdir/teams.html';
  const values = new Map();
  let authUrl;
  const browser = {
    location:{ origin:'https://test.example', pathname:'/subdir/teams.html', href:page,
      assign(url){ authUrl = new URL(url); } },
    history:{ replaceState(_state,_title,path){ assert.equal(path,'/subdir/teams.html'); browser.location.href = page; } },
    sessionStorage:{ setItem:(k,v)=>values.set(k,v), getItem:k=>values.get(k), removeItem:k=>values.delete(k) },
  };
  assert.equal(await finishDiscord(config,browser),null);
  await beginDiscord(config,browser);
  assert.equal(authUrl.origin,config.supabase);
  assert.equal(authUrl.pathname,'/auth/v1/authorize');
  assert.equal(authUrl.searchParams.get('provider'),'discord');
  assert.equal(authUrl.searchParams.get('redirect_to'),page);
  assert.equal(authUrl.searchParams.get('code_challenge_method'),'s256');
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url,opts) => {
      assert.equal(url,config.supabase+'/auth/v1/token?grant_type=pkce');
      const body=JSON.parse(opts.body);
      assert.equal(body.auth_code,'once');
      const hashed=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body.code_verifier));
      assert.equal(Buffer.from(hashed).toString('base64url'),authUrl.searchParams.get('code_challenge'));
      return Response.json({access_token:'session',provider_token:'discard',refresh_token:'discard'});
    };
    browser.location.href=page+'?code=once';
    assert.equal(await finishDiscord(config,browser),'session');
    assert.equal(values.size,0);
    assert.equal(browser.location.href,page);
    browser.location.href=page+'?code=once';
    await assert.rejects(finishDiscord(config,browser),/again/);
    await beginDiscord(config,browser);
    browser.location.href=page+'#error=access_denied';
    await assert.rejects(finishDiscord(config,browser),/cancelled/);
    assert.equal(values.size,0);
  } finally { globalThis.fetch=original; }
  console.log('✓ Discord PKCE, subpath callback, one-use verifier and cancellation');
}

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

const names = ['owner','editor','viewer','other','email','linked'];
const ids = Object.fromEntries(names.map((name,i)=>[name,'11223344556677889'+i]));
const users = Object.fromEntries(names.map(name=>[name,{
  id:crypto.randomUUID(),
  identities:[{provider:name==='email'?'email':'discord',id:ids[name]}],
}]));
users.email.user_metadata={provider:'discord',provider_id:ids.owner};
users.linked.identities.push({provider:'github',id:'another'});
const sessions = new Map();
function login(name,method='oauth') {
  const claims = {sub:users[name].id, amr:[{method}]};
  const token = 'header.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.test';
  sessions.set(token,users[name]);
  return sharedStore(token);
}
const auth = globalThis.fetch;
globalThis.fetch = async (url,options) => {
  if (url === env.SUPABASE_URL + '/auth/v1/user') {
    assert.equal(options.redirect,'manual');
    if (options.headers.authorization === 'Bearer redirect') return Response.redirect('https://other.example/');
    const user = sessions.get(options.headers.authorization.split(' ')[1]);
    return Response.json(user || {},{status:user ? 200 : 401});
  }
  const headers = new Headers(options.headers);
  headers.set('Origin',env.APP_ORIGIN);
  if (options.body instanceof Blob) headers.set('Content-Length',String(options.body.size));
  return worker.fetch(new Request(env.APP_ORIGIN + url,{...options,headers}),env);
};

try {
  const [owner,editor,viewer,other] = ['owner','editor','viewer','other'].map(name=>login(name));
  const denied = (promise,status=403) => assert.rejects(promise,e=>e.status===status);
  await denied(sharedStore('invalid').list(),401);
  await denied(sharedStore('redirect').list(),401);
  assert.equal((await worker.fetch(new Request(env.APP_ORIGIN+'/teams',{headers:{'X-Sync-Secret':'legacy'}}),env)).status,401);
  await denied(login('email').list());
  await denied(login('owner','otp').list());
  await denied(login('linked').list());
  assert.equal((await owner.list()).discordId,ids.owner);
  const team = await owner.create('Nixed');
  const second = await other.create('Second team');
  await denied(owner.invite(team,'name@example.com','viewer'),400);
  await denied(owner.invite(team,Number(ids.editor),'viewer'),400);
  users.owner.identities[0].id = '111111111111111111';
  await denied(owner.load(team));
  users.owner.identities[0].id = ids.owner;
  await denied(other.load(team));
  await denied(owner.invite(team,ids.editor,'owner'),400);
  await owner.invite(team,ids.viewer,'viewer');
  await denied(other.join(team));
  assert.equal((await viewer.list()).invites[0].id,team);
  await viewer.join(team);
  await denied(viewer.join(team));
  await denied(viewer.invite(team,ids.other,'editor'));
  await denied(viewer.write(team,a));
  await owner.invite(team,ids.editor,'editor');
  db.exec('UPDATE invites SET expires=0');
  await denied(editor.join(team));
  await owner.invite(team,ids.editor,'editor');
  await editor.join(team);
  await owner.invite(team,ids.other,'viewer');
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

  env.REPLAY_STORAGE = 'd1';
  delete env.REPLAY_BUCKET;
  await denied(owner.create('Not yet allowed'));
  db.prepare('INSERT INTO trial_creators VALUES (?)').run(ids.owner);
  assert.equal((await owner.list()).canCreate,true);
  assert.equal((await editor.list()).canCreate,false);
  await denied(editor.create('Another team'));
  const trial = await owner.create('Trial');
  assert.equal((await owner.load(trial)).trial,true);
  await owner.invite(trial,ids.viewer,'viewer');
  await viewer.join(trial);
  const larger = structuredClone(a);
  const noise = new Uint8Array(820000);
  for (let i=0;i<noise.length;i+=65536) crypto.getRandomValues(noise.subarray(i,i+65536));
  larger.match.rounds[0].testPayload=Buffer.from(noise).toString('base64');
  const firstVersion = await owner.write(trial,larger);
  const count = () => db.prepare('SELECT count(*) AS n FROM replay_parts').get().n;
  assert.ok(count() > 1);
  const info = await viewer.load(trial);
  assert.ok(info.usage.bytes > 0);
  assert.equal(info.games[0].match.rounds[0].testPayload,larger.match.rounds[0].testPayload);
  await denied(viewer.write(trial,info.games[0],true));
  await denied(other.load(trial));
  await denied(owner.write(trial,a),409);
  db.exec('UPDATE replay_parts SET bytes=270000000');
  await denied(owner.write(trial,{...b,id:await replayKey(b.match)}),413);
  assert.equal((await owner.load(trial)).games.length,1);
  const lastVersion = await owner.write(trial,{...a,version:firstVersion});
  assert.equal(count(),1);
  await denied(owner.write(trial,{...a,version:firstVersion},true),409);
  await owner.write(trial,{...a,version:lastVersion},true);
  assert.equal(count(),0);
  assert.equal((await viewer.load(trial)).usage.bytes,0);
  console.log('✓ D1 trial owner restrictions, multi-part replay, quota, replacement and cascade deletion');
} finally {
  globalThis.fetch = auth;
  db.close();
}
