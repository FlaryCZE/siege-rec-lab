// render-matchlog.js — Proper Match Log with multi-folder onboarding dropzone,
// W/L perspective tracking, search/filters, round pip strip, and expandable full match box scores.

import { computeAnalytics } from './analytics.js?v=3';
import { resolvePlayerInMatch } from './profiles.js?v=3';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function renderMatchLogView(container, {
  dataset,
  state,
  getDisplayName,
  isTracked,
  onToggleTrack,
  onOpenProfile,
  onInspectMatch,
  onOpenReplay,
  onOpenHeatmap,
  onDeleteMatch,
  onOpenImport,
  onPickFolder,
  onPickRecFiles,
  onClearAll,
}) {
  const matches = dataset?.matches || [];

  // Clean empty onboarding state when 0 matches are imported
  if (matches.length === 0) {
    container.innerHTML = `
      <div class="empty-hero">
        <div class="empty-hero-inner">
          <div class="empty-hero-badge mono">100% LOCAL · GO WEBASSEMBLY .REC DECODER</div>
          <h2>Import Your Rainbow Six Siege Match Folders</h2>
          <p>
            Select your entire <code>MatchReplay</code> folder, drag multiple <code>Match-…</code> folders straight from File Explorer,
            or drop <code>recexport</code> CSV/JSON/XLSX folders anywhere on this window. Nothing is ever uploaded.
          </p>
          <div class="empty-hero-actions">
            <button class="btn btn-primary" id="ml-empty-folder">Select MatchReplay / Match Folder</button>
            <button class="btn" id="ml-empty-rec">Select .rec Files</button>
            <button class="btn btn-ghost" id="ml-empty-modal">More Import Options</button>
          </div>
          <div class="empty-hero-path mono">
            Tip: On Windows, point to C:\\Program Files (x86)\\Ubisoft\\Ubisoft Game Launcher\\games\\Tom Clancy's Rainbow Six Siege\\MatchReplay
          </div>
          <div class="empty-hero-tracked">
            <span style="color:var(--text-muted);font-size:12px">Tracked Player Profiles Ready:</span>
            ${state.trackedProfiles.map((name) => `
              <button class="profile-chip" data-open-prof="${esc(name)}">
                <span class="star-on">★</span>
                <strong>${esc(name)}</strong>
              </button>
            `).join('')}
          </div>
        </div>
      </div>
    `;
    container.querySelector('#ml-empty-folder').addEventListener('click', onPickFolder);
    container.querySelector('#ml-empty-rec').addEventListener('click', onPickRecFiles);
    container.querySelector('#ml-empty-modal').addEventListener('click', onOpenImport);
    container.querySelectorAll('[data-open-prof]').forEach((b) => {
      b.addEventListener('click', () => onOpenProfile(b.dataset.openProf));
    });
    return;
  }

  // Determine active perspective player for W/L badges (active tracked profile if present, else recorder)
  const perspectiveOptions = [];
  for (const tp of state.trackedProfiles) perspectiveOptions.push(tp);
  const firstRecorder = matches.find((m) => m.recordedBy)?.identities.get(matches.find((m) => m.recordedBy).recordedBy);
  if (firstRecorder && !perspectiveOptions.some((x) => x.toLowerCase() === firstRecorder.toLowerCase())) {
    perspectiveOptions.push(firstRecorder);
  }
  const activePersp = state.matchLog.perspective || perspectiveOptions[0] || '';

  // Enrich each match with quick analytics + perspective player stats
  const enriched = matches.map((m) => {
    const an = computeAnalytics(m.rounds);
    const resolved = activePersp ? resolvePlayerInMatch(m, activePersp) : null;
    const perspLabel = resolved?.label || m.recordedBy || '';
    const perspStats = perspLabel ? an.scoreboard.find((p) => p.player === perspLabel) : null;
    let perspTeam = null;
    if (perspLabel) {
      for (const r of m.rounds) {
        const po = r.playerMap.get(perspLabel);
        if (po && (po.team === 0 || po.team === 1)) { perspTeam = po.team; break; }
      }
    }
    const fs = m.finalScore || { team0: 0, team1: 0 };
    const myScore = perspTeam === 1 ? fs.team1 : fs.team0;
    const oppScore = perspTeam === 1 ? fs.team0 : fs.team1;
    let result = 'N';
    if (perspTeam !== null) {
      if (myScore > oppScore) result = 'W';
      else if (myScore < oppScore) result = 'L';
      else result = 'D';
    }
    const allNames = Array.from(m.identities.values());
    const allOps = Array.from(new Set(m.rounds.flatMap((r) => r.players.map((p) => p.operator))));
    return {
      match: m,
      an,
      perspLabel,
      perspName: resolved?.name || (perspLabel ? getDisplayName(perspLabel) : ''),
      perspStats,
      perspTeam,
      myScore,
      oppScore,
      result,
      searchHaystack: `${m.map} ${m.key} ${m.season} ${m.matchType} ${allNames.join(' ')} ${allOps.join(' ')}`.toLowerCase(),
    };
  });

  // Compute summary KPIs across all matches
  const wins = enriched.filter((e) => e.result === 'W').length;
  const losses = enriched.filter((e) => e.result === 'L').length;
  const draws = enriched.filter((e) => e.result === 'D').length;
  const totalRounds = matches.reduce((s, m) => s + m.rounds.length, 0);
  const perspK = enriched.reduce((s, e) => s + (e.perspStats?.kills || 0), 0);
  const perspD = enriched.reduce((s, e) => s + (e.perspStats?.deaths || 0), 0);
  const perspHS = enriched.reduce((s, e) => s + (e.perspStats?.headshots || 0), 0);
  const perspKostR = enriched.reduce((s, e) => s + (e.perspStats?.kostRounds || 0), 0);
  const perspR = enriched.reduce((s, e) => s + (e.perspStats?.rounds || 0), 0);

  // Filter & sort
  const mapsList = Array.from(new Set(matches.map((m) => m.map))).sort();
  const q = (state.matchLog.search || '').trim().toLowerCase();
  const mapFilter = state.matchLog.map || 'all';
  const resFilter = state.matchLog.result || 'all';
  const sortMode = state.matchLog.sort || 'newest';

  let filtered = enriched.filter((e) => {
    if (mapFilter !== 'all' && e.match.map !== mapFilter) return false;
    if (resFilter !== 'all' && e.result !== resFilter) return false;
    if (q && !e.searchHaystack.includes(q)) return false;
    return true;
  });

  filtered.sort((a, b) => {
    if (sortMode === 'oldest') return (a.match.timestamp || 0) - (b.match.timestamp || 0) || a.match.key.localeCompare(b.match.key);
    if (sortMode === 'map') return a.match.map.localeCompare(b.match.map);
    if (sortMode === 'rounds') return b.match.rounds.length - a.match.rounds.length;
    if (sortMode === 'kills') return (b.perspStats?.kills ?? b.an.kpis.totalKills) - (a.perspStats?.kills ?? a.an.kpis.totalKills);
    return (b.match.timestamp || 0) - (a.match.timestamp || 0) || b.match.key.localeCompare(a.match.key);
  });

  const cleanMap = (name) => String(name || 'Unknown').replace(/Y\d+$/, '');

  container.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Matches Logged</div>
        <div class="kpi-value">${matches.length}</div>
        <div class="kpi-sub">${totalRounds} total rounds parsed</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${activePersp ? `${esc(activePersp)} Record` : 'Match Record'}</div>
        <div class="kpi-value">${wins + losses + draws > 0 ? `<span style="color:var(--good)">${wins}W</span> – <span style="color:var(--bad)">${losses}L</span>${draws ? ` – ${draws}D` : ''}` : '—'}</div>
        <div class="kpi-sub">${wins + losses > 0 ? `${Math.round((wins / (wins + losses)) * 100)}% Win Rate` : 'Select a tracked player'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${activePersp ? 'Profile K/D' : 'Total Kills'}</div>
        <div class="kpi-value">${perspR > 0 ? (perspD ? (perspK / perspD).toFixed(2) : perspK.toFixed(2)) : enriched.reduce((s, e) => s + e.an.kpis.totalKills, 0)}</div>
        <div class="kpi-sub">${perspR > 0 ? `${perspK}K / ${perspD}D across ${perspR}R` : 'Across all logged matches'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${activePersp ? 'Profile HS %' : 'Overall HS %'}</div>
        <div class="kpi-value">${perspK > 0 ? `${((perspHS / perspK) * 100).toFixed(1)}%` : '—'}</div>
        <div class="kpi-sub">${perspHS} headshots</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${activePersp ? 'Profile KOST' : 'Maps Played'}</div>
        <div class="kpi-value">${perspR > 0 ? `${((perspKostR / perspR) * 100).toFixed(0)}%` : mapsList.length}</div>
        <div class="kpi-sub">${mapsList.length} unique map${mapsList.length === 1 ? '' : 's'}</div>
      </div>
      <div class="kpi-card" style="display:flex;flex-direction:column;justify-content:center;gap:6px">
        <button class="btn btn-primary btn-sm" id="ml-add-folder" style="width:100%">+ Add Match Folder</button>
        <button class="btn btn-sm btn-ghost" id="ml-clear-all" style="width:100%;color:var(--bad)">Clear All Matches</button>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header" style="gap:10px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <h2 class="panel-title">Match Log</h2>
          <span class="mono" style="font-size:12px;color:var(--text-muted)">${filtered.length} of ${matches.length} shown</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <input id="ml-search" type="text" placeholder="Search map, player, op…" value="${esc(state.matchLog.search || '')}" style="width:190px" />
          <select id="ml-map">
            <option value="all">All Maps</option>
            ${mapsList.map((mp) => `<option value="${esc(mp)}" ${mapFilter === mp ? 'selected' : ''}>${esc(cleanMap(mp))}</option>`).join('')}
          </select>
          <select id="ml-result">
            <option value="all" ${resFilter === 'all' ? 'selected' : ''}>All Results</option>
            <option value="W" ${resFilter === 'W' ? 'selected' : ''}>Wins Only</option>
            <option value="L" ${resFilter === 'L' ? 'selected' : ''}>Losses Only</option>
          </select>
          <select id="ml-sort">
            <option value="newest" ${sortMode === 'newest' ? 'selected' : ''}>Newest First</option>
            <option value="oldest" ${sortMode === 'oldest' ? 'selected' : ''}>Oldest First</option>
            <option value="kills" ${sortMode === 'kills' ? 'selected' : ''}>Most Kills</option>
            <option value="rounds" ${sortMode === 'rounds' ? 'selected' : ''}>Most Rounds</option>
            <option value="map" ${sortMode === 'map' ? 'selected' : ''}>Map A–Z</option>
          </select>
          ${perspectiveOptions.length > 0 ? `
            <select id="ml-persp" title="Compute Win/Loss & highlight stats for this player">
              ${perspectiveOptions.map((p) => `<option value="${esc(p)}" ${activePersp.toLowerCase() === p.toLowerCase() ? 'selected' : ''}>View as: ${esc(p)}</option>`).join('')}
            </select>
          ` : ''}
        </div>
      </div>

      <div class="panel-body" style="padding:12px">
        ${filtered.length === 0 ? '<div class="empty-state">No matches match your filter.</div>' : `
          <div class="match-log-list">
            ${filtered.map((item) => {
              const m = item.match;
              const isOpen = state.matchLog.expandedKey === m.key;
              const resClass = item.result === 'W' ? 'res-win' : item.result === 'L' ? 'res-loss' : 'res-neutral';
              const resLabel = item.result === 'W' ? 'WIN' : item.result === 'L' ? 'LOSS' : item.result === 'D' ? 'DRAW' : 'MATCH';
              const scoreText = item.perspTeam !== null ? `${item.myScore} – ${item.oppScore}` : `${m.finalScore.team0} – ${m.finalScore.team1}`;

              return `
                <div class="match-card ${resClass} ${isOpen ? 'expanded' : ''}">
                  <div class="match-card-main" data-toggle-match="${esc(m.key)}">
                    <div class="match-res-col">
                      <span class="res-pill ${resClass}">${resLabel}</span>
                      <div class="mono match-score">${scoreText}</div>
                    </div>

                    <div class="match-info-col">
                      <div class="match-title-row">
                        <strong>${esc(cleanMap(m.map))}</strong>
                        <span class="tag tag-neutral">${esc(m.matchType || 'Ranked')} · ${esc(m.mode || 'Bomb')}</span>
                        ${m.season ? `<span class="tag tag-neutral">${esc(m.season)}</span>` : ''}
                      </div>
                      <div class="match-meta-row mono">
                        <span>${esc(m.dateLabel)}</span>
                        <span>·</span>
                        <span>${m.rounds.length} rounds</span>
                        <span>·</span>
                        <span>${item.an.kpis.totalKills} kills</span>
                        ${item.an.kpis.plantCompleted ? `<span>· ${item.an.kpis.plantCompleted} plants</span>` : ''}
                      </div>
                      <div class="round-pips" title="Round-by-round winners (Amber = ATK, Cyan = DEF)">
                        ${item.an.roundSummaries.map((rs) => {
                          const myWon = item.perspTeam !== null ? rs.winnerTeam === item.perspTeam : rs.winnerSide === 'attack';
                          return `<span class="pip ${rs.winnerSide === 'attack' ? 'pip-atk' : 'pip-def'} ${item.perspTeam !== null ? (myWon ? 'pip-mine' : 'pip-opp') : ''}" title="R${rs.roundNum}: ${rs.winnerSide.toUpperCase()} (${rs.winCondition})"></span>`;
                        }).join('')}
                      </div>
                    </div>

                    <div class="match-player-col">
                      ${item.perspStats ? `
                        <div class="match-player-head">
                          <strong data-open-prof="${esc(item.perspName)}" class="link-inline" title="Open Player Profile">${esc(item.perspName)}</strong>
                          <span class="mono" style="color:${item.perspStats.kd >= 1.1 ? 'var(--good)' : item.perspStats.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">
                            ${item.perspStats.kills}–${item.perspStats.deaths} (${item.perspStats.kd.toFixed(2)})
                          </span>
                        </div>
                        <div class="mono match-player-sub">
                          ${item.perspStats.hsPct.toFixed(0)}% HS · ${item.perspStats.kostPct.toFixed(0)}% KOST · ${item.perspStats.openingKills}/${item.perspStats.openingDeaths} FK/FD
                        </div>
                        <div class="match-player-ops">${esc(item.perspStats.topOps.join(' · '))}</div>
                      ` : `
                        <div class="mono" style="font-size:12px;color:var(--text-muted)">
                          ${item.an.kpis.hsPct.toFixed(0)}% Match HS%
                        </div>
                        <div style="font-size:12px;color:var(--text-muted)">
                          ${activePersp ? `${esc(activePersp)} not in lobby` : `${m.identities.size || 10} players`}
                        </div>
                      `}
                    </div>

                    <div class="match-actions-col">
                      <button class="btn btn-sm" data-inspect-match="${esc(m.key)}">Inspect</button>
                      <button class="btn btn-sm btn-ghost" data-replay-match="${esc(m.rounds[0]?.id || '')}">Replay</button>
                      <button class="btn btn-sm btn-ghost" data-hm-match="${esc(m.key)}">Heatmap</button>
                      <button class="btn btn-sm btn-ghost btn-icon" data-del-match="${esc(m.key)}" title="Remove match from log" style="color:var(--text-muted)">✕</button>
                    </div>
                  </div>

                  ${isOpen ? renderExpandedMatchBox(m, item.an, { getDisplayName, isTracked }) : ''}
                </div>
              `;
            }).join('')}
          </div>
        `}
      </div>
    </div>
  `;

  // Wire controls
  container.querySelector('#ml-add-folder').addEventListener('click', onPickFolder);
  container.querySelector('#ml-clear-all').addEventListener('click', onClearAll);
  container.querySelector('#ml-search').addEventListener('input', (e) => {
    state.matchLog.search = e.target.value;
    renderMatchLogView(container, arguments[1]);
    const inp = container.querySelector('#ml-search');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  });
  container.querySelector('#ml-map').addEventListener('change', (e) => { state.matchLog.map = e.target.value; renderMatchLogView(container, arguments[1]); });
  container.querySelector('#ml-result').addEventListener('change', (e) => { state.matchLog.result = e.target.value; renderMatchLogView(container, arguments[1]); });
  container.querySelector('#ml-sort').addEventListener('change', (e) => { state.matchLog.sort = e.target.value; renderMatchLogView(container, arguments[1]); });
  const perspSel = container.querySelector('#ml-persp');
  if (perspSel) perspSel.addEventListener('change', (e) => { state.matchLog.perspective = e.target.value; renderMatchLogView(container, arguments[1]); });

  container.querySelectorAll('[data-toggle-match]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('[data-open-prof]')) return;
      const k = el.dataset.toggleMatch;
      state.matchLog.expandedKey = state.matchLog.expandedKey === k ? null : k;
      renderMatchLogView(container, arguments[1]);
    });
  });

  container.querySelectorAll('[data-inspect-match]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); onInspectMatch(b.dataset.inspectMatch); }));
  container.querySelectorAll('[data-replay-match]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); if (b.dataset.replayMatch) onOpenReplay(b.dataset.replayMatch); }));
  container.querySelectorAll('[data-hm-match]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); onOpenHeatmap(b.dataset.hmMatch); }));
  container.querySelectorAll('[data-del-match]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); onDeleteMatch(b.dataset.delMatch); }));
  container.querySelectorAll('[data-open-prof]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); onOpenProfile(b.dataset.openProf); }));
  container.querySelectorAll('[data-track-name]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); onToggleTrack(b.dataset.trackName); }));
  container.querySelectorAll('[data-open-round]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); onOpenReplay(b.dataset.openRound); }));
}

function renderExpandedMatchBox(match, an, { getDisplayName, isTracked }) {
  const team0 = an.scoreboard.filter((p) => p.team === 0);
  const team1 = an.scoreboard.filter((p) => p.team === 1);
  const renderTeamRows = (list, teamIdx) => list.map((p) => {
    const rawName = match.identities.get(p.player) || p.player;
    const shown = getDisplayName(p.player);
    const tracked = isTracked(rawName);
    return `
      <tr>
        <td>
          <div class="player-cell">
            <button class="star-btn ${tracked ? 'on' : ''}" data-track-name="${esc(rawName)}" title="${tracked ? 'Untrack player' : 'Track player profile'}">${tracked ? '★' : '☆'}</button>
            <span class="team-dot t${teamIdx}"></span>
            <strong class="link-inline" data-open-prof="${esc(rawName)}">${esc(shown)}</strong>
          </div>
        </td>
        <td style="color:var(--text-secondary)">${esc(p.topOps.join(', '))}</td>
        <td class="num"><strong>${p.kills}</strong></td>
        <td class="num">${p.deaths}</td>
        <td class="num">${p.kd.toFixed(2)}</td>
        <td class="num">${p.hsPct.toFixed(0)}%</td>
        <td class="num">${p.kostPct.toFixed(0)}%</td>
        <td class="num">${p.openingKills}/${p.openingDeaths}</td>
        <td class="num">${p.plants + p.disables > 0 ? `${p.plants}P/${p.disables}D` : '—'}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="match-drawer">
      <div class="round-strip" style="margin-bottom:12px">
        ${an.roundSummaries.map((rs) => `
          <button class="round-chip" style="min-width:96px;padding:6px 8px" data-open-round="${esc(rs.id)}">
            <div class="round-chip-top">
              <span>R${rs.roundNum}</span>
              <span class="tag ${rs.winnerSide === 'attack' ? 'tag-atk' : 'tag-def'}">${rs.winnerSide === 'attack' ? 'ATK' : 'DEF'}</span>
            </div>
            <div class="round-chip-meta">${esc(rs.winCondition)}</div>
          </button>
        `).join('')}
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Player (Click name for Profile · ★ Track)</th>
              <th>Operators</th>
              <th class="num">K</th>
              <th class="num">D</th>
              <th class="num">K/D</th>
              <th class="num">HS%</th>
              <th class="num">KOST</th>
              <th class="num">FK/FD</th>
              <th class="num">Obj</th>
            </tr>
          </thead>
          <tbody>
            ${renderTeamRows(team0, 0)}
            ${team1.length ? `<tr><td colspan="9" style="padding:3px 12px;background:var(--bg-base);font-size:11px;color:var(--text-muted)" class="mono">OPPOSING TEAM</td></tr>` : ''}
            ${renderTeamRows(team1, 1)}
          </tbody>
        </table>
      </div>
    </div>
  `;
}
