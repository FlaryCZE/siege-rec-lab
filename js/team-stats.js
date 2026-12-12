// Team perspective is a replay team index. Attack and defense rotate within a match.
import { computeAnalytics, computeSiegeRating } from './analytics.js?v=25';
import { detectBombSite } from './map-blueprints.js?v=25';

export function lineup(match, team) {
  const labels = new Set();
  for (const r of match.rounds) {
    for (const p of r.players) if (p.team === team) labels.add(p.player);
  }
  return [...labels].map(p => match.identities.get(p) || p);
}

export function matchId(match) {
  return String(match.matchId || match.key).toLowerCase();
}

const fields = [
  'rounds', 'kills', 'deaths', 'kostRounds', 'survivedRounds', 'openingKills', 'openingDeaths',
  'untradedOpeningKills', 'untradedOpeningDeaths', 'killsTraded', 'tradedDeaths', 'trades',
  'teamKills', 'k2', 'k3', 'k4', 'k5', 'clutchesWon', 'clutchesAttempted', 'plants', 'disables',
];

const roundCache = new WeakMap();
function roundStats(round) {
  if (!roundCache.has(round)) {
    roundCache.set(round, {
      board: computeAnalytics([round]).scoreboard,
      site: detectBombSite(round)?.label || 'Unknown site',
    });
  }
  return roundCache.get(round);
}

function split(name) {
  return { name, played: 0, won: 0, attack: 0, attackWon: 0, defense: 0, defenseWon: 0 };
}

function count(row, side, win) {
  if (win === null) return;
  row.played++;
  row.won += Number(win);
  if (side) {
    row[side]++;
    row[side + 'Won'] += Number(win);
  }
}

function group(groups, name) {
  if (!groups.has(name)) groups.set(name, split(name));
  return groups.get(name);
}

export function selectGames(games, filters) {
  return games.filter(({ match, kind, opponent }) =>
    (!filters.kind || kind === filters.kind) &&
    (!filters.map || match.map === filters.map) &&
    (!filters.opponent || opponent === filters.opponent));
}

export function summarize(games, sideFilter = '') {
  const totals = split('All maps');
  const sites = new Map(), maps = new Map(), roster = new Map();
  const entries = split('Opening advantage'), recoveries = split('Opening deficit');
  const rounds = [];
  for (const { match, team } of games) {
    if (team !== 0 && team !== 1) throw new Error('Choose your lineup first.');
    for (const round of match.rounds) {
      if (round.isStatsCcFill) continue;
      const member = round.players.find(p => p.team === team);
      if (!member) continue;
      const side = /^att/i.test(member.side) ? 'attack' : /^def/i.test(member.side) ? 'defense' : '';
      if (sideFilter && side !== sideFilter) continue;
      const { board, site } = roundStats(round);
      const winner = round.info.winner_team;
      const win = [0, 1, '0', '1'].includes(winner) ? Number(winner) === team : null;
      const ours = board.filter(p => p.team === team);
      const first = ours.some(p => p.openingKills) ? 'FK' : ours.some(p => p.openingDeaths) ? 'FD' : '';
      rounds.push({ round, win, side, site, first,
        untraded: ours.some(p => p.untradedOpeningDeaths > 0) });
      count(totals, side, win);
      count(group(maps, match.map), side, win);
      count(group(sites, match.map + ' / ' + site), side, win);
      if (first) count(first === 'FK' ? entries : recoveries, side, win);

      // Never merge anonymous P1–P10 slots across different lobbies.
      for (const p of ours) {
        const name = match.identities.get(p.player);
        const pid = match.profileIds.get(p.player);
        const key = pid ? 'id:' + pid.toLowerCase() : name ? 'name:' + name.toLowerCase()
          : JSON.stringify([matchId(match), p.player]);
        if (!roster.has(key)) roster.set(key, { name: name || p.player + ' · ' + match.dateLabel });
        const row = roster.get(key);
        for (const field of fields) row[field] = (row[field] || 0) + (p[field] || 0);
      }
    }
  }
  for (const row of roster.values()) row.rating = computeSiegeRating(row);
  return { totals, entries, recoveries, rounds,
    maps: [...maps.values()], sites: [...sites.values()],
    players: [...roster.values()].sort((a, b) => b.rating.rating - a.rating.rating) };
}

