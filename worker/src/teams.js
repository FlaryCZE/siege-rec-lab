// Standalone private API. No SIEGE_KV access or legacy sync-secret fallback.
const uuid = () => crypto.randomUUID();
const maxBytes = 16 * 1024 * 1024;
const objectKey = (team, id, version) => 'teams/' + team + '/matches/' + id + '/' + version + '.json.gz';

function check(ok, status = 400, message = 'Invalid request') {
  if (!ok) throw Object.assign(new Error(message), { status });
}

async function body(req) {
  check(Number(req.headers.get('content-length')) <= 2048);
  const data = await req.json().catch(() => null);
  check(data && typeof data === 'object');
  return data;
}

async function account(req, env) {
  const authorization = req.headers.get('Authorization');
  check(/^Bearer \S+$/.test(authorization || ''), 401, 'Sign in first.');
  const result = await fetch(env.SUPABASE_URL + '/auth/v1/user', {
    headers: { authorization, apikey: env.SUPABASE_PUBLISHABLE_KEY },
    // Older Pages runtimes support manual and follow. Never forward a bearer on redirects.
    redirect: 'manual',
  }).catch(() => check(false,503,'Cannot reach the sign-in service. Try again shortly.'));
  check(result.ok, 401, 'Please sign in again.');
  const user = await result.json().catch(() => check(false,503,'Sign-in service returned an unexpected response.'));
  // Supabase verified this exact bearer above. Require an OAuth session and a single
  // Discord identity. Do not infer identity from user-editable metadata or email.
  let claims;
  try {
    const encoded = authorization.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    claims = JSON.parse(atob(encoded));
  } catch {
    check(false, 401, 'Invalid session.');
  }
  const identities = user.identities || [];
  const identity = identities[0];
  const discordId = identity?.provider_id ?? identity?.id;
  check(user.id && claims.sub === user.id && !user.is_anonymous &&
    Array.isArray(claims.amr) && claims.amr.some(a => a.method === 'oauth') &&
    identities.length === 1 && identity.provider === 'discord' && validId(discordId),
    403, 'Use Discord to sign in to Teams.');
  return { uid:user.id, discordId };
}

function validId(id) {
  return typeof id === 'string' && /^[1-9][0-9]{16,19}$/.test(id) && BigInt(id) <= 18446744073709551615n;
}

// Store base64 text in pieces below the D1 row limit. The browser handles gzip and
// base64 conversion to keep binary arrays off the Worker's free CPU budget.
const partSize = 768 * 1024;
const encodedLimit = 8 * 1024 * 1024; // 6 MiB of compressed data
const trialBudget = 256 * 1024 * 1024; // 192 MiB compressed, shared by all trial teams

async function trialPut(req, db, sql, team, id, previous, conflict) {
  const size = Number(req.headers.get('content-length'));
  check(size > 0 && size <= encodedLimit && req.headers.get('content-type') === 'text/plain',
    413, 'Trial replay limit is 6 MiB compressed. Larger matches can be reviewed locally.');
  const data = await req.text();
  check(data.length === size && data.length % 4 === 0 && data.startsWith('H4sI') &&
    !/[^A-Za-z0-9+/=]/.test(data), 400, 'Invalid replay encoding.');
  const version = uuid();
  const space = '(SELECT COALESCE(SUM(bytes),0) FROM replay_parts WHERE NOT (team=? AND game=?)) <= ?';
  const budget = trialBudget - size;
  // D1 executes a batch as one transaction. If the version guard fails, every
  // following statement is a no-op. A failed insert rolls the entire batch back.
  const statements = [
    previous
      ? sql('UPDATE games SET version=? WHERE team=? AND id=? AND version=? AND ' + space,
          version,team,id,previous.version,team,id,budget)
      : sql('INSERT OR IGNORE INTO games SELECT ?,?,? WHERE ' + space,team,id,version,team,id,budget),
    sql('DELETE FROM replay_parts WHERE team=? AND game=? AND EXISTS (SELECT 1 FROM games WHERE team=? AND id=? AND version=?)',
      team,id,team,id,version),
  ];
  for (let offset=0; offset<size; offset+=partSize) {
    statements.push(sql('INSERT INTO replay_parts SELECT team,id,version,?,?,? FROM games WHERE team=? AND id=? AND version=?',
      offset/partSize,Math.min(partSize,size-offset),data.slice(offset,offset+partSize),team,id,version));
  }
  const [result] = await db.batch(statements);
  if (!result.meta.changes) {
    const actual = await sql('SELECT version FROM games WHERE team=? AND id=?',team,id).first();
    check(actual?.version === previous?.version,409,conflict);
    check(false,413,'Shared trial storage is full. Remove older replays or review locally.');
  }
  return { version };
}

