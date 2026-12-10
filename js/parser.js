// parser.js — Parses recexport v0.1.1 / v0.1.2 CSV, round.json, identity.json,
// pure-JS ZIP/XLSX workbooks, and raw .rec files (via wasm-bridge.js).

export function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (i + 1 < len && text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && i + 1 < len && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

export function rowsToObjects(rows) {
  if (!rows || rows.length < 2) return [];
  const header = rows[0].map((h) => String(h || '').trim());
  const out = new Array(rows.length - 1);
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const obj = {};
    for (let j = 0; j < header.length; j++) {
      obj[header[j]] = r[j] !== undefined ? r[j] : '';
    }
    out[i - 1] = obj;
  }
  return out;
}

function numOrNull(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function boolVal(v) {
  if (typeof v === 'boolean') return v;
  return String(v || '').toLowerCase() === 'true' || v === '1';
}

// Pure-JS ZIP + XLSX reader using browser DecompressionStream('deflate-raw').
async function inflateRaw(bytes) {
  if (typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const out = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(out);
  }
  throw new Error('Browser does not support DecompressionStream for .xlsx files. Use CSV folder or .rec import.');
}

async function unzipEntries(arrayBuffer) {
  const buf = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Invalid ZIP/XLSX archive');
  const cdEntries = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries = new Map();
  const td = new TextDecoder('utf-8');

  for (let i = 0; i < cdEntries; i++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localHeaderOff = view.getUint32(offset + 42, true);
    const name = td.decode(buf.subarray(offset + 46, offset + 46 + nameLen));
    offset += 46 + nameLen + extraLen + commentLen;

    const lNameLen = view.getUint16(localHeaderOff + 26, true);
    const lExtraLen = view.getUint16(localHeaderOff + 28, true);
    const dataStart = localHeaderOff + 30 + lNameLen + lExtraLen;
    const compBytes = buf.subarray(dataStart, dataStart + compSize);
    entries.set(name, async () => {
      if (method === 0) return compBytes;
      if (method === 8) return inflateRaw(compBytes);
      throw new Error(`Unsupported ZIP compression method ${method}`);
    });
  }
  return entries;
}

function colRefToIndex(ref) {
  const letters = ref.replace(/[0-9]/g, '');
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

export async function parseXLSXToTables(arrayBuffer) {
  const entries = await unzipEntries(arrayBuffer);
  const td = new TextDecoder('utf-8');
  const parser = new DOMParser();

  const readXml = async (path) => {
    const fn = entries.get(path);
    if (!fn) return null;
    const bytes = await fn();
    return parser.parseFromString(td.decode(bytes), 'application/xml');
  };

  const sharedStrings = [];
  const ssDoc = await readXml('xl/sharedStrings.xml');
  if (ssDoc) {
    for (const si of ssDoc.getElementsByTagName('si')) {
      const ts = si.getElementsByTagName('t');
      let s = '';
      for (const t of ts) s += t.textContent || '';
      sharedStrings.push(s);
    }
  }

  const wbDoc = await readXml('xl/workbook.xml');
  const relsDoc = await readXml('xl/_rels/workbook.xml.rels');
  if (!wbDoc) throw new Error('Missing xl/workbook.xml');

  const relMap = new Map();
  if (relsDoc) {
    for (const rel of relsDoc.getElementsByTagName('Relationship')) {
      relMap.set(rel.getAttribute('Id'), rel.getAttribute('Target'));
    }
  }

  const tables = {};
  const sheets = wbDoc.getElementsByTagName('sheet');
  for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
    const sh = sheets[sIdx];
    const name = sh.getAttribute('name') || `sheet${sIdx + 1}`;
    const rid = sh.getAttribute('r:id') || sh.getAttribute('id');
    let target = relMap.get(rid) || `worksheets/sheet${sIdx + 1}.xml`;
    target = target.replace(/^\/+/, '');
    if (!target.startsWith('xl/')) target = 'xl/' + target;
    const doc = await readXml(target);
    if (!doc) continue;

    const rows = [];
    for (const rowEl of doc.getElementsByTagName('row')) {
      const cells = [];
      for (const c of rowEl.getElementsByTagName('c')) {
        const ref = c.getAttribute('r') || '';
        const colIdx = ref ? colRefToIndex(ref) : cells.length;
        const type = c.getAttribute('t') || '';
        let val = '';
        if (type === 'inlineStr') {
          const isEl = c.getElementsByTagName('is')[0];
          val = isEl ? isEl.textContent || '' : '';
        } else {
          const vEl = c.getElementsByTagName('v')[0];
          const raw = vEl ? vEl.textContent || '' : '';
          if (type === 's') val = sharedStrings[Number(raw)] ?? '';
          else if (type === 'b') val = raw === '1' ? 'true' : 'false';
          else val = raw;
        }
        while (cells.length < colIdx) cells.push('');
        cells[colIdx] = val;
      }
      if (cells.length) rows.push(cells);
    }
    tables[name.toLowerCase()] = rows;
  }
  return tables;
}

// Normalize raw round data (roundInfo, identity, tables of string[][]) into typed Round object.
export function normalizeRound({ matchKey, roundKey, roundInfo, identity, tables }) {
  const info = roundInfo || {};
  const getObjs = (name) => rowsToObjects(tables[name]);

  const players = getObjs('players').map((p) => ({
    player: p.player || '',
    team: p.team !== '' ? Number(p.team) : null,
    side: (p.side || '').toLowerCase(),
    operator: p.operator || 'Unknown',
    portrait_id: p.portrait_id || '',
    primary_weapon: p.primary_weapon || '',
    secondary_weapon: p.secondary_weapon || '',
    primary_gadget: p.primary_gadget || '',
    secondary_gadget: p.secondary_gadget || '',
    primary_weapon_id: p.primary_weapon_id || '',
    secondary_weapon_id: p.secondary_weapon_id || '',
  }));

  const events = getObjs('events').map((e) => ({
    t: numOrNull(e.t) ?? 0,
    type: e.type || '',
    player: e.player || '',
    target: e.target || '',
    weapon: e.weapon || '',
    weapon_id: e.weapon_id || '',
    headshot: e.type === 'kill' ? boolVal(e.headshot) : false,
    confidence: e.confidence || 'probable',
  })).sort((a, b) => a.t - b.t);

  const positions = getObjs('positions').map((p) => ({
    t: numOrNull(p.t) ?? 0,
    player: p.player || '',
    x: numOrNull(p.x),
    y: numOrNull(p.y),
    z: numOrNull(p.z),
    yaw: numOrNull(p.yaw),
    pitch: numOrNull(p.pitch),
  })).filter((p) => p.x !== null && p.y !== null && p.z !== null);

  const health = getObjs('health').map((h) => ({
    t: numOrNull(h.t) ?? 0,
    player: h.player || '',
    health: numOrNull(h.health),
    max_health: numOrNull(h.max_health) ?? 100,
    state: h.state || 'alive',
    cause: h.cause || '',
    by: h.by || '',
  }));

  const shots = getObjs('shots').map((s) => ({
    t: numOrNull(s.t) ?? 0,
    player: s.player || '',
    weapon_object: s.weapon_object || '',
    x: numOrNull(s.x),
    y: numOrNull(s.y),
    z: numOrNull(s.z),
    end_x: numOrNull(s.end_x),
    end_y: numOrNull(s.end_y),
    end_z: numOrNull(s.end_z),
  })).filter((s) => s.x !== null && s.y !== null);

  const hits = getObjs('hits').map((h) => ({
    hit: h.hit || '',
    t: numOrNull(h.t) ?? 0,
    x: numOrNull(h.x),
    y: numOrNull(h.y),
    z: numOrNull(h.z),
    dir_x: numOrNull(h.dir_x),
    dir_y: numOrNull(h.dir_y),
    dir_z: numOrNull(h.dir_z),
    surface: h.surface || '',
    through: boolVal(h.through),
    cause: h.cause || '',
    holes: numOrNull(h.holes) ?? 1,
    width: numOrNull(h.width) ?? 0,
    on: h.on || '',
    object: h.object || '',
    source: h.source || '',
  })).filter((h) => h.x !== null && h.y !== null);

  const holes = getObjs('holes').map((h) => ({
    t: numOrNull(h.t) ?? 0,
    x: numOrNull(h.x),
    y: numOrNull(h.y),
    z: numOrNull(h.z),
    on: h.on || '',
    object: h.object || '',
    panel: h.panel || '',
    hit: h.hit || '',
    source: h.source || '',
  })).filter((h) => h.x !== null && h.y !== null);

  const panels = getObjs('panels').map((p) => ({
    panel: p.panel || '',
    x: numOrNull(p.x),
    y: numOrNull(p.y),
    z: numOrNull(p.z),
    normal_x: numOrNull(p.normal_x) ?? 0,
    normal_y: numOrNull(p.normal_y) ?? 1,
    normal_z: numOrNull(p.normal_z) ?? 0,
  })).filter((p) => p.x !== null && p.y !== null);

  const objects = getObjs('objects').map((o) => ({
    t: numOrNull(o.t) ?? 0,
    t_end: numOrNull(o.t_end),
    object: o.object || '',
    type_id: o.type_id || '',
    kind: o.kind || '',
    name: o.name || '',
    owner: o.owner || '',
    width: numOrNull(o.width),
    follows: o.follows || '',
    dropped_by: o.dropped_by || '',
    end_cause: o.end_cause || '',
    ended_by: o.ended_by || '',
  }));

  const object_states = getObjs('object_states').map((o) => ({
    t: numOrNull(o.t) ?? 0,
    object: o.object || '',
    state: o.state || '',
    placed: boolVal(o.placed),
    x: numOrNull(o.x),
    y: numOrNull(o.y),
    z: numOrNull(o.z),
    yaw: numOrNull(o.yaw),
  }));

  const watching = getObjs('watching').map((w) => ({
    t: numOrNull(w.t) ?? 0,
    player: w.player || '',
    object: w.object || '',
    x: numOrNull(w.x),
    y: numOrNull(w.y),
    z: numOrNull(w.z),
  })).sort((a, b) => a.t - b.t);

  const effects = getObjs('effects').map((e) => ({
    t: numOrNull(e.t) ?? 0,
    t_end: numOrNull(e.t_end),
    effect: e.effect || '',
    kind: e.kind || '',
    x: numOrNull(e.x),
    y: numOrNull(e.y),
    z: numOrNull(e.z),
    object: e.object || '',
    player: e.player || '',
  })).filter((e) => e.x !== null && e.y !== null);

  const pings = getObjs('pings').map((p) => ({
    t: numOrNull(p.t) ?? 0,
    player: p.player || '',
    kind: p.kind || 'yellow',
    x: numOrNull(p.x),
    y: numOrNull(p.y),
    z: numOrNull(p.z),
  })).filter((p) => p.x !== null && p.y !== null);

  const posture = getObjs('posture').map((p) => ({
    t: numOrNull(p.t) ?? 0,
    player: p.player || '',
    stance: p.stance || 'stand',
    lean: numOrNull(p.lean) ?? 0,
    ads: boolVal(p.ads),
    gait: p.gait || '',
    movement: p.movement || '',
  }));

  const reloads = getObjs('reloads').map((r) => ({
    t: numOrNull(r.t) ?? 0,
    t_end: numOrNull(r.t_end),
    player: r.player || '',
    slot: r.slot || '',
  }));

  const timer = getObjs('timer').map((x) => ({
    t: numOrNull(x.t) ?? 0,
    seconds: numOrNull(x.seconds) ?? 0,
  })).sort((a, b) => a.t - b.t);

  const impacts = getObjs('impacts').map((im) => ({
    t: numOrNull(im.t) ?? 0,
    x: numOrNull(im.x),
    y: numOrNull(im.y),
    z: numOrNull(im.z),
    player_hit: im.player_hit || '',
  })).filter((im) => im.x !== null && im.y !== null);

  const actions = getObjs('actions').map((a) => ({
    t: numOrNull(a.t) ?? 0,
    player: a.player || '',
    action: a.action || '',
    phase: a.phase || '',
    item: a.item || '',
  }));

  // Compute round max duration
  let maxT = 0;
  for (const e of events) if (e.t > maxT) maxT = e.t;
  for (const p of positions) if (p.t > maxT) maxT = p.t;
  for (const h of health) if (h.t > maxT) maxT = h.t;
  if (maxT < 5) maxT = 180;

  // Build player lookup and per-player sorted positions index
  const playerMap = new Map();
  for (const p of players) playerMap.set(p.player, p);

  const posByPlayer = new Map();
  for (const p of positions) {
    let arr = posByPlayer.get(p.player);
    if (!arr) {
      arr = [];
      posByPlayer.set(p.player, arr);
    }
    arr.push(p);
  }
  for (const arr of posByPlayer.values()) arr.sort((a, b) => a.t - b.t);

  // Extract round number
  let roundNum = Number(info.round) || 0;
  if (!roundNum && roundKey) {
    const m = roundKey.match(/(\d+)/);
    if (m) roundNum = Number(m[1]);
  }

  return {
    id: `${matchKey || 'match-01'}::${roundKey || `round-${String(roundNum || 1).padStart(2, '0')}`}`,
    matchKey: matchKey || 'match-01',
    roundKey: roundKey || `round-${String(roundNum || 1).padStart(2, '0')}`,
    roundNum: roundNum || 1,
    info: {
      season: info.season || '',
      game_version: info.game_version || '',
      map: info.map || 'UnknownMap',
      mode: info.mode || 'Bomb',
      match_type: info.match_type || 'Ranked',
      round: roundNum || 1,
      score_before: info.score_before || null,
      score_after: info.score_after || null,
      winner_team: info.winner_team !== undefined ? info.winner_team : null,
      phases: Array.isArray(info.phases) ? info.phases : [],
      bans: Array.isArray(info.bans) ? info.bans : [],
      confidence: info.confidence || {},
      warnings: Array.isArray(info.warnings) ? info.warnings : [],
    },
    identity: identity || null,
    duration: maxT,
    players,
    playerMap,
    events,
    positions,
    posByPlayer,
    health,
    shots,
    hits,
    holes,
    panels,
    objects,
    object_states,
    watching,
    effects,
    pings,
    posture,
    reloads,
    timer,
    impacts,
    actions,
  };
}

// Collect files recursively from DataTransferItems (supports dragging multiple folders at once)
export async function collectDroppedFiles(dataTransfer) {
  const files = [];
  const items = Array.from(dataTransfer?.items || []);
  // MUST grab all entries & fallback files synchronously before the first await;
  // browsers clear DataTransfer once the drop event tick yields.
  const entries = [];
  for (const item of items) {
    const entry = item.webkitGetAsEntry ? item.webkitGetAsEntry() : null;
    if (entry) entries.push(entry);
  }
  const fallbackFiles = Array.from(dataTransfer?.files || []);

  const walkEntry = async (entry, pathPrefix) => {
    if (!entry) return;
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      Object.defineProperty(file, '_relPath', { value: pathPrefix + file.name, configurable: true });
      files.push(file);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const readAll = async () => {
        const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) return;
        for (const child of batch) {
          await walkEntry(child, pathPrefix + entry.name + '/');
        }
        await readAll();
      };
      await readAll();
    }
  };

  if (entries.length > 0) {
    for (const entry of entries) {
      try {
        await walkEntry(entry, '');
      } catch (err) {
        console.warn('Could not traverse dropped entry:', entry?.name, err);
      }
    }
  } else {
    for (const f of fallbackFiles) {
      Object.defineProperty(f, '_relPath', { value: f.webkitRelativePath || f.name, configurable: true });
      files.push(f);
    }
  }
  return files;
}

