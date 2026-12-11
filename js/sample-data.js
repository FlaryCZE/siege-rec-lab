// sample-data.js — Deterministic realistic recexport v0.1.2 demo matches
// (ClubHouseY10 8 rounds Y11S1 + Oregon 4 rounds Y11S3) matching exact recexport CSV/JSON schema.

import { normalizeRound, organizeDataset } from './parser.js?v=17';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ATK_OPS = [
  { op: 'Ash', weapon: 'R4-C', sec: '5.7 USG', g1: 'BREACHING ROUNDS', g2: 'FLASH GRENADE' },
  { op: 'Ace', weapon: 'AK-12', sec: 'P9', g1: 'S.E.L.M.A. AQUA BREACHER', g2: 'CLAYMORE' },
  { op: 'Buck', weapon: 'C8-SFW', sec: 'MK1 9MM', g1: 'SKELETON KEY', g2: 'STUN GRENADE' },
  { op: 'Thermite', weapon: '556XI', sec: 'M45 MEUSOC', g1: 'EXOTHERMIC CHARGE', g2: 'SMOKE GRENADE' },
  { op: 'Iana', weapon: 'ARX200', sec: 'GONNE-6', g1: 'GEMINI REPLICATOR', g2: 'IMPACT EMP' },
  { op: 'Hibana', weapon: 'TYPE-89', sec: 'BEARING 9', g1: 'X-KAIROS', g2: 'FLASH GRENADE' },
  { op: 'Nomad', weapon: 'AK-74M', sec: 'PRB92', g1: 'AIRJAB LAUNCHER', g2: 'BREACH CHARGE' },
  { op: 'Capitao', weapon: 'PARA-308', sec: 'GONNE-6', g1: 'TACTICAL CROSSBOW', g2: 'HARD BREACH CHARGE' },
];

const DEF_OPS = [
  { op: 'Azami', weapon: '9x19VSN', sec: 'D-50', g1: 'KIBA BARRIER', g2: 'IMPACT GRENADE' },
  { op: 'Bandit', weapon: 'MP7', sec: 'P12', g1: 'SHOCK WIRE', g2: 'NITRO CELL' },
  { op: 'Smoke', weapon: 'SMG-11', sec: 'M590A1', g1: 'REMOTE GAS GRENADE', g2: 'BARBED WIRE' },
  { op: 'Valkyrie', weapon: 'MPX', sec: 'D-50', g1: 'BLACK EYE', g2: 'NITRO CELL' },
  { op: 'Lesion', weapon: 'T-5 SMG', sec: 'SUPER SHORTY', g1: 'GU MINE', g2: 'BULLETPROOF CAMERA' },
  { op: 'Mute', weapon: 'MP5K', sec: 'SMG-11', g1: 'SIGNAL DISRUPTOR', g2: 'NITRO CELL' },
  { op: 'Kaid', weapon: 'AUG A3', sec: 'LFP586', g1: 'RTILA ELECTROCLAW', g2: 'BARBED WIRE' },
  { op: 'Maestro', weapon: 'ALDA 5.56', sec: 'BAILIFF 410', g1: 'EVIL EYE', g2: 'IMPACT GRENADE' },
];

const DEMO_NAMES = [
  'Flary.RJCT', 'UncleRemix', 'Nyx_Siege', 'Brimstone', 'Taro',
  'MirasGhost', 'Zedric', 'PulseCheck', 'Sable', 'Orchid',
];

