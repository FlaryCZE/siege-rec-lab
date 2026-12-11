// render-weapons.js — Weapon Headshot Rate, Engagement Distance Brackets, ADS/Lean/Stance Mechanics, and Health Timeline

import { getPhaseBounds } from './analytics.js?v=16';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function renderWeaponsView(container, { analytics, rounds, state, getDisplayName }) {
  if (!rounds.length) {
    container.innerHTML = `<div class="panel"><div class="empty-state" style="padding:44px 20px">Import your <code>MatchReplay</code> folder to inspect weapon headshot rates, engagement distances, and health timelines.</div></div>`;
    return;
  }
  const { weapons, rangeBrackets, combatPosture } = analytics;
  const maxWeaponKills = Math.max(1, ...weapons.map((w) => w.kills));

  const totalAdsSamples = combatPosture.adsKills + combatPosture.hipKills;
  const adsPct = totalAdsSamples ? (combatPosture.adsKills / totalAdsSamples) * 100 : 0;
  const totalLean = combatPosture.leanLeft + combatPosture.leanCenter + combatPosture.leanRight;
  const totalStance = combatPosture.stanceStand + combatPosture.stanceCrouch + combatPosture.stanceProne;

  const activeRound = rounds.find((r) => r.id === state.healthRoundId) || rounds[0];
  if (activeRound) state.healthRoundId = activeRound.id;

  container.innerHTML = `
    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Headshot Rate by Weapon</h2>
            <div class="panel-sub">Top weapons sorted by kills · Amber bar = Headshot %</div>
          </div>
        </div>
        <div class="panel-body">
          ${weapons.length ? `
            <div class="bar-list">
              ${weapons.slice(0, 12).map((w) => `
                <div class="bar-row">
                  <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(w.weapon)}">
                    <strong>${esc(w.weapon)}</strong>
                    <div class="mono" style="font-size:11px;color:var(--text-muted)">${w.kills}K · ${w.headshots}HS</div>
                  </div>
                  <div class="bar-track">
                    <div class="bar-fill" style="width:${w.hsPct.toFixed(1)}%;background:${w.hsPct >= 60 ? 'var(--atk)' : 'var(--def)'}"></div>
                  </div>
                  <div class="mono" style="text-align:right;font-weight:600">${w.hsPct.toFixed(0)}% HS</div>
                </div>
              `).join('')}
            </div>
          ` : '<div class="empty-state">No weapon kill events match the current filters.</div>'}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Engagement Distance &amp; Gunfight Mechanics</h2>
            <div class="panel-sub">3D distance between killer &amp; victim at kill timestamp + posture.csv state</div>
          </div>
        </div>
        <div class="panel-body">
          <div class="kpi-label" style="margin-bottom:8px">Kills &amp; Headshot % by Range Bracket</div>
          <div class="bar-list" style="margin-bottom:18px">
            ${rangeBrackets.map((br) => {
              const maxBr = Math.max(1, ...rangeBrackets.map((x) => x.kills));
              const hs = br.kills ? (br.headshots / br.kills) * 100 : 0;
              return `
                <div class="bar-row" style="grid-template-columns:72px minmax(0,1fr) 118px">
                  <span class="mono" style="color:var(--text-secondary)">${br.label}</span>
                  <div class="bar-track">
                    <div class="bar-fill" style="width:${((br.kills / maxBr) * 100).toFixed(1)}%;background:var(--def)"></div>
                  </div>
                  <span class="mono" style="text-align:right;font-size:12px">${br.kills}K · <span style="color:var(--atk)">${hs.toFixed(0)}% HS</span></span>
                </div>
              `;
            }).join('')}
          </div>

          <div class="mechanics-grid-3">
            <div style="background:var(--bg-elevated);padding:10px 12px;border-radius:6px">
              <div class="kpi-label">ADS Kills</div>
              <div class="mono" style="font-size:20px;font-weight:700;color:var(--atk)">${adsPct.toFixed(0)}%</div>
              <div style="font-size:11px;color:var(--text-muted)">${combatPosture.adsKills} ADS / ${combatPosture.hipKills} Hip</div>
            </div>
            <div style="background:var(--bg-elevated);padding:10px 12px;border-radius:6px">
              <div class="kpi-label">Lean Split (L/C/R)</div>
              <div class="mono" style="font-size:15px;font-weight:700;margin-top:4px">
                ${totalLean ? `${Math.round((combatPosture.leanLeft / totalLean) * 100)}/${Math.round((combatPosture.leanCenter / totalLean) * 100)}/${Math.round((combatPosture.leanRight / totalLean) * 100)}` : '—'}
              </div>
              <div style="font-size:11px;color:var(--text-muted)">% leaning at kill</div>
            </div>
            <div style="background:var(--bg-elevated);padding:10px 12px;border-radius:6px">
              <div class="kpi-label">Stance (S/C/P)</div>
              <div class="mono" style="font-size:15px;font-weight:700;margin-top:4px">
                ${totalStance ? `${Math.round((combatPosture.stanceStand / totalStance) * 100)}/${Math.round((combatPosture.stanceCrouch / totalStance) * 100)}/${Math.round((combatPosture.stanceProne / totalStance) * 100)}` : '—'}
              </div>
              <div style="font-size:11px;color:var(--text-muted)">Stand / Crouch / Prone</div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Weapon Telemetry Table</h2>
          <div class="panel-sub">Complete per-weapon kills, headshots, average engagement distance, ADS %, and opening kills</div>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Weapon</th>
              <th class="num">Kills</th>
              <th class="num">Headshots</th>
              <th class="num">HS %</th>
              <th class="num">Avg Dist</th>
              <th class="num">ADS %</th>
              <th class="num">Opening Kills</th>
              <th style="width:180px">Kill Share</th>
            </tr>
          </thead>
          <tbody>
            ${weapons.map((w) => `
              <tr>
                <td><strong>${esc(w.weapon)}</strong></td>
                <td class="num">${w.kills}</td>
                <td class="num">${w.headshots}</td>
                <td class="num" style="color:${w.hsPct >= 55 ? 'var(--atk)' : 'var(--text-primary)'}">${w.hsPct.toFixed(1)}%</td>
                <td class="num">${w.avgDist !== null ? `${w.avgDist.toFixed(1)}m` : '—'}</td>
                <td class="num">${w.adsPct.toFixed(0)}%</td>
                <td class="num">${w.openingKills}</td>
                <td>
                  <div class="bar-track" style="height:7px">
                    <div class="bar-fill" style="width:${((w.kills / maxWeaponKills) * 100).toFixed(1)}%;background:var(--atk)"></div>
                  </div>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="8" class="empty-state">No weapon data.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>

    ${activeRound ? `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Health Over Time (health.csv)</h2>
            <div class="panel-sub">Step timeline of player HP, DBNOs, and eliminations across Action Phase</div>
          </div>
          <select id="wp-health-round" class="toolbar-control">
            ${rounds.map((r) => {
              const mapClean = String(r.info.map || 'Map').replace(/Y\d+$/i, '');
              const tsMatch = String(r.matchKey || '').match(/(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})/);
              const shortDt = tsMatch ? ` · ${tsMatch[2]}/${tsMatch[3]} ${tsMatch[4]}:${tsMatch[5]}` : '';
              return `<option value="${esc(r.id)}" ${r.id === activeRound.id ? 'selected' : ''}>${esc(mapClean)} R${r.roundNum}${esc(shortDt)}</option>`;
            }).join('')}
          </select>
        </div>
        <div class="panel-body">
          ${renderHealthTimelineSVG(activeRound, getDisplayName)}
        </div>
      </div>
    ` : ''}
  `;

  const sel = container.querySelector('#wp-health-round');
  if (sel) {
    sel.addEventListener('change', (e) => {
      state.healthRoundId = e.target.value;
      renderWeaponsView(container, { analytics, rounds, state, getDisplayName });
    });
  }
}

function renderHealthTimelineSVG(round, getDisplayName) {
  const { actionStart, endStart } = getPhaseBounds(round);
  const span = Math.max(10, endStart - actionStart);
  const W = 920;
  const H = 220;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const toX = (t) => padL + Math.max(0, Math.min(1, (t - actionStart) / span)) * plotW;
  const toY = (hp) => padT + (1 - Math.max(0, Math.min(140, hp)) / 140) * plotH;

  const byPlayer = new Map();
  for (const h of round.health) {
    if (!byPlayer.has(h.player)) byPlayer.set(h.player, []);
    byPlayer.get(h.player).push(h);
  }

  const paths = [];
  for (const p of round.players) {
    const arr = (byPlayer.get(p.player) || []).sort((a, b) => a.t - b.t);
    if (!arr.length) continue;
    const col = p.side === 'attack' ? '#ec9a29' : '#2fa0ea';
    let d = '';
    let prevY = toY(arr[0].health ?? 100);
    d += `M ${toX(Math.max(actionStart, arr[0].t)).toFixed(1)} ${prevY.toFixed(1)}`;
    for (let i = 1; i < arr.length; i++) {
      const x = toX(arr[i].t);
      const y = toY(arr[i].health ?? 0);
      d += ` L ${x.toFixed(1)} ${prevY.toFixed(1)} L ${x.toFixed(1)} ${y.toFixed(1)}`;
      prevY = y;
    }
    const lastHp = arr[arr.length - 1].health ?? 0;
    if (lastHp > 0) d += ` L ${toX(endStart).toFixed(1)} ${prevY.toFixed(1)}`;
    paths.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="1.8" stroke-opacity="0.72"><title>${esc(getDisplayName(p.player))} (${esc(p.operator)})</title></path>`);
  }

  return `
    <svg class="svg-chart" viewBox="0 0 ${W} ${H}" style="max-height:240px">
      ${[0, 25, 50, 75, 100, 125].map((hp) => `
        <line x1="${padL}" y1="${toY(hp)}" x2="${W - padR}" y2="${toY(hp)}" stroke="rgba(216,228,242,0.08)" stroke-dasharray="${hp === 100 ? '' : '3 3'}" />
        <text x="${padL - 8}" y="${toY(hp) + 4}" text-anchor="end" fill="#68778a" font-size="10.5" font-family="JetBrains Mono, monospace">${hp}</text>
      `).join('')}
      ${[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const x = padL + f * plotW;
        const sec = Math.round(f * span);
        return `<text x="${x}" y="${H - 8}" text-anchor="middle" fill="#68778a" font-size="10.5" font-family="JetBrains Mono, monospace">+${sec}s</text>`;
      }).join('')}
      ${paths.join('')}
    </svg>
    <div style="display:flex;gap:14px;font-size:12px;color:var(--text-secondary);margin-top:6px">
      <span><span class="team-dot t0" style="display:inline-block;margin-right:5px"></span>Attackers</span>
      <span><span class="team-dot t1" style="display:inline-block;margin-right:5px"></span>Defenders</span>
      <span style="color:var(--text-muted)">Hover any line for operator &amp; player</span>
    </div>
  `;
}