const KNOWN_TABLES = new Set([
  'events', 'players', 'positions', 'health', 'timer', 'spectating', 'objects',
  'sounds', 'object_states', 'shots', 'holes', 'hits', 'owners', 'panels',
  'map_states', 'posture', 'actions', 'watching', 'effects', 'effect_points',
  'pings', 'impacts', 'inventory', 'reloads', 'equipped',
]);

const yieldFrame = () => new Promise((resolve) => setTimeout(resolve, 0));

export function parseReplayDateTime(rawDate, fallbackName = '') {
  const candidates = [String(rawDate || ''), String(fallbackName || '')];
  for (const s of candidates) {
    // Matches Ubisoft "2026-12-08-20-15-33", "Match-2026-12-08_20-15-33-4242", or "2026-12-08 20:15:33"
    const m = s.match(/(\d{4})-(\d{2})-(\d{2})[_T -](\d{2})[:-](\d{2})(?:[:-](\d{2}))?/);
    if (m) {
      const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0));
      if (!Number.isNaN(dt.getTime())) {
        const dateLabel = dt.toLocaleString(undefined, {
          month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit',
        });
        return { timestamp: dt.getTime(), dateLabel };
      }
    }
  }
  return { timestamp: 0, dateLabel: '' };
}

// Group uploaded/dropped File objects into matches & rounds (supports whole MatchReplay/ folders,
// multiple Match-... folders, CSV/JSON recexport folders, XLSX, and raw .rec via WASM).
export async function ingestFiles(fileList, {
  wasmBridge,
  includeRecNames = true,
  onLog = () => {},
  onProgress = () => {},
  shouldCancel = () => false,
} = {}) {
  const files = Array.from(fileList || []);
  const recFiles = [];
  const folderGroups = new Map(); // folderPath -> { json, identity, tables, xlsx }

  for (const f of files) {
    const rel = (f._relPath || f.webkitRelativePath || f.name || '').replace(/\\/g, '/');
    const lower = rel.toLowerCase();
    const base = rel.split('/').pop().toLowerCase();
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : 'imported-round';

    if (lower.endsWith('.rec')) {
      recFiles.push({ file: f, rel, dir });
      continue;
    }

    if (base === 'round.json' || base === 'identity.json' || base.endsWith('.csv') || base.endsWith('.xlsx')) {
      if (!folderGroups.has(dir)) {
        folderGroups.set(dir, { dir, roundJson: null, identity: null, tables: {}, xlsx: null });
      }
      const g = folderGroups.get(dir);
      if (base === 'round.json') g.roundJson = f;
      else if (base === 'identity.json') g.identity = f;
      else if (base.endsWith('.xlsx')) g.xlsx = f;
      else if (base.endsWith('.csv')) {
        const key = base.slice(0, -4);
        if (KNOWN_TABLES.has(key)) g.tables[key] = f;
      }
    }
  }

  const rounds = [];
  const totalWork = folderGroups.size + recFiles.length;
  let doneWork = 0;

  // 1. Parse recexport CSV/JSON/XLSX folders
  for (const [dir, g] of folderGroups.entries()) {
    if (shouldCancel()) {
      onLog('Import canceled by user.');
      break;
    }
    const parts = dir.split('/').filter(Boolean);
    const roundKey = parts[parts.length - 1] || 'round-01';
    let matchKey = parts.length >= 2 ? parts[parts.length - 2] : 'match-01';

    onProgress({ current: doneWork, total: totalWork, file: dir, matchName: matchKey });

    let roundInfo = null;
    if (g.roundJson) {
      try {
        roundInfo = JSON.parse(await g.roundJson.text());
      } catch (err) {
        onLog(`Warning: could not parse ${dir}/round.json (${err.message})`);
      }
    }

    let identity = null;
    if (g.identity) {
      try {
        identity = JSON.parse(await g.identity.text());
      } catch (err) {
        onLog(`Warning: could not parse ${dir}/identity.json (${err.message})`);
      }
    }

    if (identity?.match_id) matchKey = `match-${identity.match_id.slice(0, 12)}`;

    const tables = {};
    const csvKeys = Object.keys(g.tables);
    if (csvKeys.length > 0) {
      for (const k of csvKeys) {
        const text = await g.tables[k].text();
        tables[k] = parseCSV(text);
      }
    } else if (g.xlsx) {
      try {
        onLog(`Reading Excel workbook ${dir}/${g.xlsx.name}...`);
        const xlsxTables = await parseXLSXToTables(await g.xlsx.arrayBuffer());
        Object.assign(tables, xlsxTables);
      } catch (err) {
        onLog(`Error reading ${g.xlsx.name}: ${err.message}`);
      }
    }

    if (Object.keys(tables).length > 0 || roundInfo) {
      const rnd = normalizeRound({ matchKey, roundKey, roundInfo, identity, tables });
      rnd.sourceHint = dir;
      rounds.push(rnd);
      onLog(`Loaded ${rnd.matchKey}/${rnd.roundKey} — ${rnd.info.map} R${rnd.roundNum} (${rnd.events.length} events)`);
    }
    doneWork++;
    onProgress({ current: doneWork, total: totalWork, file: dir, matchName: matchKey });
    await yieldFrame();
  }

  // 2. Parse raw .rec files directly via Go WASM engine (supports entire MatchReplay/ folder trees!)
  if (recFiles.length > 0 && !shouldCancel()) {
    if (!wasmBridge || !wasmBridge.isReady()) {
      onLog(`Found ${recFiles.length} .rec file(s). Loading in-browser Go WASM recexport decoder...`);
      if (wasmBridge) await wasmBridge.init();
    }
    if (!wasmBridge || !wasmBridge.isReady()) {
      onLog(`Error: WASM .rec decoder unavailable. Run recexport first and drop the exported CSV/JSON folder.`);
    } else {
      const recRoundRe = /^(Match-.+)-R(\d{1,3})\.rec$/i;
      const uuidRoundRe = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})-(\d{1,3})\.rec$/i;

      const prepared = [];
      for (const item of recFiles) {
        const base = item.file.name;
        const folderBase = item.dir.split('/').filter(Boolean).pop() || '';
        let matchGroup = folderBase && /^match-/i.test(folderBase) ? folderBase : (item.dir || 'rec-match');
        let roundOrder = 1;
        let prettyMatchKey = matchGroup;

        const m1 = base.match(recRoundRe);
        const m2 = base.match(uuidRoundRe);
        if (m1) {
          matchGroup = m1[1].toLowerCase();
          prettyMatchKey = m1[1];
          roundOrder = Number(m1[2]);
        } else if (m2) {
          matchGroup = m2[1].toLowerCase();
          prettyMatchKey = `Match-${m2[1].slice(0, 8)}`;
          roundOrder = Number(m2[2]) + 1;
        }
        prepared.push({ ...item, matchGroup, prettyMatchKey, roundOrder, needsPeek: !m1 && !m2 });
      }

      // Sort by match folder/stem then round order so labeler assigns P1..P10 consistently per match
      prepared.sort((a, b) => a.matchGroup.localeCompare(b.matchGroup) || a.roundOrder - b.roundOrder);
      wasmBridge.resetMatch('*');

      const distinctMatches = new Set(prepared.map((p) => p.matchGroup)).size;
      onLog(`Detected ${recFiles.length} .rec file(s) across ${distinctMatches} match folder(s). Decoding locally...`);

      for (const item of prepared) {
        if (shouldCancel()) {
          onLog('Import canceled by user (keeping rounds decoded so far).');
          break;
        }
        onProgress({ current: doneWork, total: totalWork, file: item.file.name, matchName: item.prettyMatchKey });
        await yieldFrame();

        const buf = new Uint8Array(await item.file.arrayBuffer());
        let groupKey = item.matchGroup;
        let prettyKey = item.prettyMatchKey;
        let roundOrd = item.roundOrder;

        if (item.needsPeek) {
          const peek = wasmBridge.peek(buf);
          if (peek.ok && peek.matchId) {
            groupKey = `id-${peek.matchId}`;
            prettyKey = `Match-${peek.matchId.slice(0, 10)}`;
            roundOrd = peek.round || 1;
          }
        }

        const res = wasmBridge.decode(buf, groupKey, 10, includeRecNames);
        doneWork++;
        if (!res.ok) {
          onLog(`SKIPPED ${item.file.name}: ${res.error}`);
          onProgress({ current: doneWork, total: totalWork, file: item.file.name, matchName: prettyKey });
          continue;
        }

        const rn = (res.roundInfo && res.roundInfo.round) || roundOrd;
        // Prefer deterministic key combining match stem or matchId so re-importing deduplicates cleanly
        const stableMatchKey = prettyKey || (res.matchId ? `Match-${res.matchId.slice(0, 12)}` : 'Match-01');
        const rnd = normalizeRound({
          matchKey: stableMatchKey,
          roundKey: `round-${String(rn).padStart(2, '0')}`,
          roundInfo: res.roundInfo,
          identity: res.identity || null,
          tables: res.tables || {},
        });
        rnd.matchId = res.matchId || res.identity?.match_id || stableMatchKey;
        rnd.sourceHint = item.rel || item.file.name;
        rounds.push(rnd);
        onLog(`✓ ${item.file.name} → ${rnd.info.map} R${rnd.roundNum} (${rnd.events.length} events)`);
        onProgress({ current: doneWork, total: totalWork, file: item.file.name, matchName: stableMatchKey });
      }
    }
  }

  return organizeDataset(rounds);
}