const MAP_CONFIGS = {
  ClubHouseY10: {
    floors: [-3.8, 0.0, 3.8],
    cameras: [
      { id: 'CAM1', x: -16.5, y: 12.0, z: 5.4, desc: 'Main Gate Ext' },
      { id: 'CAM2', x: 18.2, y: 10.5, z: 5.2, desc: 'CCTV Exterior' },
      { id: 'CAM3', x: 8.5, y: 4.5, z: 6.1, desc: 'CCTV Hallway 2F' },
      { id: 'CAM4', x: -8.2, y: 2.0, z: 6.0, desc: 'Bedroom Hall 2F' },
      { id: 'CAM5', x: 0.5, y: -3.5, z: 2.4, desc: 'Central Bar 1F' },
      { id: 'CAM6', x: -11.5, y: -8.0, z: 2.3, desc: 'Stock Room 1F' },
      { id: 'CAM7', x: 5.0, y: -2.0, z: -1.4, desc: 'Blue Hall B' },
      { id: 'CAM8', x: -7.5, y: 3.5, z: -1.5, desc: 'Church Tunnel B' },
    ],
    sites: [
      { name: 'CCTV / Cash (2F)', z: 3.8, cx: 9.5, cy: 5.5, breach: { x: 13.5, y: 6.0, z: 3.8 }, atkSpawn: { x: 21, y: 12, z: 3.8 } },
      { name: 'Church / Arsenal (B)', z: -3.8, cx: -6.0, cy: 1.5, breach: { x: -1.0, y: 1.0, z: -3.8 }, atkSpawn: { x: 14, y: -12, z: -3.8 } },
      { name: 'Gym / Bedroom (2F)', z: 3.8, cx: -10.0, cy: 4.5, breach: { x: -13.5, y: 6.5, z: 3.8 }, atkSpawn: { x: -20, y: 12, z: 3.8 } },
      { name: 'Bar / Stock (1F)', z: 0.0, cx: -4.0, cy: -5.5, breach: { x: 2.0, y: -6.5, z: 0.0 }, atkSpawn: { x: 18, y: -11, z: 0.0 } },
    ],
    walls: [
      // Outer perimeter & room dividers across floors
      [-15, -10, 15, -10], [15, -10, 15, 10], [15, 10, -15, 10], [-15, 10, -15, -10],
      [-2, -10, -2, 10], [6, -2, 15, -2], [-15, 0, -2, 0], [6, -2, 6, 10],
      [-8, -10, -8, 0], [13.5, 2, 13.5, 9],
    ],
  },
  Oregon: {
    floors: [-3.6, 0.0, 3.7],
    cameras: [
      { id: 'CAM1', x: -17.0, y: 9.5, z: 5.0, desc: 'Junkyard Ext' },
      { id: 'CAM2', x: 16.5, y: -8.5, z: 4.8, desc: 'Street Ext' },
      { id: 'CAM3', x: -4.0, y: 4.0, z: 6.0, desc: 'Dorm Main Hall 2F' },
      { id: 'CAM4', x: 6.5, y: 2.5, z: 5.9, desc: 'White Stairs 2F' },
      { id: 'CAM5', x: 0.0, y: -2.0, z: 2.3, desc: 'Main Lobby 1F' },
      { id: 'CAM6', x: -9.5, y: -4.5, z: 2.3, desc: 'Kitchen Hall 1F' },
      { id: 'CAM7', x: -3.5, y: 1.5, z: -1.3, desc: 'Laundry Stairs B' },
    ],
    sites: [
      { name: 'Kids / Dorms (2F)', z: 3.7, cx: -5.5, cy: 5.0, breach: { x: -1.5, y: 6.5, z: 3.7 }, atkSpawn: { x: -19, y: 10, z: 3.7 } },
      { name: 'Laundry / Supply (B)', z: -3.6, cx: -6.5, cy: -1.5, breach: { x: -1.5, y: -2.0, z: -3.6 }, atkSpawn: { x: 15, y: -11, z: -3.6 } },
      { name: 'Kitchen / Dining (1F)', z: 0.0, cx: -8.0, cy: -5.0, breach: { x: -3.0, y: -5.5, z: 0.0 }, atkSpawn: { x: 17, y: 8, z: 0.0 } },
    ],
    walls: [
      [-14, -9, 14, -9], [14, -9, 14, 9], [14, 9, -14, 9], [-14, 9, -14, -9],
      [-2, -9, -2, 9], [5, -9, 5, 9], [-14, 1, 14, 1],
    ],
  },
};

function generateWallPanels(cfg, siteZ) {
  const rows = [['panel', 'x', 'y', 'z', 'normal_x', 'normal_y', 'normal_z']];
  let idx = 1;
  for (const [x1, y1, x2, y2] of cfg.walls) {
    const len = Math.hypot(x2 - x1, y2 - y1);
    const segs = Math.max(2, Math.round(len / 3.2));
    const dx = (x2 - x1) / len;
    const dy = (y2 - y1) / len;
    const nx = -dy;
    const ny = dx;
    for (let s = 0; s < segs; s++) {
      const f = (s + 0.5) / segs;
      const px = +(x1 + (x2 - x1) * f).toFixed(2);
      const py = +(y1 + (y2 - y1) * f).toFixed(2);
      rows.push([`MAP${idx++}`, String(px), String(py), String(siteZ), nx.toFixed(3), ny.toFixed(3), '0']);
    }
  }
  return rows;
}

