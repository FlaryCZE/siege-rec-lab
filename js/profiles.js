// profiles.js — Dedicated Player Profile analytics engine for tracking exact players
// (e.g. Flary.RJCT) across matches, maps, ATK/DEF splits, signature weapons & operators, and trends.

import { getPhaseBounds, getPositionAt, getPostureAt, getHealthAt, dist3D } from './analytics.js?v=3';

// Resolve which canonical player label(s) in each match correspond to a target profile query
// (matches exact case-insensitive name, account_id, P# label, or unambiguous partial handle).
export function resolvePlayerInMatch(match, query) {
  if (!query || !match) return null;
  const q = String(query).trim().toLowerCase();
  if (!q) return null;

  // 1. Exact case-insensitive identity name match
  for (const [label, name] of match.identities.entries()) {
    if (name && name.toLowerCase() === q) return { label, name };
  }
  // 2. Exact account_id match
  for (const r of match.rounds) {
    for (const ip of r.identity?.players || []) {
      if (ip.account_id && ip.account_id.toLowerCase() === q) {
        return { label: ip.player, name: ip.name || ip.player };
      }
    }
  }
  // 3. Exact P# label match (only when query looks like P1..P99)
  if (/^p\d+$/i.test(q)) {
    const up = q.toUpperCase();
    if (match.rounds.some((r) => r.playerMap.has(up))) {
      return { label: up, name: match.identities.get(up) || up };
    }
  }
  // 4. Case-insensitive startsWith / contains match if unique in match
  const partial = [];
  for (const [label, name] of match.identities.entries()) {
    if (name && name.toLowerCase().includes(q)) partial.push({ label, name });
  }
  if (partial.length === 1) return partial[0];

  return null;
}

export function getAllKnownPlayers(dataset) {
  const byKey = new Map(); // canonical lowercase name or P# -> { name, labels: Set, matches: number, isRecorder: boolean }
  for (const m of dataset?.matches || []) {
    const seenInMatch = new Set();
    for (const [label, name] of m.identities.entries()) {
      const k = name.toLowerCase();
      if (seenInMatch.has(k)) continue;
      seenInMatch.add(k);
      const cur = byKey.get(k) || { name, primaryLabel: label, matches: 0, isRecorder: false };
      cur.matches++;
      if (m.recordedBy === label) cur.isRecorder = true;
      byKey.set(k, cur);
    }
    // Fallback for matches without identity.json
    if (m.identities.size === 0) {
      const pls = new Set();
      for (const r of m.rounds) for (const p of r.players) if (p.player) pls.add(p.player);
      for (const pl of pls) {
        const k = pl.toLowerCase();
        if (seenInMatch.has(k)) continue;
        seenInMatch.add(k);
        const cur = byKey.get(k) || { name: pl, primaryLabel: pl, matches: 0, isRecorder: false };
        cur.matches++;
        byKey.set(k, cur);
      }
    }
  }
  return Array.from(byKey.values()).sort((a, b) => Number(b.isRecorder) - Number(a.isRecorder) || b.matches - a.matches || a.name.localeCompare(b.name));
}

function emptySplit() {
  return {
    rounds: 0,
    roundWins: 0,
    kills: 0,
    deaths: 0,
    headshots: 0,
    kostRounds: 0,
    survivedRounds: 0,
    openingKills: 0,
    openingDeaths: 0,
    trades: 0,
    tradedDeaths: 0,
    clutchesWon: 0,
    clutchesAttempted: 0,
    plants: 0,
    disables: 0,
    adsKills: 0,
    hipKills: 0,
    reloads: 0,
    pings: 0,
    camWatchSec: 0,
    surviveHpSum: 0,
    surviveHpCount: 0,
  };
}

function finalizeSplit(s) {
  return {
    ...s,
    roundWinPct: s.rounds ? (s.roundWins / s.rounds) * 100 : 0,
    kd: s.deaths ? s.kills / s.deaths : s.kills,
    kpr: s.rounds ? s.kills / s.rounds : 0,
    hsPct: s.kills ? (s.headshots / s.kills) * 100 : 0,
    kostPct: s.rounds ? (s.kostRounds / s.rounds) * 100 : 0,
    srvPct: s.rounds ? (s.survivedRounds / s.rounds) * 100 : 0,
    entryDiff: s.openingKills - s.openingDeaths,
    adsPct: s.adsKills + s.hipKills ? (s.adsKills / (s.adsKills + s.hipKills)) * 100 : 0,
    reloadsPerRound: s.rounds ? s.reloads / s.rounds : 0,
    avgSurviveHp: s.surviveHpCount ? s.surviveHpSum / s.surviveHpCount : null,
  };
}

