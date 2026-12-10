// render-matchlog.js — Match Log separated by Season, with multi-alias perspective tracking
// (Flary.RJCT, UncleRemix + TotallyNotRemix), inline Ranked 2.0 RP logging, and expandable box scores.

import { computeAnalytics } from './analytics.js?v=7';
import { resolvePlayerInMatch } from './profiles.js?v=7';
import { getMatchRpDelta, seasonSortKey } from './storage.js?v=7';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function renderMatchLogView(container, args) {
  const {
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
    onSetSeason,
    onSetMatchRp,
    onOpenImport,
    onPickFolder,
    onPickRecFiles,
    onClearAll,
  } = args;

  const allMatches = dataset?.matches || [];

  // Clean empty onboarding state when 0 matches are imported
  if (allMatches.length === 0) {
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
            ${state.trackedProfiles.map((prof) => `
              <button class="profile-chip" data-open-prof="${esc(prof.name)}">
                <span class="star-on">★</span>
                <strong>${esc(prof.name)}</strong>
                ${prof.aliases?.length ? `<span class="mono" style="font-size:11px;color:var(--text-muted)">+${esc(prof.aliases.join(', '))}</span>` : ''}
              </button>
            `).join('')}
          </div>
        </div>
      </div>
    `;
    container.querySelector('#ml-empty-folder')?.addEventListener('click', onPickFolder);
    container.querySelector('#ml-empty-rec')?.addEventListener('click', onPickRecFiles);
    container.querySelector('#ml-empty-modal')?.addEventListener('click', onOpenImport);
    container.querySelectorAll('[data-open-prof]').forEach((b) => {
      b.addEventListener('click', () => onOpenProfile(b.dataset.openProf));
    });
    return;
  }

  // Seasons list across all matches (newest first)
  const seasonsList = Array.from(new Set(allMatches.map((m) => m.season || 'Unknown')))
    .sort((a, b) => seasonSortKey(b) - seasonSortKey(a));
  const seasonFilter = state.seasonFilter || 'all';
  const seasonMatches = seasonFilter === 'all'
    ? allMatches
    : allMatches.filter((m) => (m.season || 'Unknown') === seasonFilter);

  // Perspective profiles (supports multi-alias objects!)
  const perspectiveList = [...state.trackedProfiles];
  const firstRecMatch = allMatches.find((m) => m.recordedBy);
  const firstRecName = firstRecMatch?.identities.get(firstRecMatch.recordedBy);
  if (firstRecName && !perspectiveList.some((p) =>
    p.name.toLowerCase() === firstRecName.toLowerCase() ||
    (p.aliases || []).some((a) => a.toLowerCase() === firstRecName.toLowerCase()))) {
    perspectiveList.push({ name: firstRecName, aliases: [] });
  }

  const activePerspName = state.matchLog.perspective || perspectiveList[0]?.name || '';
  const activePerspObj = perspectiveList.find((p) => p.name.toLowerCase() === activePerspName.toLowerCase())
    || (activePerspName ? { name: activePerspName, aliases: [] } : null);

  // Enrich each match with analytics, perspective stats & manual RP delta
  const enriched = seasonMatches.map((m) => {
    const an = computeAnalytics(m.rounds);
    const resolved = activePerspObj ? resolvePlayerInMatch(m, activePerspObj) : null;
    const perspLabel = resolved?.label || (!activePerspObj ? m.recordedBy : '') || '';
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
    const rpDelta = activePerspObj ? getMatchRpDelta(state.rpStore, activePerspObj.name, m.key) : null;
    const allNames = Array.from(m.identities.values());
    const allOps = Array.from(new Set(m.rounds.flatMap((r) => r.players.map((p) => p.operator))));
    const playedHandle = resolved?.matchedHandle || (perspLabel ? getDisplayName(perspLabel) : '');
    const isAltHandle = Boolean(activePerspObj && playedHandle && playedHandle.toLowerCase() !== activePerspObj.name.toLowerCase());
    return {
      match: m,
      seasonKey: m.season || 'Unknown',
      an,
      perspLabel,
      perspDisplay: activePerspObj?.name || playedHandle,
      playedHandle,
      isAltHandle,
      perspStats,
      perspTeam,
      myScore,
      oppScore,
      result,
      rpDelta,
      searchHaystack: `${m.map} ${m.key} ${m.season} ${m.matchType} ${allNames.join(' ')} ${allOps.join(' ')}`.toLowerCase(),
    };
  });

  // Summary KPIs across active season filter
  const wins = enriched.filter((e) => e.result === 'W').length;
  const losses = enriched.filter((e) => e.result === 'L').length;
  const draws = enriched.filter((e) => e.result === 'D').length;
  const totalRounds = seasonMatches.reduce((s, m) => s + m.rounds.length, 0);
  const perspK = enriched.reduce((s, e) => s + (e.perspStats?.kills || 0), 0);
  const perspD = enriched.reduce((s, e) => s + (e.perspStats?.deaths || 0), 0);
  const perspHS = enriched.reduce((s, e) => s + (e.perspStats?.headshots || 0), 0);
  const perspKostR = enriched.reduce((s, e) => s + (e.perspStats?.kostRounds || 0), 0);
  const perspR = enriched.reduce((s, e) => s + (e.perspStats?.rounds || 0), 0);
  const netRp = enriched.reduce((s, e) => s + (e.rpDelta ?? 0), 0);
  const rpCount = enriched.filter((e) => e.rpDelta !== null).length;

  const mapsList = Array.from(new Set(seasonMatches.map((m) => m.map))).sort();
  const q = (state.matchLog.search || '').trim().toLowerCase();
  const mapFilter = state.matchLog.map || 'all';
  const resFilter = state.matchLog.result || 'all';
  const sortMode = state.matchLog.sort || 'newest';

  const filtered = enriched.filter((e) => {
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

  // Group by season when viewing All Seasons & sorted chronologically
  const groupBySeason = seasonFilter === 'all' && (sortMode === 'newest' || sortMode === 'oldest');
  const seasonGroups = [];
  if (groupBySeason) {
    const bySeason = new Map();
    for (const item of filtered) {
      if (!bySeason.has(item.seasonKey)) bySeason.set(item.seasonKey, []);
      bySeason.get(item.seasonKey).push(item);
    }
    const keys = Array.from(bySeason.keys()).sort((a, b) =>
      sortMode === 'oldest' ? seasonSortKey(a) - seasonSortKey(b) : seasonSortKey(b) - seasonSortKey(a));
    for (const k of keys) seasonGroups.push({ season: k, items: bySeason.get(k) });
  } else {
    seasonGroups.push({ season: null, items: filtered });
  }

  const cleanMap = (name) => String(name || 'Unknown').replace(/Y\d+$/, '');

  const renderMatchCard = (item) => {
    const m = item.match;
    const isOpen = state.matchLog.expandedKey === m.key;
    const resClass = item.result === 'W' ? 'res-win' : item.result === 'L' ? 'res-loss' : 'res-neutral';
    const resLabel = item.result === 'W' ? 'WIN' : item.result === 'L' ? 'LOSS' : item.result === 'D' ? 'DRAW' : 'MATCH';
    const scoreText = item.perspTeam !== null ? `${item.myScore} – ${item.oppScore}` : `${m.finalScore.team0} – ${m.finalScore.team1}`;
    const rpStr = item.rpDelta !== null ? (item.rpDelta > 0 ? `+${item.rpDelta}` : `${item.rpDelta}`) : '';
    const rpColor = item.rpDelta > 0 ? 'var(--good)' : item.rpDelta < 0 ? 'var(--bad)' : 'var(--text-secondary)';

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
              ${m.season ? `<span class="tag tag-def">${esc(m.season)}</span>` : ''}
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
                <strong data-open-prof="${esc(item.perspDisplay)}" class="link-inline" title="Open Player Profile">${esc(item.perspDisplay)}</strong>
                ${item.isAltHandle ? `<span class="tag tag-neutral" style="font-size:10px;padding:1px 5px">as ${esc(item.playedHandle)}</span>` : ''}
                <span class="mono" style="color:${item.perspStats.kd >= 1.1 ? 'var(--good)' : item.perspStats.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">
                  ${item.perspStats.kills}–${item.perspStats.deaths} (${item.perspStats.kd.toFixed(2)})
                </span>
              </div>
              <div class="mono match-player-sub">
                ${item.perspStats.hsPct.toFixed(0)}% HS · ${item.perspStats.kostPct.toFixed(0)}% KOST · ${item.perspStats.openingKills}/${item.perspStats.openingDeaths} FK/FD
              </div>
              <div class="match-player-ops">${esc(item.perspStats.topOps.join(' · '))}</div>
            ` : `
              <div class="mono" style="font-size:12px;color:var(--text-muted)">${item.an.kpis.hsPct.toFixed(0)}% Match HS%</div>
              <div style="font-size:12px;color:var(--text-muted)">${activePerspObj ? `${esc(activePerspObj.name)} not in lobby` : `${m.identities.size || 10} players`}</div>
            `}
          </div>

          <div class="match-actions-col">
            ${activePerspObj ? `
              <label class="rp-inline-box" title="Log manual RP gain/loss for ${esc(activePerspObj.name)} in this match (e.g. +38 or -19)">
                <span class="mono">RP</span>
                <input type="text" class="rp-input mono" data-rp-match="${esc(m.key)}" value="${esc(rpStr)}" placeholder="±RP" style="color:${rpColor}" />
              </label>
            ` : ''}
            <button class="btn btn-sm" data-inspect-match="${esc(m.key)}">Inspect</button>
            <button class="btn btn-sm btn-ghost" data-replay-match="${esc(m.rounds[0]?.id || '')}">Replay</button>
            <button class="btn btn-sm btn-ghost" data-hm-match="${esc(m.key)}">Heatmap</button>
            <button class="btn btn-sm btn-ghost btn-icon" data-del-match="${esc(m.key)}" title="Remove match from log" style="color:var(--text-muted)">✕</button>
          </div>
        </div>

        ${isOpen ? renderExpandedMatchBox(m, item.an, { getDisplayName, isTracked }) : ''}
      </div>
    `;
  };

  container.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">${seasonFilter === 'all' ? 'Matches Logged' : `${esc(seasonFilter)} Matches`}</div>
        <div class="kpi-value">${seasonMatches.length}</div>
        <div class="kpi-sub">${totalRounds} rounds · ${seasonsList.length} season${seasonsList.length === 1 ? '' : 's'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${activePerspObj ? `${esc(activePerspObj.name)} Record` : 'Match Record'}</div>
        <div class="kpi-value">${wins + losses + draws > 0 ? `<span style="color:var(--good)">${wins}W</span> – <span style="color:var(--bad)">${losses}L</span>${draws ? ` – ${draws}D` : ''}` : '—'}</div>
        <div class="kpi-sub">${wins + losses > 0 ? `${Math.round((wins / (wins + losses)) * 100)}% Win Rate` : 'Select a tracked player'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${activePerspObj ? 'Profile K/D' : 'Total Kills'}</div>
        <div class="kpi-value">${perspR > 0 ? (perspD ? (perspK / perspD).toFixed(2) : perspK.toFixed(2)) : enriched.reduce((s, e) => s + e.an.kpis.totalKills, 0)}</div>
        <div class="kpi-sub">${perspR > 0 ? `${perspK}K / ${perspD}D · ${perspK ? ((perspHS / perspK) * 100).toFixed(0) : 0}% HS` : 'Across matches'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${activePerspObj ? 'Profile KOST' : 'Maps Played'}</div>
        <div class="kpi-value">${perspR > 0 ? `${((perspKostR / perspR) * 100).toFixed(0)}%` : mapsList.length}</div>
        <div class="kpi-sub">${mapsList.length} unique map${mapsList.length === 1 ? '' : 's'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Logged Net RP</div>
        <div class="kpi-value" style="color:${rpCount ? (netRp >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--text-muted)'}">${rpCount ? `${netRp >= 0 ? '+' : ''}${netRp}` : '—'}</div>
        <div class="kpi-sub">${rpCount ? `${rpCount} match${rpCount === 1 ? '' : 'es'} logged` : 'Enter ±RP on match rows'}</div>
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
          <span class="mono" style="font-size:12px;color:var(--text-muted)">${filtered.length} of ${seasonMatches.length} shown</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <input id="ml-search" type="text" placeholder="Search map, player, op…" value="${esc(state.matchLog.search || '')}" style="width:175px" />
          <select id="ml-season" aria-label="Filter Match Log by Season">
            <option value="all">All Seasons (${seasonsList.length})</option>
            ${seasonsList.map((sn) => `<option value="${esc(sn)}" ${seasonFilter === sn ? 'selected' : ''}>${esc(sn)}</option>`).join('')}
          </select>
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
          ${perspectiveList.length > 0 ? `
            <select id="ml-persp" title="Compute Win/Loss & highlight stats for this player profile">
              ${perspectiveList.map((p) => {
                const label = p.aliases?.length ? `${p.name} (+${p.aliases.length})` : p.name;
                return `<option value="${esc(p.name)}" ${activePerspObj?.name.toLowerCase() === p.name.toLowerCase() ? 'selected' : ''}>View as: ${esc(label)}</option>`;
              }).join('')}
            </select>
          ` : ''}
        </div>
      </div>

      <div class="panel-body" style="padding:12px">
        ${filtered.length === 0 ? '<div class="empty-state">No matches match your filter.</div>' : `
          <div class="match-log-list">
            ${seasonGroups.map((grp) => {
              if (!grp.season) return grp.items.map(renderMatchCard).join('');
              const gw = grp.items.filter((x) => x.result === 'W').length;
              const gl = grp.items.filter((x) => x.result === 'L').length;
              const gRp = grp.items.reduce((s, x) => s + (x.rpDelta ?? 0), 0);
              const gRpCnt = grp.items.filter((x) => x.rpDelta !== null).length;
              return `
                <div class="season-divider">
                  <div style="display:flex;align-items:center;gap:8px">
                    <span class="tag tag-def" style="font-size:12px;padding:3px 9px">${esc(grp.season)}</span>
                    <span class="mono" style="font-size:12px;color:var(--text-secondary)">${grp.items.length} match${grp.items.length === 1 ? '' : 'es'}</span>
                    ${gw + gl > 0 ? `<span class="mono" style="font-size:12px"><span style="color:var(--good)">${gw}W</span>–<span style="color:var(--bad)">${gl}L</span> (${Math.round((gw / (gw + gl)) * 100)}%)</span>` : ''}
                    ${gRpCnt ? `<span class="mono" style="font-size:12px;color:${gRp >= 0 ? 'var(--good)' : 'var(--bad)'}">${gRp >= 0 ? '+' : ''}${gRp} RP</span>` : ''}
                  </div>
                  <button class="btn btn-sm btn-ghost" data-only-season="${esc(grp.season)}" style="padding:2px 8px;font-size:11px">Filter to ${esc(grp.season)}</button>
                </div>
                ${grp.items.map(renderMatchCard).join('')}
              `;
            }).join('')}
          </div>
        `}
      </div>
    </div>
  `;

  // Wire controls
  container.querySelector('#ml-add-folder')?.addEventListener('click', onPickFolder);
  container.querySelector('#ml-clear-all')?.addEventListener('click', onClearAll);
  container.querySelector('#ml-search')?.addEventListener('input', (e) => {
    state.matchLog.search = e.target.value;
    renderMatchLogView(container, args);
    const inp = container.querySelector('#ml-search');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  });
  container.querySelector('#ml-season')?.addEventListener('change', (e) => onSetSeason(e.target.value));
  container.querySelector('#ml-map')?.addEventListener('change', (e) => { state.matchLog.map = e.target.value; renderMatchLogView(container, args); });
  container.querySelector('#ml-result')?.addEventListener('change', (e) => { state.matchLog.result = e.target.value; renderMatchLogView(container, args); });
  container.querySelector('#ml-sort')?.addEventListener('change', (e) => { state.matchLog.sort = e.target.value; renderMatchLogView(container, args); });
  container.querySelector('#ml-persp')?.addEventListener('change', (e) => { state.matchLog.perspective = e.target.value; renderMatchLogView(container, args); });

  container.querySelectorAll('[data-only-season]').forEach((b) => {
    b.addEventListener('click', () => onSetSeason(b.dataset.onlySeason));
  });

  container.querySelectorAll('.rp-input').forEach((inp) => {
    inp.addEventListener('click', (e) => e.stopPropagation());
    const commit = () => {
      const raw = inp.value.trim().replace(/^\+/, '');
      if (activePerspObj) onSetMatchRp(activePerspObj.name, inp.dataset.rpMatch, raw === '' ? null : Number(raw));
    };
    inp.addEventListener('change', commit);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
  });

  container.querySelectorAll('[data-toggle-match]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('input') || e.target.closest('label') || e.target.closest('[data-open-prof]')) return;
      const k = el.dataset.toggleMatch;
      state.matchLog.expandedKey = state.matchLog.expandedKey === k ? null : k;
      renderMatchLogView(container, args);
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