function buildDemoRound({
  rng, matchKey, roundNum, mapName, season, scoreBefore, atkTeam, winnerTeam,
  siteIdx, planted, disabled, clutchWinner, bans,
}) {
  const cfg = MAP_CONFIGS[mapName];
  const site = cfg.sites[siteIdx % cfg.sites.length];
  const defTeam = 1 - atkTeam;
  const prepDur = 45.0;
  const actionStart = 45.0;

  const roundDur = planted ? (disabled ? 132 + rng() * 35 : 148 + rng() * 28) : 108 + rng() * 55;
  const endStart = +(roundDur - 4.0).toFixed(2);
  const winnerSide = winnerTeam === atkTeam ? 'attack' : 'defense';

  // Assign 10 players P1..P10 (P1..P5 = Team 0, P6..P10 = Team 1)
  const playersRows = [[
    'player', 'team', 'side', 'operator', 'portrait_id',
    'primary_weapon_id', 'secondary_weapon_id', 'primary_gadget_id', 'secondary_gadget_id',
    'primary_weapon', 'secondary_weapon', 'primary_gadget', 'secondary_gadget',
  ]];
  const roster = [];
  for (let i = 0; i < 10; i++) {
    const label = `P${i + 1}`;
    const team = i < 5 ? 0 : 1;
    const side = team === atkTeam ? 'attack' : 'defense';
    const slot = i % 5;
    const pool = side === 'attack' ? ATK_OPS : DEF_OPS;
    const opObj = pool[(slot + (roundNum % 3)) % pool.length];
    roster.push({ label, team, side, slot, ...opObj });
    playersRows.push([
      label, String(team), side, opObj.op, String(1000 + i),
      String(20000 + slot), String(30000 + slot), String(40000 + slot), String(50000 + slot),
      opObj.weapon, opObj.sec, opObj.g1, opObj.g2,
    ]);
  }

  const attackers = roster.filter((p) => p.side === 'attack');
  const defenders = roster.filter((p) => p.side === 'defense');

  // Plan kill sequence & death times
  const killEvents = [];
  const aliveAtk = [...attackers];
  const aliveDef = [...defenders];
  const deathTime = new Map();
  const eventsRows = [['t', 'type', 'player', 'target', 'weapon', 'weapon_id', 'headshot', 'confidence']];
  const confLabel = season === 'Y11S1' ? 'confirmed' : 'probable';

  eventsRows.push(['0', 'phase', '', 'prep', '', '', '', confLabel]);
  eventsRows.push([String(actionStart), 'phase', '', 'action', '', '', '', confLabel]);

  let plantT = null;
  let plantStartT = null;
  let planter = null;
  let disabler = null;

  // Build scripted-but-randomized realistic kill progression (6 to 9 kills per round)
  const targetAtkDead = winnerSide === 'defense' ? (disabled ? 4 : 5) : (clutchWinner ? 4 : Math.floor(2 + rng() * 3));
  const targetDefDead = winnerSide === 'attack' ? (planted ? Math.floor(3 + rng() * 2) : 5) : Math.floor(2 + rng() * 3);

  const killPlan = [];
  let aLeft = targetAtkDead;
  let dLeft = targetDefDead;
  while (aLeft > 0 || dLeft > 0) {
    if (aLeft > 0 && dLeft > 0) {
      // Leave winner's last survivor for end
      if (winnerSide === 'attack' && dLeft === 1 && aLeft > 0) {
        killPlan.push('atk_dies');
        aLeft--;
      } else if (winnerSide === 'defense' && aLeft === 1 && dLeft > 0) {
        killPlan.push('def_dies');
        dLeft--;
      } else if (rng() < 0.5) {
        killPlan.push('def_dies');
        dLeft--;
      } else {
        killPlan.push('atk_dies');
        aLeft--;
      }
    } else if (aLeft > 0) {
      killPlan.push('atk_dies');
      aLeft--;
    } else {
      killPlan.push('def_dies');
      dLeft--;
    }
  }

  let curT = actionStart + 14 + rng() * 18;
  const healthRows = [['t', 'player', 'health', 'max_health', 'state', 'cause', 'by']];
  for (const p of roster) {
    healthRows.push([String(actionStart), p.label, '100', '100', 'alive', '', '']);
  }

  // Simulate each player's movement waypoints across the round
  const waypoints = new Map();
  for (const p of roster) {
    const pts = [];
    if (p.side === 'defense') {
      // Roamers vs anchors
      const isRoamer = p.slot === 0 || p.slot === 3;
      const startZ = site.z;
      const p0x = site.cx + (rng() - 0.5) * 6;
      const p0y = site.cy + (rng() - 0.5) * 5;
      pts.push({ t: 0, x: p0x, y: p0y, z: startZ });
      // Prep phase setup (reinforcing / gadgets)
      pts.push({ t: 22, x: site.cx + (rng() - 0.5) * 8, y: site.cy + (rng() - 0.5) * 7, z: startZ });
      if (isRoamer) {
        const roamFloor = cfg.floors[(cfg.floors.indexOf(site.z) + 1) % cfg.floors.length];
        pts.push({ t: actionStart + 4, x: (rng() - 0.5) * 18, y: (rng() - 0.5) * 12, z: roamFloor });
        pts.push({ t: actionStart + 42, x: (rng() - 0.5) * 14, y: (rng() - 0.5) * 10, z: roamFloor });
        pts.push({ t: actionStart + 82, x: site.cx + (rng() - 0.5) * 7, y: site.cy + (rng() - 0.5) * 6, z: site.z });
      } else {
        pts.push({ t: actionStart + 10, x: site.cx + (rng() - 0.5) * 6, y: site.cy + (rng() - 0.5) * 5, z: site.z });
        pts.push({ t: actionStart + 55, x: site.cx + (rng() - 0.5) * 5, y: site.cy + (rng() - 0.5) * 5, z: site.z });
        pts.push({ t: actionStart + 95, x: site.cx + (rng() - 0.5) * 4, y: site.cy + (rng() - 0.5) * 4, z: site.z });
      }
      pts.push({ t: endStart, x: site.cx + (rng() - 0.5) * 4, y: site.cy + (rng() - 0.5) * 4, z: site.z });
    } else {
      // Attackers spawn outside, push toward breach & site
      const sx = site.atkSpawn.x + (rng() - 0.5) * 4;
      const sy = site.atkSpawn.y + (rng() - 0.5) * 4;
      pts.push({ t: 0, x: sx, y: sy, z: site.z });
      pts.push({ t: actionStart, x: sx, y: sy, z: site.z });
      const entryX = site.breach.x + (rng() - 0.5) * 5;
      const entryY = site.breach.y + (rng() - 0.5) * 5;
      pts.push({ t: actionStart + 20 + rng() * 12, x: entryX, y: entryY, z: site.z });
      pts.push({ t: actionStart + 52 + rng() * 14, x: (entryX + site.cx) / 2 + (rng() - 0.5) * 5, y: (entryY + site.cy) / 2 + (rng() - 0.5) * 5, z: site.z });
      pts.push({ t: actionStart + 88, x: site.cx + (rng() - 0.5) * 4.5, y: site.cy + (rng() - 0.5) * 4.5, z: site.z });
      pts.push({ t: endStart, x: site.cx + (rng() - 0.5) * 3.5, y: site.cy + (rng() - 0.5) * 3.5, z: site.z });
    }
    waypoints.set(p.label, pts);
  }

  const sampleWaypoint = (label, t) => {
    const pts = waypoints.get(label);
    if (t <= pts[0].t) return { ...pts[0] };
    if (t >= pts[pts.length - 1].t) return { ...pts[pts.length - 1] };
    for (let i = 0; i < pts.length - 1; i++) {
      if (t >= pts[i].t && t <= pts[i + 1].t) {
        const f = (t - pts[i].t) / Math.max(0.01, pts[i + 1].t - pts[i].t);
        return {
          x: pts[i].x + (pts[i + 1].x - pts[i].x) * f,
          y: pts[i].y + (pts[i + 1].y - pts[i].y) * f,
          z: f < 0.5 ? pts[i].z : pts[i + 1].z,
        };
      }
    }
    return { ...pts[0] };
  };

  // Generate kills with occasional rapid trade pairs (< 4.5s) & occasional DBNO/revive
  const shotsRows = [['t', 'player', 'weapon_object', 'x', 'y', 'z', 'end_x', 'end_y', 'end_z']];
  const impactsRows = [['t', 'x', 'y', 'z', 'player_hit']];
  const postureRows = [['t', 'player', 'stance', 'lean', 'ads', 'gait', 'movement']];
  const reloadsRows = [['t', 't_end', 'player', 'slot']];

  for (const p of roster) {
    postureRows.push([String(actionStart), p.label, 'stand', '0', 'false', 'walk', '']);
  }

  let prevKiller = null;
  for (let i = 0; i < killPlan.length; i++) {
    const step = killPlan[i];
    const isTradeAttempt = i > 0 && rng() < 0.34 && prevKiller;
    const gap = isTradeAttempt ? 1.4 + rng() * 2.8 : 7.5 + rng() * 14.0;
    curT = Math.min(endStart - 6, +(curT + gap).toFixed(2));

    let killer;
    let victim;
    if (step === 'def_dies') {
      if (!aliveDef.length || !aliveAtk.length) break;
      const vIdx = Math.floor(rng() * aliveDef.length);
      victim = aliveDef.splice(vIdx, 1)[0];
      // Favor P1 slightly for realistic protagonist feel
      const kIdx = aliveAtk.findIndex((p) => p.label === 'P1') >= 0 && rng() < 0.32
        ? aliveAtk.findIndex((p) => p.label === 'P1')
        : Math.floor(rng() * aliveAtk.length);
      killer = aliveAtk[kIdx];
    } else {
      if (!aliveAtk.length || !aliveDef.length) break;
      const vIdx = Math.floor(rng() * aliveAtk.length);
      victim = aliveAtk.splice(vIdx, 1)[0];
      const kIdx = aliveDef.findIndex((p) => p.label === 'P1') >= 0 && rng() < 0.32
        ? aliveDef.findIndex((p) => p.label === 'P1')
        : Math.floor(rng() * aliveDef.length);
      killer = aliveDef[kIdx];
    }

    const hsProb = killer.weapon === 'SMG-11' || killer.weapon === 'R4-C' || killer.weapon === 'MPX' ? 0.62 : 0.48;
    const isHS = rng() < hsProb;
    const useSec = rng() < 0.1;
    const weapon = useSec ? killer.sec : killer.weapon;

    const kPos = sampleWaypoint(killer.label, curT);
    const vPos = sampleWaypoint(victim.label, curT);
    // Keep gunfights mostly on same floor and realistic 4-19m range
    vPos.z = kPos.z;
    const d0 = Math.hypot(vPos.x - kPos.x, vPos.y - kPos.y);
    if (d0 > 18 || d0 < 2) {
      const ang = rng() * Math.PI * 2;
      const dist = 4.5 + rng() * 11.5;
      vPos.x = Math.max(-14.5, Math.min(14.5, kPos.x + Math.cos(ang) * dist));
      vPos.y = Math.max(-9.5, Math.min(9.5, kPos.y + Math.sin(ang) * dist));
    }

    // Optional DBNO before kill
    if (!isHS && rng() < 0.28) {
      const dbnoT = +(curT - 1.2).toFixed(2);
      eventsRows.push([String(dbnoT), 'dbno', season === 'Y11S3' ? killer.label : '', victim.label, '', '', '', 'probable']);
      healthRows.push([String(dbnoT), victim.label, '20', '100', 'dbno', weapon, killer.label]);
    } else if (!isHS) {
      healthRows.push([String(+(curT - 0.35).toFixed(2)), victim.label, String(Math.floor(25 + rng() * 45)), '100', 'wounded', weapon, killer.label]);
    }

    // Killer posture at engagement
    const isAds = rng() < 0.86;
    const lean = rng() < 0.35 ? -1 : rng() < 0.7 ? 1 : 0;
    const stance = rng() < 0.34 ? 'crouch' : rng() < 0.06 ? 'prone' : 'stand';
    postureRows.push([String(+(curT - 0.6).toFixed(2)), killer.label, stance, String(lean), String(isAds), 'walk', '']);
    postureRows.push([String(+(curT + 1.1).toFixed(2)), killer.label, 'stand', '0', 'false', 'walk', '']);

    // Shot tracers
    for (let s = 0; s < (isHS ? 2 : 4); s++) {
      const st = +(curT - 0.3 + s * 0.1).toFixed(2);
      const spread = (rng() - 0.5) * 0.6;
      shotsRows.push([
        String(st), killer.label, `O_${killer.label}_W`,
        kPos.x.toFixed(2), kPos.y.toFixed(2), (kPos.z + 1.4).toFixed(2),
        (vPos.x + spread).toFixed(2), (vPos.y + spread).toFixed(2), (vPos.z + (isHS ? 1.55 : 1.1)).toFixed(2),
      ]);
      impactsRows.push([
        String(st), (vPos.x + spread).toFixed(2), (vPos.y + spread).toFixed(2), (vPos.z + 1.2).toFixed(2),
        s === 0 ? victim.label : '',
      ]);
    }

    // Reload after gunfight
    if (rng() < 0.65) {
      reloadsRows.push([String(+(curT + 1.4).toFixed(2)), String(+(curT + 3.6).toFixed(2)), killer.label, 'primary_weapon']);
    }

    eventsRows.push([String(curT), 'kill', killer.label, victim.label, weapon, '', String(isHS), confLabel]);
    eventsRows.push([String(+(curT + 0.04).toFixed(2)), 'death', victim.label, '', '', '', '', confLabel]);
    healthRows.push([String(curT), victim.label, '0', '100', 'dead', weapon, killer.label]);

    deathTime.set(victim.label, curT);
    killEvents.push({ t: curT, killer, victim, kPos, vPos, isHS });
    // Anchor waypoint at kill time so spatial heatmaps & 2D replay align precisely
    waypoints.get(victim.label).push({ t: curT, ...vPos });
    waypoints.get(victim.label).sort((a, b) => a.t - b.t);
    waypoints.get(killer.label).push({ t: curT, ...kPos });
    waypoints.get(killer.label).sort((a, b) => a.t - b.t);

    prevKiller = killer;
  }

  // Defuser plant / disable events
  if (planted) {
    planter = aliveAtk[0] || attackers[0];
    plantT = +(actionStart + 58 + rng() * 54).toFixed(2);
    if (plantT > endStart - 22) plantT = +(endStart - 22).toFixed(2);
    plantStartT = +(plantT - 7.0).toFixed(2);
    const px = +(site.cx + (rng() - 0.5) * 2.5).toFixed(2);
    const py = +(site.cy + (rng() - 0.5) * 2.5).toFixed(2);
    waypoints.get(planter.label).push({ t: plantStartT, x: px, y: py, z: site.z });
    waypoints.get(planter.label).push({ t: plantT, x: px, y: py, z: site.z });
    waypoints.get(planter.label).sort((a, b) => a.t - b.t);

    eventsRows.push([String(plantStartT), 'defuser', planter.label, 'plant_started', '', '', '', season === 'Y11S3' ? 'probable' : 'deduced']);
    eventsRows.push([String(plantT), 'defuser', planter.label, 'planted', '', '', '', confLabel]);

    if (disabled) {
      disabler = aliveDef[0] || defenders[0];
      const disStart = +(endStart - 7.4).toFixed(2);
      const disEnd = +(endStart - 0.4).toFixed(2);
      waypoints.get(disabler.label).push({ t: disStart, x: px, y: py, z: site.z });
      waypoints.get(disabler.label).push({ t: disEnd, x: px, y: py, z: site.z });
      waypoints.get(disabler.label).sort((a, b) => a.t - b.t);
      eventsRows.push([String(disStart), 'defuser', disabler.label, 'disable_started', '', '', '', 'deduced']);
      eventsRows.push([String(disEnd), 'defuser', disabler.label, 'disabled', '', '', '', confLabel]);
    }
  } else if (rng() < 0.25) {
    // Denied plant attempt
    const att = attackers[1];
    eventsRows.push([String(+(actionStart + 72 + rng() * 20).toFixed(2)), 'defuser', att.label, 'plant_started', '', '', '', 'deduced']);
  }

  eventsRows.push([String(endStart), 'phase', '', 'end', '', '', '', confLabel]);

  // Sample player positions at 2 Hz (compact yet smooth for 2D replay & heatmaps)
  const positionsRows = [['t', 'player', 'x', 'y', 'z', 'yaw', 'pitch']];
  for (const p of roster) {
    const dt = deathTime.get(p.label) ?? endStart;
    for (let t = 0; t <= dt; t += 0.5) {
      const cur = sampleWaypoint(p.label, t);
      const nxt = sampleWaypoint(p.label, Math.min(dt, t + 1.0));
      // Look toward movement or nearest engagement
      let yaw = Math.atan2(nxt.y - cur.y, nxt.x - cur.x) * (180 / Math.PI);
      if (Math.hypot(nxt.x - cur.x, nxt.y - cur.y) < 0.05) {
        yaw = Math.atan2(site.cy - cur.y, site.cx - cur.x) * (180 / Math.PI);
      }
      positionsRows.push([
        t.toFixed(1), p.label,
        cur.x.toFixed(2), cur.y.toFixed(2), cur.z.toFixed(2),
        yaw.toFixed(1), ((rng() - 0.5) * 6).toFixed(1),
      ]);
    }
  }

  // Map Cameras, Drones, Gadgets, Reinforcements
  const objectsRows = [['t', 't_end', 'object', 'type_id', 'kind', 'name', 'owner', 'width', 'follows', 'dropped_by', 'end_cause', 'ended_by']];
  const objectStatesRows = [['t', 'object', 'state', 'placed', 'x', 'y', 'z', 'yaw']];
  const watchingRows = [['t', 'player', 'object', 'x', 'y', 'z']];

  let objCounter = 1;
  for (const cam of cfg.cameras) {
    const broken = rng() < 0.58;
    const brokenT = broken ? +(actionStart + 6 + rng() * 58).toFixed(2) : '';
    objectsRows.push(['0', String(brokenT), cam.id, '', 'map_camera', cam.desc, '', '', '', '', broken ? 'shot' : '', '']);
    objectStatesRows.push(['0', cam.id, 'world', 'true', String(cam.x), String(cam.y), String(cam.z), '0']);
    if (broken) {
      objectStatesRows.push([String(brokenT), cam.id, 'broken', 'false', String(cam.x), String(cam.y), String(cam.z), '0']);
    }
  }

  // Defenders checking default map cameras (some cameras checked heavily!)
  for (const def of defenders) {
    const checks = 1 + Math.floor(rng() * 3);
    const deadAt = deathTime.get(def.label) ?? endStart;
    let wt = actionStart + 4 + rng() * 14;
    for (let c = 0; c < checks; c++) {
      // Weight cameras closer to site floor + exterior cams
      const preferred = cfg.cameras.filter((cm) => Math.abs(cm.z - (site.z + 2.2)) < 2.5 || cm.id === 'CAM1' || cm.id === 'CAM2');
      const cam = preferred[Math.floor(rng() * preferred.length)] || cfg.cameras[0];
      const dur = 2.5 + rng() * 7.5;
      if (wt + dur >= deadAt) break;
      watchingRows.push([wt.toFixed(2), def.label, cam.id, String(cam.x), String(cam.y), String(cam.z)]);
      watchingRows.push([(wt + dur).toFixed(2), def.label, '', '', '', '']);
      wt += dur + 14 + rng() * 18;
    }
  }

  // Attackers watching drones
  for (const atk of attackers) {
    const droneId = `O${objCounter++}`;
    objectsRows.push(['0', '', droneId, '3001', 'drone', 'Drone', atk.label, '', '', '', '', '']);
    const deadAt = deathTime.get(atk.label) ?? endStart;
    const wt = actionStart + 8 + rng() * 22;
    const dur = 3.5 + rng() * 8.0;
    if (wt + dur < deadAt) {
      watchingRows.push([wt.toFixed(2), atk.label, droneId, '', '', '']);
      watchingRows.push([(wt + dur).toFixed(2), atk.label, '', '', '', '']);
    }
  }

  // Reinforcements (6 to 9 per round, 4.1-4.3s setup time)
  const reinfCount = 6 + Math.floor(rng() * 4);
  for (let rIdx = 0; rIdx < reinfCount; rIdx++) {
    const id = `O${objCounter++}`;
    const owner = defenders[rIdx % defenders.length];
    const t0 = +(6 + rIdx * 3.8 + rng() * 2).toFixed(2);
    const tDone = +(t0 + 4.1 + rng() * 0.25).toFixed(2);
    const rx = +(site.cx + (rng() - 0.5) * 9).toFixed(2);
    const ry = +(site.cy + (rng() - 0.5) * 8).toFixed(2);
    objectsRows.push([String(t0), '', id, '6001', 'reinforcement', 'Reinforcement', owner.label, '', '', '', '', '']);
    objectStatesRows.push([String(t0), id, 'world', 'false', String(rx), String(ry), String(site.z), '0']);
    objectStatesRows.push([String(tDone), id, 'world', 'true', String(rx), String(ry), String(site.z), '0']);
  }

  // Deployed gadgets
  for (const p of roster) {
    const gCount = p.side === 'defense' ? 2 : 1;
    for (let g = 0; g < gCount; g++) {
      const id = `O${objCounter++}`;
      const t0 = p.side === 'defense' ? +(12 + rng() * 25).toFixed(2) : +(actionStart + 25 + rng() * 35).toFixed(2);
      const destroyed = rng() < 0.38;
      objectsRows.push([
        String(t0), destroyed ? String(+(t0 + 25 + rng() * 30).toFixed(2)) : '',
        id, '7001', 'gadget', p.g1, p.label, '', '', '', destroyed ? 'shot' : '', '',
      ]);
    }
  }

  // Breaches / hits / holes
  const hitsRows = [['hit', 't', 'x', 'y', 'z', 'dir_x', 'dir_y', 'dir_z', 'surface', 'through', 'cause', 'holes', 'width', 'on', 'object', 'source']];
  const holesRows = [['t', 'x', 'y', 'z', 'dir_x', 'dir_y', 'dir_z', 'on', 'object', 'source_id', 'panel', 'hit', 'source']];
  let hitIdx = 1;
  // Prep rotation holes (shotgun / impact)
  for (let i = 0; i < 2; i++) {
    const ht = +(15 + i * 9 + rng() * 4).toFixed(2);
    const hx = +(site.cx + (rng() - 0.5) * 6).toFixed(2);
    const hy = +(site.cy + (rng() - 0.5) * 5).toFixed(2);
    const cause = i === 0 ? 'impact_grenade' : 'shotgun';
    const hid = `H${hitIdx++}`;
    hitsRows.push([hid, String(ht), String(hx), String(hy), String(site.z + 1.1), '1', '0', '0', 'wall', 'true', cause, '3', '1.35', 'map', '', cause === 'shotgun' ? 'Shell_MidRadius_2m' : 'ImpactGrenade']);
    holesRows.push([String(ht), String(hx), String(hy), String(site.z + 1.1), '1', '0', '0', 'map', '', '101', 'MAP1', hid, cause]);
  }
  // Hard breach on site wall during action phase
  const hbT = +(actionStart + 32 + rng() * 22).toFixed(2);
  const hbCause = rng() < 0.55 ? 'exothermic_charge' : 'selma_charge';
  const hbId = `H${hitIdx++}`;
  hitsRows.push([hbId, String(hbT), String(site.breach.x), String(site.breach.y), String(site.breach.z + 1.2), '-1', '0', '0', 'wall', 'true', hbCause, '4', '1.85', 'reinforcement', '', hbCause]);
  holesRows.push([String(hbT), String(site.breach.x), String(site.breach.y), String(site.breach.z + 1.2), '-1', '0', '0', 'reinforcement', '', '102', 'MAP4', hbId, hbCause]);

  // Bullet punch / soft hits during gunfights
  for (const ke of killEvents.slice(0, 4)) {
    const hid = `H${hitIdx++}`;
    hitsRows.push([hid, String(ke.t), ke.vPos.x.toFixed(2), ke.vPos.y.toFixed(2), (ke.vPos.z + 1.2).toFixed(2), '0', '1', '0', 'wall', 'false', 'bullet', '2', '0.18', 'map', '', 'Bullet_Rifle']);
  }

  // Effects (smoke before plant, frags, gas)
  const effectsRows = [['t', 't_end', 'effect', 'effect_id', 'kind', 'x', 'y', 'z', 'object', 'player']];
  let efIdx = 1;
  if (planted && plantStartT) {
    effectsRows.push([
      String(+(plantStartT - 2.0).toFixed(2)), String(+(plantStartT + 9.0).toFixed(2)),
      `E${efIdx++}`, '901', 'smoke',
      (site.cx + 1.2).toFixed(2), (site.cy - 0.8).toFixed(2), String(site.z), '', attackers[3].label,
    ]);
  }
  if (rng() < 0.7) {
    const gt = +(actionStart + 38 + rng() * 30).toFixed(2);
    effectsRows.push([
      String(gt), String(+(gt + 1.8).toFixed(2)),
      `E${efIdx++}`, '902', 'frag',
      (site.cx + (rng() - 0.5) * 5).toFixed(2), (site.cy + (rng() - 0.5) * 4).toFixed(2), String(site.z), '', attackers[0].label,
    ]);
  }
  if (rng() < 0.65) {
    const st = +(actionStart + 60 + rng() * 35).toFixed(2);
    effectsRows.push([
      String(st), String(+(st + 10.0).toFixed(2)),
      `E${efIdx++}`, '903', 'gas',
      (site.breach.x - 1.5).toFixed(2), (site.breach.y + 0.5).toFixed(2), String(site.z), '', defenders[2].label,
    ]);
  }

  // Pings
  const pingsRows = [['t', 'player', 'kind', 'x', 'y', 'z']];
  for (let pIdx = 0; pIdx < 9; pIdx++) {
    const pl = roster[Math.floor(rng() * roster.length)];
    const pt = +(actionStart + 6 + rng() * (endStart - actionStart - 10)).toFixed(2);
    const kind = rng() < 0.55 ? 'yellow' : rng() < 0.82 ? 'smart' : 'red';
    pingsRows.push([
      String(pt), pl.label, kind,
      (site.cx + (rng() - 0.5) * 14).toFixed(2), (site.cy + (rng() - 0.5) * 10).toFixed(2), String(site.z + 0.8),
    ]);
  }

  // Timer anchors
  const timerRows = [['t', 'seconds']];
  for (let s = 45; s >= 0; s -= 5) timerRows.push([String(45 - s), String(s)]);
  for (let s = 180; s >= 0; s -= 10) {
    const t = actionStart + (180 - s);
    if (t <= endStart) timerRows.push([String(t), String(s)]);
  }

  const scoreAfter = {
    team0: scoreBefore.team0 + (winnerTeam === 0 ? 1 : 0),
    team1: scoreBefore.team1 + (winnerTeam === 1 ? 1 : 0),
  };

  const roundInfo = {
    season,
    game_version: `${season}_Live01`,
    map: mapName,
    mode: 'Bomb',
    match_type: 'Ranked',
    round: roundNum,
    score_before: scoreBefore,
    score_after: scoreAfter,
    winner_team: winnerTeam,
    phases: [
      { name: 'prep', t: 0, duration: prepDur },
      { name: 'action', t: actionStart, duration: +(endStart - actionStart).toFixed(2) },
      { name: 'end', t: endStart, duration: 4.0 },
    ],
    bans,
    confidence: {
      map: confLabel,
      'positions.xyz': confLabel,
      'positions.yaw_pitch': confLabel,
      'events.weapon': 'probable',
      'hits': 'deduced',
      'watching': 'probable',
    },
    warnings: season === 'Y11S3'
      ? ['season Y11S3 is not the measured season (Y11S1): every value is at best probable']
      : [],
  };

  const identity = {
    warning: 'Demo synthetic identity data. Toggle Anonymize to mask names to P1-P10.',
    match_id: `${matchKey}-demo`,
    datetime: matchKey === 'match-01' ? '2026-12-08 21:15:00' : '2026-12-09 19:40:00',
    team_names: ['TEAM ALPHA', 'TEAM BRAVO'],
    recorded_by: { player: 'P1', account_id: '100001', profile_id: 'demo-p1' },
    players: roster.map((p, idx) => {
      const isAlt = matchKey === 'match-02' && idx === 1;
      return {
        player: p.label,
        name: isAlt ? 'TotallyNotRemix' : DEMO_NAMES[idx],
        account_id: isAlt ? '200002' : String(100001 + idx),
        profile_id: isAlt ? 'demo-alt-remix' : `demo-${p.label.toLowerCase()}`,
      };
    }),
  };

  return normalizeRound({
    matchKey,
    roundKey: `round-${String(roundNum).padStart(2, '0')}`,
    roundInfo,
    identity,
    tables: {
      events: eventsRows,
      players: playersRows,
      positions: positionsRows,
      health: healthRows,
      shots: shotsRows,
      hits: hitsRows,
      holes: holesRows,
      panels: generateWallPanels(cfg, site.z),
      objects: objectsRows,
      object_states: objectStatesRows,
      watching: watchingRows,
      effects: effectsRows,
      pings: pingsRows,
      posture: postureRows,
      reloads: reloadsRows,
      impacts: impactsRows,
      timer: timerRows,
    },
  });
}

