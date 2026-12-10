// profiles.js — Multi-alias Player Profile analytics engine (e.g., Flary.RJCT, UncleRemix + TotallyNotRemix)
// Computes per-season breakdowns, ATK/DEF splits, signature weapons/operators, maps, trends, and Ranked 2.0 RP.

import { getPhaseBounds, getPositionAt, getPostureAt, getHealthAt, dist3D, resolveRoundKills } from './analytics.js?v=12';
import { allProfileHandles, getMatchRpDelta, getSeasonStartRp, rpToRank, seasonSortKey } from './storage.js?v=12';

// Resolve which canonical player label in a match belongs to a profile object ({ name, aliases }) or string query.
export function resolvePlayerInMatch(match, profileOrQuery) {
  if (!profileOrQuery || !match) return null;
  const handles = allProfileHandles(profileOrQuery).map((h) => h.trim()).filter(Boolean);
  if (!handles.length) return null;

  // 1. Exact case-insensitive identity name match across main name + all aliases
  for (const h of handles) {
    const q = h.toLowerCase();
    for (const [label, name] of match.identities.entries()) {
      if (name && name.toLowerCase() === q) {
        return { label, name, matchedHandle: name };
      }
    }
  }

  // 2. Exact account_id match
  for (const h of handles) {
    const q = h.toLowerCase();
    for (const r of match.rounds) {
      for (const ip of r.identity?.players || []) {
        if (ip.account_id && ip.account_id.toLowerCase() === q) {
          return { label: ip.player, name: ip.name || ip.player, matchedHandle: ip.name || ip.player };
        }
      }
    }
  }

  // 3. Exact P# label match
  for (const h of handles) {
    if (/^p\d+$/i.test(h)) {
      const up = h.toUpperCase();
      if (match.rounds.some((r) => r.playerMap.has(up))) {
        const nm = match.identities.get(up) || up;
        return { label: up, name: nm, matchedHandle: nm };
      }
    }
  }

  // 4. Case-insensitive unambiguous substring match
  for (const h of handles) {
    const q = h.toLowerCase();
    const partial = [];
    for (const [label, name] of match.identities.entries()) {
      if (name && name.toLowerCase().includes(q)) partial.push({ label, name, matchedHandle: name });
    }
    if (partial.length === 1) return partial[0];
  }

  return null;
}

// Return Set of all canonical P# labels associated with a tracked profile across a dataset (handles alt accounts!)
export function resolveProfileLabelsInDataset(dataset, profileOrQuery) {
  const labels = new Set();
  for (const m of dataset?.matches || []) {
    const res = resolvePlayerInMatch(m, profileOrQuery);
    if (res?.label) labels.add(res.label);
  }
  return labels;
}