export function computePlayerProfile(dataset, query) {
  const overall = emptySplit();
  const atkSplit = emptySplit();
  const defSplit = emptySplit();
  const weapons = new Map();
  const operators = new Map();
  const maps = new Map();
  const rangeBrackets = [
    { label: '0–5m', min: 0, max: 5, kills: 0, headshots: 0 },
    { label: '5–10m', min: 5, max: 10, kills: 0, headshots: 0 },
    { label: '10–15m', min: 10, max: 15, kills: 0, headshots: 0 },
    { label: '15–25m', min: 15, max: 25, kills: 0, headshots: 0 },
    { label: '25m+', min: 25, max: 9999, kills: 0, headshots: 0 },
  ];
  const posture = { leanLeft: 0, leanCenter: 0, leanRight: 0, stand: 0, crouch: 0, prone: 0 };
  const matchHistory = [];

  let resolvedName = query;
  let primaryLabel = '';
  let matchesWon = 0;
  let matchesLost = 0;
  let matchesDrawn = 0;
  let killDistSum = 0;
  let killDistCount = 0;

  // Chronological order for match history & trend chart
  const sortedMatches = [...(dataset?.matches || [])].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0) || a.key.localeCompare(b.key));

  for (const m of sortedMatches) {
    const resolved = resolvePlayerInMatch(m, query);
    if (!resolved) continue;
    const pl = resolved.label;
    if (resolved.name && resolved.name !== pl) resolvedName = resolved.name;
    if (!primaryLabel) primaryLabel = pl;

    const mSplit = emptySplit();
    const mOps = new Map();
    let playerTeam = null;

    for (const r of m.rounds) {
      const pObj = r.playerMap.get(pl);
      if (!pObj) continue;
      if (playerTeam === null && (pObj.team === 0 || pObj.team === 1)) playerTeam = pObj.team;

      const { endStart } = getPhaseBounds(r);
      const sideBucket = pObj.side === 'attack' ? atkSplit : defSplit;
      const wonRound = r.info.winner_team !== null && r.info.winner_team === pObj.team;

      for (const b of [overall, sideBucket, mSplit]) {
        b.rounds++;
        if (wonRound) b.roundWins++;
      }
      mOps.set(pObj.operator, (mOps.get(pObj.operator) || 0) + 1);

      const opKey = `${pObj.operator}|${pObj.side}`;
      const opStat = operators.get(opKey) || { operator: pObj.operator, side: pObj.side, picks: 0, wins: 0, kills: 0, deaths: 0, headshots: 0 };
      opStat.picks++;
      if (wonRound) opStat.wins++;
      operators.set(opKey, opStat);

      const roundKills = r.events.filter((e) => e.type === 'kill' && e.target);
      const roundDeaths = r.events.filter((e) => e.type === 'death' && e.player);
      const roundDef = r.events.filter((e) => e.type === 'defuser');
      const deathAt = new Map();
      for (const d of roundDeaths) deathAt.set(d.player, d.t);
      for (const k of roundKills) if (!deathAt.has(k.target)) deathAt.set(k.target, k.t);

      const planted = roundDef.find((e) => e.target === 'planted');
      const disabled = roundDef.find((e) => e.target === 'disabled');

      let kFlag = false;
      let oFlag = false;
      let sFlag = false;
      let tFlag = false;

      if (planted?.player === pl) {
        oFlag = true;
        for (const b of [overall, sideBucket, mSplit]) b.plants++;
      }
      if (disabled?.player === pl) {
        oFlag = true;
        for (const b of [overall, sideBucket, mSplit]) b.disables++;
      }

      // Check clutch (1v2+)
      const alive = {
        0: new Set(r.players.filter((p) => p.team === 0).map((p) => p.player)),
        1: new Set(r.players.filter((p) => p.team === 1).map((p) => p.player)),
      };
      let clutchAtt = false;
      for (const [v] of Array.from(deathAt.entries()).sort((a, b) => a[1] - b[1])) {
        const vo = r.playerMap.get(v);
        if (!vo || (vo.team !== 0 && vo.team !== 1)) continue;
        alive[vo.team].delete(v);
        if (alive[pObj.team]?.size === 1 && alive[pObj.team].has(pl) && alive[1 - pObj.team]?.size >= 2) {
          clutchAtt = true;
        }
      }
      if (clutchAtt) {
        for (const b of [overall, sideBucket, mSplit]) {
          b.clutchesAttempted++;
          if (wonRound) b.clutchesWon++;
        }
      }

      // Kills & deaths in this round
      for (let i = 0; i < roundKills.length; i++) {
        const k = roundKills[i];
        if (k.player === pl) {
          kFlag = true;
          opStat.kills++;
          if (k.headshot) opStat.headshots++;

          const kPos = getPositionAt(r, pl, k.t);
          const vPos = getPositionAt(r, k.target, k.t);
          const dist = dist3D(kPos, vPos);
          const kPost = getPostureAt(r, pl, k.t);

          // Did this kill trade a teammate?
          let traded = false;
          for (let j = i - 1; j >= 0 && k.t - roundKills[j].t <= 5.0; j--) {
            const pr = roundKills[j];
            const pvo = r.playerMap.get(pr.target);
            if (pr.player === k.target && pvo && pvo.team === pObj.team && pr.target !== pl) {
              traded = true;
              break;
            }
          }

          for (const b of [overall, sideBucket, mSplit]) {
            b.kills++;
            if (k.headshot) b.headshots++;
            if (i === 0) b.openingKills++;
            if (traded) b.trades++;
            if (kPost?.ads) b.adsKills++;
            else b.hipKills++;
          }

          if (kPost) {
            if (kPost.lean < 0) posture.leanLeft++;
            else if (kPost.lean > 0) posture.leanRight++;
            else posture.leanCenter++;
            if (kPost.stance === 'crouch') posture.crouch++;
            else if (kPost.stance === 'prone') posture.prone++;
            else posture.stand++;
          }

          const wn = k.weapon || pObj.primary_weapon || 'Unknown';
          const ws = weapons.get(wn) || { weapon: wn, kills: 0, headshots: 0, distSum: 0, distCount: 0, adsKills: 0, openingKills: 0 };
          ws.kills++;
          if (k.headshot) ws.headshots++;
          if (i === 0) ws.openingKills++;
          if (kPost?.ads) ws.adsKills++;
          if (dist !== null) {
            ws.distSum += dist;
            ws.distCount++;
            killDistSum += dist;
            killDistCount++;
            for (const br of rangeBrackets) {
              if (dist >= br.min && dist < br.max) {
                br.kills++;
                if (k.headshot) br.headshots++;
                break;
              }
            }
          }
          weapons.set(wn, ws);
        }

        if (k.target === pl) {
          opStat.deaths++;
          // Check if our death was traded within 5s by a teammate
          let wasTraded = false;
          for (let j = i + 1; j < roundKills.length && roundKills[j].t - k.t <= 5.0; j++) {
            const nxt = roundKills[j];
            const nko = r.playerMap.get(nxt.player);
            if (nxt.target === k.player && nko && nko.team === pObj.team) {
              wasTraded = true;
              break;
            }
          }
          if (wasTraded) tFlag = true;
          for (const b of [overall, sideBucket, mSplit]) {
            b.deaths++;
            if (i === 0) b.openingDeaths++;
            if (wasTraded) b.tradedDeaths++;
          }
        }
      }

      if (!deathAt.has(pl)) {
        sFlag = true;
        const hpEnd = getHealthAt(r, pl, endStart);
        for (const b of [overall, sideBucket, mSplit]) {
          b.survivedRounds++;
          if (hpEnd && hpEnd.health !== null) {
            b.surviveHpSum += hpEnd.health;
            b.surviveHpCount++;
          }
        }
      }
      if (kFlag || oFlag || sFlag || tFlag) {
        for (const b of [overall, sideBucket, mSplit]) b.kostRounds++;
      }

      for (const rl of r.reloads) if (rl.player === pl) {
        for (const b of [overall, sideBucket, mSplit]) b.reloads++;
      }
      for (const pg of r.pings) if (pg.player === pl) {
        for (const b of [overall, sideBucket, mSplit]) b.pings++;
      }

      // Watching time
      const wArr = r.watching.filter((w) => w.player === pl);
      const dT = deathAt.get(pl) ?? endStart;
      for (let i = 0; i < wArr.length; i++) {
        if (!wArr[i].object) continue;
        const nextT = i + 1 < wArr.length ? wArr[i + 1].t : dT;
        const dur = Math.max(0, Math.min(nextT, dT) - wArr[i].t);
        if (dur > 0 && dur <= 180) {
          for (const b of [overall, sideBucket, mSplit]) b.camWatchSec += dur;
        }
      }
    }

    if (mSplit.rounds === 0) continue;

    // Match outcome from player's team perspective
    const fs = m.finalScore || { team0: 0, team1: 0 };
    const myScore = playerTeam === 1 ? fs.team1 : fs.team0;
    const oppScore = playerTeam === 1 ? fs.team0 : fs.team1;
    let result = 'D';
    if (myScore > oppScore) { result = 'W'; matchesWon++; }
    else if (myScore < oppScore) { result = 'L'; matchesLost++; }
    else { matchesDrawn++; }

    const mapName = m.map || 'UnknownMap';
    const ms = maps.get(mapName) || { map: mapName, matches: 0, wins: 0, losses: 0, rounds: 0, roundWins: 0, kills: 0, deaths: 0, headshots: 0, kostRounds: 0 };
    ms.matches++;
    if (result === 'W') ms.wins++;
    else if (result === 'L') ms.losses++;
    ms.rounds += mSplit.rounds;
    ms.roundWins += mSplit.roundWins;
    ms.kills += mSplit.kills;
    ms.deaths += mSplit.deaths;
    ms.headshots += mSplit.headshots;
    ms.kostRounds += mSplit.kostRounds;
    maps.set(mapName, ms);

    const mf = finalizeSplit(mSplit);
    matchHistory.push({
      matchKey: m.key,
      map: mapName,
      season: m.season,
      dateLabel: m.dateLabel || m.datetime || m.key,
      timestamp: m.timestamp || 0,
      result,
      scoreStr: `${myScore} – ${oppScore}`,
      playerLabel: pl,
      topOps: Array.from(mOps.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([o]) => o),
      ...mf,
    });
  }

  const totalMatches = matchHistory.length;
  return {
    query,
    displayName: resolvedName,
    primaryLabel,
    found: totalMatches > 0,
    matchesCount: totalMatches,
    matchesWon,
    matchesLost,
    matchesDrawn,
    matchWinPct: totalMatches ? (matchesWon / totalMatches) * 100 : 0,
    avgKillDist: killDistCount ? killDistSum / killDistCount : null,
    overall: finalizeSplit(overall),
    attack: finalizeSplit(atkSplit),
    defense: finalizeSplit(defSplit),
    weapons: Array.from(weapons.values())
      .map((w) => ({
        ...w,
        hsPct: w.kills ? (w.headshots / w.kills) * 100 : 0,
        avgDist: w.distCount ? w.distSum / w.distCount : null,
        adsPct: w.kills ? (w.adsKills / w.kills) * 100 : 0,
      }))
      .sort((a, b) => b.kills - a.kills || b.hsPct - a.hsPct),
    operators: Array.from(operators.values())
      .map((o) => ({
        ...o,
        winPct: o.picks ? (o.wins / o.picks) * 100 : 0,
        kd: o.deaths ? o.kills / o.deaths : o.kills,
        hsPct: o.kills ? (o.headshots / o.kills) * 100 : 0,
      }))
      .sort((a, b) => b.picks - a.picks || b.winPct - a.winPct),
    maps: Array.from(maps.values())
      .map((mp) => ({
        ...mp,
        winPct: mp.matches ? (mp.wins / mp.matches) * 100 : 0,
        roundWinPct: mp.rounds ? (mp.roundWins / mp.rounds) * 100 : 0,
        kd: mp.deaths ? mp.kills / mp.deaths : mp.kills,
        hsPct: mp.kills ? (mp.headshots / mp.kills) * 100 : 0,
        kostPct: mp.rounds ? (mp.kostRounds / mp.rounds) * 100 : 0,
      }))
      .sort((a, b) => b.matches - a.matches || b.winPct - a.winPct),
    rangeBrackets,
    posture,
    matchHistory,
  };
}
