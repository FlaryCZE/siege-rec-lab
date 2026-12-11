// render-pacing.js — Throw & Clutch Audit (#1), Time-to-Plant Distribution, Round Pacing Bars & Bombsite Clusters

import { renderOperatorIcon } from './operators.js?v=21';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtActionClock(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `+${m}:${String(r).padStart(2, '0')}`;
}

export function renderPacingView(container, args) {
  const { analytics, state, getDisplayName, onOpenReplay } = args;
  if (!analytics.roundSummaries.length) {
    container.innerHTML = `<div class="panel"><div class="empty-state" style="padding:44px 20px">Import your <code>MatchReplay</code> folder to analyze throw/clutch swings, time-to-plant, action pacing, and bombsite clusters.</div></div>`;
    return;
  }
  const { kpis, plantTimings, roundSummaries, siteClusters, roundSwings = [] } = analytics;
  const fmtSec = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}s`);
  const maxActionDur = Math.max(180, ...roundSummaries.map((r) => r.actionDuration));

  const swingFilter = state?.pacingSwingFilter || 'all';
  const throwsCount = roundSwings.filter((s) => s.type === 'throw').length;
  const clutchesCount = roundSwings.filter((s) => s.type === 'clutch').length;
  const visibleSwings = swingFilter === 'all'
    ? roundSwings
    : roundSwings.filter((s) => s.type === swingFilter);

  // Build 30s action-phase plant timing buckets (0-30s, 30-60s, ..., 150-180s+)
  const buckets = [
    { label: '0–30s', min: 0, max: 30, count: 0, atkWins: 0 },
    { label: '30–60s', min: 30, max: 60, count: 0, atkWins: 0 },
    { label: '60–90s', min: 60, max: 90, count: 0, atkWins: 0 },
    { label: '90–120s', min: 90, max: 120, count: 0, atkWins: 0 },
    { label: '120–150s', min: 120, max: 150, count: 0, atkWins: 0 },
    { label: '150s+', min: 150, max: 999, count: 0, atkWins: 0 },
  ];
  for (const pt of plantTimings) {
    for (const b of buckets) {
      if (pt.secFromAction >= b.min && pt.secFromAction < b.max) {
        b.count++;
        if (pt.winnerSide === 'attack') b.atkWins++;
        break;
      }
    }
  }
  const maxBucket = Math.max(1, ...buckets.map((b) => b.count));

  const fbSecs = roundSummaries.map((r) => r.firstBloodSec).filter((v) => v !== null);
  const avgFbSec = fbSecs.length ? fbSecs.reduce((a, b) => a + b, 0) / fbSecs.length : null;

  container.innerHTML = `
    <div class="kpi-grid kpi-grid-5">
      <div class="kpi-card">
        <div class="kpi-label">Man-Adv Throws</div>
        <div class="kpi-value" style="color:${throwsCount ? 'var(--bad)' : 'var(--good)'}">${throwsCount}</div>
        <div class="kpi-sub">≥2-man leads lost (5v3, 4v2…)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">1vX Clutches Won</div>
        <div class="kpi-value" style="color:${clutchesCount ? 'var(--good)' : 'var(--text-primary)'}">${clutchesCount}</div>
        <div class="kpi-sub">1v2+ solo round conversions</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Avg Time to Plant</div>
        <div class="kpi-value">${fmtSec(kpis.avgPlantSec)}</div>
        <div class="kpi-sub">Fastest: ${fmtSec(kpis.fastestPlantSec)} · ${kpis.plantCompleted}P</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Post-Plant ATK Win</div>
        <div class="kpi-value" style="color:var(--atk)">${kpis.postPlantWinPct !== null ? `${kpis.postPlantWinPct.toFixed(0)}%` : '—'}</div>
        <div class="kpi-sub">${kpis.plantCompleted}/${Math.max(kpis.plantAttempts, kpis.plantCompleted)} attempts completed</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Avg First Blood</div>
        <div class="kpi-value">${fmtSec(avgFbSec)}</div>
        <div class="kpi-sub">Opening duel timing</div>
      </div>
    </div>

    <!-- Throw & Clutch Audit (#1) -->
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Throw &amp; Clutch Audit</h2>
          <div class="panel-sub">Every ≥2-man advantage throw and 1vX clutch — click Jump to open 2D Replay right before the swing</div>
        </div>
        <div class="segmented" role="group" aria-label="Filter round swings">
          <button data-swing-filter="all" class="${swingFilter === 'all' ? 'active' : ''}">All (${roundSwings.length})</button>
          <button data-swing-filter="throw" class="${swingFilter === 'throw' ? 'active-atk' : ''}">Throws (${throwsCount})</button>
          <button data-swing-filter="clutch" class="${swingFilter === 'clutch' ? 'active-def' : ''}">Clutches (${clutchesCount})</button>
        </div>
      </div>
      <div class="table-wrap" style="max-height:320px;overflow-y:auto">
        ${visibleSwings.length ? `
          <table>
            <thead>
              <tr>
                <th>Swing</th>
                <th>Round</th>
                <th>Situation</th>
                <th>Key Player</th>
                <th>Outcome</th>
                <th class="num">Swing Time</th>
                <th class="num">Review</th>
              </tr>
            </thead>
            <tbody>
              ${visibleSwings.map((sw) => {
                const isClutch = sw.type === 'clutch';
                const mapClean = String(sw.map || '').replace(/Y\d+$/i, '');
                const dispPlayer = sw.player ? getDisplayName(sw.player) : '—';
                const opKnown = sw.playerOp && !/^(unknown|disconnected)$/i.test(sw.playerOp);
                return `
                  <tr class="clickable-row" data-open-round="${esc(sw.roundId)}" data-jump-t="${sw.jumpTime.toFixed(1)}">
                    <td>
                      <span class="tag ${isClutch ? 'tag-good' : 'tag-bad'}">${isClutch ? 'CLUTCH' : 'THROW'}</span>
                    </td>
                    <td>
                      <strong>${esc(mapClean)} R${sw.roundNum}</strong>
                      ${sw.bombSite ? `<div class="mono" style="font-size:10.5px;color:var(--text-muted)">${esc(sw.bombSite.short)}</div>` : ''}
                    </td>
                    <td>
                      <span class="mono" style="font-weight:700;color:${isClutch ? 'var(--good)' : 'var(--bad)'}">${esc(sw.situation)}</span>
                      <span class="tag ${isClutch ? (sw.winnerSide === 'attack' ? 'tag-atk' : 'tag-def') : (sw.loserSide === 'attack' ? 'tag-atk' : 'tag-def')}" style="margin-left:5px;font-size:9.5px;padding:1px 5px">
                        ${isClutch ? `${sw.winnerSide.toUpperCase()} WON` : `${sw.loserSide.toUpperCase()} THREW`}
                      </span>
                    </td>
                    <td>
                      <div class="op-cell">
                        ${opKnown ? renderOperatorIcon(sw.playerOp, 18) : ''}
                        <strong>${esc(dispPlayer)}</strong>
                        ${sw.killsInSwing > 0 ? `<span class="tag tag-neutral mono" style="font-size:10px;padding:1px 5px">${sw.killsInSwing}K</span>` : ''}
                      </div>
                    </td>
                    <td style="font-size:12px;color:var(--text-secondary)">${esc(sw.winCondition)}</td>
                    <td class="num" style="color:var(--text-secondary)">${fmtActionClock(sw.secFromAction)}</td>
                    <td class="num">
                      <button class="btn btn-xs btn-atk-soft" data-open-round="${esc(sw.roundId)}" data-jump-t="${sw.jumpTime.toFixed(1)}" title="Open 2D Replay 3s before the swing">Jump ↗</button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        ` : `
          <div class="empty-state" style="padding:22px">
            No ${swingFilter === 'throw' ? 'man-advantage throws' : swingFilter === 'clutch' ? '1v2+ clutches' : 'major throws or clutches'} detected in the filtered rounds.
          </div>
        `}
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Time-to-Plant Distribution</h2>
            <div class="panel-sub">Elapsed seconds from Action Phase start until defuser is planted</div>
          </div>
        </div>
        <div class="panel-body">
          ${plantTimings.length ? `
            <div class="bar-list">
              ${buckets.map((b) => `
                <div class="bar-row" style="grid-template-columns:68px minmax(0,1fr) 136px">
                  <span class="mono" style="color:var(--text-secondary)">${b.label}</span>
                  <div class="bar-track">
                    <div class="bar-fill" style="width:${((b.count / maxBucket) * 100).toFixed(1)}%;background:var(--atk)"></div>
                  </div>
                  <span class="mono" style="text-align:right;font-size:12px;white-space:nowrap">${b.count} plant${b.count === 1 ? '' : 's'}${b.count ? ` (${Math.round((b.atkWins / b.count) * 100)}% W)` : ''}</span>
                </div>
              `).join('')}
            </div>

            <div class="table-wrap" style="margin-top:16px;border-top:1px solid var(--border-subtle);padding-top:10px">
              <table>
                <thead>
                  <tr>
                    <th>Round</th>
                    <th>Planter</th>
                    <th class="num">Action +t</th>
                    <th>Outcome</th>
                  </tr>
                </thead>
                <tbody>
                  ${plantTimings.map((pt) => `
                    <tr class="clickable-row" data-open-round="${esc(pt.roundId)}" data-jump-t="${Math.max(0, pt.t - 3).toFixed(1)}">
                      <td class="mono">${esc(pt.map.replace(/Y\d+$/, ''))} R${pt.roundNum}</td>
                      <td><strong>${esc(getDisplayName(pt.player))}</strong></td>
                      <td class="num" style="color:var(--atk)">${pt.secFromAction.toFixed(1)}s</td>
                      <td>
                        <span class="tag ${pt.disabled ? 'tag-def' : pt.winnerSide === 'attack' ? 'tag-atk' : 'tag-neutral'}">
                          ${pt.disabled ? 'Disabled' : pt.winnerSide === 'attack' ? 'ATK Win' : 'DEF Win'}
                        </span>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : '<div class="empty-state">No completed defuser plants in filtered rounds.</div>'}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Deduced Bombsite Clusters</h2>
            <div class="panel-sub">Spatial clusters of plant coordinates (x, y, z) since replays omit site names</div>
          </div>
        </div>
        <div class="panel-body">
          ${siteClusters.length ? `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Cluster</th>
                    <th>Map / Floor</th>
                    <th class="num">Center (X, Y)</th>
                    <th class="num">Plants</th>
                    <th class="num">ATK Win %</th>
                  </tr>
                </thead>
                <tbody>
                  ${siteClusters.map((cl) => `
                    <tr>
                      <td><strong>${esc(cl.label)}</strong></td>
                      <td>${esc(cl.map.replace(/Y\d+$/, ''))} · <span class="tag tag-neutral">${esc(cl.floor)}</span></td>
                      <td class="num">(${cl.x.toFixed(1)}, ${cl.y.toFixed(1)})</td>
                      <td class="num">${cl.count}</td>
                      <td class="num" style="color:var(--atk)">${Math.round((cl.atkWins / cl.count) * 100)}%</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : '<div class="empty-state">No plant coordinates available to cluster bombsites.</div>'}
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Action-Phase Round Pacing Timeline</h2>
          <div class="panel-sub">Red dot = First Blood · Green diamond = Defuser Planted · Click any row to watch replay</div>
        </div>
      </div>
      <div class="panel-body">
        <div style="display:flex;flex-direction:column;gap:4px">
          ${roundSummaries.map((rs) => {
            const barW = Math.min(100, (rs.actionDuration / maxActionDur) * 100);
            const fbPct = rs.firstBloodSec !== null ? Math.min(100, (rs.firstBloodSec / maxActionDur) * 100) : null;
            const plPct = rs.plantedSec !== null ? Math.min(100, (rs.plantedSec / maxActionDur) * 100) : null;
            return `
              <div class="pacing-row" data-open-round="${esc(rs.id)}">
                <div class="mono" style="font-size:12px">
                  <strong>${esc(rs.map.replace(/Y\d+$/, ''))} R${rs.roundNum}</strong>
                  <span class="tag ${rs.winnerSide === 'attack' ? 'tag-atk' : 'tag-def'}" style="margin-left:6px">${rs.winnerSide === 'attack' ? 'ATK' : 'DEF'}</span>
                </div>
                <div style="position:relative;height:18px;background:var(--bg-input);border-radius:4px;border:1px solid var(--border-subtle)">
                  <div style="position:absolute;left:0;top:0;bottom:0;width:${barW.toFixed(1)}%;background:${rs.winnerSide === 'attack' ? 'rgba(236,154,41,0.22)' : 'rgba(47,160,234,0.22)'};border-radius:4px"></div>
                  ${fbPct !== null ? `<span title="First Blood at +${rs.firstBloodSec.toFixed(1)}s" style="position:absolute;left:${fbPct.toFixed(1)}%;top:50%;width:8px;height:8px;border-radius:50%;background:var(--bad);transform:translate(-50%,-50%);border:1.5px solid #0b0e13"></span>` : ''}
                  ${plPct !== null ? `<span title="Planted at +${rs.plantedSec.toFixed(1)}s" style="position:absolute;left:${plPct.toFixed(1)}%;top:50%;width:9px;height:9px;background:var(--good);transform:translate(-50%,-50%) rotate(45deg);border:1.5px solid #0b0e13"></span>` : ''}
                </div>
                <div class="mono" style="text-align:right;font-size:12px;color:var(--text-secondary)">
                  ${rs.actionDuration.toFixed(0)}s · ${esc(rs.winCondition)}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-swing-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state) state.pacingSwingFilter = btn.dataset.swingFilter;
      renderPacingView(container, args);
    });
  });

  container.querySelectorAll('[data-open-round]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const jt = el.dataset.jumpT !== undefined ? Number(el.dataset.jumpT) : null;
      onOpenReplay(el.dataset.openRound, Number.isFinite(jt) ? jt : null);
    });
  });
}
