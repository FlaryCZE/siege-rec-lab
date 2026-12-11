// profiles.js — Multi-alias Player Profile analytics engine (e.g., Flary.RJCT, UncleRemix + TotallyNotRemix)
// Computes per-season breakdowns, ATK/DEF splits, signature weapons/operators, maps, trends, and Ranked 2.0 RP.

import {
  getPhaseBounds,
  getPositionAt,
  getPostureAt,
  getHealthAt,
  dist3D,
  resolveRoundKills,
  computeAnalytics,
  computeSiegeRating,
  computeStatsCcPlayerRating,
  computeMatchAwards,
  getRatingTier,
} from './analytics.js?v=25';
import { allProfileHandles, getMatchRpDelta, getSeasonStartRp, rpToRank, seasonSortKey } from './storage.js?v=25';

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
    untradedOpeningKills: 0, untradedOpeningDeaths: 0,
    trades: 0, tradedDeaths: 0, killsTraded: 0,
    clutchesWon: 0, clutchesAttempted: 0,
    plants: 0, disables: 0, teamKills: 0,
    k2: 0, k3: 0, k4: 0, k5: 0,
    adsKills: 0, hipKills: 0, reloads: 0,
    pings: 0, camWatchSec: 0, surviveHpSum: 0, surviveHpCount: 0,
  };
}

