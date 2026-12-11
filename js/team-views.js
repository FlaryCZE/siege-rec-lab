import { renderRatingPill } from './analytics.js?v=25';
import { lineup, summarize } from './team-stats.js?v=25';

export function esc(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}

export const button = (action, label, style = '', id = '') =>
  `<button type="button" class="btn ${style}" data-action="${action}" data-id="${esc(id)}">${esc(label)}</button>`;

export function options(items, selected) {
  return items.map(([id,label]) => `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(label)}</option>`).join('');
}

function pct(n, d) { return d ? Math.round(100 * n / d) + '%' : '—'; }
function rate(w, n) { return `${pct(w,n)}<small>${w} / ${n}</small>`; }
function card(title, won, played, color = 'var(--cyan)') {
  return `<article class="team-stat"><span class="team-label" style="color:${color}">${title}</span>
    <b>${pct(won,played)}</b><span class="team-note">${won} of ${played} won</span>
    <div class="team-track"><div style="width:${played ? pct(won, played) : '0%'};background:${color}"></div></div></article>`;
}

function table(title, sub, columns, rows) {
  return `<section class="team-box"><div class="team-row"><h2>${title}</h2><span class="team-note">${sub}</span></div>
    <div class="team-scroll"><table class="team-table"><thead><tr>${columns.map(c => `<th>${c}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`;
}

export function overview(games, side = '', pool = false) {
  const { totals: t, entries, recoveries, players, maps, sites } = summarize(games, side);
  const stats = `<div class="team-grid">${card('Rounds',t.won,t.played)}${card('Attack',t.attackWon,t.attack,'var(--atk)')}
    ${card('Defense',t.defenseWon,t.defense,'var(--def)')}${card('After first kill', entries.won,entries.played)}
    ${card('After first death',recoveries.won,recoveries.played)}</div>`;
  if (pool) {
    const splits = (title, rows, note) => table(title, note, ['Location','W – L','Win rate','Attack','Defense'],
      rows.sort((a,b) => b.played - a.played).map(r => [esc(r.name), r.won + ' – ' + (r.played - r.won),
        pct(r.won,r.played),rate(r.attackWon,r.attack),rate(r.defenseWon,r.defense)]));
    return stats + splits('Map pool', maps, 'Recorded rounds with a known winner') +
      splits('Bomb sites', sites, 'Estimated from plants and defender spawns');
  }
  return (side ? '' : stats) + table('Lineup performance', 'Select a rating for its breakdown',
    ['Player','Rounds','Rating','K – D','K/D','KOST','FK – FD','Trades','Plants','Disables','Clutches'],
    players.map(p => [`<strong>${esc(p.name)}</strong>`, p.rounds, renderRatingPill(p.rating, { label:p.name }),
      p.kills + ' – ' + p.deaths, p.deaths ? (p.kills/p.deaths).toFixed(2) : '—', pct(p.kostRounds,p.rounds),
      p.openingKills + ' – ' + p.openingDeaths, p.trades, p.plants, p.disables, p.clutchesWon + ' / ' + p.clutchesAttempted]));
}

export function score({ match, team }) {
  const own = match.finalScore['team'+team], other = match.finalScore['team'+(1-team)];
  return `<strong class="${own > other ? 'team-win' : own < other ? 'team-loss' : ''}">${own} – ${other}</strong>`;
}

export function library(games, writable, recent) {
  return table(recent ? 'Recent replays' : 'Replay library', 'Scores at the last recorded round',
    ['Opponent','Type','Map','Score','Rounds','Review'],
    games.slice(0, recent ? 5 : undefined).map(g => [
      `<strong>${esc(g.opponent)}</strong><small>${esc(g.match.dateLabel)}</small>`,
      `<span class="team-tag ${g.kind === 'Official' ? 'team-official' : ''}">${g.kind}</span>`,
      esc(g.match.map), score(g), g.match.rounds.length + (g.match.missingRoundNums.length ? `<small class="team-loss">${g.match.missingRoundNums.length} missing</small>` : ''),
      button('review','Review','btn-sm btn-primary',g.id) + (writable ? ' ' + button('edit','Edit','btn-sm',g.id) : ''),
    ]));
}

export function reviewHeader(game, mode, roundId) {
  const { rounds } = summarize([game]);
  return `<div class="team-row"><div class="team-tools">${button('back','← Back')}<h2>${esc(game.match.map)} · vs ${esc(game.opponent)} &nbsp; ${score(game)}</h2></div>
    <div class="team-tools">${['2D replay','Heatmap','Scoreboard'].map(m => button('view',m,m === mode ? 'btn-primary' : '',m)).join('')}</div></div>
    <section class="team-box"><div class="team-row"><h2>Round review</h2><span class="team-note">Your side · Green for wins, red for losses · Select a round to replay</span></div>
    <div class="team-rounds">${rounds.map(({round,win,side,site,first}) =>
      `<button data-action="round" data-id="${esc(round.id)}" class="${win === null ? '' : win ? 'team-win' : 'team-loss'}"
        aria-pressed="${round.id === roundId}" title="${esc(site)} · ${first || 'No opening'}">R${round.roundNum}<small>${side === 'attack' ? 'ATK' : side === 'defense' ? 'DEF' : '—'} ${first}</small></button>`).join('')}</div></section>
    <div id="review"></div>`;
}

export function details({ match, team, opponent, kind, version }, index, editing) {
  const ranked = /ranked/i.test(match.matchType);
  return `<fieldset class="team-stack">
    <legend>${esc(match.map)} · ${match.rounds.length} rounds</legend>
    <div class="team-note">${esc(match.dateLabel)} · ${esc(match.matchType)}${version && !editing ? ' · Existing replay' : ''}</div>
    ${editing ? '' : `<label class="inline"><input name="include${index}" type="checkbox" ${ranked ? '' : 'checked'}>Include this match ${ranked ? '(marked Ranked or unknown)' : ''}</label>`}
    <div class="team-stack" data-fields="${index}" ${!editing && ranked ? 'hidden' : ''}>
      <label>Opponent<input name="opponent${index}" maxlength="80" placeholder="Opponent name" value="${esc(opponent)}"></label>
      <label>Match type<select name="kind${index}">${options([['Scrim','Scrim'],['Official','Official']],kind)}</select></label>
      <strong>Which lineup is yours?</strong>
      ${[0,1].map(n => {
        const names = lineup(match,n);
        return `<label class="inline"><input type="radio" name="side${index}" value="${n}" ${team === n ? 'checked' : ''} ${names.length ? '' : 'disabled'}>
          <span>Team ${n + 1} · ${esc(match.teamNames[n])}<br>${esc(names.join(' · ') || 'No players')}</span></label>`;
      }).join('')}
    </div></fieldset>`;
}

export function members(workspace, info) {
  if (workspace.local) return `<section class="team-box team-pad team-stack"><h2>Local workspace</h2>
    <p class="team-note">Only this browser has these replays. Shared teams have a separate library and membership list. Local replays are never uploaded automatically.</p></section>`;
  if (info.role !== 'owner') return `<p>Your role is ${info.role}. Only the owner can manage access.</p>`;
  const rows = [...info.members.map(m => [esc(m.discordId),m.role,m.role === 'owner' ? '—' : button('remove','Remove','team-danger',m.uid)]),
    ...info.invites.map(i => [esc(i.discordId),i.role + ' · pending until ' + new Date(i.expires).toLocaleDateString(), button('cancel-invite','Revoke','',i.id)])];
  return `<form id="invite" class="team-box team-pad team-stack"><h2>Invite a teammate</h2>
    <div class="team-tools"><input type="text" name="discordId" required inputmode="numeric" pattern="[1-9][0-9]{16,19}" maxlength="20" aria-label="Discord user ID" placeholder="Discord user ID">
    <select name="role" aria-label="Permission"><option value="viewer">Viewer · review only</option><option value="editor">Editor · add, edit and delete</option></select>
    <button class="btn btn-primary">Create invite</button></div>
    <p class="team-note">Ask your teammate for the numeric ID shown after signing in to Teams with Discord. The invite appears here for seven days. No DM is sent.</p></form>` +
    table('Team access','',['Discord user ID','Role','Access'], rows);
}