export function mergeDatasets(existingDataset, incomingDataset) {
  const existingRounds = existingDataset?.rounds || [];
  const incomingRounds = incomingDataset?.rounds || [];
  const byDedupKey = new Map();
  let addedRounds = 0;
  let skippedDupes = 0;

  const dedupKeyOf = (r) => {
    const mid = r.matchId || r.identity?.match_id || r.matchKey;
    return `${String(mid).toLowerCase()}::R${r.roundNum}::${r.info.map}`;
  };

  for (const r of existingRounds) {
    byDedupKey.set(dedupKeyOf(r), r);
  }
  for (const r of incomingRounds) {
    const k = dedupKeyOf(r);
    if (byDedupKey.has(k)) {
      skippedDupes++;
    } else {
      byDedupKey.set(k, r);
      addedRounds++;
    }
  }

  const merged = organizeDataset(Array.from(byDedupKey.values()));
  return { dataset: merged, addedRounds, skippedDupes };
}

function isUuid(s) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || '').trim());
}

export function removeMatchFromDataset(dataset, matchKey) {
  const target = (dataset?.matches || []).find((m) => m.key === matchKey);
  const dropKeys = new Set([matchKey, ...(target?.sourceMatchKeys || [])]);
  const targetUuid = target && isUuid(target.matchId) ? target.matchId.toLowerCase() : null;
  const remaining = (dataset?.rounds || []).filter((r) => {
    if (dropKeys.has(r.matchKey) || (r.sourceMatchKey && dropKeys.has(r.sourceMatchKey))) return false;
    if (targetUuid && String(r.matchId || r.identity?.match_id || '').toLowerCase() === targetUuid) return false;
    return true;
  });
  return organizeDataset(remaining);
}