function finalizeSplit(s) {
  const ratingDetail = computeSiegeRating(s, { mode: 'full' });
  return {
    ...s,
    rating: ratingDetail.rating ?? 0,
    ratingDetail,
    multikillsTotal: (s.k2 || 0) + (s.k3 || 0) + (s.k4 || 0) + (s.k5 || 0),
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
  let mvpCount = 0;
  let svpCount = 0;
  let killDistSum = 0;
  let killDistCount = 0;

  const ensureOpStat = (opName, side) => {
    const opKey = `${opName}|${side}`;
    let opStat = operators.get(opKey);
    if (!opStat) {
      opStat = {
        ...emptySplit(),
        operator: opName,
        side,
        picks: 0,
        wins: 0,
      };
      operators.set(opKey, opStat);
    }
    return opStat;
  };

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
        const validOp = pObj.operator && pObj.operator !== 'Disconnected' && pObj.operator !== 'Unknown';
        const opStat = validOp ? ensureOpStat(pObj.operator, pObj.side) : null;
        if (opStat) {
          mOps.set(pObj.operator, (mOps.get(pObj.operator) || 0) + 1);
          opStat.picks++;
          if (wonRound) opStat.wins++;
        }
        const ccBuckets = opStat ? [overall, sideBucket, mSplit, opStat] : [overall, sideBucket, mSplit];
        for (const b of ccBuckets) {
          b.rounds++;
          if (wonRound) b.roundWins++;
          b.kills += st.kills;
          b.deaths += st.deaths;
          b.headshots += st.headshots;
          b.openingKills += st.openingKills;
          b.openingDeaths += st.openingDeaths;
          b.untradedOpeningKills += st.openingKills;
          b.untradedOpeningDeaths += st.openingDeaths;
          b.trades += st.trades;
          if (st.kills === 2) b.k2++;
          else if (st.kills === 3) b.k3++;
          else if (st.kills === 4) b.k4++;
          else if (st.kills >= 5) b.k5++;
          if (st.survived) b.survivedRounds++;
          if (st.clutch > 0) {
            b.clutchesAttempted++;
            if (wonRound) b.clutchesWon++;
          }
          if (st.kills > 0 || st.survived || st.trades > 0) b.kostRounds++;
        }
        continue;
      }

      const { endStart } = getPhaseBounds(r);

      const validOp = pObj.operator && pObj.operator !== 'Disconnected' && pObj.operator !== 'Unknown';
      const opStat = validOp ? ensureOpStat(pObj.operator, pObj.side) : null;
      if (opStat) {
        mOps.set(pObj.operator, (mOps.get(pObj.operator) || 0) + 1);
        opStat.picks++;
        if (wonRound) opStat.wins++;
      }
      const roundBuckets = opStat ? [overall, sideBucket, mSplit, opStat] : [overall, sideBucket, mSplit];

      for (const b of roundBuckets) {
        b.rounds++;
        if (wonRound) b.roundWins++;
      }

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
      if (planted?.player === pl) { oFlag = true; for (const b of roundBuckets) b.plants++; }
      if (disabled?.player === pl) { oFlag = true; for (const b of roundBuckets) b.disables++; }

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
        for (const b of roundBuckets) {
          b.clutchesAttempted++;
          if (wonRound) b.clutchesWon++;
        }
      }

      let myRoundKills = 0;
      for (let i = 0; i < roundKills.length; i++) {
        const k = roundKills[i];
        if (k.player === pl) {
          kFlag = true;
          myRoundKills++;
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
          let wasKillTraded = false;
          const victimObj = r.playerMap.get(k.target);
          if (victimObj) {
            for (let j = i + 1; j < roundKills.length && roundKills[j].t - k.t <= 5.0; j++) {
              const nxt = roundKills[j];
              const nko = r.playerMap.get(nxt.player);
              if (nxt.target === pl && nko && nko.team === victimObj.team && nxt.player !== k.target) {
                wasKillTraded = true;
                break;
              }
            }
          }
          for (const b of roundBuckets) {
            b.kills++;
            if (k.headshot) b.headshots++;
            if (i === 0) {
              b.openingKills++;
              if (!wasKillTraded) b.untradedOpeningKills++;
            }
            if (traded) b.trades++;
            if (wasKillTraded) b.killsTraded++;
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
          let wasTraded = false;
          for (let j = i + 1; j < roundKills.length && roundKills[j].t - k.t <= 5.0; j++) {
            const nxt = roundKills[j];
            const nko = r.playerMap.get(nxt.player);
            if (nxt.target === k.player && nko && nko.team === pObj.team) { wasTraded = true; break; }
          }
          if (wasTraded) tFlag = true;
          for (const b of roundBuckets) {
            b.deaths++;
            if (i === 0) {
              b.openingDeaths++;
              if (!wasTraded) b.untradedOpeningDeaths++;
            }
            if (wasTraded) b.tradedDeaths++;
          }
        }
      }

      if (myRoundKills >= 2) {
        for (const b of roundBuckets) {
          if (myRoundKills === 2) b.k2++;
          else if (myRoundKills === 3) b.k3++;
          else if (myRoundKills === 4) b.k4++;
          else if (myRoundKills >= 5) b.k5++;
        }
      }

      for (const tk of resolvedKills.teamKills) {
        if (tk.player === pl && tk.target !== pl) {
          for (const b of roundBuckets) b.teamKills++;
        }
      }
      for (const extraDeath of roundExtraDeaths) {
        if (extraDeath.target === pl) {
          for (const b of roundBuckets) b.deaths++;
        }
      }

      if (!deathAt.has(pl)) {
        sFlag = true;
        const hpEnd = getHealthAt(r, pl, endStart);
        for (const b of roundBuckets) {
          b.survivedRounds++;
          if (hpEnd && hpEnd.health !== null) { b.surviveHpSum += hpEnd.health; b.surviveHpCount++; }
        }
      }
      if (kFlag || oFlag || sFlag || tFlag) {
        for (const b of roundBuckets) b.kostRounds++;
      }
      for (const rl of r.reloads) if (rl.player === pl) for (const b of roundBuckets) b.reloads++;
      for (const pg of r.pings) if (pg.player === pl) for (const b of roundBuckets) b.pings++;

      const wArr = r.watching.filter((w) => w.player === pl);
      const dT = deathAt.get(pl) ?? endStart;
      for (let i = 0; i < wArr.length; i++) {
        if (!wArr[i].object) continue;
        const dur = Math.max(0, Math.min(i + 1 < wArr.length ? wArr[i + 1].t : dT, dT) - wArr[i].t);
        if (dur > 0 && dur <= 180) for (const b of roundBuckets) b.camWatchSec += dur;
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

    // Determine Match MVP / SVP award across all lobby players in this match
    let award = null;
    if (m.rounds.length > 0 && fs.team0 !== fs.team1) {
      const mAn = computeAnalytics(m.rounds);
      const awards = computeMatchAwards(mAn.scoreboard, fs);
      award = awards.byPlayer.get(pl) || null;
      if (award === 'MVP') mvpCount++;
      else if (award === 'SVP') svpCount++;
    }

    const addRatingCounters = (dst, src) => {
      dst.rounds += src.rounds;
      dst.roundWins += src.roundWins;
      dst.kills += src.kills;
      dst.deaths += src.deaths;
      dst.headshots += src.headshots;
      dst.kostRounds += src.kostRounds;
      dst.survivedRounds += src.survivedRounds;
      dst.openingKills += src.openingKills;
      dst.openingDeaths += src.openingDeaths;
      dst.untradedOpeningKills += src.untradedOpeningKills;
      dst.untradedOpeningDeaths += src.untradedOpeningDeaths;
      dst.trades += src.trades;
      dst.tradedDeaths += src.tradedDeaths;
      dst.killsTraded += src.killsTraded;
      dst.clutchesWon += src.clutchesWon;
      dst.plants += src.plants;
      dst.disables += src.disables;
      dst.teamKills += src.teamKills;
      dst.k2 += src.k2;
      dst.k3 += src.k3;
      dst.k4 += src.k4;
      dst.k5 += src.k5;
    };

    const mapName = m.map || 'UnknownMap';
    const ms = maps.get(mapName) || {
      map: mapName, matches: 0, wins: 0, losses: 0,
      rounds: 0, roundWins: 0, kills: 0, deaths: 0, headshots: 0, kostRounds: 0,
      survivedRounds: 0, openingKills: 0, openingDeaths: 0, untradedOpeningKills: 0, untradedOpeningDeaths: 0,
      trades: 0, tradedDeaths: 0, killsTraded: 0, clutchesWon: 0, plants: 0, disables: 0, teamKills: 0,
      k2: 0, k3: 0, k4: 0, k5: 0,
    };
    ms.matches++; if (result === 'W') ms.wins++; else if (result === 'L') ms.losses++;
    addRatingCounters(ms, mSplit);
    maps.set(mapName, ms);

    const seasonKey = m.season || 'Unknown';
    const rpDelta = getMatchRpDelta(rpStore, profileKeyName, m.key);
    const ss = seasonsMap.get(seasonKey) || {
      season: seasonKey, matches: 0, wins: 0, losses: 0, draws: 0,
      rounds: 0, roundWins: 0, kills: 0, deaths: 0, headshots: 0, kostRounds: 0,
      survivedRounds: 0, openingKills: 0, openingDeaths: 0, untradedOpeningKills: 0, untradedOpeningDeaths: 0,
      trades: 0, tradedDeaths: 0, killsTraded: 0, clutchesWon: 0, plants: 0, disables: 0, teamKills: 0,
      k2: 0, k3: 0, k4: 0, k5: 0,
      netRp: 0, rpEntries: 0,
    };
    ss.matches++;
    if (result === 'W') ss.wins++; else if (result === 'L') ss.losses++; else ss.draws++;
    addRatingCounters(ss, mSplit);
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
      award,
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
      const ratingDetail = computeSiegeRating(ss, { mode: 'full' });
      return {
        ...ss,
        rating: ratingDetail.rating ?? 0,
        ratingDetail,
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
  const finalOverall = finalizeSplit(overall);
  const finalAttack = finalizeSplit(atkSplit);
  const finalDefense = finalizeSplit(defSplit);

  const profileOut = {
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
    mvpCount,
    svpCount,
    matchWinPct: totalMatches ? (matchesWon / totalMatches) * 100 : 0,
    avgKillDist: killDistCount ? killDistSum / killDistCount : null,
    totalNetRp,
    totalRpEntries,
    latestRank: latestSeason?.currentRank || null,
    latestSeason: latestSeason?.season || null,
    seasons,
    overall: finalOverall,
    attack: finalAttack,
    defense: finalDefense,
    weapons: Array.from(weapons.values())
      .map((w) => ({ ...w, hsPct: w.kills ? (w.headshots / w.kills) * 100 : 0, avgDist: w.distCount ? w.distSum / w.distCount : null, adsPct: w.kills ? (w.adsKills / w.kills) * 100 : 0 }))
      .sort((a, b) => b.kills - a.kills || b.hsPct - a.hsPct),
    operators: Array.from(operators.values())
      .map((o) => {
        const opFinal = finalizeSplit(o);
        return {
          ...opFinal,
          operator: o.operator,
          side: o.side,
          picks: o.picks,
          wins: o.wins,
          winPct: o.picks ? (o.wins / o.picks) * 100 : 0,
        };
      })
      .sort((a, b) => b.picks - a.picks || b.rating - a.rating || b.winPct - a.winPct),
    maps: Array.from(maps.values())
      .map((mp) => {
        const ratingDetail = computeSiegeRating(mp, { mode: 'full' });
        return {
          ...mp,
          rating: ratingDetail.rating ?? 0,
          ratingDetail,
          winPct: mp.matches ? (mp.wins / mp.matches) * 100 : 0,
          roundWinPct: mp.rounds ? (mp.roundWins / mp.rounds) * 100 : 0,
          kd: mp.deaths ? mp.kills / mp.deaths : mp.kills,
          hsPct: mp.kills ? (mp.headshots / mp.kills) * 100 : 0,
          kostPct: mp.rounds ? (mp.kostRounds / mp.rounds) * 100 : 0,
        };
      })
      .sort((a, b) => b.matches - a.matches || b.winPct - a.winPct),
    rangeBrackets,
    posture,
    matchHistory,
  };
  profileOut.role = detectPlayerRole(profileOut);
  return profileOut;
}

// ---- Ranked Sessions & Win/Loss Streak Tracker (#3) ----
const SESSION_GAP_MS = 3 * 60 * 60 * 1000; // 3 hours between matches starts a new session

export function computeRankedSessions(ccGames = []) {
  const valid = (ccGames || [])
    .filter((g) => g && (g.queue === 'solo' || g.queue === 'flex' || g.rpDelta !== null))
    .map((g) => ({
      ...g,
      _ts: g.startedAt ? Date.parse(g.startedAt) : (g.endedAt ? Date.parse(g.endedAt) : 0),
    }))
    .filter((g) => Number.isFinite(g._ts) && g._ts > 0)
    .sort((a, b) => a._ts - b._ts); // chronological ascending

  if (!valid.length) {
    return {
      sessions: [],
      streak: { type: null, count: 0 },
      bestWinStreak: 0,
      bestLossStreak: 0,
    };
  }

  // Group into sessions (matches within SESSION_GAP_MS of previous match)
  const rawSessions = [];
  let cur = null;
  for (const g of valid) {
    if (!cur || g._ts - cur.lastTs > SESSION_GAP_MS) {
      cur = { startedAt: g.startedAt || g.endedAt, endedAt: g.endedAt || g.startedAt, firstTs: g._ts, lastTs: g._ts, games: [] };
      rawSessions.push(cur);
    }
    cur.games.push(g);
    cur.lastTs = g._ts;
    cur.endedAt = g.endedAt || g.startedAt || cur.endedAt;
  }

  // Compute active streak & best streaks across all ranked games
  let curType = null;
  let curCount = 0;
  let bestWinStreak = 0;
  let bestLossStreak = 0;
  let runW = 0;
  let runL = 0;
  for (const g of valid) {
    const out = String(g.outcome || '').toLowerCase();
    if (out === 'win') {
      runW++;
      runL = 0;
      if (runW > bestWinStreak) bestWinStreak = runW;
      curType = 'W';
      curCount = runW;
    } else if (out === 'loss') {
      runL++;
      runW = 0;
      if (runL > bestLossStreak) bestLossStreak = runL;
      curType = 'L';
      curCount = runL;
    }
  }

  const sessions = rawSessions.map((s, idx) => {
    let wins = 0;
    let losses = 0;
    let netRp = 0;
    let rpCount = 0;
    let kills = 0;
    let deaths = 0;
    let soloGames = 0;
    let flexGames = 0;
    for (const g of s.games) {
      const out = String(g.outcome || '').toLowerCase();
      if (out === 'win') wins++;
      else if (out === 'loss') losses++;
      if (g.rpDelta !== null && g.rpDelta !== undefined && !g.isPlacement) {
        netRp += Number(g.rpDelta);
        rpCount++;
      }
      kills += Number(g.kills || 0);
      deaths += Number(g.deaths || 0);
      if (g.queue === 'solo') soloGames++;
      else if (g.queue === 'flex') flexGames++;
    }
    const startDt = new Date(s.firstTs);
    const label = startDt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const timeLabel = startDt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    return {
      id: `sess-${idx + 1}`,
      dateLabel: `${label} · ${timeLabel}`,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      gamesCount: s.games.length,
      wins,
      losses,
      winPct: wins + losses > 0 ? (wins / (wins + losses)) * 100 : 0,
      netRp: rpCount > 0 ? netRp : null,
      kills,
      deaths,
      kd: deaths > 0 ? kills / deaths : kills,
      queueMix: soloGames && flexGames ? 'Mixed' : soloGames ? 'Solo/Duo' : 'Flex',
      games: [...s.games].reverse(),
    };
  }).reverse(); // newest session first

  return {
    sessions,
    streak: { type: curType, count: curCount },
    bestWinStreak,
    bestLossStreak,
  };
}

// ---- Squad Chemistry & Duo/Stack Analytics (#5) ----
export function computeSquadChemistry(dataset, profileObj, ccMatchDetailsMap = {}, ccGames = []) {
  const handlesLower = new Set(allProfileHandles(profileObj).map((h) => h.toLowerCase()));
  const bucketInit = (label) => ({ label, matches: 0, wins: 0, losses: 0, kills: 0, deaths: 0, netRp: 0, rpCount: 0 });
  const buckets = {
    solo: bucketInit('Solo'),
    duo: bucketInit('Duo (2-Stack)'),
    stack: bucketInit('Squad (3+ Stack)'),
  };

  const teammates = new Map(); // key -> stats
  const opponents = new Map(); // key -> stats
  const seenMatchIds = new Set();

  const ensurePeer = (map, key, username, profileId) => {
    let row = map.get(key);
    if (!row) {
      row = {
        key,
        username: username || key,
        profileId: profileId || '',
        matches: 0,
        wins: 0,
        losses: 0,
        myKills: 0,
        myDeaths: 0,
        peerKills: 0,
        peerDeaths: 0,
        samePartyMatches: 0,
      };
      map.set(key, row);
    }
    if (username && (!row.username || row.username === key)) row.username = username;
    if (profileId && !row.profileId) row.profileId = profileId;
    return row;
  };

  // 1. High-accuracy pass from cached stats.cc 10-player scoreboards (has exact partyIndex!)
  const ccGamesById = new Map();
  for (const g of ccGames || []) {
    if (g?.id) ccGamesById.set(g.id, g);
  }

  for (const [mid, detail] of Object.entries(ccMatchDetailsMap || {})) {
    if (!detail || !Array.isArray(detail.players) || !detail.players.length) continue;
    const me = detail.players.find((p) => p.username && handlesLower.has(p.username.toLowerCase()));
    if (!me) continue;
    seenMatchIds.add(mid);

    const out = String(me.outcome || '').toLowerCase();
    const isWin = out === 'win';
    const isLoss = out === 'loss';
    const ccG = ccGamesById.get(mid);
    const rpDelta = me.rpDelta !== null && me.rpDelta !== undefined && !me.isPlacement
      ? Number(me.rpDelta)
      : (ccG && ccG.rpDelta !== null && !ccG.isPlacement ? Number(ccG.rpDelta) : null);

    // Determine party size via partyIndex
    let partySize = 1;
    if (me.partyIndex) {
      partySize = detail.players.filter((p) => p.team === me.team && p.partyIndex === me.partyIndex).length;
    }
    const bKey = partySize >= 3 ? 'stack' : partySize === 2 ? 'duo' : 'solo';
    const b = buckets[bKey];
    b.matches++;
    if (isWin) b.wins++;
    else if (isLoss) b.losses++;
    b.kills += Number(me.kills || 0);
    b.deaths += Number(me.deaths || 0);
    if (rpDelta !== null) { b.netRp += rpDelta; b.rpCount++; }

    for (const p of detail.players) {
      if (p === me || p.hidden) continue;
      const pKey = (p.profileId || p.username || '').toLowerCase();
      if (!pKey || handlesLower.has(String(p.username || '').toLowerCase())) continue;
      if (p.team === me.team) {
        const row = ensurePeer(teammates, pKey, p.username, p.profileId);
        row.matches++;
        if (isWin) row.wins++;
        else if (isLoss) row.losses++;
        row.myKills += Number(me.kills || 0);
        row.myDeaths += Number(me.deaths || 0);
        row.peerKills += Number(p.kills || 0);
        row.peerDeaths += Number(p.deaths || 0);
        if (me.partyIndex && p.partyIndex === me.partyIndex) row.samePartyMatches++;
      } else {
        const row = ensurePeer(opponents, pKey, p.username, p.profileId);
        row.matches++;
        if (isWin) row.wins++;
        else if (isLoss) row.losses++;
        row.myKills += Number(me.kills || 0);
        row.myDeaths += Number(me.deaths || 0);
        row.peerKills += Number(p.kills || 0);
        row.peerDeaths += Number(p.deaths || 0);
      }
    }
  }

  // 2. Supplement with local .rec replay matches not already covered by cached stats.cc details
  const recMatches = (dataset?.matches || []).filter((m) => m && !m.isStatsCcOnly);
  // First pass: find co-occurring allies across >=2 local matches to infer likely premade stacks
  const allyFreq = new Map();
  const recEntries = [];
  for (const m of recMatches) {
    if (m.matchId && seenMatchIds.has(m.matchId)) continue;
    const resolved = resolvePlayerInMatch(m, profileObj);
    if (!resolved) continue;
    const myLabel = resolved.label;
    const firstRound = m.rounds.find((r) => !r.isStatsCcFill && r.playerMap?.has(myLabel));
    if (!firstRound) continue;
    const myTeam = firstRound.playerMap.get(myLabel)?.team;
    if (myTeam !== 0 && myTeam !== 1) continue;

    // Tally per-player K/D in this match
    const kByPl = new Map();
    const dByPl = new Map();
    const teamByPl = new Map();
    const pidByPl = new Map();
    for (const r of m.rounds) {
      if (r.isStatsCcFill) continue;
      for (const ip of r.identity?.players || []) {
        if (ip.player && ip.profile_id) pidByPl.set(ip.player, ip.profile_id);
      }
      for (const p of r.players || []) {
        if (p.team === 0 || p.team === 1) teamByPl.set(p.player, p.team);
      }
      const { kills, teamKills, unattributedDeaths } = resolveRoundKills(r);
      for (const k of kills) {
        if (k.player) kByPl.set(k.player, (kByPl.get(k.player) || 0) + 1);
        if (k.target) dByPl.set(k.target, (dByPl.get(k.target) || 0) + 1);
      }
      for (const tk of teamKills) {
        if (tk.target) dByPl.set(tk.target, (dByPl.get(tk.target) || 0) + 1);
      }
      for (const ud of unattributedDeaths) {
        if (ud.target) dByPl.set(ud.target, (dByPl.get(ud.target) || 0) + 1);
      }
    }

    const fs = m.finalScore || { team0: 0, team1: 0 };
    const myScore = myTeam === 1 ? fs.team1 : fs.team0;
    const oppScore = myTeam === 1 ? fs.team0 : fs.team1;
    const isWin = myScore > oppScore;
    const isLoss = myScore < oppScore;
    const myK = kByPl.get(myLabel) || 0;
    const myD = dByPl.get(myLabel) || 0;

    const allies = [];
    const enemies = [];
    for (const [pl, tm] of teamByPl.entries()) {
      if (pl === myLabel) continue;
      const nm = m.identities?.get(pl) || pl;
      if (handlesLower.has(nm.toLowerCase())) continue;
      const pid = pidByPl.get(pl) || '';
      const pKey = (pid || nm).toLowerCase();
      const item = { key: pKey, username: nm, profileId: pid, kills: kByPl.get(pl) || 0, deaths: dByPl.get(pl) || 0 };
      if (tm === myTeam) {
        allies.push(item);
        allyFreq.set(pKey, (allyFreq.get(pKey) || 0) + 1);
      } else {
        enemies.push(item);
      }
    }
    recEntries.push({ isWin, isLoss, myK, myD, allies, enemies });
  }

  for (const e of recEntries) {
    const recurringAllies = e.allies.filter((a) => (allyFreq.get(a.key) || 0) >= 2).length;
    const bKey = recurringAllies >= 2 ? 'stack' : recurringAllies === 1 ? 'duo' : 'solo';
    const b = buckets[bKey];
    b.matches++;
    if (e.isWin) b.wins++;
    else if (e.isLoss) b.losses++;
    b.kills += e.myK;
    b.deaths += e.myD;

    for (const a of e.allies) {
      const row = ensurePeer(teammates, a.key, a.username, a.profileId);
      row.matches++;
      if (e.isWin) row.wins++;
      else if (e.isLoss) row.losses++;
      row.myKills += e.myK;
      row.myDeaths += e.myD;
      row.peerKills += a.kills;
      row.peerDeaths += a.deaths;
      if ((allyFreq.get(a.key) || 0) >= 2) row.samePartyMatches++;
    }
    for (const en of e.enemies) {
      const row = ensurePeer(opponents, en.key, en.username, en.profileId);
      row.matches++;
      if (e.isWin) row.wins++;
      else if (e.isLoss) row.losses++;
      row.myKills += e.myK;
      row.myDeaths += e.myD;
      row.peerKills += en.kills;
      row.peerDeaths += en.deaths;
    }
  }

  const finalizeBucket = (b) => ({
    ...b,
    winPct: b.wins + b.losses > 0 ? (b.wins / (b.wins + b.losses)) * 100 : 0,
    kd: b.deaths > 0 ? b.kills / b.deaths : b.kills,
    netRp: b.rpCount > 0 ? b.netRp : null,
  });

  const finalizePeer = (r) => ({
    ...r,
    winPct: r.wins + r.losses > 0 ? (r.wins / (r.wins + r.losses)) * 100 : 0,
    myKdWith: r.myDeaths > 0 ? r.myKills / r.myDeaths : r.myKills,
    peerKd: r.peerDeaths > 0 ? r.peerKills / r.peerDeaths : r.peerKills,
  });

  return {
    totalAnalyzedMatches: buckets.solo.matches + buckets.duo.matches + buckets.stack.matches,
    splits: {
      solo: finalizeBucket(buckets.solo),
      duo: finalizeBucket(buckets.duo),
      stack: finalizeBucket(buckets.stack),
    },
    frequentTeammates: Array.from(teammates.values())
      .map(finalizePeer)
      .sort((a, b) => b.samePartyMatches - a.samePartyMatches || b.matches - a.matches || b.winPct - a.winPct)
      .slice(0, 12),
    recurringOpponents: Array.from(opponents.values())
      .map(finalizePeer)
      .filter((r) => r.matches >= 2)
      .sort((a, b) => b.matches - a.matches || a.winPct - b.winPct)
      .slice(0, 10),
  };
}

// ---- Cheater / Rollback Radar Evaluator (#4) ----
export function collectScanProfileIds(dataset, ccMatchDetailsMap = {}) {
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const ids = new Set();
  for (const detail of Object.values(ccMatchDetailsMap || {})) {
    for (const p of detail?.players || []) {
      const pid = String(p?.profileId || '').trim().toLowerCase();
      if (uuidRe.test(pid) && !p.hidden) ids.add(pid);
    }
  }
  for (const m of dataset?.matches || []) {
    for (const r of m.rounds || []) {
      for (const ip of r.identity?.players || []) {
        const pid = String(ip?.profile_id || '').trim().toLowerCase();
        if (uuidRe.test(pid)) ids.add(pid);
      }
    }
  }
  return Array.from(ids);
}

export function evaluateCheaterRadar(dataset, profileObj, ccGames = [], ccMatchDetailsMap = {}, banResultsByPid = {}) {
  const handlesLower = new Set(allProfileHandles(profileObj).map((h) => h.toLowerCase()));
  const byPid = {};
  for (const [k, v] of Object.entries(banResultsByPid || {})) {
    if (v) byPid[k.toLowerCase()] = v;
  }

  const flaggedMatches = [];
  const seenIds = new Set();
  const affectedMatchKeys = new Set(); // matchKey or statsCcMatchId -> for Match Log badge
  const uniqueBannedPids = new Set();
  const uniqueFlaggedPids = new Set();

  const inspectPlayer = (pid, username, inlineBanned = false, inlineFlagged = false) => {
    const cleanPid = String(pid || '').trim().toLowerCase();
    const rec = cleanPid ? byPid[cleanPid] : null;
    const isBanned = Boolean(rec?.isCheatingBanned || inlineBanned);
    const isFlagged = Boolean(!isBanned && (rec?.isCheatingFlagged || inlineFlagged));
    if (!isBanned && !isFlagged) return null;
    if (isBanned) uniqueBannedPids.add(cleanPid || username.toLowerCase());
    else uniqueFlaggedPids.add(cleanPid || username.toLowerCase());
    return {
      profileId: cleanPid,
      username: rec?.username || username || 'Unknown',
      isCheatingBanned: isBanned,
      isCheatingFlagged: isFlagged,
      bans: rec?.bans || [],
      externalBans: rec?.externalBans || [],
    };
  };

  const ccGamesById = new Map();
  for (const g of ccGames || []) if (g?.id) ccGamesById.set(g.id, g);

  // 1. Check cached stats.cc 10-player scoreboards
  for (const [mid, detail] of Object.entries(ccMatchDetailsMap || {})) {
    if (!detail || !Array.isArray(detail.players)) continue;
    seenIds.add(mid);
    const me = detail.players.find((p) => p.username && handlesLower.has(p.username.toLowerCase()));
    const flaggedPlayers = [];
    for (const p of detail.players) {
      if (me && p === me) continue;
      const hit = inspectPlayer(p.profileId, p.username, p.isCheatingBanned, p.isCheatingFlagged);
      if (hit) {
        hit.relation = me ? (p.team === me.team ? 'teammate' : 'opponent') : 'lobby';
        hit.kills = p.kills;
        hit.deaths = p.deaths;
        flaggedPlayers.push(hit);
      }
    }
    if (!flaggedPlayers.length) continue;

    const ccG = ccGamesById.get(mid);
    const outcome = String(me?.outcome || ccG?.outcome || '').toLowerCase();
    const rpDelta = me?.rpDelta ?? ccG?.rpDelta ?? null;
    const hasOpp = flaggedPlayers.some((x) => x.relation === 'opponent');
    const hasAlly = flaggedPlayers.some((x) => x.relation === 'teammate');
    let impact = 'neutral';
    if (outcome === 'loss' && hasOpp) impact = 'refund_expected';
    else if (outcome === 'win' && hasAlly) impact = 'rollback_risk';
    else if (outcome === 'win' && hasOpp) impact = 'beat_cheater';

    affectedMatchKeys.add(mid);
    flaggedMatches.push({
      matchId: mid,
      matchKey: null,
      map: detail.map || ccG?.map || 'Unknown',
      date: detail.startedAt || ccG?.startedAt || null,
      queue: detail.queue || ccG?.queue || 'flex',
      outcome,
      rpDelta,
      impact,
      flaggedPlayers,
    });
  }

  // 2. Check local .rec replays (via round.identity.players profile_id)
  for (const m of dataset?.matches || []) {
    if (m.isStatsCcOnly) continue;
    if (m.matchId && seenIds.has(m.matchId)) {
      if (affectedMatchKeys.has(m.matchId)) affectedMatchKeys.add(m.key);
      continue;
    }
    const resolved = resolvePlayerInMatch(m, profileObj);
    const myLabel = resolved?.label || null;
    const firstRound = myLabel ? m.rounds.find((r) => !r.isStatsCcFill && r.playerMap?.has(myLabel)) : null;
    const myTeam = firstRound ? firstRound.playerMap.get(myLabel)?.team : null;

    const seenPidsInMatch = new Set();
    const flaggedPlayers = [];
    for (const r of m.rounds || []) {
      for (const ip of r.identity?.players || []) {
        const pid = String(ip?.profile_id || '').trim().toLowerCase();
        if (!pid || seenPidsInMatch.has(pid)) continue;
        seenPidsInMatch.add(pid);
        if (myLabel && ip.player === myLabel) continue;
        const hit = inspectPlayer(pid, ip.name || m.identities?.get(ip.player) || ip.player);
        if (hit) {
          const pTeam = r.playerMap?.get(ip.player)?.team;
          hit.relation = (myTeam === 0 || myTeam === 1) && (pTeam === 0 || pTeam === 1)
            ? (pTeam === myTeam ? 'teammate' : 'opponent')
            : 'lobby';
          flaggedPlayers.push(hit);
        }
      }
    }
    if (!flaggedPlayers.length) continue;

    const fs = m.finalScore || { team0: 0, team1: 0 };
    let outcome = '';
    if (myTeam === 0 || myTeam === 1) {
      const myScore = myTeam === 1 ? fs.team1 : fs.team0;
      const oppScore = myTeam === 1 ? fs.team0 : fs.team1;
      if (myScore > oppScore) outcome = 'win';
      else if (myScore < oppScore) outcome = 'loss';
    }
    const hasOpp = flaggedPlayers.some((x) => x.relation === 'opponent');
    const hasAlly = flaggedPlayers.some((x) => x.relation === 'teammate');
    let impact = 'neutral';
    if (outcome === 'loss' && hasOpp) impact = 'refund_expected';
    else if (outcome === 'win' && hasAlly) impact = 'rollback_risk';
    else if (outcome === 'win' && hasOpp) impact = 'beat_cheater';

    affectedMatchKeys.add(m.key);
    if (m.matchId) affectedMatchKeys.add(m.matchId);
    flaggedMatches.push({
      matchId: m.matchId || null,
      matchKey: m.key,
      map: m.map || 'Unknown',
      date: m.timestamp ? new Date(m.timestamp).toISOString() : null,
      queue: 'replay',
      outcome,
      rpDelta: null,
      impact,
      flaggedPlayers,
    });
  }

  flaggedMatches.sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0));

  let rollbackRiskMatches = 0;
  let refundExpectedMatches = 0;
  let estimatedRpRisk = 0;
  let estimatedRpRefund = 0;
  for (const fm of flaggedMatches) {
    if (fm.impact === 'rollback_risk') {
      rollbackRiskMatches++;
      if (fm.rpDelta && fm.rpDelta > 0) estimatedRpRisk += fm.rpDelta;
    } else if (fm.impact === 'refund_expected') {
      refundExpectedMatches++;
      if (fm.rpDelta && fm.rpDelta < 0) estimatedRpRefund += Math.abs(fm.rpDelta);
    }
  }

  return {
    totalBannedPlayers: uniqueBannedPids.size,
    totalFlaggedPlayers: uniqueFlaggedPids.size,
    flaggedMatchCount: flaggedMatches.length,
    rollbackRiskMatches,
    refundExpectedMatches,
    estimatedRpRisk,
    estimatedRpRefund,
    affectedMatchKeys,
    flaggedMatches,
  };
}

