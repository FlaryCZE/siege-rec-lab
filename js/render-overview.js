// render-overview.js — Overview KPIs, sortable Scoreboard, Round Strip, Bomb Site Win Rates, Operator Icons & Telemetry Confidence

import { renderOperatorIcon } from './operators.js?v=25';
import { renderRankIcon } from './storage.js?v=25';
import { renderRatingPill, computeMatchAwards, renderAwardBadge } from './analytics.js?v=25';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function renderOverview(container, {
  analytics,
  rounds,
  activeMatch = null,
  matches = [],
  state,
  getDisplayName,
  getRawName,
  isRecordedBy,
  isTracked,
  onToggleTrack,
  onOpenProfile,
  onOpenReplay,
  onPickFolder,
}) {
  if (!rounds.length) {
    container.innerHTML = `
      <div class="panel">
        <div class="empty-state" style="padding:44px 20px">
          <div style="font-size:15px;color:var(--text-primary);font-weight:600;margin-bottom:6px">No matches imported yet</div>
          <div style="margin-bottom:14px">Import your <code>MatchReplay</code> folder or drag match folders onto this window to populate the scoreboard.</div>
          <button class="btn btn-primary btn-sm" id="ov-empty-import">Select MatchReplay / Match Folder</button>
        </div>
      </div>
    `;
    container.querySelector('#ov-empty-import').addEventListener('click', onPickFolder);
    return;
  }

  const { kpis, scoreboard, roundSummaries, operators, bans, bombSites = [] } = analytics;
  const sortKey = state.scoreboardSort?.key || 'rating';
  const sortDir = state.scoreboardSort?.dir || 'desc';

  // Single-match MVP / SVP awards (#1)
  const matchAwards = activeMatch?.finalScore
    ? computeMatchAwards(scoreboard, activeMatch.finalScore)
    : { byPlayer: new Map() };

  // Resolve logged lobby ranks (from single active match, or latest known rank per player across scoped matches)
  const activeLobbyRanks = activeMatch?.lobbyRanks || null;
  const multiRankByName = new Map();
  if (!activeLobbyRanks) {
    for (const m of matches || []) {
      const lr = m?.lobbyRanks;
      if (!lr?.byName) continue;
      for (const [k, v] of Object.entries(lr.byName)) {
        if (!multiRankByName.has(k) && v?.rankLabel) multiRankByName.set(k, v);
      }
    }
  }
  const lookupPlayerRank = (p) => {
    const rawName = getRawName ? getRawName(p.player) : p.player;
    if (activeLobbyRanks) {
      return activeLobbyRanks.byLabel?.[p.player]
        || activeLobbyRanks.byName?.[String(rawName).toLowerCase()]
        || null;
    }
    return multiRankByName.get(String(rawName).toLowerCase()) || null;
  };
  const hasAnyLobbyRank = scoreboard.some((p) => Boolean(lookupPlayerRank(p)?.rankLabel));

  const sortedBoard = [...scoreboard].sort((a, b) => {
    const av = a[sortKey] ?? 0;
    const bv = b[sortKey] ?? 0;
    if (typeof av === 'string') return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
    return sortDir === 'asc' ? av - bv : bv - av;
  });

  const fmtSec = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}s`);
  const fmtPct = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);

  const allWarnings = [];
  const confMap = new Map();
  const seasons = new Set();
  for (const r of rounds) {
    if (r.info.season) seasons.add(r.info.season);
    for (const [k, v] of Object.entries(r.info.confidence || {})) confMap.set(k, v);
    for (const w of r.info.warnings || []) {
      if (!allWarnings.includes(w)) allWarnings.push(w);
    }
  }

  const arrow = (key) => (sortKey === key ? (sortDir === 'desc' ? ' ↓' : ' ↑') : '');

  container.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Rounds Analyzed</div>
        <div class="kpi-value">${kpis.roundsCount}</div>
        <div class="kpi-sub"><span style="color:var(--atk)">${kpis.atkWins} ATK</span> · <span style="color:var(--def)">${kpis.defWins} DEF</span> (${fmtPct(kpis.atkWinPct)} ATK)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Headshot Rate</div>
        <div class="kpi-value">${fmtPct(kpis.hsPct)}</div>
        <div class="kpi-sub">${kpis.totalKills} total kills tracked</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Avg Time to Plant</div>
        <div class="kpi-value">${fmtSec(kpis.avgPlantSec)}</div>
        <div class="kpi-sub">${kpis.plantCompleted} plants · Median ${fmtSec(kpis.medianPlantSec)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Post-Plant Win %</div>
        <div class="kpi-value">${fmtPct(kpis.postPlantWinPct)}</div>
        <div class="kpi-sub">${kpis.plantCompleted}/${Math.max(kpis.plantAttempts, kpis.plantCompleted)} attempts completed</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Opening Kill Conv.</div>
        <div class="kpi-value">${fmtPct(kpis.openingConvPct)}</div>
        <div class="kpi-sub">Round wins after First Blood</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Trade Rate (&le;5s)</div>
        <div class="kpi-value">${fmtPct(kpis.tradeRatePct)}</div>
        <div class="kpi-sub">Deaths avenged within 5s</div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Round-by-Round Progression</h2>
          <div class="panel-sub">Click any round to open it directly in the 2D Tactical Replay</div>
        </div>
        <div class="mono" style="font-size:12px;color:var(--text-secondary)">
          ${Array.from(seasons).join(', ') || 'Unknown Season'}
        </div>
      </div>
      <div class="panel-body">
        <div class="round-strip">
          ${roundSummaries.map((rs) => `
            <button class="round-chip ${rs.isStatsCcFill ? 'cc-fill-chip' : ''}" ${rs.isStatsCcFill ? 'disabled' : `data-open-round="${esc(rs.id)}"`} title="${rs.isStatsCcFill ? `Round ${rs.roundNum} backfilled from stats.cc (disconnected — no .rec telemetry)` : `Open Round ${rs.roundNum} in 2D Replay${rs.bombSite ? ` (${rs.bombSite.label})` : ''}`}">
              <div class="round-chip-top">
                <span>${esc(rs.map.replace(/Y\d+$/, ''))} R${rs.roundNum}</span>
                <span class="tag ${rs.winnerSide === 'attack' ? 'tag-atk' : rs.winnerSide === 'defense' ? 'tag-def' : 'tag-neutral'}">
                  ${rs.winnerSide === 'attack' ? 'ATK' : rs.winnerSide === 'defense' ? 'DEF' : '—'}
                </span>
              </div>
              <div class="round-chip-score">${rs.scoreAfter ? `${rs.scoreAfter.team0} – ${rs.scoreAfter.team1}` : `R${rs.roundNum}`}</div>
              <div class="round-chip-meta">${rs.bombSite ? esc(rs.bombSite.short) : esc(rs.winCondition)}</div>
              <div class="round-chip-meta mono">${rs.killsCount}K${rs.isStatsCcFill ? ' · stats.cc' : rs.plantedSec !== null ? ` · Plant ${rs.plantedSec.toFixed(0)}s` : ''}</div>
            </button>
          `).join('')}
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Player Telemetry Scoreboard</h2>
          <div class="panel-sub">Click any Rating pill for 9-factor breakdown · Click player names for Profiles · Click headers to sort</div>
        </div>
        ${activeLobbyRanks?.avgRank ? `
          <div class="lobby-rank-chip mono">
            <span style="color:var(--text-muted)">Lobby Avg</span>
            ${renderRankIcon(activeLobbyRanks.avgRank.label, 17)}
            <strong style="color:${activeLobbyRanks.avgRank.color}">${esc(activeLobbyRanks.avgRank.label)}</strong>
            <span style="color:var(--text-muted)">(${activeLobbyRanks.avgRp} RP)</span>
            ${activeLobbyRanks.peakRank ? `<span style="color:var(--text-muted)">· Peak</span> ${renderRankIcon(activeLobbyRanks.peakRank.label, 16)} <span style="color:${activeLobbyRanks.peakRank.color}">${esc(activeLobbyRanks.peakRank.shortLabel || activeLobbyRanks.peakRank.label)}</span>` : ''}
          </div>
        ` : ''}
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th class="sortable ${sortKey === 'player' ? 'sorted' : ''}" data-sort="player">Player${arrow('player')}</th>
              ${hasAnyLobbyRank ? '<th>Rank</th>' : ''}
              <th>Top Operators</th>
              <th class="num sortable ${sortKey === 'rating' ? 'sorted' : ''}" data-sort="rating" title="SiegeGG-style 9-factor Rating 2.0 (1.00 = average)">Rating${arrow('rating')}</th>
              <th class="num sortable ${sortKey === 'rounds' ? 'sorted' : ''}" data-sort="rounds">Rnd${arrow('rounds')}</th>
              <th class="num sortable ${sortKey === 'kills' ? 'sorted' : ''}" data-sort="kills">K${arrow('kills')}</th>
              <th class="num sortable ${sortKey === 'deaths' ? 'sorted' : ''}" data-sort="deaths">D${arrow('deaths')}</th>
              <th class="num sortable ${sortKey === 'kd' ? 'sorted' : ''}" data-sort="kd">K/D${arrow('kd')}</th>
              <th class="num sortable ${sortKey === 'hsPct' ? 'sorted' : ''}" data-sort="hsPct">HS%${arrow('hsPct')}</th>
              <th class="num sortable ${sortKey === 'kostPct' ? 'sorted' : ''}" data-sort="kostPct">KOST${arrow('kostPct')}</th>
              <th class="num sortable ${sortKey === 'entryDiff' ? 'sorted' : ''}" data-sort="entryDiff">Entry${arrow('entryDiff')}</th>
              <th class="num sortable ${sortKey === 'trades' ? 'sorted' : ''}" data-sort="trades">Trades${arrow('trades')}</th>
              <th class="num sortable ${sortKey === 'clutchesWon' ? 'sorted' : ''}" data-sort="clutchesWon">1vX${arrow('clutchesWon')}</th>
              <th class="num sortable ${sortKey === 'plants' ? 'sorted' : ''}" data-sort="plants">Obj${arrow('plants')}</th>
              <th class="num sortable ${sortKey === 'adsPct' ? 'sorted' : ''}" data-sort="adsPct">ADS K%${arrow('adsPct')}</th>
              <th class="num sortable ${sortKey === 'reloadsPerRound' ? 'sorted' : ''}" data-sort="reloadsPerRound">Rel/R${arrow('reloadsPerRound')}</th>
            </tr>
          </thead>
          <tbody>
            ${sortedBoard.map((p) => {
              const rawName = getRawName ? getRawName(p.player) : p.player;
              const dispName = getDisplayName(p.player);
              const tracked = isTracked && isTracked(rawName);
              const isFocus = state.playerFilter === p.player || isRecordedBy(p.player) || tracked;
              const rk = hasAnyLobbyRank ? lookupPlayerRank(p) : null;
              const award = matchAwards.byPlayer.get(p.player) || null;
              const opsHtml = p.topOps.length
                ? `<div class="op-strip">${p.topOps.map((op) => `<span class="op-chip" title="${esc(op)}">${renderOperatorIcon(op, 18)}<span>${esc(op)}</span></span>`).join('')}</div>`
                : '—';
              return `
                <tr class="${isFocus ? 'highlight-row' : ''}">
                  <td>
                    <div class="player-cell">
                      <button class="star-btn ${tracked ? 'on' : ''}" data-track-name="${esc(rawName)}" title="${tracked ? 'Remove from tracked profiles' : 'Pin to tracked profiles'}">${tracked ? '★' : '☆'}</button>
                      <span class="team-dot t${p.team}"></span>
                      <strong class="link-inline" data-open-prof="${esc(rawName)}">${esc(dispName)}</strong>
                      ${renderAwardBadge(award, { compact: true })}
                      ${isRecordedBy(p.player) ? '<span class="you-pill">YOU</span>' : ''}
                    </div>
                  </td>
                  ${hasAnyLobbyRank ? `
                    <td>
                      ${rk?.rankLabel
                        ? `<span class="rank-inline mono" style="font-size:11.5px;color:${rk.color}" title="${esc(rk.rankLabel)}${rk.rpAfter ? ` (${rk.rpAfter} RP)` : ''}">${renderRankIcon(rk.rankLabel, 18)}<span>${esc(rk.shortLabel || rk.rankLabel)}</span>${rk.rpAfter ? `<span style="color:var(--text-muted);font-size:10.5px">${rk.rpAfter}</span>` : ''}</span>`
                        : '<span class="mono" style="font-size:11px;color:var(--text-muted)">—</span>'}
                    </td>
                  ` : ''}
                  <td style="color:var(--text-secondary)">${opsHtml}</td>
                  <td class="num">${renderRatingPill(p.ratingDetail, { label: dispName })}</td>
                  <td class="num">${p.rounds}</td>
                  <td class="num"><strong>${p.kills}</strong></td>
                  <td class="num">${p.deaths}</td>
                  <td class="num" style="color:${p.kd >= 1.15 ? 'var(--good)' : p.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${p.kd.toFixed(2)}</td>
                  <td class="num">${p.hsPct.toFixed(0)}%</td>
                  <td class="num" style="color:${p.kostPct >= 70 ? 'var(--good)' : p.kostPct < 50 ? 'var(--warn)' : 'var(--text-primary)'}">${p.kostPct.toFixed(0)}%</td>
                  <td class="num" style="color:${p.entryDiff > 0 ? 'var(--good)' : p.entryDiff < 0 ? 'var(--bad)' : 'var(--text-muted)'}">${p.openingKills}/${p.openingDeaths}</td>
                  <td class="num">${p.trades}</td>
                  <td class="num">${p.clutchesWon > 0 ? `<span class="tag tag-good">${p.clutchesWon}W</span>` : p.clutchesAttempted > 0 ? `0/${p.clutchesAttempted}` : '—'}</td>
                  <td class="num">${p.plants + p.disables > 0 ? `${p.plants}P/${p.disables}D` : '—'}</td>
                  <td class="num">${p.adsPct.toFixed(0)}%</td>
                  <td class="num">${p.reloadsPerRound.toFixed(1)}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>

    ${bombSites.length ? `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Bomb Site Win Rates (Auto-Detected)</h2>
            <div class="panel-sub">Attack vs. Defense conversion by bomb site inferred from defender spawns &amp; defuser plants</div>
          </div>
          <span class="mono" style="font-size:11.5px;color:var(--text-muted)">${bombSites.length} sites tracked</span>
        </div>
        <div class="table-wrap" style="max-height:260px;overflow-y:auto">
          <table>
            <thead>
              <tr>
                <th>Map</th>
                <th>Bomb Site</th>
                <th class="num">Rounds</th>
                <th>ATK vs DEF Split</th>
                <th class="num">ATK Win%</th>
                <th class="num">DEF Win%</th>
                <th class="num">Plant%</th>
              </tr>
            </thead>
            <tbody>
              ${bombSites.slice(0, 12).map((bs) => `
                <tr>
                  <td><strong>${esc(bs.map.replace(/Y\d+$/i, ''))}</strong></td>
                  <td><span class="tag tag-neutral mono" style="margin-right:6px;font-size:10px">${esc(bs.floor)}</span>${esc(bs.site)}</td>
                  <td class="num">${bs.rounds}</td>
                  <td style="min-width:130px">
                    <div class="site-split-bar" title="ATK ${bs.atkWins}W · DEF ${bs.defWins}W">
                      <div class="site-split-atk" style="width:${bs.atkWinPct.toFixed(1)}%"></div>
                      <div class="site-split-def" style="width:${bs.defWinPct.toFixed(1)}%"></div>
                    </div>
                  </td>
                  <td class="num" style="color:var(--atk)">${bs.atkWinPct.toFixed(0)}% <span class="mono" style="color:var(--text-muted);font-size:10.5px">(${bs.atkWins})</span></td>
                  <td class="num" style="color:var(--def)">${bs.defWinPct.toFixed(0)}% <span class="mono" style="color:var(--text-muted);font-size:10.5px">(${bs.defWins})</span></td>
                  <td class="num">${bs.plantPct.toFixed(0)}%</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    ` : ''}

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Operator Pick, Rating &amp; Impact</h2>
            <div class="panel-sub">Siege Rating 2.0, KOST, and Entry impact per operator across filtered rounds</div>
          </div>
        </div>
        <div class="table-wrap" style="max-height:360px;overflow:auto">
          <table class="compact-table">
            <thead>
              <tr>
                <th>Operator</th>
                <th>Side</th>
                <th class="num">Rnd</th>
                <th class="num">Win %</th>
                <th class="num" title="Per-operator Siege Rating 2.0">Rating</th>
                <th class="num">K/D</th>
                <th class="num">KOST</th>
                <th class="num">FK/FD</th>
              </tr>
            </thead>
            <tbody>
              ${operators.slice(0, 18).map((op) => `
                <tr>
                  <td>
                    <div class="op-cell">${renderOperatorIcon(op.operator, 20)}<strong>${esc(op.operator)}</strong></div>
                  </td>
                  <td><span class="tag ${op.side === 'attack' ? 'tag-atk' : 'tag-def'}">${op.side === 'attack' ? 'ATK' : op.side === 'defense' ? 'DEF' : esc(op.side || '?')}</span></td>
                  <td class="num">${op.picks}</td>
                  <td class="num" style="color:${op.winRate >= 55 ? 'var(--good)' : op.winRate <= 40 ? 'var(--bad)' : 'var(--text-primary)'}">${op.winRate.toFixed(0)}%</td>
                  <td class="num">${renderRatingPill(op.ratingDetail, { compact: true, label: op.operator })}</td>
                  <td class="num">${op.kd.toFixed(2)}</td>
                  <td class="num">${(op.kostPct || 0).toFixed(0)}%</td>
                  <td class="num" style="color:${(op.entryDiff || 0) > 0 ? 'var(--good)' : (op.entryDiff || 0) < 0 ? 'var(--bad)' : 'var(--text-muted)'}">${op.openingKills || 0}/${op.openingDeaths || 0}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Operator Bans &amp; Telemetry</h2>
            <div class="panel-sub">Match ban phase picks &amp; decoder health</div>
          </div>
          ${allWarnings.length
            ? `<span class="tag tag-warn mono">${allWarnings.length} warn</span>`
            : '<span class="tag tag-good mono">Verified</span>'}
        </div>
        <div class="panel-body">
          <div style="margin-bottom:14px">
            <div class="kpi-label" style="margin-bottom:8px">Match Bans</div>
            ${bans.length ? `
              <div style="display:flex;flex-wrap:wrap;gap:8px">
                ${bans.map((b) => `
                  <span class="tag ${b.side === 'attack' ? 'tag-atk' : b.side === 'defense' ? 'tag-def' : 'tag-neutral'}" style="padding:4px 10px 4px 6px;font-size:12px;display:inline-flex;align-items:center;gap:5px">
                    ${renderOperatorIcon(b.operator, 18)}${esc(b.operator)} ${b.count > 1 ? `×${b.count}` : ''}
                  </span>
                `).join('')}
              </div>
            ` : '<div style="color:var(--text-muted);font-size:13px">No operator bans recorded in round.json.</div>'}
          </div>

          <details class="diag-details" ${allWarnings.length ? 'open' : ''}>
            <summary>
              <span>Telemetry Diagnostics (${confMap.size} fields · ${allWarnings.length} warnings)</span>
              <span class="mono" style="font-size:10.5px;color:var(--text-muted)">Details ▾</span>
            </summary>
            <div class="diag-details-body">
              <div style="display:flex;flex-wrap:wrap;gap:6px">
                ${Array.from(confMap.entries()).slice(0, 12).map(([k, v]) => `
                  <span class="tag ${v === 'confirmed' ? 'tag-good' : v === 'deduced' ? 'tag-warn' : 'tag-neutral'}">
                    ${esc(k)}: ${esc(v)}
                  </span>
                `).join('') || '<span style="color:var(--text-muted);font-size:12px">No confidence tags present</span>'}
              </div>
              ${allWarnings.length ? `
                <div>
                  <div class="kpi-label" style="margin-bottom:6px;color:var(--warn)">Parser Warnings (${allWarnings.length})</div>
                  <ul style="margin:0;padding-left:18px;font-size:12px;color:var(--text-secondary)">
                    ${allWarnings.slice(0, 5).map((w) => `<li>${esc(w)}</li>`).join('')}
                  </ul>
                </div>
              ` : '<div style="font-size:12px;color:var(--good)">No parser warnings in active rounds.</div>'}
            </div>
          </details>
        </div>
      </div>
    </div>
  `;

  // Wire sorting, round-click, profile, and track events
  const argsObj = { analytics, rounds, activeMatch, matches, state, getDisplayName, getRawName, isRecordedBy, isTracked, onToggleTrack, onOpenProfile, onOpenReplay, onPickFolder };
  container.querySelectorAll('th.sortable').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (state.scoreboardSort?.key === key) {
        state.scoreboardSort.dir = state.scoreboardSort.dir === 'desc' ? 'asc' : 'desc';
      } else {
        state.scoreboardSort = { key, dir: 'desc' };
      }
      renderOverview(container, argsObj);
    });
  });

  container.querySelectorAll('[data-open-round]').forEach((btn) => {
    btn.addEventListener('click', () => onOpenReplay(btn.dataset.openRound));
  });
  container.querySelectorAll('[data-open-prof]').forEach((el) => {
    el.addEventListener('click', () => onOpenProfile && onOpenProfile(el.dataset.openProf));
  });
  container.querySelectorAll('[data-track-name]').forEach((btn) => {
    btn.addEventListener('click', () => onToggleTrack && onToggleTrack(btn.dataset.trackName));
  });
}