function unifyIdentitiesAcrossMatches(rounds) {
  for (const r of rounds) {
    if (!r.sourceMatchKey) r.sourceMatchKey = r.matchKey;
  }
  const scopeKeys = new Set(rounds.map((r) => r.sourceMatchKey || r.matchKey));
  if (scopeKeys.size < 2) return;
  if (!rounds.some((r) => r.identity && Array.isArray(r.identity.players) && r.identity.players.length)) return;

  const globalIdToLabel = new Map();
  let nextIdx = 1;
  const getCanonical = (uid) => {
    let lb = globalIdToLabel.get(uid);
    if (!lb) {
      lb = `P${nextIdx++}`;
      globalIdToLabel.set(uid, lb);
    }
    return lb;
  };

  // Reserve P1 for recorded_by if present (prefer permanent profile_id over reconnect-ephemeral account_id)
  for (const r of rounds) {
    const rec = r.identity?.recorded_by;
    if (!rec) continue;
    const recUid = rec.profile_id ? `pid:${rec.profile_id.toLowerCase()}`
      : rec.name ? `name:${rec.name.toLowerCase()}`
      : rec.account_id ? `acc:${rec.account_id}`
      : '';
    if (recUid) getCanonical(recUid);
  }

  // Pre-scan all rounds so if one round omits profile_id (e.g. partial header) we still resolve via name/account_id
  const nameToUid = new Map();
  const accToUid = new Map();
  for (const r of rounds) {
    for (const ip of r.identity?.players || []) {
      if (!ip.profile_id) continue;
      const uid = `pid:${ip.profile_id.toLowerCase()}`;
      if (ip.name) nameToUid.set(ip.name.toLowerCase(), uid);
      if (ip.account_id) accToUid.set(String(ip.account_id), uid);
    }
  }

  const matchRemap = new Map();
  for (const r of rounds) {
    const scopeKey = r.sourceMatchKey || r.matchKey;
    if (!matchRemap.has(scopeKey)) matchRemap.set(scopeKey, new Map());
    const rm = matchRemap.get(scopeKey);
    if (r.identity && Array.isArray(r.identity.players)) {
      for (const ip of r.identity.players) {
        if (!ip.player || rm.has(ip.player)) continue;
        const uid = ip.profile_id ? `pid:${ip.profile_id.toLowerCase()}`
          : (ip.name && nameToUid.get(ip.name.toLowerCase()))
          || (ip.account_id && accToUid.get(String(ip.account_id)))
          || (ip.name ? `name:${ip.name.toLowerCase()}` : '')
          || (ip.account_id ? `acc:${ip.account_id}` : '')
          || `anon:${scopeKey}:${ip.player}`;
        rm.set(ip.player, getCanonical(uid));
      }
    }
    for (const p of r.players) {
      if (p.player && !rm.has(p.player)) {
        rm.set(p.player, getCanonical(`anon:${scopeKey}:${p.player}`));
      }
    }
  }

  for (const r of rounds) {
    const scopeKey = r.sourceMatchKey || r.matchKey;
    const rm = matchRemap.get(scopeKey);
    if (!rm || rm.size === 0) continue;
    const mapP = (s) => (s && rm.has(s) ? rm.get(s) : s);

    for (const p of r.players) p.player = mapP(p.player);
    r.playerMap = new Map(r.players.map((p) => [p.player, p]));

    for (const e of r.events) {
      if (e.player) e.player = mapP(e.player);
      if (e.type === 'kill' || e.type === 'dbno' || e.type === 'revive') e.target = mapP(e.target);
    }
    for (const p of r.positions) p.player = mapP(p.player);
    const newPosByPlayer = new Map();
    for (const [k, arr] of r.posByPlayer.entries()) newPosByPlayer.set(mapP(k), arr);
    r.posByPlayer = newPosByPlayer;

    for (const h of r.health) { h.player = mapP(h.player); if (h.by) h.by = mapP(h.by); }
    for (const s of r.shots) s.player = mapP(s.player);
    for (const o of r.objects) {
      if (o.owner) o.owner = mapP(o.owner);
      if (o.dropped_by) o.dropped_by = mapP(o.dropped_by);
      if (o.ended_by) o.ended_by = mapP(o.ended_by);
    }
    for (const w of r.watching) w.player = mapP(w.player);
    for (const ef of r.effects) if (ef.player) ef.player = mapP(ef.player);
    for (const pg of r.pings) pg.player = mapP(pg.player);
    for (const pt of r.posture) pt.player = mapP(pt.player);
    for (const rl of r.reloads) rl.player = mapP(rl.player);
    for (const im of r.impacts) if (im.player_hit) im.player_hit = mapP(im.player_hit);
    for (const ac of r.actions) ac.player = mapP(ac.player);

    if (r.identity) {
      if (r.identity.recorded_by?.player) r.identity.recorded_by.player = mapP(r.identity.recorded_by.player);
      for (const ip of r.identity.players || []) ip.player = mapP(ip.player);
    }
  }
}