export function getAllKnownPlayers(dataset) {
  const byKey = new Map();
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
    rounds: 0, roundWins: 0, kills: 0, deaths: 0, headshots: 0,
    kostRounds: 0, survivedRounds: 0, openingKills: 0, openingDeaths: 0,
    trades: 0, tradedDeaths: 0, clutchesWon: 0, clutchesAttempted: 0,
    plants: 0, disables: 0, adsKills: 0, hipKills: 0, reloads: 0,
    pings: 0, camWatchSec: 0, surviveHpSum: 0, surviveHpCount: 0,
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

export function computePlayerProfile(dataset, profileOrQuery, { seasonFilter = 'all', rpStore = null } = {}) {
  const profileObj = typeof profileOrQuery === 'string'
    ? { name: profileOrQuery, aliases: [] }
    : (profileOrQuery || { name: '', aliases: [] });
  const profileKeyName = profileObj.name;
  const aliases = profileObj.aliases || [];

  const overall = emptySplit();
  const atkSplit = emptySplit();
  const defSplit = emptySplit();
  const weapons = new Map();
  const operators = new Map();
  const maps = new Map();
  const seasonsMap = new Map();
  const matchedLabels = new Set();
  const handlesSeen = new Set();
  const rangeBrackets = [
    { label: '0–5m', min: 0, max: 5, kills: 0, headshots: 0 },
    { label: '5–10m', min: 5, max: 10, kills: 0, headshots: 0 },
    { label: '10–15m', min: 10, max: 15, kills: 0, headshots: 0 },
    { label: '15–25m', min: 15, max: 25, kills: 0, headshots: 0 },
    { label: '25m+', min: 25, max: 9999, kills: 0, headshots: 0 },
  ];
  const posture = { leanLeft: 0, leanCenter: 0, leanRight: 0, stand: 0, crouch: 0, prone: 0 };
  const matchHistory = [];

  let displayName = profileObj.name;
  let primaryLabel = '';
  let matchesWon = 0;
  let matchesLost = 0;
  let matchesDrawn = 0;
  let killDistSum = 0;
  let killDistCount = 0;

  const sortedMatches = [...(dataset?.matches || [])]
    .filter((m) => seasonFilter === 'all' || (m.season || 'Unknown') === seasonFilter)
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0) || a.key.localeCompare(b.key));

  for (const m of sortedMatches) {
    const resolved = resolvePlayerInMatch(m, profileObj);
    if (!resolved) continue;
    const pl = resolved.label;
    matchedLabels.add(pl);
    if (resolved.matchedHandle) handlesSeen.add(resolved.matchedHandle);
    if (!primaryLabel) primaryLabel = pl;

    const mSplit = emptySplit();
    const mOps = new Map();
    let playerTeam = null;

    for (const r of m.rounds) {
      const pObj = r.playerMap.get(pl);
      if (!pObj) continue;
      if (playerTeam === null && (pObj.team === 0 || pObj.team === 1)) playerTeam = pObj.team;

      const sideBucket = pObj.side === 'attack' ? atkSplit : defSplit;
      const wonRound = r.info.winner_team !== null && r.info.winner_team === pObj.team;

      // Fast path for missing disconnected rounds backfilled from official stats.cc match details
      if (r.isStatsCcFill && r.ccRoundStats) {
        const st = r.ccRoundStats.get(pl);
        if (!st || st.abandoned) continue;
        for (const b of [overall, sideBucket, mSplit]) {
          b.rounds++;
          if (wonRound) b.roundWins++;
          b.kills += st.kills;
          b.deaths += st.deaths;
          b.headshots += st.headshots;
          b.openingKills += st.openingKills;
          b.openingDeaths += st.openingDeaths;
          b.trades += st.trades;
          if (st.survived) b.survivedRounds++;
          if (st.clutch > 0) {
            b.clutchesAttempted++;
            if (wonRound) b.clutchesWon++;
          }
          if (st.kills > 0 || st.survived || st.trades > 0) b.kostRounds++;
        }
        if (pObj.operator && pObj.operator !== 'Disconnected' && pObj.operator !== 'Unknown') {
          mOps.set(pObj.operator, (mOps.get(pObj.operator) || 0) + 1);
          const opKey = `${pObj.operator}|${pObj.side}`;
          const opStat = operators.get(opKey) || { operator: pObj.operator, side: pObj.side, picks: 0, wins: 0, kills: 0, deaths: 0, headshots: 0 };
          opStat.picks++;
          if (wonRound) opStat.wins++;
          opStat.kills += st.kills;
          opStat.deaths += st.deaths;
          opStat.headshots += st.headshots;
          operators.set(opKey, opStat);
        }
        continue;
      }

      const { endStart } = getPhaseBounds(r);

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

      const resolvedKills = resolveRoundKills(r);
      const roundKills = resolvedKills.kills;
      const roundExtraDeaths = [...resolvedKills.teamKills, ...resolvedKills.unattributedDeaths];
      const roundDeaths = r.events.filter((e) => e.type === 'death' && e.player);
      const roundDef = r.events.filter((e) => e.type === 'defuser');
      const deathAt = new Map();
      for (const d of roundDeaths) deathAt.set(d.player, d.t);
      for (const k of roundKills) if (!deathAt.has(k.target)) deathAt.set(k.target, k.t);
      for (const tk of resolvedKills.teamKills) if (!deathAt.has(tk.target)) deathAt.set(tk.target, tk.t);

      const planted = roundDef.find((e) => e.target === 'planted');
      const disabled = roundDef.find((e) => e.target === 'disabled');

      let kFlag = false, oFlag = false, sFlag = false, tFlag = false;
      if (planted?.player === pl) { oFlag = true; for (const b of [overall, sideBucket, mSplit]) b.plants++; }
      if (disabled?.player === pl) { oFlag = true; for (const b of [overall, sideBucket, mSplit]) b.disables++; }

      const alive = {
        0: new Set(r.players.filter((p) => p.team === 0).map((p) => p.player)),
        1: new Set(r.players.filter((p) => p.team === 1).map((p) => p.player)),
      };
      let clutchAtt = false;
      for (const [v] of Array.from(deathAt.entries()).sort((a, b) => a[1] - b[1])) {
        const vo = r.playerMap.get(v);
        if (!vo || (vo.team !== 0 && vo.team !== 1)) continue;
        alive[vo.team].delete(v);
        if (alive[pObj.team]?.size === 1 && alive[pObj.team].has(pl) && alive[1 - pObj.team]?.size >= 2) clutchAtt = true;
      }
      if (clutchAtt) {
        for (const b of [overall, sideBucket, mSplit]) {
          b.clutchesAttempted++;
          if (wonRound) b.clutchesWon++;
        }
      }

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

          let traded = false;
          for (let j = i - 1; j >= 0 && k.t - roundKills[j].t <= 5.0; j--) {
            const pr = roundKills[j];
            const pvo = r.playerMap.get(pr.target);
            if (pr.player === k.target && pvo && pvo.team === pObj.team && pr.target !== pl) { traded = true; break; }
          }
          for (const b of [overall, sideBucket, mSplit]) {
            b.kills++;
            if (k.headshot) b.headshots++;
            if (i === 0) b.openingKills++;
            if (traded) b.trades++;
            if (kPost?.ads) b.adsKills++; else b.hipKills++;
          }
          if (kPost) {
            if (kPost.lean < 0) posture.leanLeft++; else if (kPost.lean > 0) posture.leanRight++; else posture.leanCenter++;
            if (kPost.stance === 'crouch') posture.crouch++; else if (kPost.stance === 'prone') posture.prone++; else posture.stand++;
          }
          const wn = k.weapon || pObj.primary_weapon || 'Unknown';
          const ws = weapons.get(wn) || { weapon: wn, kills: 0, headshots: 0, distSum: 0, distCount: 0, adsKills: 0, openingKills: 0 };
          ws.kills++; if (k.headshot) ws.headshots++; if (i === 0) ws.openingKills++; if (kPost?.ads) ws.adsKills++;
          if (dist !== null) {
            ws.distSum += dist; ws.distCount++; killDistSum += dist; killDistCount++;
            for (const br of rangeBrackets) if (dist >= br.min && dist < br.max) { br.kills++; if (k.headshot) br.headshots++; break; }
          }
          weapons.set(wn, ws);
        }

        if (k.target === pl) {
          opStat.deaths++;
          let wasTraded = false;
          for (let j = i + 1; j < roundKills.length && roundKills[j].t - k.t <= 5.0; j++) {
            const nxt = roundKills[j];
            const nko = r.playerMap.get(nxt.player);
            if (nxt.target === k.player && nko && nko.team === pObj.team) { wasTraded = true; break; }
          }
          if (wasTraded) tFlag = true;
          for (const b of [overall, sideBucket, mSplit]) {
            b.deaths++;
            if (i === 0) b.openingDeaths++;
            if (wasTraded) b.tradedDeaths++;
          }
        }
      }

      for (const extraDeath of roundExtraDeaths) {
        if (extraDeath.target === pl) {
          opStat.deaths++;
          for (const b of [overall, sideBucket, mSplit]) b.deaths++;
        }
      }

      if (!deathAt.has(pl)) {
        sFlag = true;
        const hpEnd = getHealthAt(r, pl, endStart);
        for (const b of [overall, sideBucket, mSplit]) {
          b.survivedRounds++;
          if (hpEnd && hpEnd.health !== null) { b.surviveHpSum += hpEnd.health; b.surviveHpCount++; }
        }
      }
      if (kFlag || oFlag || sFlag || tFlag) {
        for (const b of [overall, sideBucket, mSplit]) b.kostRounds++;
      }
      for (const rl of r.reloads) if (rl.player === pl) for (const b of [overall, sideBucket, mSplit]) b.reloads++;
      for (const pg of r.pings) if (pg.player === pl) for (const b of [overall, sideBucket, mSplit]) b.pings++;

      const wArr = r.watching.filter((w) => w.player === pl);
      const dT = deathAt.get(pl) ?? endStart;
      for (let i = 0; i < wArr.length; i++) {
        if (!wArr[i].object) continue;
        const dur = Math.max(0, Math.min(i + 1 < wArr.length ? wArr[i + 1].t : dT, dT) - wArr[i].t);
        if (dur > 0 && dur <= 180) for (const b of [overall, sideBucket, mSplit]) b.camWatchSec += dur;
      }
    }

    if (mSplit.rounds === 0) continue;

    const fs = m.finalScore || { team0: 0, team1: 0 };
    const myScore = playerTeam === 1 ? fs.team1 : fs.team0;
    const oppScore = playerTeam === 1 ? fs.team0 : fs.team1;
    let result = 'D';
    if (myScore > oppScore) { result = 'W'; matchesWon++; }
    else if (myScore < oppScore) { result = 'L'; matchesLost++; }
    else matchesDrawn++;

    const mapName = m.map || 'UnknownMap';
    const ms = maps.get(mapName) || { map: mapName, matches: 0, wins: 0, losses: 0, rounds: 0, roundWins: 0, kills: 0, deaths: 0, headshots: 0, kostRounds: 0 };
    ms.matches++; if (result === 'W') ms.wins++; else if (result === 'L') ms.losses++;
    ms.rounds += mSplit.rounds; ms.roundWins += mSplit.roundWins; ms.kills += mSplit.kills; ms.deaths += mSplit.deaths; ms.headshots += mSplit.headshots; ms.kostRounds += mSplit.kostRounds;
    maps.set(mapName, ms);

    const seasonKey = m.season || 'Unknown';
    const rpDelta = getMatchRpDelta(rpStore, profileKeyName, m.key);
    const ss = seasonsMap.get(seasonKey) || {
      season: seasonKey, matches: 0, wins: 0, losses: 0, draws: 0,
      rounds: 0, roundWins: 0, kills: 0, deaths: 0, headshots: 0, kostRounds: 0,
      netRp: 0, rpEntries: 0,
    };
    ss.matches++;
    if (result === 'W') ss.wins++; else if (result === 'L') ss.losses++; else ss.draws++;
    ss.rounds += mSplit.rounds; ss.roundWins += mSplit.roundWins;
    ss.kills += mSplit.kills; ss.deaths += mSplit.deaths; ss.headshots += mSplit.headshots; ss.kostRounds += mSplit.kostRounds;
    if (rpDelta !== null) { ss.netRp += rpDelta; ss.rpEntries++; }
    seasonsMap.set(seasonKey, ss);

    const mf = finalizeSplit(mSplit);
    matchHistory.push({
      matchKey: m.key,
      map: mapName,
      season: seasonKey,
      matchType: m.matchType || 'Ranked',
      dateLabel: m.dateLabel || m.datetime || m.key,
      timestamp: m.timestamp || 0,
      result,
      scoreStr: `${myScore} – ${oppScore}`,
      playerLabel: pl,
      playedAs: resolved.matchedHandle || displayName,
      rpDelta,
      topOps: Array.from(mOps.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([o]) => o),
      ...mf,
    });
  }

  // Finalize per-season RP & Rank calculations (and compute cumulative RP per match within each season)
  const seasonCurRp = new Map();
  const seasonPeakRp = new Map();
  for (const s of seasonsMap.keys()) {
    const startRp = getSeasonStartRp(rpStore, profileKeyName, s);
    if (startRp !== null) {
      seasonCurRp.set(s, startRp);
      seasonPeakRp.set(s, startRp);
    }
  }
  for (const mh of matchHistory) {
    if (seasonCurRp.has(mh.season) && mh.rpDelta !== null) {
      const next = Math.max(0, seasonCurRp.get(mh.season) + mh.rpDelta);
      seasonCurRp.set(mh.season, next);
      if (next > (seasonPeakRp.get(mh.season) ?? 0)) seasonPeakRp.set(mh.season, next);
      mh.rpAfter = next;
      mh.rankAfter = rpToRank(next);
    } else {
      mh.rpAfter = null;
      mh.rankAfter = null;
    }
  }

  const seasons = Array.from(seasonsMap.values())
    .map((ss) => {
      const startRp = getSeasonStartRp(rpStore, profileKeyName, ss.season);
      const curRp = seasonCurRp.has(ss.season) ? seasonCurRp.get(ss.season) : null;
      const peakRp = seasonPeakRp.has(ss.season) ? seasonPeakRp.get(ss.season) : null;
      return {
        ...ss,
        winPct: ss.matches ? (ss.wins / ss.matches) * 100 : 0,
        kd: ss.deaths ? ss.kills / ss.deaths : ss.kills,
        hsPct: ss.kills ? (ss.headshots / ss.kills) * 100 : 0,
        kostPct: ss.rounds ? (ss.kostRounds / ss.rounds) * 100 : 0,
        startRp,
        currentRp: curRp,
        peakRp,
        currentRank: rpToRank(curRp),
        peakRank: rpToRank(peakRp),
      };
    })
    .sort((a, b) => seasonSortKey(b.season) - seasonSortKey(a.season));

  const latestSeason = seasons[0] || null;
  const totalNetRp = seasons.reduce((s, x) => s + x.netRp, 0);
  const totalRpEntries = seasons.reduce((s, x) => s + x.rpEntries, 0);

  const totalMatches = matchHistory.length;
  return {
    profile: profileObj,
    query: profileKeyName,
    displayName,
    aliases,
    handlesSeen: Array.from(handlesSeen),
    primaryLabel,
    matchedLabels: Array.from(matchedLabels),
    found: totalMatches > 0,
    matchesCount: totalMatches,
    matchesWon,
    matchesLost,
    matchesDrawn,
    matchWinPct: totalMatches ? (matchesWon / totalMatches) * 100 : 0,
    avgKillDist: killDistCount ? killDistSum / killDistCount : null,
    totalNetRp,
    totalRpEntries,
    latestRank: latestSeason?.currentRank || null,
    latestSeason: latestSeason?.season || null,
    seasons,
    overall: finalizeSplit(overall),
    attack: finalizeSplit(atkSplit),
    defense: finalizeSplit(defSplit),
    weapons: Array.from(weapons.values())
      .map((w) => ({ ...w, hsPct: w.kills ? (w.headshots / w.kills) * 100 : 0, avgDist: w.distCount ? w.distSum / w.distCount : null, adsPct: w.kills ? (w.adsKills / w.kills) * 100 : 0 }))
      .sort((a, b) => b.kills - a.kills || b.hsPct - a.hsPct),
    operators: Array.from(operators.values())
      .map((o) => ({ ...o, winPct: o.picks ? (o.wins / o.picks) * 100 : 0, kd: o.deaths ? o.kills / o.deaths : o.kills, hsPct: o.kills ? (o.headshots / o.kills) * 100 : 0 }))
      .sort((a, b) => b.picks - a.picks || b.winPct - a.winPct),
    maps: Array.from(maps.values())
      .map((mp) => ({ ...mp, winPct: mp.matches ? (mp.wins / mp.matches) * 100 : 0, roundWinPct: mp.rounds ? (mp.roundWins / mp.rounds) * 100 : 0, kd: mp.deaths ? mp.kills / mp.deaths : mp.kills, hsPct: mp.kills ? (mp.headshots / mp.kills) * 100 : 0, kostPct: mp.rounds ? (mp.kostRounds / mp.rounds) * 100 : 0 }))
      .sort((a, b) => b.matches - a.matches || b.winPct - a.winPct),
    rangeBrackets,
    posture,
    matchHistory,
  };
}