// Require actual clock coverage. Short rounds need never reach 0:20.
export function lateAttack(round) {
  const phase = name => round.info.phases?.find(p => p.name === name)?.t ??
    round.events.find(e => e.type === 'phase' && e.target === name)?.t;
  const start = phase('action'), end = phase('end') ?? round.duration;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  const ticks = (round.timer || []).filter(t => t.t >= start && t.t <= end && Number.isFinite(t.seconds));
  const before = ticks.find(t => t.seconds > 20);
  const after = ticks.find(t => t.t > before?.t && t.seconds <= 20 && t.seconds >= 0);
  if (!after) return false;
  const cutoff = after.t - (20 - after.seconds);
  return cutoff >= before.t && !round.events.some(e => e.type === 'defuser' &&
    ['plant_started','planted'].includes(e.target) && e.t <= cutoff);
}

export function scrimReport(games, day, side) {
  const dates = new Map();
  for (const game of games) {
    if (game.kind !== 'Scrim') continue;
    const time = game.match.timestamp;
    const date = time ? new Date(time).toLocaleDateString('sv-SE') : 'Undated';
    if (!dates.has(date)) dates.set(date, []);
    dates.get(date).push(game);
  }
  if (!dates.size) return null;
  const days = [...dates.keys()].sort().reverse().sort((a,b) => Number(a === 'Undated') - Number(b === 'Undated'));
  const current = dates.has(day) ? day : days[0];
  const block = dates.get(current);
  const owner = new Map(block.flatMap(g => g.match.rounds.map(r => [r,g])));
  const { totals, entries, rounds } = summarize(block, side);
  const valid = rounds.filter(r => r.win !== null);
  const findings = [], picks = new Map();
  function note(label, text, rows) {
    if (!rows.length) return;
    findings.push({label, text});
    const pick = rows.find(r => !r.win && !picks.has(r.round));
    if (pick) picks.set(pick.round, { game:owner.get(pick.round), round:pick.round, label });
  }
  const deaths = valid.filter(r => r.first === 'FD');
  const missed = deaths.filter(r => r.untraded);
  note('Untraded opener', `${missed.length} of ${deaths.length} opening deaths went untraded.`, missed);
  const late = valid.filter(r => r.side === 'attack' && lateAttack(r.round));
  note('Late pressure', `${late.length} attack${late.length === 1 ? '' : 's'} reached 0:20 with no recorded plant attempt.`, late);
  const dropped = valid.filter(r => r.first === 'FK' && !r.win);
  note('Lead lost', `Lost ${dropped.length} of ${entries.played} rounds after getting the first kill.`, dropped);
  const sites = new Map();
  for (const r of valid) {
    if (r.side !== 'defense' || r.site === 'Unknown site') continue;
    const name = owner.get(r.round).match.map.replace(/Y\d+$/i,'') + ' / ' + r.site;
    if (!sites.has(name)) sites.set(name, []);
    sites.get(name).push(r);
  }
  const weak = [...sites].map(([name, rows]) => ({name, rows, losses:rows.filter(r => !r.win)}))
    .filter(s => s.rows.length >= 3 && s.losses.length > s.rows.length / 2)
    .sort((a,b) => b.losses.length - a.losses.length)[0];
  if (weak) note('Site defence', `${weak.name} (estimated) · lost ${weak.losses.length} of ${weak.rows.length} defences.`, weak.losses);
  return { days, current, maps:new Set(valid.map(r => owner.get(r.round))).size,
    totals, entries, findings, picks:[...picks.values()] };
}