async function route(req, env) {
  const db = env.TEAM_DB, bucket = env.REPLAY_BUCKET;
  const trial = env.REPLAY_STORAGE === 'd1';
  check(db && (trial || bucket) && env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY, 503, 'Teams unavailable.');
  const { uid, discordId } = await account(req, env).catch(error => {
    if (error.status) throw error;
    check(false,503,'Could not verify the Discord session.');
  });
  const sql = (query, ...values) => db.prepare(query).bind(...values);
  const rows = async (...args) => (await sql(...args).all()).results;
  const path = new URL(req.url).pathname;
  const method = req.method;
  const now = Date.now();

  const mayCreate = async () => !trial || !!await sql('SELECT 1 FROM trial_creators WHERE discord_id=?',discordId).first();
  if (path === '/teams' && method === 'GET') {
    const teams = await rows('SELECT t.id,t.name,m.role FROM teams t JOIN members m ON m.team=t.id WHERE m.uid=? AND m.discord_id=? ORDER BY t.name', uid, discordId).catch(() => check(false,503,'Team membership lookup failed.'));
    const invites = await rows('SELECT t.id,t.name,i.role,i.expires FROM teams t JOIN invites i ON i.team=t.id WHERE i.discord_id=? AND i.expires>?', discordId, now).catch(() => check(false,503,'Invitation lookup failed.'));
    const canCreate = await mayCreate().catch(() => check(false,503,'Creator lookup failed.'));
    return { discordId, teams, invites, canCreate };
  }
  if (path === '/teams' && method === 'POST') {
    check(await mayCreate(),403,'Shared team creation is restricted during this trial.');
    const { name } = await body(req);
    check(typeof name === 'string' && name.trim() && name.length <= 60);
    const id = uuid();
    await db.batch([
      sql('INSERT INTO teams VALUES (?,?)', id, name.trim()),
      sql("INSERT INTO members VALUES (?,?,?,'owner')", id, uid, discordId),
    ]);
    return { id };
  }

  const match = path.match(/^\/teams\/([a-f0-9-]{36})(?:\/(join|members|invites|games)(?:\/([a-f0-9-]{36}|[a-f0-9]{64}))?)?$/);
  check(match, 404, 'Unknown route');
  const [, team, section, id] = match;
  if (section === 'join' && !id && method === 'POST') {
    // Consume a pending invitation atomically, using the verified Discord ID only.
    const [insert] = await db.batch([
      sql('INSERT OR IGNORE INTO members SELECT team,?,discord_id,role FROM invites WHERE team=? AND discord_id=? AND expires>?', uid, team, discordId, now),
      sql('DELETE FROM invites WHERE team=? AND discord_id=?', team, discordId),
    ]);
    check(insert.meta.changes, 403, 'Invitation unavailable.');
    return { id: team };
  }

  const member = await sql('SELECT role FROM members WHERE team=? AND uid=? AND discord_id=?', team, uid, discordId).first();
  check(member, 403, 'No team access.');
  const owner = member.role === 'owner';
  if (!section && method === 'GET') {
    const games = await rows('SELECT id,version FROM games WHERE team=?', team);
    const members = owner ? await rows('SELECT uid,discord_id AS discordId,role FROM members WHERE team=?', team) : [];
    const invites = owner ? await rows('SELECT id,discord_id AS discordId,role,expires FROM invites WHERE team=? AND expires>?', team, now) : [];
    const used = trial ? await sql('SELECT COALESCE(SUM(bytes),0) AS bytes FROM replay_parts').first() : null;
    return { games, members, invites, role:member.role, trial, usage:used ? {bytes:used.bytes,limit:trialBudget} : null };
  }

  if (section === 'members' || section === 'invites') {
    check(owner, 403, 'Owner access required.');
    if (section === 'invites' && !id && method === 'POST') {
      const data = await body(req);
      const recipient = data.discordId;
      check(['editor', 'viewer'].includes(data.role) && validId(recipient), 400, 'Enter a valid Discord user ID.');
      check(!await sql('SELECT uid FROM members WHERE team=? AND discord_id=?', team, recipient).first(), 409, 'Already a member.');
      await sql('INSERT OR REPLACE INTO invites VALUES (?,?,?,?,?)', team, uuid(), recipient, data.role, now + 7 * 86400000).run();
      return { ok: true };
    }
    if (id && method === 'DELETE') {
      if (section === 'members') {
        await sql("DELETE FROM members WHERE team=? AND uid=? AND role!='owner'", team, id).run();
      } else {
        await sql('DELETE FROM invites WHERE team=? AND id=?', team, id).run();
      }
      return { ok: true };
    }
  }

  if (section === 'games' && id?.length === 64) {
    const previous = await sql('SELECT version FROM games WHERE team=? AND id=?', team, id).first();
    const oldKey = previous && objectKey(team, id, previous.version);
    if (method === 'GET') {
      check(previous, 404, 'Replay unavailable.');
      if (trial) {
        const parts = await rows('SELECT payload FROM replay_parts WHERE team=? AND game=? AND version=? ORDER BY part',team,id,previous.version);
        check(parts.length,409,'Replay changed. Refresh and retry.');
        return new Response(parts.map(p=>p.payload).join(''), {
          headers:{ 'Content-Type':'text/plain', 'X-Version':previous.version },
        });
      }
      const object = await bucket.get(oldKey);
      check(object, 404, 'Replay unavailable.');
      return new Response(object.body, { headers: { 'Content-Type': 'application/gzip', 'X-Version': previous.version } });
    }
    check(owner || member.role === 'editor', 403, 'Read-only workspace.');
    const conflict = 'Replay changed. Refresh and retry.';
    check(req.headers.get('X-Version') === (previous?.version || 'new'), 409, conflict);
    if (method === 'DELETE' && previous) {
      const removed = await sql('DELETE FROM games WHERE team=? AND id=? AND version=?', team, id, previous.version).run();
      check(removed.meta.changes, 409, conflict);
      if (!trial) await bucket.delete(oldKey);
      return { ok: true };
    }
    if (method === 'PUT') {
      if (trial) return trialPut(req,db,sql,team,id,previous,conflict);
      const size = Number(req.headers.get('content-length'));
      check(size > 0 && size <= maxBytes && req.headers.get('content-type') === 'application/gzip', 413, 'Expected a gzip replay up to 16 MiB.');
      const version = uuid();
      const key = objectKey(team, id, version);
      await bucket.put(key, req.body);
      // Immutable objects + conditional index updates prevent a stale upload from replacing a newer replay.
      const write = previous
        ? sql('UPDATE games SET version=? WHERE team=? AND id=? AND version=?', version, team, id, previous.version)
        : sql('INSERT OR IGNORE INTO games VALUES (?,?,?)', team, id, version);
      const result = await write.run();
      if (!result.meta.changes) await bucket.delete(key);
      check(result.meta.changes, 409, conflict);
      if (previous) await bucket.delete(oldKey);
      return { version };
    }
  }
  check(false, 404, 'Unknown route');
}

