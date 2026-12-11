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
    redirect: 'error',
  });
  check(result.ok, 401, 'Please sign in again.');
  const user = await result.json();
  check(user.id && user.email_confirmed_at && user.email && !user.is_anonymous, 403, 'Verify your email first.');
  return { uid: user.id, email: user.email.toLowerCase() };
}

async function route(req, env) {
  const db = env.TEAM_DB, bucket = env.REPLAY_BUCKET;
  check(db && bucket && env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY, 503, 'Teams unavailable.');
  const { uid, email } = await account(req, env);
  const sql = (query, ...values) => db.prepare(query).bind(...values);
  const rows = async (...args) => (await sql(...args).all()).results;
  const path = new URL(req.url).pathname;
  const method = req.method;
  const now = Date.now();

  if (path === '/teams' && method === 'GET') {
    const teams = await rows('SELECT t.id,t.name,m.role FROM teams t JOIN members m ON m.team=t.id WHERE m.uid=? ORDER BY t.name', uid);
    const invites = await rows('SELECT t.id,t.name,i.role,i.expires FROM teams t JOIN invites i ON i.team=t.id WHERE i.email=? AND i.expires>?', email, now);
    return { email, teams, invites };
  }
  if (path === '/teams' && method === 'POST') {
    const { name } = await body(req);
    check(typeof name === 'string' && name.trim() && name.length <= 60);
    const id = uuid();
    await db.batch([
      sql('INSERT INTO teams VALUES (?,?)', id, name.trim()),
      sql("INSERT INTO members VALUES (?,?,?,'owner')", id, uid, email),
    ]);
    return { id };
  }

  const match = path.match(/^\/teams\/([a-f0-9-]{36})(?:\/(join|members|invites|games)(?:\/([a-f0-9-]{36}|[a-f0-9]{64}))?)?$/);
  check(match, 404, 'Unknown route');
  const [, team, section, id] = match;
  if (section === 'join' && !id && method === 'POST') {
    // Consume a pending invitation atomically, using the verified email only.
    const [insert] = await db.batch([
      sql('INSERT OR IGNORE INTO members SELECT team,?,email,role FROM invites WHERE team=? AND email=? AND expires>?', uid, team, email, now),
      sql('DELETE FROM invites WHERE team=? AND email=?', team, email),
    ]);
    check(insert.meta.changes, 403, 'Invitation unavailable.');
    return { id: team };
  }

  const member = await sql('SELECT role FROM members WHERE team=? AND uid=?', team, uid).first();
  check(member, 403, 'No team access.');
  const owner = member.role === 'owner';
  if (!section && method === 'GET') {
    const games = await rows('SELECT id,version FROM games WHERE team=?', team);
    const members = owner ? await rows('SELECT uid,email,role FROM members WHERE team=?', team) : [];
    const invites = owner ? await rows('SELECT id,email,role,expires FROM invites WHERE team=? AND expires>?', team, now) : [];
    return { games, members, invites, role: member.role };
  }

  if (section === 'members' || section === 'invites') {
    check(owner, 403, 'Owner access required.');
    if (section === 'invites' && !id && method === 'POST') {
      const data = await body(req);
      const recipient = String(data.email || '').trim().toLowerCase();
      check(['editor', 'viewer'].includes(data.role) && recipient.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient));
      check(!await sql('SELECT uid FROM members WHERE team=? AND email=?', team, recipient).first(), 409, 'Already a member.');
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
      await bucket.delete(oldKey);
      return { ok: true };
    }
    if (method === 'PUT') {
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
      const result = await route(req, env);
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