// ---- Map Name Normalizer (unifies .rec map names & stats.cc map slugs) ----
const MAP_CANON_ALIASES = {
  clubhouse: 'Clubhouse',
  'club-house': 'Clubhouse',
  nighthavenlabs: 'Nighthaven Labs',
  'nighthaven-labs': 'Nighthaven Labs',
  emeraldplains: 'Emerald Plains',
  'emerald-plains': 'Emerald Plains',
  themepark: 'Theme Park',
  'theme-park': 'Theme Park',
  kafedostoyevsky: 'Kafe Dostoyevsky',
  'kafe-dostoyevsky': 'Kafe Dostoyevsky',
  kafe: 'Kafe Dostoyevsky',
  skyscrapers: 'Skyscraper',
  skyscraper: 'Skyscraper',
  stadiumbravo: 'Stadium Bravo',
  'stadium-bravo': 'Stadium Bravo',
  coastline: 'Coastline',
  oregon: 'Oregon',
  bank: 'Bank',
  border: 'Border',
  chalet: 'Chalet',
  consulate: 'Consulate',
  villa: 'Villa',
  kanal: 'Kanal',
  lair: 'Lair',
  outback: 'Outback',
  labs: 'Nighthaven Labs',
};

export function canonicalMapName(raw) {
  const s = String(raw || '').trim().replace(/Y\d+$/i, '');
  if (!s) return 'Unknown';
  const compact = s.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (MAP_CANON_ALIASES[compact]) return MAP_CANON_ALIASES[compact];
  const hyphen = s.toLowerCase().replace(/[\s_]+/g, '-');
  if (MAP_CANON_ALIASES[hyphen]) return MAP_CANON_ALIASES[hyphen];
  return s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

// ---- Trade & Entry Synergy Matrix (#6) ----
export function computeTradeAndComboSynergy(dataset, profileObj, { seasonFilter = 'all' } = {}) {
  const matches = (dataset?.matches || []).filter(
    (m) => m && !m.isStatsCcOnly && (seasonFilter === 'all' || (m.season || 'Unknown') === seasonFilter),
  );
  const handlesLower = new Set(allProfileHandles(profileObj).map((h) => h.toLowerCase()));

  const tradedMe = new Map(); // teammateNameLower -> { username, trades, myDeathsWith }
  const iTraded = new Map();  // teammateNameLower -> { username, trades, mateDeathsWith }
  const duoCombos = new Map(); // myOp|mateOp|side -> { myOp, mateOp, side, rounds, wins, teammates: Map }
  const fdByMap = new Map();  // rawMap -> { map, canonMap, firstDeaths, rounds }

  let totalRounds = 0;
  let totalMyDeaths = 0;
  let totalMyDeathsTraded = 0;
  let totalMyTrades = 0;
  let totalFirstDeaths = 0;
  let totalFirstKills = 0;

  const ensureTradePeer = (map, username) => {
    const k = username.toLowerCase();
    if (!map.has(k)) map.set(k, { username, trades: 0, opportunities: 0 });
    return map.get(k);
  };

  for (const m of matches) {
    const resolved = resolvePlayerInMatch(m, profileObj);
    if (!resolved) continue;
    const myLabel = resolved.label;

    for (const r of m.rounds || []) {
      if (r.isStatsCcFill) continue;
      const myPlayer = r.playerMap?.get(myLabel);
      if (!myPlayer || (myPlayer.team !== 0 && myPlayer.team !== 1)) continue;
      totalRounds++;

      const myTeam = myPlayer.team;
      const wonRound = r.info.winner_team === myTeam;
      const rawMap = r.info.map || m.map || 'Unknown';
      const fdEntry = fdByMap.get(rawMap) || { map: rawMap, canonMap: canonicalMapName(rawMap), firstDeaths: 0, rounds: 0 };
      fdEntry.rounds++;
      fdByMap.set(rawMap, fdEntry);

      const teammates = (r.players || []).filter((p) => p.team === myTeam && p.player !== myLabel);
      const nameOf = (lbl) => m.identities?.get(lbl) || lbl;

      // Duo operator combos (valid operators only)
      const myOp = myPlayer.operator && !/^(unknown|disconnected)$/i.test(myPlayer.operator) ? myPlayer.operator : '';
      if (myOp) {
        for (const mate of teammates) {
          const mateOp = mate.operator && !/^(unknown|disconnected)$/i.test(mate.operator) ? mate.operator : '';
          if (!mateOp) continue;
          const mateName = nameOf(mate.player);
          if (handlesLower.has(mateName.toLowerCase())) continue;
          const cKey = `${myOp}|${mateOp}|${myPlayer.side || ''}`;
          const rec = duoCombos.get(cKey) || {
            myOp,
            mateOp,
            side: myPlayer.side || '',
            rounds: 0,
            wins: 0,
            teammates: new Map(),
          };
          rec.rounds++;
          if (wonRound) rec.wins++;
          rec.teammates.set(mateName, (rec.teammates.get(mateName) || 0) + 1);
          duoCombos.set(cKey, rec);
        }
      }

      // Kill / Trade timeline (<= 5.0s)
      const { kills } = resolveRoundKills(r);
      if (kills.length > 0) {
        if (kills[0].player === myLabel) totalFirstKills++;
        if (kills[0].target === myLabel) {
          totalFirstDeaths++;
          fdEntry.firstDeaths++;
        }
      }

      // Track alive teammates at each death for realistic trade-rate denominators
      const deadAt = new Map();
      for (const k of kills) {
        if (k.target && !deadAt.has(k.target)) deadAt.set(k.target, k.t);
      }

      for (let i = 0; i < kills.length; i++) {
        const k = kills[i];
        // Case A: I died -> did a teammate trade my killer within 5s?
        if (k.target === myLabel && k.player) {
          totalMyDeaths++;
          const killerLbl = k.player;
          for (const mate of teammates) {
            const mateDeadT = deadAt.get(mate.player);
            if (mateDeadT !== undefined && mateDeadT < k.t) continue; // mate already dead
            const mateName = nameOf(mate.player);
            if (handlesLower.has(mateName.toLowerCase())) continue;
            ensureTradePeer(tradedMe, mateName).opportunities++;
          }
          let wasTraded = false;
          for (let j = i + 1; j < kills.length; j++) {
            const next = kills[j];
            if (next.t - k.t > 5.0) break;
            if (next.target === killerLbl && next.player && next.player !== myLabel) {
              const avengerObj = r.playerMap?.get(next.player);
              if (avengerObj && avengerObj.team === myTeam) {
                const avengerName = nameOf(next.player);
                if (!handlesLower.has(avengerName.toLowerCase())) {
                  ensureTradePeer(tradedMe, avengerName).trades++;
                }
                wasTraded = true;
                break;
              }
            }
          }
          if (wasTraded) totalMyDeathsTraded++;
        }

        // Case B: Teammate died while I was alive -> did I trade their killer within 5s?
        const victimObj = r.playerMap?.get(k.target);
        if (victimObj && victimObj.team === myTeam && k.target !== myLabel && k.player) {
          const myDeadT = deadAt.get(myLabel);
          if (myDeadT === undefined || myDeadT >= k.t) {
            const mateName = nameOf(k.target);
            if (!handlesLower.has(mateName.toLowerCase())) {
              ensureTradePeer(iTraded, mateName).opportunities++;
            }
            for (let j = i + 1; j < kills.length; j++) {
              const next = kills[j];
              if (next.t - k.t > 5.0) break;
              if (next.target === k.player && next.player === myLabel) {
                totalMyTrades++;
                if (!handlesLower.has(mateName.toLowerCase())) {
                  ensureTradePeer(iTraded, mateName).trades++;
                }
                break;
              }
            }
          }
        }
      }
    }
  }

  // Merge tradedMe & iTraded into a unified teammate Trade Matrix
  const allPeerKeys = new Set([...tradedMe.keys(), ...iTraded.keys()]);
  const tradePeers = [];
  for (const k of allPeerKeys) {
    const a = tradedMe.get(k);
    const b = iTraded.get(k);
    const username = a?.username || b?.username || k;
    const theyTradedMe = a?.trades || 0;
    const myDeathsWith = a?.opportunities || 0;
    const iTradedThem = b?.trades || 0;
    const theirDeathsWith = b?.opportunities || 0;
    if (theyTradedMe === 0 && iTradedThem === 0 && myDeathsWith + theirDeathsWith < 2) continue;
    tradePeers.push({
      username,
      theyTradedMe,
      myDeathsWith,
      theyTradeRate: myDeathsWith > 0 ? (theyTradedMe / myDeathsWith) * 100 : 0,
      iTradedThem,
      theirDeathsWith,
      iTradeRate: theirDeathsWith > 0 ? (iTradedThem / theirDeathsWith) * 100 : 0,
      totalTrades: theyTradedMe + iTradedThem,
    });
  }
  tradePeers.sort((a, b) => b.totalTrades - a.totalTrades || b.theyTradedMe - a.theyTradedMe || (b.myDeathsWith + b.theirDeathsWith) - (a.myDeathsWith + a.theirDeathsWith));

  const topCombos = Array.from(duoCombos.values())
    .filter((c) => c.rounds >= 2)
    .map((c) => {
      const topMate = Array.from(c.teammates.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      return {
        myOp: c.myOp,
        mateOp: c.mateOp,
        side: c.side,
        rounds: c.rounds,
        wins: c.wins,
        winPct: c.rounds > 0 ? (c.wins / c.rounds) * 100 : 0,
        topMate,
      };
    })
    .sort((a, b) => b.winPct - a.winPct || b.rounds - a.rounds)
    .slice(0, 8);

  const firstDeathsByMap = Array.from(fdByMap.values())
    .map((x) => ({ ...x, fdPct: x.rounds > 0 ? (x.firstDeaths / x.rounds) * 100 : 0 }))
    .filter((x) => x.firstDeaths > 0)
    .sort((a, b) => b.firstDeaths - a.firstDeaths || b.fdPct - a.fdPct);

  return {
    totalRounds,
    totalMyDeaths,
    totalMyDeathsTraded,
    myDeathTradeRate: totalMyDeaths > 0 ? (totalMyDeathsTraded / totalMyDeaths) * 100 : 0,
    totalMyTrades,
    totalFirstDeaths,
    totalFirstKills,
    tradePeers: tradePeers.slice(0, 10),
    topCombos,
    firstDeathsByMap,
    topFirstDeathMap: firstDeathsByMap[0]?.map || null,
  };
}

// ---- Stack Map Ban Assistant (#4) ----
export function computeMapBanPool(dataset, selectedProfiles, {
  liveRanks = {},
  ccToRecKey = {},
  seasonFilter = 'all',
  sharedOnly = false,
} = {}) {
  const profiles = (selectedProfiles || []).filter((p) => p && p.name);
  if (!profiles.length) {
    return { maps: [], comfortPicks: [], autoBans: [], totalMatches: 0, sharedMatchesFound: 0 };
  }

  const mapAcc = new Map();
  const ensureMap = (canonName) => {
    if (!mapAcc.has(canonName)) {
      mapAcc.set(canonName, {
        map: canonName,
        matches: 0,
        wins: 0,
        losses: 0,
        kills: 0,
        deaths: 0,
        atkRounds: 0,
        atkWins: 0,
        defRounds: 0,
        defWins: 0,
        recMatches: 0,
        ccMatches: 0,
      });
    }
    return mapAcc.get(canonName);
  };

  // Track which matches have already been counted (deduping across selected stack members & .rec vs stats.cc)
  const countedRecKeys = new Set();
  const countedCcIds = new Set();
  let sharedMatchesFound = 0;

  // 1. Scan imported .rec matches
  const recMatches = (dataset?.matches || []).filter(
    (m) => m && !m.isStatsCcOnly && (seasonFilter === 'all' || (m.season || 'Unknown') === seasonFilter),
  );
  for (const m of recMatches) {
    const present = [];
    for (const prof of profiles) {
      const res = resolvePlayerInMatch(m, prof);
      if (res) present.push({ prof, label: res.label });
    }
    if (!present.length) continue;
    if (profiles.length >= 2 && present.length >= 2) sharedMatchesFound++;
    if (sharedOnly && profiles.length >= 2 && present.length < 2) continue;

    countedRecKeys.add(m.key);
    if (m.matchId) countedCcIds.add(m.matchId);

    // Determine stack team (use first present stack member)
    const firstLbl = present[0].label;
    let stackTeam = null;
    for (const r of m.rounds || []) {
      const po = r.playerMap?.get(firstLbl);
      if (po && (po.team === 0 || po.team === 1)) { stackTeam = po.team; break; }
    }
    if (stackTeam === null) continue;

    const canon = canonicalMapName(m.map);
    const entry = ensureMap(canon);
    entry.matches++;
    entry.recMatches++;

    const fs = m.finalScore || { team0: 0, team1: 0 };
    const mySc = stackTeam === 1 ? fs.team1 : fs.team0;
    const oppSc = stackTeam === 1 ? fs.team0 : fs.team1;
    if (mySc > oppSc) entry.wins++;
    else if (mySc < oppSc) entry.losses++;

    const presentLabels = new Set(present.map((x) => x.label));
    for (const r of m.rounds || []) {
      const p0 = r.playerMap?.get(firstLbl);
      const stackSide = p0?.side || '';
      const wonRnd = r.info.winner_team === stackTeam;
      if (stackSide === 'attack') {
        entry.atkRounds++;
        if (wonRnd) entry.atkWins++;
      } else if (stackSide === 'defense') {
        entry.defRounds++;
        if (wonRnd) entry.defWins++;
      }

      if (r.isStatsCcFill && r.ccRoundStats) {
        for (const lbl of presentLabels) {
          const st = r.ccRoundStats.get(lbl);
          if (st && !st.abandoned) {
            entry.kills += st.kills || 0;
            entry.deaths += st.deaths || 0;
          }
        }
      } else {
        const { kills, teamKills, unattributedDeaths } = resolveRoundKills(r);
        for (const k of kills) {
          if (presentLabels.has(k.player)) entry.kills++;
          if (presentLabels.has(k.target)) entry.deaths++;
        }
        for (const extra of [...teamKills, ...unattributedDeaths]) {
          if (presentLabels.has(extra.target)) entry.deaths++;
        }
      }
    }
  }

  // 2. Supplement with synced stats.cc Ranked matches not already in .rec
  const ccByMatchId = new Map();
  for (const prof of profiles) {
    for (const h of allProfileHandles(prof)) {
      const lr = liveRanks?.[h.toLowerCase()];
      if (!lr || !Array.isArray(lr.recentMatches)) continue;
      for (const rm of lr.recentMatches) {
        if (!rm?.id) continue;
        const rmSeason = rm.season || lr.seasonId || 'Y11S4';
        if (seasonFilter !== 'all' && rmSeason !== seasonFilter) continue;
        if (ccToRecKey?.[rm.id] && countedRecKeys.has(ccToRecKey[rm.id])) continue;
        if (countedCcIds.has(rm.id)) continue;
        if (!ccByMatchId.has(rm.id)) ccByMatchId.set(rm.id, []);
        ccByMatchId.get(rm.id).push({ rm, prof });
      }
    }
  }

  for (const [ccId, list] of ccByMatchId.entries()) {
    const distinctProfs = new Set(list.map((x) => x.prof.name.toLowerCase())).size;
    if (profiles.length >= 2 && distinctProfs >= 2) sharedMatchesFound++;
    if (sharedOnly && profiles.length >= 2 && distinctProfs < 2) continue;
    countedCcIds.add(ccId);

    const primary = list[0].rm;
    const canon = canonicalMapName(primary.map);
    const entry = ensureMap(canon);
    entry.matches++;
    entry.ccMatches++;
    if (primary.outcome === 'win') entry.wins++;
    else if (primary.outcome === 'loss') entry.losses++;
    for (const { rm } of list) {
      entry.kills += Number(rm.kills || 0);
      entry.deaths += Number(rm.deaths || 0);
    }
  }

  // Bayesian smoothed win score: (wins + 1.5) / (decided + 3.0) so 1-0 doesn't beat 6-1
  const maps = Array.from(mapAcc.values()).map((e) => {
    const decided = e.wins + e.losses;
    const winPct = decided > 0 ? (e.wins / decided) * 100 : 50;
    const smoothed = ((e.wins + 1.5) / (decided + 3)) * 100;
    const kd = e.deaths > 0 ? e.kills / e.deaths : e.kills;
    const atkWinPct = e.atkRounds > 0 ? (e.atkWins / e.atkRounds) * 100 : null;
    const defWinPct = e.defRounds > 0 ? (e.defWins / e.defRounds) * 100 : null;
    let sideBias = '—';
    if (atkWinPct !== null && defWinPct !== null) {
      const diff = atkWinPct - defWinPct;
      if (diff >= 10) sideBias = `ATK +${Math.round(diff)}%`;
      else if (diff <= -10) sideBias = `DEF +${Math.round(-diff)}%`;
      else sideBias = 'Balanced';
    }
    const confidence = e.matches >= 5 ? 'High' : e.matches >= 2 ? 'Med' : 'Low';
    return {
      ...e,
      winPct,
      smoothed,
      kd,
      atkWinPct,
      defWinPct,
      sideBias,
      confidence,
    };
  });

  maps.sort((a, b) => b.smoothed - a.smoothed || b.matches - a.matches || b.kd - a.kd);

  const comfortPicks = maps.filter((m) => m.winPct >= 50).slice(0, 3);
  const pickSet = new Set(comfortPicks.map((m) => m.map));
  const autoBans = [...maps]
    .filter((m) => !pickSet.has(m.map) && (m.losses > 0 || m.winPct < 55))
    .sort((a, b) => a.smoothed - b.smoothed || b.losses - a.losses || a.kd - b.kd)
    .slice(0, 3);
  const banSet = new Set(autoBans.map((m) => m.map));

  for (const m of maps) {
    m.verdict = pickSet.has(m.map) ? 'PICK' : banSet.has(m.map) ? 'BAN' : 'NEUTRAL';
  }

  return {
    maps,
    comfortPicks,
    autoBans,
    totalMatches: maps.reduce((s, m) => s + m.matches, 0),
    sharedMatchesFound,
  };
}

// ---- Auto-Detected Playstyle & Role Badges (#4) ----
export function detectPlayerRole(profile) {
  const ov = profile?.overall;
  if (!profile?.found || !ov || (ov.rounds || 0) < 3) return null;
  const R = Math.max(1, ov.rounds);
  const atk = profile.attack || ov;
  const def = profile.defense || ov;

  const entryAttemptsRate = ((ov.openingKills || 0) + (ov.openingDeaths || 0)) / R;
  const fkRate = (ov.openingKills || 0) / R;
  const objRate = ((ov.plants || 0) + (ov.disables || 0)) / R;
  const tradeRate = (ov.trades || 0) / R;
  const tradeKillShare = ov.kills > 0 ? (ov.trades || 0) / ov.kills : 0;
  const clutchRate = (ov.clutchesWon || 0) / R;
  const camPerRound = (ov.camWatchSec || 0) / R;
  const mkRate = ((ov.k2 || 0) + (ov.k3 || 0) * 2 + (ov.k4 || 0) * 3 + (ov.k5 || 0) * 4) / R;

  const candidates = [
    {
      id: 'entry',
      label: 'Entry Fragger',
      color: '#ec9a29',
      score: entryAttemptsRate * 2.6 + fkRate * 3.2 + Math.max(-0.2, (ov.entryDiff || 0) / R) * 1.4,
      summary: `${ov.openingKills} FK / ${ov.openingDeaths} FD (${Math.round(entryAttemptsRate * 100)}% opening duel rate)`,
    },
    {
      id: 'support',
      label: 'Hard Support',
      color: '#38bdf8',
      score: objRate * 7.5 + Math.max(0, (ov.kostPct - 58) / 40) * 0.65 + Math.min(0.6, camPerRound / 22),
      summary: `${ov.plants}P/${ov.disables}D objectives · ${ov.kostPct.toFixed(0)}% KOST`,
    },
    {
      id: 'refragger',
      label: 'Refragger',
      color: '#2ec27e',
      score: tradeRate * 6.8 + tradeKillShare * 2.2 + Math.max(0, (ov.kostPct - 60) / 45) * 0.4,
      summary: `${ov.trades} trade kills (${Math.round(tradeKillShare * 100)}% of frags) · ${ov.kostPct.toFixed(0)}% KOST`,
    },
    {
      id: 'anchor',
      label: 'Site Anchor',
      color: '#60a5fa',
      score: (def.rounds >= 2 ? ((def.srvPct / 100) * 1.65 + (def.kostPct / 100) * 0.75 + ((def.disables || 0) / Math.max(1, def.rounds)) * 3.0 - entryAttemptsRate * 0.9) : 0),
      summary: `${def.srvPct.toFixed(0)}% DEF survival · ${def.kostPct.toFixed(0)}% DEF KOST`,
    },
    {
      id: 'clutch',
      label: 'Clutch Finisher',
      color: '#facc15',
      score: clutchRate * 13.5 + (ov.srvPct / 100) * 0.7 + ((ov.clutchesWon || 0) >= 2 ? 0.35 : 0),
      summary: `${ov.clutchesWon}× 1vX clutch wins · ${ov.srvPct.toFixed(0)}% survival`,
    },
    {
      id: 'star',
      label: 'Star Fragger',
      color: '#a78bfa',
      score: Math.max(0, ov.kpr - 0.55) * 2.1 + Math.max(0, (ov.rating || 1) - 0.95) * 1.4 + mkRate * 1.1,
      summary: `${ov.kpr.toFixed(2)} KPR · ${ov.kd.toFixed(2)} K/D · ${(ov.multikillsTotal || 0)} multikills`,
    },
  ];

  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];
  const second = candidates[1] || null;

  // Fallback to Tactical Flex if no specialist signal stands out strongly
  const primary = top && top.score >= 0.85
    ? top
    : {
        id: 'flex',
        label: 'Tactical Flex',
        color: '#94a3b8',
        score: top?.score || 0.7,
        summary: `Balanced ${atk.kd.toFixed(2)} ATK / ${def.kd.toFixed(2)} DEF K/D · ${ov.kostPct.toFixed(0)}% KOST`,
      };

  return {
    primary,
    secondary: second && second.score >= 0.80 && second.id !== primary.id ? second : null,
  };
}

export function renderRoleBadge(roleObj, { compact = false } = {}) {
  const r = roleObj?.primary || roleObj;
  if (!r?.label) return '';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tip = r.summary ? `Auto-detected playstyle: ${r.label} — ${r.summary}` : `Playstyle: ${r.label}`;
  return `<span class="role-badge role-${esc(r.id || 'flex')} ${compact ? 'role-compact' : ''} mono" style="--role-col:${esc(r.color || '#94a3b8')}" title="${esc(tip)}">${esc(r.label)}</span>`;
}

// ---- Performance vs. Lobby Rank (#3) ----
const LOBBY_TIERS = [
  { id: 'champion', label: 'Champion+', iconLabel: 'Champion V', minRp: 4500, color: '#e24b75' },
  { id: 'diamond',  label: 'Diamond',   iconLabel: 'Diamond III', minRp: 4000, color: '#7f8ff4' },
  { id: 'emerald',  label: 'Emerald',   iconLabel: 'Emerald III', minRp: 3500, color: '#2ec27e' },
  { id: 'platinum', label: 'Platinum',  iconLabel: 'Platinum III', minRp: 3000, color: '#45c5d4' },
  { id: 'gold',     label: 'Gold',      iconLabel: 'Gold III', minRp: 2500, color: '#e6b83a' },
  { id: 'lower',    label: 'Silver & Below', iconLabel: 'Silver III', minRp: 0, color: '#aeb8c4' },
];

function classifyLobbyTier(avgRp) {
  for (const t of LOBBY_TIERS) {
    if (avgRp >= t.minRp) return t;
  }
  return LOBBY_TIERS[LOBBY_TIERS.length - 1];
}

export function computeVsLobbyRankBreakdown(dataset, profileObj, {
  seasonFilter = 'all',
  ccMatchDetailsMap = {},
  liveRanks = {},
  ccToRecKey = {},
} = {}) {
  if (!profileObj?.name) return { totalRankedMatches: 0, tiers: [], relative: null, playerRefRp: null };
  const handlesLower = new Set(allProfileHandles(profileObj).map((h) => h.toLowerCase()));

  // Player's current reference RP from liveRanks (fallback when a match doesn't have player's own rpAfter)
  let playerRefRp = null;
  for (const h of allProfileHandles(profileObj)) {
    const lr = liveRanks?.[h.toLowerCase()];
    if (!lr) continue;
    const best = Math.max(
      Number(lr.rankPoints || 0),
      Number(lr.queues?.solo?.rankPoints || 0),
      Number(lr.queues?.flex?.rankPoints || 0),
    );
    if (best > 0 && (playerRefRp === null || best > playerRefRp)) playerRefRp = best;
  }

  const makeBucket = (meta) => ({
    ...meta,
    matches: 0,
    wins: 0,
    losses: 0,
    kills: 0,
    deaths: 0,
    roundsWeighted: 0,
    ratingWeightedSum: 0,
    avgRpSum: 0,
  });

  const tierMap = new Map(LOBBY_TIERS.map((t) => [t.id, makeBucket(t)]));
  const relBuckets = {
    tougher: makeBucket({ id: 'tougher', label: 'Tougher Lobbies', sub: '+120 RP above you', color: 'var(--atk)' }),
    even:    makeBucket({ id: 'even',    label: 'At Your Rank',    sub: 'Within ±120 RP',    color: 'var(--def)' }),
    lower:   makeBucket({ id: 'lower',   label: 'Lower Lobbies',   sub: '−120 RP below you', color: 'var(--good)' }),
  };

  const seenCcIds = new Set();
  const seenRecKeys = new Set();
  let totalRankedMatches = 0;

  const recordSample = ({ avgRp, myRp, isWin, isLoss, kills, deaths, rating, rounds }) => {
    if (!Number.isFinite(avgRp) || avgRp <= 0) return;
    totalRankedMatches++;
    const t = classifyLobbyTier(avgRp);
    const tb = tierMap.get(t.id);
    const apply = (b) => {
      b.matches++;
      if (isWin) b.wins++;
      else if (isLoss) b.losses++;
      b.kills += kills || 0;
      b.deaths += deaths || 0;
      b.avgRpSum += avgRp;
      if (rating !== null && rating !== undefined && Number.isFinite(rating) && rounds > 0) {
        b.ratingWeightedSum += rating * rounds;
        b.roundsWeighted += rounds;
      }
    };
    apply(tb);
    const refRp = myRp && myRp > 0 ? myRp : playerRefRp;
    if (refRp && refRp > 0) {
      const diff = avgRp - refRp;
      if (diff >= 120) apply(relBuckets.tougher);
      else if (diff <= -120) apply(relBuckets.lower);
      else apply(relBuckets.even);
    }
  };

  // 1. Local / Cloud .rec matches (with persisted lobbyRanks or cached stats.cc match details)
  for (const m of dataset?.matches || []) {
    if (!m || m.isStatsCcOnly) continue;
    if (seasonFilter !== 'all' && (m.season || 'Unknown') !== seasonFilter) continue;
    const resolved = resolvePlayerInMatch(m, profileObj);
    if (!resolved) continue;

    let avgRp = m.lobbyRanks?.avgRp || 0;
    let myRp = m.lobbyRanks?.byLabel?.[resolved.label]?.rpAfter
      || m.lobbyRanks?.byName?.[String(resolved.matchedHandle || '').toLowerCase()]?.rpAfter
      || null;

    if ((!avgRp || avgRp <= 0) && m.matchId && ccMatchDetailsMap[m.matchId]) {
      const detail = ccMatchDetailsMap[m.matchId];
      const rps = (detail.players || []).map((p) => Number(p.rpAfter || 0)).filter((v) => v > 0);
      if (rps.length > 0) avgRp = Math.round(rps.reduce((s, v) => s + v, 0) / rps.length);
      const meCc = (detail.players || []).find((p) => p.username && handlesLower.has(String(p.username).toLowerCase()));
      if (meCc?.rpAfter > 0) myRp = Number(meCc.rpAfter);
    }
    if (!avgRp || avgRp <= 0) continue;

    seenRecKeys.add(m.key);
    if (m.matchId) seenCcIds.add(m.matchId);

    const an = computeAnalytics(m.rounds);
    const ps = an.scoreboard.find((x) => x.player === resolved.label);
    let myTeam = ps?.team ?? null;
    if (myTeam === null) {
      for (const r of m.rounds) {
        const po = r.playerMap?.get(resolved.label);
        if (po && (po.team === 0 || po.team === 1)) { myTeam = po.team; break; }
      }
    }
    const fs = m.finalScore || { team0: 0, team1: 0 };
    const mySc = myTeam === 1 ? fs.team1 : fs.team0;
    const oppSc = myTeam === 1 ? fs.team0 : fs.team1;
    recordSample({
      avgRp,
      myRp,
      isWin: myTeam !== null && mySc > oppSc,
      isLoss: myTeam !== null && mySc < oppSc,
      kills: ps?.kills ?? 0,
      deaths: ps?.deaths ?? 0,
      rating: ps?.ratingDetail?.rating ?? null,
      rounds: ps?.rounds ?? m.rounds.length,
    });
  }

  // 2. Cached stats.cc-only matches (not already covered by a .rec match)
  for (const [mid, detail] of Object.entries(ccMatchDetailsMap || {})) {
    if (!detail || !Array.isArray(detail.players) || seenCcIds.has(mid)) continue;
    if (ccToRecKey?.[mid] && seenRecKeys.has(ccToRecKey[mid])) continue;
    if (seasonFilter !== 'all' && detail.season && detail.season !== seasonFilter) continue;
    const me = detail.players.find((p) => p.username && handlesLower.has(String(p.username).toLowerCase()));
    if (!me) continue;
    const rps = detail.players.map((p) => Number(p.rpAfter || 0)).filter((v) => v > 0);
    if (!rps.length) continue;
    const avgRp = Math.round(rps.reduce((s, v) => s + v, 0) / rps.length);
    const out = String(me.outcome || '').toLowerCase();
    const rd = computeStatsCcPlayerRating(me, detail.rounds || []);
    recordSample({
      avgRp,
      myRp: me.rpAfter > 0 ? Number(me.rpAfter) : null,
      isWin: out === 'win',
      isLoss: out === 'loss',
      kills: Number(me.kills || 0),
      deaths: Number(me.deaths || 0),
      rating: rd?.rating ?? null,
      rounds: Number(me.rounds || detail.rounds?.length || 1),
    });
  }

  const finalizeBucket = (b) => {
    const dec = b.wins + b.losses;
    const avgRating = b.roundsWeighted > 0 ? b.ratingWeightedSum / b.roundsWeighted : null;
    return {
      ...b,
      winPct: dec > 0 ? (b.wins / dec) * 100 : 0,
      kd: b.deaths > 0 ? b.kills / b.deaths : b.kills,
      avgLobbyRp: b.matches > 0 ? Math.round(b.avgRpSum / b.matches) : null,
      avgRating,
      ratingTier: getRatingTier(avgRating),
    };
  };

  const tiers = Array.from(tierMap.values()).filter((b) => b.matches > 0).map(finalizeBucket);
  const relative = {
    tougher: finalizeBucket(relBuckets.tougher),
    even: finalizeBucket(relBuckets.even),
    lower: finalizeBucket(relBuckets.lower),
  };
  const hasRelative = relative.tougher.matches + relative.even.matches + relative.lower.matches > 0;

  return {
    totalRankedMatches,
    tiers,
    relative: hasRelative ? relative : null,
    playerRefRp,
  };
}

// ---- Opponent Quick-Scout Historical H2H Lookup (#6) ----
export function computeScoutHistoryVsTarget(dataset, activeProfileObj, targetName, targetProfileId = '', ccMatchDetailsMap = {}) {
  const targetLower = String(targetName || '').trim().toLowerCase();
  const targetPidLower = String(targetProfileId || '').trim().toLowerCase();
  const myHandles = new Set(activeProfileObj ? allProfileHandles(activeProfileObj).map((h) => h.toLowerCase()) : []);

  const asOpponent = { matches: 0, wins: 0, losses: 0, myKills: 0, myDeaths: 0, targetKills: 0, targetDeaths: 0 };
  const asTeammate = { matches: 0, wins: 0, losses: 0, myKills: 0, myDeaths: 0, targetKills: 0, targetDeaths: 0 };
  const encounters = [];
  const seenIds = new Set();

  if (!targetLower && !targetPidLower) {
    return { totalMatches: 0, asOpponent, asTeammate, encounters };
  }

  const matchesTarget = (name, pid) => {
    if (targetPidLower && pid && String(pid).toLowerCase() === targetPidLower) return true;
    if (targetLower && name && String(name).toLowerCase() === targetLower) return true;
    return false;
  };

  // 1. Scan local/cloud .rec matches
  for (const m of dataset?.matches || []) {
    if (!m || m.isStatsCcOnly) continue;
    let targetLabel = null;
    for (const [lbl, nm] of (m.identities || new Map()).entries()) {
      if (matchesTarget(nm, '')) { targetLabel = lbl; break; }
    }
    if (!targetLabel && targetPidLower) {
      for (const r of m.rounds || []) {
        const hit = (r.identity?.players || []).find((ip) => matchesTarget(ip.name, ip.profile_id));
        if (hit) { targetLabel = hit.player; break; }
      }
    }
    if (!targetLabel) continue;

    if (m.matchId) seenIds.add(m.matchId);
    const an = computeAnalytics(m.rounds);
    const tStats = an.scoreboard.find((p) => p.player === targetLabel);
    const myRes = activeProfileObj ? resolvePlayerInMatch(m, activeProfileObj) : null;
    const myStats = myRes ? an.scoreboard.find((p) => p.player === myRes.label) : null;
    if (!tStats) continue;

    const sameTeam = Boolean(myStats && myStats.team === tStats.team);
    const fs = m.finalScore || { team0: 0, team1: 0 };
    const refTeam = myStats ? myStats.team : tStats.team;
    const mySc = refTeam === 1 ? fs.team1 : fs.team0;
    const oppSc = refTeam === 1 ? fs.team0 : fs.team1;
    const result = mySc > oppSc ? 'W' : mySc < oppSc ? 'L' : 'D';

    if (myStats && myRes.label !== targetLabel) {
      const bucket = sameTeam ? asTeammate : asOpponent;
      bucket.matches++;
      if (result === 'W') bucket.wins++;
      else if (result === 'L') bucket.losses++;
      bucket.myKills += myStats.kills;
      bucket.myDeaths += myStats.deaths;
      bucket.targetKills += tStats.kills;
      bucket.targetDeaths += tStats.deaths;
    }

    encounters.push({
      source: 'rec',
      matchKey: m.key,
      matchId: m.matchId || null,
      map: canonicalMapName(m.map),
      dateLabel: m.dateLabel || '',
      timestamp: m.timestamp || 0,
      relation: myStats ? (sameTeam ? 'teammate' : 'opponent') : 'lobby',
      result,
      scoreStr: `${mySc} – ${oppSc}`,
      targetKills: tStats.kills,
      targetDeaths: tStats.deaths,
      targetRating: tStats.rating,
      myKills: myStats?.kills ?? null,
      myDeaths: myStats?.deaths ?? null,
    });
  }

  // 2. Scan cached stats.cc 10-player scoreboards
  for (const [mid, detail] of Object.entries(ccMatchDetailsMap || {})) {
    if (!detail || !Array.isArray(detail.players) || seenIds.has(mid)) continue;
    const targetPl = detail.players.find((p) => matchesTarget(p.username, p.profileId));
    if (!targetPl) continue;
    const myPl = myHandles.size > 0
      ? detail.players.find((p) => p.username && myHandles.has(String(p.username).toLowerCase()))
      : null;
    if (myPl && myPl === targetPl) continue;

    const sameTeam = Boolean(myPl && myPl.team === targetPl.team);
    const refPl = myPl || targetPl;
    const out = String(refPl.outcome || '').toLowerCase();
    const result = out === 'win' ? 'W' : out === 'loss' ? 'L' : 'D';
    const scores = Array.isArray(detail.scores) && detail.scores.length >= 2 ? detail.scores : null;
    const scoreStr = scores ? `${scores[refPl.team] ?? scores[0]} – ${scores[1 - refPl.team] ?? scores[1]}` : '—';
    const tRating = computeStatsCcPlayerRating(targetPl, detail.rounds || []).rating;

    if (myPl) {
      const bucket = sameTeam ? asTeammate : asOpponent;
      bucket.matches++;
      if (result === 'W') bucket.wins++;
      else if (result === 'L') bucket.losses++;
      bucket.myKills += Number(myPl.kills || 0);
      bucket.myDeaths += Number(myPl.deaths || 0);
      bucket.targetKills += Number(targetPl.kills || 0);
      bucket.targetDeaths += Number(targetPl.deaths || 0);
    }

    encounters.push({
      source: 'statscc',
      matchKey: null,
      matchId: mid,
      map: canonicalMapName(detail.map),
      dateLabel: detail.startedAt ? new Date(detail.startedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '',
      timestamp: Date.parse(detail.startedAt || detail.endedAt || '') || 0,
      relation: myPl ? (sameTeam ? 'teammate' : 'opponent') : 'lobby',
      result,
      scoreStr,
      targetKills: Number(targetPl.kills || 0),
      targetDeaths: Number(targetPl.deaths || 0),
      targetRating: tRating,
      myKills: myPl ? Number(myPl.kills || 0) : null,
      myDeaths: myPl ? Number(myPl.deaths || 0) : null,
    });
  }

  encounters.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  return {
    totalMatches: encounters.length,
    asOpponent: {
      ...asOpponent,
      winPct: asOpponent.wins + asOpponent.losses > 0 ? (asOpponent.wins / (asOpponent.wins + asOpponent.losses)) * 100 : 0,
      myKd: asOpponent.myDeaths > 0 ? asOpponent.myKills / asOpponent.myDeaths : asOpponent.myKills,
      targetKd: asOpponent.targetDeaths > 0 ? asOpponent.targetKills / asOpponent.targetDeaths : asOpponent.targetKills,
    },
    asTeammate: {
      ...asTeammate,
      winPct: asTeammate.wins + asTeammate.losses > 0 ? (asTeammate.wins / (asTeammate.wins + asTeammate.losses)) * 100 : 0,
      myKd: asTeammate.myDeaths > 0 ? asTeammate.myKills / asTeammate.myDeaths : asTeammate.myKills,
      targetKd: asTeammate.targetDeaths > 0 ? asTeammate.targetKills / asTeammate.targetDeaths : asTeammate.targetKills,
    },
    encounters: encounters.slice(0, 10),
  };
}