// Only the same-origin Pages app can exchange or rotate a remembered login.
const cookieName = '__Host-siege-refresh';
async function session(req, env) {
  check(req.headers.get('Origin') === env.APP_ORIGIN &&
    new URL(req.url).origin === env.APP_ORIGIN && req.headers.get('X-Team-Session') === '1', 403);
  const cookie = (req.headers.get('Cookie') || '').split(/;\s*/)
    .find(v => v.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  function reply(data, token = '') {
    return Response.json(data, { headers: {
      'Set-Cookie': cookieName + '=' + encodeURIComponent(token) + '; Path=/; Max-Age=' +
        (token ? 2592000 : 0) + '; HttpOnly; Secure; SameSite=Strict',
    } });
  }
  const headers = { apikey: env.SUPABASE_PUBLISHABLE_KEY, 'Content-Type':'application/json' };
  if (req.method === 'DELETE') {
    const authorization = req.headers.get('Authorization');
    if (authorization) {
      await fetch(env.SUPABASE_URL + '/auth/v1/logout?scope=local', {
        method:'POST', headers:{ ...headers, authorization }, redirect:'manual',
      }).catch(() => null);
    }
    return reply({});
  }
  check(req.method === 'POST');
  const data = await body(req);
  const exchange = typeof data.auth_code === 'string';
  if (!exchange && !cookie) return Response.json({});
  if (exchange) check(typeof data.code_verifier === 'string');
  const grant = exchange ? 'pkce' : 'refresh_token';
  const payload = exchange ? {auth_code:data.auth_code, code_verifier:data.code_verifier}
    : {refresh_token:decodeURIComponent(cookie)};
  const res = await fetch(env.SUPABASE_URL + '/auth/v1/token?grant_type=' + grant, {
    method:'POST', headers, redirect:'manual', body:JSON.stringify(payload),
  }).catch(() => null);
  if (!exchange && [400,401,403].includes(res?.status)) return reply({});
  check(res?.ok, 503, 'Could not renew Discord sign-in. Please try again.');
  const {access_token, refresh_token} = await res.json();
  check(access_token && refresh_token, 503, 'Incomplete sign-in response.');
  return reply({access_token}, refresh_token);
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin');
    if (!env.APP_ORIGIN || (origin && origin !== env.APP_ORIGIN)) return new Response(null, { status: 403 });
    const headers = {
      'Access-Control-Allow-Origin': env.APP_ORIGIN,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Version',
      'Access-Control-Expose-Headers': 'X-Version',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    try {
      const result = new URL(req.url).pathname === '/teams/session'
        ? await session(req, env) : await route(req, env);
      if (result instanceof Response) {
        for (const [k,v] of Object.entries(headers)) result.headers.set(k,v);
        return result;
      }
      return Response.json(result, { headers });
    } catch (e) {
      const status = [400,401,403,404,409,413,503].includes(e.status) ? e.status : 500;
      return Response.json({ error: status === 500 ? 'Team service unavailable.' : e.message }, { status, headers });
    }
  },
};
