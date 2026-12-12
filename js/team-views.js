import { renderRatingPill, computeMatchAwards, renderAwardBadge, computeAnalytics } from './analytics.js?v=25';
import { lineup, summarize, scrimReport } from './team-stats.js?v=26';

export function esc(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export const button = (action, label, style = '', id = '') =>
  `<button type="button" class="btn ${style}" data-action="${action}" data-id="${esc(id)}">${esc(label)}</button>`;

export function options(items, selected) {
  return items.map(([id, label]) => `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(label)}</option>`).join('');
}

function pctNum(n, d) { return d ? Math.round((100 * n) / d) : null; }
function pct(n, d) { return d ? Math.round((100 * n) / d) + '%' : '—'; }
function cleanMap(name) { return String(name || 'Unknown').replace(/Y\d+$/i, ''); }

function rateCell(w, n, tone = '') {
  if (!n) return '<span style="color:var(--text-muted)">—</span>';
  const p = Math.round((100 * w) / n);
  const col = tone || (p >= 55 ? 'var(--good)' : p < 45 ? 'var(--bad)' : 'var(--text-primary)');
  return `<span style="color:${col};font-weight:600">${p}%</span><span class="team-rate-sub">${w} / ${n}</span>`;
}

function winRateCell(w, n) {
  if (!n) return '<span style="color:var(--text-muted)">—</span>';
  const p = Math.round((100 * w) / n);
  const col = p >= 55 ? 'var(--good)' : p < 45 ? 'var(--bad)' : 'var(--text-primary)';
  const barCol = p >= 55 ? 'var(--good)' : p < 45 ? 'var(--bad)' : 'var(--def)';
  return `<span class="team-wr-cell"><span style="color:${col};font-weight:700">${p}%</span><span class="team-mini-bar"><span style="width:${p}%;background:${barCol}"></span></span></span>`;
}

function ribbonCell(label, won, played, accent = 'var(--def)', subFallback = 'won') {
  const p = pctNum(won, played);
  const valCol = p === null
    ? 'var(--text-muted)'
    : accent !== 'var(--def)' && accent !== 'auto'
      ? accent
      : p >= 55 ? 'var(--good)' : p < 45 ? 'var(--bad)' : 'var(--text-primary)';
  const barCol = accent === 'auto' ? (p !== null && p < 45 ? 'var(--bad)' : 'var(--good)') : accent;
  return `
    <div class="stat-cell">
      <div class="stat-label">${esc(label)}</div>
      <div class="stat-value" style="color:${valCol}">${pct(won, played)}</div>
      <div class="stat-sub">${played ? `${won} of ${played} ${subFallback}` : 'No rounds yet'}</div>
      <div class="team-stat-track"><div style="width:${p ?? 0}%;background:${barCol}"></div></div>
    </div>
  `;
}

function panelTable(title, sub, columns, rows, rightBadge = '') {
  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">${title}</h2>
          ${sub ? `<div class="panel-sub">${sub}</div>` : ''}
        </div>
        ${rightBadge}
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>${columns.map((c, i) => `<th class="${i > 0 ? 'num' : ''}">${c}</th>`).join('')}</tr>
          </thead>
          <tbody>
            ${rows.length
              ? rows.map((row) => `<tr>${row.map((cell, i) => `<td class="${i > 0 ? 'num' : ''}">${cell}</td>`).join('')}</tr>`).join('')
              : `<tr><td colspan="${columns.length}" class="empty-state">No records yet.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

export function welcomeHero() {
  return `
    <section class="home-onboard-hero">
      <div class="home-onboard-badge mono">COMPETITIVE TEAMS · SCRIMS &amp; OFFICIALS</div>
      <h2 class="home-onboard-title">Review your scrims and officials in one workspace.</h2>
      <p class="home-onboard-sub">
        Pick your five from any Rainbow Six Siege <code>.rec</code> replay, split attack &amp; defense by map and bomb site,
        inspect 9-factor Siege Rating 2.0 breakdowns, and jump straight into the rounds that decided the map. Your Individual tracker stays completely separate.
      </p>
      <div class="home-onboard-actions">
        ${button('create', '+ Create Team', 'btn-primary')}
        ${button('demo', 'Explore Sample Team', 'btn-ghost')}
      </div>
    </section>
  `;
}

export function emptyLibraryHero(writable) {
  return `
    <section class="home-onboard-hero">
      <div class="home-onboard-badge mono">REPLAY LIBRARY</div>
      <h2 class="home-onboard-title">No matches imported yet</h2>
      <p class="home-onboard-sub">
        ${writable
          ? 'Drop a <code>MatchReplay</code> folder anywhere on this page, or choose replay files below. Confirm your lineup, opponent, and match type before saving.'
          : 'An owner or editor can add replays to this workspace for review.'}
      </p>
      ${writable ? `
        <div class="home-onboard-actions">
          ${button('folder', 'Select MatchReplay Folder', 'btn-primary')}
          ${button('recs', 'Select .rec Files', '')}
        </div>
      ` : ''}
    </section>
  `;
}

export function teamHero(current, info, games, invitesHtml = '') {
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let totalRounds = 0;
  for (const g of games) {
    const own = Number(g.match.finalScore?.['team' + g.team] ?? 0);
    const opp = Number(g.match.finalScore?.['team' + (1 - g.team)] ?? 0);
    if (own > opp) wins++;
    else if (own < opp) losses++;
    else draws++;
    totalRounds += g.match.rounds.filter((r) => !r.isStatsCcFill).length;
  }
  const winPct = wins + losses > 0 ? Math.round((100 * wins) / (wins + losses)) : null;
  const initials = String(current.name || 'TM').trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || 'TM';
  const modeTag = current.demo
    ? '<span class="tag tag-warn mono">SAMPLE · READ ONLY</span>'
    : current.local
      ? '<span class="tag tag-neutral mono">LOCAL · THIS BROWSER</span>'
      : `<span class="tag tag-def mono">SHARED · ${esc(String(info.role || 'member').toUpperCase())}</span>`;
  const tint = current.demo ? '#ec9a29' : current.local ? '#38bdf8' : '#2ec27e';
  const usageNote = info.usage
    ? `<div class="team-usage-note mono">Shared trial storage · ${(info.usage.bytes * 0.75 / 1048576).toFixed(1)} / 192 MiB across all teams · 6 MiB compressed max per match</div>`
    : '';

  return `
    ${invitesHtml}
    <section class="home-hero" style="--hero-tint:${tint}">
      <div class="home-hero-main">
        <div class="home-hero-left">
          <div class="team-hero-crest">${esc(initials)}</div>
          <div class="home-hero-copy">
            <div class="home-hero-name-row">
              <h2 class="home-hero-name">${esc(current.name)}</h2>
              ${modeTag}
            </div>
            <div class="home-hero-meta mono">
              ${games.length ? `
                <span><strong style="color:var(--good)">${wins}W</strong>–<strong style="color:var(--bad)">${losses}L</strong>${draws ? `–${draws}D` : ''}${winPct !== null ? ` (${winPct}%)` : ''}</span>
                <span>·</span>
                <span>${games.length}M · ${totalRounds}R</span>
              ` : '<span style="color:var(--text-muted)">Ready for scrim &amp; official imports</span>'}
            </div>
          </div>
        </div>
        <div class="home-hero-actions">
          ${button('refresh', current.demo ? 'Exit Demo' : 'Refresh', 'btn-sm btn-ghost')}
          ${!current.demo && info.role !== 'viewer' ? button('import', 'Import Replays', 'btn-sm btn-primary') : ''}
        </div>
      </div>
    </section>
    ${usageNote}
  `;
}

export function overview(games, side = '', pool = false) {
  const { totals: t, entries, recoveries, players, maps, sites } = summarize(games, side);
  const stats = `
    <div class="stat-ribbon stat-ribbon-5">
      ${ribbonCell('Rounds Won', t.won, t.played, 'auto')}
      ${ribbonCell('Attack Win %', t.attackWon, t.attack, 'var(--atk)', 'ATK won')}
      ${ribbonCell('Defense Win %', t.defenseWon, t.defense, 'var(--def)', 'DEF won')}
      ${ribbonCell('After First Kill', entries.won, entries.played, 'var(--good)', 'converted')}
      ${ribbonCell('After First Death', recoveries.won, recoveries.played, 'var(--warn)', 'recovered')}
    </div>
  `;

  if (pool) {
    const splits = (title, rows, note) => panelTable(
      title,
      note,
      ['Location', 'W – L', 'Win Rate', 'Attack', 'Defense'],
      rows
        .sort((a, b) => b.played - a.played)
        .map((r) => [
          `<strong>${esc(cleanMap(r.name))}</strong>`,
          `<span class="mono"><strong style="color:var(--good)">${r.won}</strong> – <strong style="color:var(--bad)">${r.played - r.won}</strong></span>`,
          winRateCell(r.won, r.played),
          rateCell(r.attackWon, r.attack, r.attack ? 'var(--atk)' : ''),
          rateCell(r.defenseWon, r.defense, r.defense ? 'var(--def)' : ''),
        ]),
      `<span class="mono" style="font-size:11.5px;color:var(--text-muted)">${rows.length} tracked</span>`,
    );
    return stats
      + splits('Map pool', maps, 'Recorded rounds with a known winner')
      + splits('Bomb sites', sites, 'Estimated from defuser plants and defender spawns');
  }

  const rows = players.map((p) => {
    const kd = p.deaths ? p.kills / p.deaths : p.kills;
    const kdCol = kd >= 1.15 ? 'var(--good)' : kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)';
    const kost = pctNum(p.kostRounds, p.rounds);
    const kostCol = kost !== null ? (kost >= 70 ? 'var(--good)' : kost < 50 ? 'var(--warn)' : 'var(--text-primary)') : 'var(--text-muted)';
    const entryDiff = (p.openingKills || 0) - (p.openingDeaths || 0);
    const entryCol = entryDiff > 0 ? 'var(--good)' : entryDiff < 0 ? 'var(--bad)' : 'var(--text-muted)';
    const objStr = (p.plants || 0) + (p.disables || 0) > 0 ? `${p.plants}P / ${p.disables}D` : '—';
    const clutchCell = p.clutchesWon > 0
      ? `<span class="tag tag-good">${p.clutchesWon}W${p.clutchesAttempted > p.clutchesWon ? ` / ${p.clutchesAttempted}` : ''}</span>`
      : p.clutchesAttempted > 0 ? `0 / ${p.clutchesAttempted}` : '<span style="color:var(--text-muted)">—</span>';

    return [
      `<strong>${esc(p.name)}</strong>`,
      p.rounds,
      renderRatingPill(p.rating, { label: p.name }),
      `<strong>${p.kills}</strong> – ${p.deaths}`,
      `<span style="color:${kdCol};font-weight:600">${p.deaths ? kd.toFixed(2) : p.kills > 0 ? p.kills.toFixed(2) : '—'}</span>`,
      `<span style="color:${kostCol}">${pct(p.kostRounds, p.rounds)}</span>`,
      `<span style="color:${entryCol}">${p.openingKills} / ${p.openingDeaths}</span>`,
      p.trades,
      objStr,
      clutchCell,
    ];
  });

  return (side ? '' : stats) + panelTable(
    'Lineup performance',
    '9-factor Siege Rating 2.0 · Click any rating pill for interactive breakdown',
    ['Player', 'Rnd', 'Rating', 'K – D', 'K/D', 'KOST', 'FK / FD', 'Trades', 'Obj', '1vX'],
    rows,
    `<span class="mono" style="font-size:11.5px;color:var(--text-muted)">${players.length} player${players.length === 1 ? '' : 's'}</span>`,
  );
}

export function score({ match, team }) {
  const own = match.finalScore['team' + team];
  const other = match.finalScore['team' + (1 - team)];
  return `<strong class="mono ${own > other ? 'team-win' : own < other ? 'team-loss' : ''}">${own} – ${other}</strong>`;
}

export function library(games, writable, recent) {
  const slice = games.slice(0, recent ? 5 : undefined);
  return panelTable(
    recent ? 'Recent replays' : 'Replay library',
    'Scores reflect the last recorded round · Select Review for 2D playback, heatmaps & scoreboards',
    ['Opponent', 'Type', 'Map', 'Score', 'Rounds', 'Actions'],
    slice.map((g) => {
      const own = Number(g.match.finalScore?.['team' + g.team] ?? 0);
      const other = Number(g.match.finalScore?.['team' + (1 - g.team)] ?? 0);
      const resTag = own > other
        ? '<span class="tag tag-good" style="margin-right:6px">W</span>'
        : own < other
          ? '<span class="tag tag-bad" style="margin-right:6px">L</span>'
          : '<span class="tag tag-neutral" style="margin-right:6px">D</span>';
      return [
        `<div><strong>${esc(g.opponent)}</strong><div class="mono" style="font-size:11px;color:var(--text-muted);margin-top:2px">${esc(g.match.dateLabel)}</div></div>`,
        `<span class="tag ${g.kind === 'Official' ? 'tag-atk' : 'tag-def'}">${esc(g.kind.toUpperCase())}</span>`,
        `<strong>${esc(cleanMap(g.match.map))}</strong>`,
        `${resTag}${score(g)}`,
        `<span class="mono">${g.match.rounds.length}R</span>${g.match.missingRoundNums.length ? `<div class="mono team-loss" style="font-size:10.5px">${g.match.missingRoundNums.length} missing</div>` : ''}`,
        `<div style="display:inline-flex;gap:6px;justify-content:flex-end">${button('review', 'Review', 'btn-sm btn-primary', g.id)}${writable ? button('edit', 'Edit', 'btn-sm', g.id) : ''}</div>`,
      ];
    }),
    `<span class="mono" style="font-size:11.5px;color:var(--text-muted)">${games.length} match${games.length === 1 ? '' : 'es'}</span>`,
  );
}

export function reviewHeader(game, mode, roundId) {
  const { rounds } = summarize([game]);
  return `
    <section class="panel">
      <div class="panel-header">
        <div class="team-review-left">
          ${button('back', '← Back', 'btn-sm btn-ghost')}
          <h2 class="team-review-title">
            <span>${esc(cleanMap(game.match.map))}</span>
            <span style="color:var(--text-muted);font-weight:500">vs</span>
            <span>${esc(game.opponent)}</span>
            ${score(game)}
            <span class="tag ${game.kind === 'Official' ? 'tag-atk' : 'tag-def'}">${esc(game.kind.toUpperCase())}</span>
          </h2>
        </div>
        <div class="segmented" role="group" aria-label="Review view">
          ${['2D replay', 'Heatmap', 'Scoreboard'].map((m) =>
            `<button type="button" data-action="view" data-id="${m}" class="${m === mode ? 'active' : ''}">${m}</button>`).join('')}
        </div>
      </div>
      <div class="team-rounds-strip">
        ${rounds.map(({ round, win, side, site, first }) => {
          const sideTag = side === 'attack' ? 'ATK' : side === 'defense' ? 'DEF' : '—';
          const sideCol = side === 'attack' ? 'var(--atk)' : side === 'defense' ? 'var(--def)' : 'var(--text-muted)';
          const firstCol = first === 'FK' ? 'var(--good)' : first === 'FD' ? 'var(--bad)' : 'var(--text-muted)';
          return `
            <button type="button" class="team-round-btn ${win === null ? '' : win ? 'team-win' : 'team-loss'}" data-action="round" data-id="${esc(round.id)}"
              aria-pressed="${round.id === roundId}" title="${esc(site)} · ${first || 'No opening'}">
              <span class="team-round-top mono">
                <span>R${round.roundNum}</span>
                <span style="color:${sideCol};font-size:10px">${sideTag}</span>
              </span>
              <span class="team-round-meta mono">
                <span>${win === null ? '—' : win ? 'WIN' : 'LOSS'}</span>
                ${first ? `<span style="color:${firstCol};font-weight:700">${first}</span>` : ''}
              </span>
            </button>
          `;
        }).join('')}
      </div>
    </section>
    <div id="review"></div>
  `;
}

export function reviewScoreboards(game) {
  const { match, team } = game;
  const an = computeAnalytics(match.rounds);
  const awards = computeMatchAwards(an.scoreboard, match.finalScore);

  const renderTeamBoard = (teamIdx, title, sub) => {
    const board = an.scoreboard.filter((p) => p.team === teamIdx);
    const rows = board.map((p) => {
      const name = match.identities.get(p.player) || p.player;
      const award = awards.byPlayer.get(p.player) || null;
      const kdCol = p.kd >= 1.15 ? 'var(--good)' : p.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)';
      const kostCol = p.kostPct >= 70 ? 'var(--good)' : p.kostPct < 50 ? 'var(--warn)' : 'var(--text-primary)';
      const entryCol = p.entryDiff > 0 ? 'var(--good)' : p.entryDiff < 0 ? 'var(--bad)' : 'var(--text-muted)';
      return [
        `<div class="player-cell"><span class="team-dot t${p.team}"></span><strong>${esc(name)}</strong>${renderAwardBadge(award, { compact: true })}</div>`,
        p.rounds,
        renderRatingPill(p.ratingDetail, { label: name }),
        `<strong>${p.kills}</strong> – ${p.deaths}`,
        `<span style="color:${kdCol};font-weight:600">${p.kd.toFixed(2)}</span>`,
        `${p.hsPct.toFixed(0)}%`,
        `<span style="color:${kostCol}">${p.kostPct.toFixed(0)}%</span>`,
        `<span style="color:${entryCol}">${p.openingKills}/${p.openingDeaths}</span>`,
        p.trades,
        p.plants + p.disables > 0 ? `${p.plants}P/${p.disables}D` : '—',
        p.clutchesWon > 0 ? `<span class="tag tag-good">${p.clutchesWon}W</span>` : p.clutchesAttempted > 0 ? `0/${p.clutchesAttempted}` : '—',
      ];
    });
    return panelTable(
      title,
      sub,
      ['Player', 'Rnd', 'Rating', 'K – D', 'K/D', 'HS%', 'KOST', 'Entry', 'Trades', 'Obj', '1vX'],
      rows,
    );
  };

  return overview([game])
    + renderTeamBoard(team, 'Your Lineup Scoreboard', `${esc(cleanMap(match.map))} · Full match telemetry with MVP/SVP & 9-factor Rating 2.0`)
    + renderTeamBoard(1 - team, `Opponent · ${esc(game.opponent)}`, 'Opposing team scoreboard');
}

export function details({ match, team, opponent, kind, version }, index, editing) {
  const ranked = /ranked/i.test(match.matchType);
  return `<fieldset class="team-stack">
    <legend>${esc(cleanMap(match.map))} · ${match.rounds.length} rounds</legend>
    <div class="team-note mono">${esc(match.dateLabel)} · ${esc(match.matchType)}${version && !editing ? ' · Existing replay' : ''}</div>
    ${editing ? '' : `<label class="inline"><input name="include${index}" type="checkbox" ${ranked ? '' : 'checked'}><span>Include this match ${ranked ? '(marked Ranked or unknown)' : ''}</span></label>`}
    <div class="team-stack" data-fields="${index}" ${!editing && ranked ? 'hidden' : ''}>
      <label>Opponent<input name="opponent${index}" maxlength="80" placeholder="Opponent team name" value="${esc(opponent)}"></label>
      <label>Match type<select name="kind${index}">${options([['Scrim', 'Scrim'], ['Official', 'Official']], kind)}</select></label>
      <strong style="font-size:12.5px;color:var(--text-primary)">Which lineup is yours?</strong>
      ${[0, 1].map((n) => {
        const names = lineup(match, n);
        return `<label class="inline"><input type="radio" name="side${index}" value="${n}" ${team === n ? 'checked' : ''} ${names.length ? '' : 'disabled'}>
          <span><strong>Team ${n + 1}</strong> · ${esc(match.teamNames[n])}<br><span style="color:var(--text-muted);font-size:11.5px">${esc(names.join(' · ') || 'No players')}</span></span></label>`;
      }).join('')}
    </div></fieldset>`;
}

export function members(workspace, info) {
  if (workspace.local) {
    return `
      <section class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Local Workspace</h2>
            <div class="panel-sub">Stored in this browser’s IndexedDB only</div>
          </div>
          <span class="tag tag-neutral mono">LOCAL</span>
        </div>
        <div class="panel-body">
          <p class="team-note">Only this browser has these replays. Shared teams have a separate library and membership list. Local replays are never uploaded automatically.</p>
        </div>
      </section>
    `;
  }
  if (info.role !== 'owner') {
    return `
      <section class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Team Access</h2>
            <div class="panel-sub">Your role is <strong>${esc(info.role)}</strong>. Only the workspace owner can invite or remove members.</div>
          </div>
          <span class="tag tag-def mono">${esc(String(info.role || '').toUpperCase())}</span>
        </div>
      </section>
    `;
  }

  const roleBadge = (r) => r === 'owner'
    ? '<span class="tag tag-atk mono">OWNER</span>'
    : r === 'editor'
      ? '<span class="tag tag-def mono">EDITOR</span>'
      : '<span class="tag tag-neutral mono">VIEWER</span>';

  const rows = [
    ...info.members.map((m) => [
      `<span class="mono">${esc(m.discordId)}</span>`,
      roleBadge(m.role),
      m.role === 'owner' ? '<span style="color:var(--text-muted)">—</span>' : button('remove', 'Remove', 'btn-sm team-danger', m.uid),
    ]),
    ...info.invites.map((i) => [
      `<span class="mono">${esc(i.discordId)}</span>`,
      `${roleBadge(i.role)} <span class="tag tag-warn mono" style="margin-left:4px">PENDING · ${esc(new Date(i.expires).toLocaleDateString())}</span>`,
      button('cancel-invite', 'Revoke', 'btn-sm', i.id),
    ]),
  ];

  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Invite a Teammate</h2>
          <div class="panel-sub">Ask your teammate for their numeric Discord user ID (shown in the top-right header after signing in). Invites stay active for 7 days.</div>
        </div>
      </div>
      <div class="panel-body">
        <form id="invite" class="team-invite-form">
          <input type="text" name="discordId" required inputmode="numeric" pattern="[1-9][0-9]{16,19}" maxlength="20" aria-label="Discord user ID" placeholder="Numeric Discord user ID (e.g. 123456789012345678)">
          <select name="role" aria-label="Permission">
            <option value="viewer">Viewer · review only</option>
            <option value="editor">Editor · add, edit &amp; delete</option>
          </select>
          <button class="btn btn-primary btn-sm">Create Invite</button>
        </form>
      </div>
    </section>
    ${panelTable('Team access', 'Members and pending invitations', ['Discord User ID', 'Role & Status', 'Access'], rows)}
  `;
}

export function reportPanel(games, day, side) {
  const report = scrimReport(games, day, side);
  if (!report) return '';
  const {days,current,maps,totals:t,entries,findings,picks} = report;
  return `<section class="panel scrim-report">
    <div class="panel-header"><div>
      <h2 class="panel-title">Post-scrim report</h2>
      <div class="panel-sub">${maps} map${maps === 1 ? '' : 's'} · ${t.played} completed rounds · ${side || 'both sides'}</div>
    </div><select aria-label="Scrim date" data-report-day>${options(days.map(d => [d,d]), current)}</select></div>
    <div class="report-grid">
      <div>
        <div class="report-metrics">
          ${side === 'defense' ? '' : ribbonCell('Attack win rate', t.attackWon, t.attack, 'var(--atk)')}
          ${side === 'attack' ? '' : ribbonCell('Defence win rate', t.defenseWon, t.defense, 'var(--def)')}
          ${ribbonCell('Entry conversion', entries.won, entries.played, 'auto', 'first kills converted')}
        </div>
        <h3>Key findings</h3>
        ${findings.map(f => `<p><strong>${esc(f.label)}</strong> ${esc(f.text)}</p>`).join('') ||
          '<p>No matching patterns in these completed rounds.</p>'}
      </div>
      <div><h3>Recommended rounds</h3>
      ${picks.map(({game,round,label}) => `<button type="button" class="report-pick" data-action="focus-round"
        data-id="${esc(game.id)}" data-round="${esc(round.id)}">
        <b class="mono">R${esc(String(round.roundNum).padStart(2,'0'))}</b>
        <span>${esc(label)}<small>${esc(cleanMap(game.match.map))} · vs ${esc(game.opponent)}</small></span>
        <span aria-hidden="true">▶</span></button>`).join('') ||
        '<p>No losses flagged for review.</p>'}
      </div>
    </div>
  </section>`;
}