// Organize rounds into structured Matches map + sorted list (newest first by timestamp).
// Automatically stitches disconnected/split .rec folders that share the same Ubisoft matchId UUID.
export function organizeDataset(rounds) {
  unifyIdentitiesAcrossMatches(rounds);
  const matchMap = new Map();
  for (const r of rounds) {
    const srcKey = r.sourceMatchKey || r.matchKey;
    const rawMid = r.matchId || r.identity?.match_id || '';
    const groupKey = isUuid(rawMid) ? `uuid:${rawMid.toLowerCase()}` : srcKey;

    if (!matchMap.has(groupKey)) {
      matchMap.set(groupKey, {
        key: srcKey,
        sourceKeySet: new Set([srcKey]),
        matchId: rawMid || srcKey,
        map: r.info.map || 'UnknownMap',
        season: r.info.season || '',
        mode: r.info.mode || 'Bomb',
        matchType: r.info.match_type || 'Ranked',
        rounds: [],
        identities: new Map(), // P1 -> name
        profileIds: new Map(), // P1 -> Ubisoft profile_id UUID
        recordedBy: '',
        teamNames: ['', ''],
        datetime: '',
        timestamp: 0,
        dateLabel: '',
        bans: [],
      });
    }
    const m = matchMap.get(groupKey);
    m.sourceKeySet.add(srcKey);
    m.rounds.push(r);
    if (r.info.map && m.map === 'UnknownMap') m.map = r.info.map;
    if (r.info.season && !m.season) m.season = r.info.season;
    if (r.info.bans && r.info.bans.length && m.bans.length === 0) m.bans = r.info.bans;
    if (r.identity) {
      if (r.identity.recorded_by && r.identity.recorded_by.player && !m.recordedBy) {
        m.recordedBy = r.identity.recorded_by.player;
      }
      if (r.identity.datetime && (!m.datetime || r.identity.datetime < m.datetime)) m.datetime = r.identity.datetime;
      if (Array.isArray(r.identity.team_names)) {
        if (r.identity.team_names[0] && !m.teamNames[0]) m.teamNames[0] = r.identity.team_names[0];
        if (r.identity.team_names[1] && !m.teamNames[1]) m.teamNames[1] = r.identity.team_names[1];
      }
      for (const ip of r.identity.players || []) {
        if (ip.player && ip.name) m.identities.set(ip.player, ip.name);
        if (ip.player && ip.profile_id) m.profileIds.set(ip.player, ip.profile_id);
      }
    }
    const parsed = parseReplayDateTime(r.identity?.datetime || '', r.sourceHint || srcKey);
    if (parsed.timestamp && (!m.timestamp || parsed.timestamp < m.timestamp)) {
      m.timestamp = parsed.timestamp;
      m.dateLabel = parsed.dateLabel;
    }
  }

  const matches = Array.from(matchMap.values()).map((m) => {
    const sourceMatchKeys = Array.from(m.sourceKeySet).sort((a, b) => {
      const pa = parseReplayDateTime('', a).timestamp || 0;
      const pb = parseReplayDateTime('', b).timestamp || 0;
      return (pa - pb) || a.localeCompare(b);
    });
    delete m.sourceKeySet;
    m.sourceMatchKeys = sourceMatchKeys;
    m.key = sourceMatchKeys[0] || m.key;

    // Deduplicate rounds by roundNum (preferring real .rec rounds over any synthetic stats.cc fill rounds)
    const byRoundNum = new Map();
    for (const r of m.rounds) {
      r.matchKey = m.key;
      const prev = byRoundNum.get(r.roundNum);
      if (!prev || (prev.isStatsCcFill && !r.isStatsCcFill)) {
        byRoundNum.set(r.roundNum, r);
      }
    }
    m.rounds = Array.from(byRoundNum.values()).sort((a, b) => a.roundNum - b.roundNum || a.roundKey.localeCompare(b.roundKey));

    // Pick finalScore from the round with highest cumulative score (accurate even when reconnected or filled)
    let bestScore = null;
    let bestSum = -1;
    for (const r of m.rounds) {
      const sa = r.info?.score_after;
      if (sa && Number.isFinite(Number(sa.team0)) && Number.isFinite(Number(sa.team1))) {
        const sum = Number(sa.team0) + Number(sa.team1);
        if (sum >= bestSum) {
          bestSum = sum;
          bestScore = { team0: Number(sa.team0), team1: Number(sa.team1) };
        }
      }
    }
    m.finalScore = bestScore || computeScoreFromWinners(m.rounds);

    // Detect missing rounds (e.g. R2 & R3 missing after a mid-game disconnect)
    const maxRn = m.rounds.reduce((mx, r) => Math.max(mx, Number(r.roundNum || 0)), 0);
    const scoreTotal = (m.finalScore?.team0 || 0) + (m.finalScore?.team1 || 0);
    const expectedTotal = Math.max(maxRn, scoreTotal);
    const haveSet = new Set(m.rounds.map((r) => r.roundNum));
    const missingRoundNums = [];
    for (let rn = 1; rn <= expectedTotal; rn++) {
      if (!haveSet.has(rn)) missingRoundNums.push(rn);
    }
    m.missingRoundNums = missingRoundNums;
    m.stitchedFromCount = sourceMatchKeys.length;
    m.recRoundCount = m.rounds.filter((r) => !r.isStatsCcFill).length;
    m.ccFillRoundCount = m.rounds.filter((r) => r.isStatsCcFill).length;

    if (!m.dateLabel) {
      const parsed = parseReplayDateTime(m.datetime, m.key);
      m.timestamp = parsed.timestamp;
      m.dateLabel = parsed.dateLabel || m.datetime || m.key;
    }
    return m;
  });

  // Ensure every match has a strictly unique key (guards against legacy non-UUID + UUID folders sharing a name)
  const seenKeys = new Set();
  for (const m of matches) {
    if (seenKeys.has(m.key)) {
      const suffix = m.matchId && m.matchId !== m.key ? m.matchId.slice(0, 8) : String(seenKeys.size + 1);
      m.key = `${m.key}__${suffix}`;
      for (const r of m.rounds) r.matchKey = m.key;
    }
    seenKeys.add(m.key);
  }

  // Newest matches first in Match Log
  matches.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0) || b.key.localeCompare(a.key));
  return {
    matches,
    rounds: matches.flatMap((m) => m.rounds),
    hasIdentity: matches.some((m) => m.identities.size > 0),
  };
}

function computeScoreFromWinners(rounds) {
  let t0 = 0;
  let t1 = 0;
  for (const r of rounds) {
    if (r.info.winner_team === 0) t0++;
    else if (r.info.winner_team === 1) t1++;
  }
  return { team0: t0, team1: t1 };
}