export function createDemoDataset() {
  const rng = mulberry32(20261208);
  const rounds = [];

  // Match 1: ClubHouseY10 (Y11S1, 8 Rounds, Team 0 wins 5-3)
  const m1Plan = [
    { atk: 0, win: 0, site: 0, planted: true, disabled: false, clutch: false },
    { atk: 0, win: 1, site: 1, planted: false, disabled: false, clutch: false },
    { atk: 0, win: 0, site: 2, planted: true, disabled: false, clutch: true },
    { atk: 1, win: 0, site: 0, planted: true, disabled: true, clutch: true },
    { atk: 1, win: 1, site: 1, planted: true, disabled: false, clutch: false },
    { atk: 1, win: 0, site: 3, planted: false, disabled: false, clutch: false },
    { atk: 0, win: 1, site: 0, planted: false, disabled: false, clutch: false },
    { atk: 1, win: 0, site: 1, planted: true, disabled: true, clutch: false },
  ];
  const m1Bans = [
    { operator: 'Mira', side: 'defense' },
    { operator: 'Fenrir', side: 'defense' },
    { operator: 'Thatcher', side: 'attack' },
    { operator: 'Dokkaebi', side: 'attack' },
  ];
  let s0 = 0;
  let s1 = 0;
  m1Plan.forEach((p, idx) => {
    rounds.push(buildDemoRound({
      rng,
      matchKey: 'match-01',
      roundNum: idx + 1,
      mapName: 'ClubHouseY10',
      season: 'Y11S1',
      scoreBefore: { team0: s0, team1: s1 },
      atkTeam: p.atk,
      winnerTeam: p.win,
      siteIdx: p.site,
      planted: p.planted,
      disabled: p.disabled,
      clutchWinner: p.clutch,
      bans: m1Bans,
    }));
    if (p.win === 0) s0++;
    else s1++;
  });

  // Match 2: Oregon (Y11S3, 4 Rounds, Team 0 wins 3-1)
  const m2Plan = [
    { atk: 1, win: 0, site: 0, planted: false, disabled: false, clutch: false },
    { atk: 1, win: 1, site: 1, planted: true, disabled: false, clutch: false },
    { atk: 1, win: 0, site: 2, planted: true, disabled: true, clutch: false },
    { atk: 0, win: 0, site: 0, planted: true, disabled: false, clutch: true },
  ];
  const m2Bans = [
    { operator: 'Azami', side: 'defense' },
    { operator: 'Kaid', side: 'defense' },
    { operator: 'Ace', side: 'attack' },
    { operator: 'Ying', side: 'attack' },
  ];
  s0 = 0;
  s1 = 0;
  m2Plan.forEach((p, idx) => {
    rounds.push(buildDemoRound({
      rng,
      matchKey: 'match-02',
      roundNum: idx + 1,
      mapName: 'Oregon',
      season: 'Y11S3',
      scoreBefore: { team0: s0, team1: s1 },
      atkTeam: p.atk,
      winnerTeam: p.win,
      siteIdx: p.site,
      planted: p.planted,
      disabled: p.disabled,
      clutchWinner: p.clutch,
      bans: m2Bans,
    }));
    if (p.win === 0) s0++;
    else s1++;
  });

  return organizeDataset(rounds);
}
