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
      rounds.push({ round, win, side, site, first });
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
