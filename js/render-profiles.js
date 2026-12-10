// render-profiles.js — Dedicated Player Profiles view for tracking exact players (e.g., Flary.RJCT)
// across matches with ATK/DEF splits, match trend SVG, signature weapons/operators, maps, and Combat DNA.

import { computePlayerProfile, getAllKnownPlayers } from './profiles.js?v=3';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function renderProfilesView(container, {
  dataset,
  state,
  onSelectProfile,
  onAddTracked,
  onRemoveTracked,
  onInspectMatch,
  onOpenPlayerHeatmap,
  onPickFolder,
}) {
  const tracked = state.trackedProfiles || ['Flary.RJCT'];
  const knownPlayers = getAllKnownPlayers(dataset);
  const activeQuery = state.activeProfile || tracked[0] || knownPlayers[0]?.name || 'Flary.RJCT';
  state.activeProfile = activeQuery;

  // Quick summary for each tracked chip
  const trackedSummaries = tracked.map((name) => {
    const prof = computePlayerProfile(dataset, name);
    return { name, prof };
  });

  const profile = computePlayerProfile(dataset, activeQuery);
  const isPinned = tracked.some((t) => t.toLowerCase() === activeQuery.toLowerCase());

  container.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Tracked Player Profiles</h2>
          <div class="panel-sub">Pin yourself, your stack, or rivals to track exact stats across every imported match</div>
        </div>
        <form id="prof-add-form" style="display:flex;gap:6px;align-items:center">
          <input id="prof-add-input" list="known-players-dl" type="text" placeholder="Add player name (e.g. Flary.RJCT)…" style="width:220px" />
          <datalist id="known-players-dl">
            ${knownPlayers.map((kp) => `<option value="${esc(kp.name)}"></option>`).join('')}
          </datalist>
          <button type="submit" class="btn btn-primary btn-sm">+ Track</button>
        </form>
      </div>
      <div class="panel-body" style="padding:12px 16px">
        <div class="tracked-grid">
          ${trackedSummaries.map(({ name, prof }) => {
            const active = name.toLowerCase() === activeQuery.toLowerCase();
            return `
              <div class="tracked-card ${active ? 'active' : ''}" data-select-prof="${esc(name)}">
                <div class="tracked-card-top">
                  <div style="display:flex;align-items:center;gap:6px;min-width:0">
                    <span class="star-on">★</span>
                    <strong style="overflow:hidden;text-overflow:ellipsis">${esc(prof.found ? prof.displayName : name)}</strong>
                  </div>
                  <button class="btn-unpin" data-unpin-prof="${esc(name)}" title="Remove from tracked">✕</button>
                </div>
                ${prof.found ? `
                  <div class="mono tracked-card-stats">
                    <span>${prof.matchesWon}W–${prof.matchesLost}L</span>
                    <span>·</span>
                    <span style="color:${prof.overall.kd >= 1.1 ? 'var(--good)' : prof.overall.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${prof.overall.kd.toFixed(2)} K/D</span>
                    <span>·</span>
                    <span>${prof.overall.kostPct.toFixed(0)}% KOST</span>
                  </div>
                ` : `
                  <div style="font-size:11px;color:var(--text-muted);margin-top:4px">
                    ${dataset.matches.length ? 'Not found in imported matches' : 'Ready — import replays to populate'}
                  </div>
                `}
              </div>
            `;
          }).join('')}
        </div>

        ${knownPlayers.length > 0 ? `
          <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border-subtle);display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-right:4px">Lobby Players:</span>
            ${knownPlayers.slice(0, 18).map((kp) => `
              <button class="pill-player ${kp.name.toLowerCase() === activeQuery.toLowerCase() ? 'active' : ''}" data-select-prof="${esc(kp.name)}">
                ${esc(kp.name)}${kp.isRecorder ? ' <span class="you-pill">YOU</span>' : ''} <span class="mono" style="color:var(--text-muted)">(${kp.matches}M)</span>
              </button>
            `).join('')}
          </div>
        ` : ''}
      </div>
    </div>

    ${!profile.found ? `
      <div class="panel">
        <div class="panel-body" style="padding:36px 20px;text-align:center">
          <div class="mono" style="font-size:12px;color:var(--atk);margin-bottom:6px">TRACKED PROFILE READY</div>
          <h3 style="margin:0 0 8px 0;font-family:var(--font-display);font-size:20px">${esc(activeQuery)}</h3>
          <p style="margin:0 auto 18px;max-width:480px;color:var(--text-secondary);font-size:13px">
            ${dataset.matches.length === 0
              ? `No matches imported yet. Select your <code>MatchReplay</code> folder to automatically track <strong>${esc(activeQuery)}</strong> across all your matches.`
              : `No match in the current log contains a player named <strong>${esc(activeQuery)}</strong>. Make sure <em>"Read player names from local .rec headers"</em> was checked on import (or export with <code>-with-identity</code>).`}
          </p>
          <button class="btn btn-primary btn-sm" id="prof-import-btn">Select MatchReplay / Match Folder</button>
        </div>
      </div>
    ` : renderLoadedProfile(profile, isPinned)}
  `;

  // Wire events
  container.querySelector('#prof-add-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = container.querySelector('#prof-add-input');
    const val = inp.value.trim();
    if (!val) return;
    onAddTracked(val);
    inp.value = '';
  });

  container.querySelectorAll('[data-select-prof]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-unpin-prof]')) return;
      onSelectProfile(el.dataset.selectProf);
    });
  });

  container.querySelectorAll('[data-unpin-prof]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onRemoveTracked(btn.dataset.unpinProf);
    });
  });

  const impBtn = container.querySelector('#prof-import-btn');
  if (impBtn) impBtn.addEventListener('click', onPickFolder);

  const hmBtn = container.querySelector('#prof-open-hm');
  if (hmBtn) hmBtn.addEventListener('click', () => onOpenPlayerHeatmap(profile.primaryLabel));

  const pinBtn = container.querySelector('#prof-pin-toggle');
  if (pinBtn) pinBtn.addEventListener('click', () => {
    if (isPinned) onRemoveTracked(profile.displayName);
    else onAddTracked(profile.displayName);
  });

  container.querySelectorAll('[data-inspect-match]').forEach((el) => {
    el.addEventListener('click', () => onInspectMatch(el.dataset.inspectMatch));
  });
}

function renderLoadedProfile(p, isPinned) {
  const ov = p.overall;
  const atk = p.attack;
  const def = p.defense;
  const maxBr = Math.max(1, ...p.rangeBrackets.map((b) => b.kills));
  const totalLean = p.posture.leanLeft + p.posture.leanCenter + p.posture.leanRight;
  const totalStance = p.posture.stand + p.posture.crouch + p.posture.prone;

  return `
    <div class="panel">
      <div class="panel-body profile-hero">
        <div class="profile-hero-left">
          <div class="profile-avatar mono">${esc(p.displayName.slice(0, 2).toUpperCase())}</div>
          <div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <h2 style="margin:0;font-family:var(--font-display);font-size:22px;letter-spacing:-0.02em">${esc(p.displayName)}</h2>
              <span class="tag tag-good">${p.matchesWon}W – ${p.matchesLost}L${p.matchesDrawn ? ` – ${p.matchesDrawn}D` : ''} (${p.matchWinPct.toFixed(0)}%)</span>
              <span class="tag tag-neutral">${p.matchesCount} Match${p.matchesCount === 1 ? '' : 'es'} · ${ov.rounds} Rounds</span>
            </div>
            <div class="mono" style="font-size:12px;color:var(--text-secondary);margin-top:5px">
              ${ov.kills} Kills · ${ov.deaths} Deaths · ${ov.kpr.toFixed(2)} KPR · Avg Engagement ${p.avgKillDist !== null ? `${p.avgKillDist.toFixed(1)}m` : '—'}
            </div>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-sm" id="prof-pin-toggle">${isPinned ? '★ Tracked' : '☆ Track Profile'}</button>
          ${p.primaryLabel ? `<button class="btn btn-primary btn-sm" id="prof-open-hm">View Death Heatmap</button>` : ''}
        </div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">K/D Ratio</div>
        <div class="kpi-value" style="color:${ov.kd >= 1.15 ? 'var(--good)' : ov.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${ov.kd.toFixed(2)}</div>
        <div class="kpi-sub">${ov.kills}K / ${ov.deaths}D (${ov.kpr.toFixed(2)} KPR)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Headshot %</div>
        <div class="kpi-value" style="color:var(--atk)">${ov.hsPct.toFixed(1)}%</div>
        <div class="kpi-sub">${ov.headshots} headshots</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">KOST %</div>
        <div class="kpi-value" style="color:${ov.kostPct >= 70 ? 'var(--good)' : 'var(--text-primary)'}">${ov.kostPct.toFixed(0)}%</div>
        <div class="kpi-sub">${ov.srvPct.toFixed(0)}% survived · ${ov.trades} trades</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Entry (FK / FD)</div>
        <div class="kpi-value" style="color:${ov.entryDiff > 0 ? 'var(--good)' : ov.entryDiff < 0 ? 'var(--bad)' : 'var(--text-primary)'}">${ov.entryDiff >= 0 ? '+' : ''}${ov.entryDiff}</div>
        <div class="kpi-sub">${ov.openingKills} First Kills · ${ov.openingDeaths} First Deaths</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Clutches (1vX)</div>
        <div class="kpi-value">${ov.clutchesWon}</div>
        <div class="kpi-sub">${ov.clutchesAttempted} clutch situations</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Objectives</div>
        <div class="kpi-value">${ov.plants + ov.disables}</div>
        <div class="kpi-sub">${ov.plants} Plants · ${ov.disables} Disables</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Attack vs Defense Splits</h2>
            <div class="panel-sub">Side-by-side performance across ${atk.rounds} ATK &amp; ${def.rounds} DEF rounds</div>
          </div>
        </div>
        <div class="panel-body">
          <div class="split-grid">
            <div class="split-box atk">
              <div class="split-box-head"><span class="tag tag-atk">ATTACK</span><span class="mono">${atk.rounds}R · ${atk.roundWinPct.toFixed(0)}% W</span></div>
              <div class="split-metrics">
                <div><span>K/D</span><strong class="mono">${atk.kd.toFixed(2)}</strong></div>
                <div><span>HS %</span><strong class="mono">${atk.hsPct.toFixed(0)}%</strong></div>
                <div><span>KOST</span><strong class="mono">${atk.kostPct.toFixed(0)}%</strong></div>
                <div><span>Entry</span><strong class="mono">${atk.openingKills}/${atk.openingDeaths}</strong></div>
                <div><span>Plants</span><strong class="mono">${atk.plants}</strong></div>
                <div><span>Survive</span><strong class="mono">${atk.srvPct.toFixed(0)}%</strong></div>
              </div>
            </div>
            <div class="split-box def">
              <div class="split-box-head"><span class="tag tag-def">DEFENSE</span><span class="mono">${def.rounds}R · ${def.roundWinPct.toFixed(0)}% W</span></div>
              <div class="split-metrics">
                <div><span>K/D</span><strong class="mono">${def.kd.toFixed(2)}</strong></div>
                <div><span>HS %</span><strong class="mono">${def.hsPct.toFixed(0)}%</strong></div>
                <div><span>KOST</span><strong class="mono">${def.kostPct.toFixed(0)}%</strong></div>
                <div><span>Entry</span><strong class="mono">${def.openingKills}/${def.openingDeaths}</strong></div>
                <div><span>Disables</span><strong class="mono">${def.disables}</strong></div>
                <div><span>Survive</span><strong class="mono">${def.srvPct.toFixed(0)}%</strong></div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Match-by-Match Trend</h2>
            <div class="panel-sub">Amber line = K/D · Cyan line = KOST% (right axis) · Dot fill = Win/Loss</div>
          </div>
        </div>
        <div class="panel-body">
          ${renderTrendSVG(p.matchHistory)}
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Signature Weapons</h2>
            <div class="panel-sub">Personal weapon kills, headshot rate, and engagement range</div>
          </div>
        </div>
        <div class="table-wrap" style="max-height:300px;overflow-y:auto">
          <table>
            <thead>
              <tr>
                <th>Weapon</th>
                <th class="num">Kills</th>
                <th class="num">HS %</th>
                <th class="num">Avg Dist</th>
                <th class="num">ADS %</th>
              </tr>
            </thead>
            <tbody>
              ${p.weapons.slice(0, 12).map((w) => `
                <tr>
                  <td><strong>${esc(w.weapon)}</strong></td>
                  <td class="num">${w.kills}</td>
                  <td class="num" style="color:var(--atk)">${w.hsPct.toFixed(0)}%</td>
                  <td class="num">${w.avgDist !== null ? `${w.avgDist.toFixed(1)}m` : '—'}</td>
                  <td class="num">${w.adsPct.toFixed(0)}%</td>
                </tr>
              `).join('') || '<tr><td colspan="5" class="empty-state">No weapon kills recorded yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Signature Operators</h2>
            <div class="panel-sub">Most-played operators across Attack &amp; Defense</div>
          </div>
        </div>
        <div class="table-wrap" style="max-height:300px;overflow-y:auto">
          <table>
            <thead>
              <tr>
                <th>Operator</th>
                <th>Side</th>
                <th class="num">Rounds</th>
                <th class="num">Win %</th>
                <th class="num">K/D</th>
                <th class="num">HS %</th>
              </tr>
            </thead>
            <tbody>
              ${p.operators.slice(0, 12).map((o) => `
                <tr>
                  <td><strong>${esc(o.operator)}</strong></td>
                  <td><span class="tag ${o.side === 'attack' ? 'tag-atk' : 'tag-def'}">${esc(o.side)}</span></td>
                  <td class="num">${o.picks}</td>
                  <td class="num" style="color:${o.winPct >= 55 ? 'var(--good)' : o.winPct <= 40 ? 'var(--bad)' : 'var(--text-primary)'}">${o.winPct.toFixed(0)}%</td>
                  <td class="num">${o.kd.toFixed(2)}</td>
                  <td class="num">${o.hsPct.toFixed(0)}%</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Map Performance</h2>
            <div class="panel-sub">Record, K/D, HS%, and KOST% per map</div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Map</th>
                <th class="num">W–L</th>
                <th class="num">Rnd W%</th>
                <th class="num">K/D</th>
                <th class="num">HS %</th>
                <th class="num">KOST</th>
              </tr>
            </thead>
            <tbody>
              ${p.maps.map((m) => `
                <tr>
                  <td><strong>${esc(m.map.replace(/Y\d+$/, ''))}</strong></td>
                  <td class="num">${m.wins}–${m.losses}</td>
                  <td class="num">${m.roundWinPct.toFixed(0)}%</td>
                  <td class="num" style="color:${m.kd >= 1.1 ? 'var(--good)' : m.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${m.kd.toFixed(2)}</td>
                  <td class="num">${m.hsPct.toFixed(0)}%</td>
                  <td class="num">${m.kostPct.toFixed(0)}%</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Combat DNA &amp; Habits</h2>
            <div class="panel-sub">Gunfight range, ADS discipline, leaning, reloads, and intel time</div>
          </div>
        </div>
        <div class="panel-body">
          <div class="bar-list" style="margin-bottom:14px">
            ${p.rangeBrackets.map((br) => `
              <div class="bar-row" style="grid-template-columns:64px minmax(0,1fr) 108px">
                <span class="mono" style="color:var(--text-secondary)">${br.label}</span>
                <div class="bar-track"><div class="bar-fill" style="width:${((br.kills / maxBr) * 100).toFixed(1)}%;background:var(--def)"></div></div>
                <span class="mono" style="text-align:right;font-size:12px">${br.kills}K · ${br.kills ? Math.round((br.headshots / br.kills) * 100) : 0}% HS</span>
              </div>
            `).join('')}
          </div>
          <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;padding-top:10px;border-top:1px solid var(--border-subtle)">
            <div class="mini-stat"><span>ADS Kills</span><strong class="mono">${ov.adsPct.toFixed(0)}%</strong></div>
            <div class="mini-stat"><span>Lean L/C/R</span><strong class="mono">${totalLean ? `${Math.round((p.posture.leanLeft / totalLean) * 100)}/${Math.round((p.posture.leanCenter / totalLean) * 100)}/${Math.round((p.posture.leanRight / totalLean) * 100)}` : '—'}</strong></div>
            <div class="mini-stat"><span>Crouch K%</span><strong class="mono">${totalStance ? `${Math.round((p.posture.crouch / totalStance) * 100)}%` : '—'}</strong></div>
            <div class="mini-stat"><span>Cam/Drone</span><strong class="mono">${ov.camWatchSec.toFixed(0)}s</strong></div>
          </div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">${esc(p.displayName)} — Match History</h2>
          <div class="panel-sub">Click any match row to inspect its full round breakdown</div>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Result</th>
              <th>Map</th>
              <th>Date</th>
              <th>Operators</th>
              <th class="num">Score</th>
              <th class="num">K–D</th>
              <th class="num">K/D</th>
              <th class="num">HS %</th>
              <th class="num">KOST</th>
              <th class="num">Entry</th>
            </tr>
          </thead>
          <tbody>
            ${[...p.matchHistory].reverse().map((mh) => `
              <tr data-inspect-match="${esc(mh.matchKey)}" style="cursor:pointer">
                <td><span class="tag ${mh.result === 'W' ? 'tag-good' : mh.result === 'L' ? 'tag-bad' : 'tag-neutral'}">${mh.result}</span></td>
                <td><strong>${esc(mh.map.replace(/Y\d+$/, ''))}</strong></td>
                <td class="mono" style="color:var(--text-secondary)">${esc(mh.dateLabel)}</td>
                <td style="color:var(--text-secondary)">${esc(mh.topOps.join(', '))}</td>
                <td class="num">${esc(mh.scoreStr)}</td>
                <td class="num"><strong>${mh.kills}–${mh.deaths}</strong></td>
                <td class="num" style="color:${mh.kd >= 1.1 ? 'var(--good)' : mh.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${mh.kd.toFixed(2)}</td>
                <td class="num">${mh.hsPct.toFixed(0)}%</td>
                <td class="num">${mh.kostPct.toFixed(0)}%</td>
                <td class="num">${mh.openingKills}/${mh.openingDeaths}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderTrendSVG(history) {
  if (!history.length) return '<div class="empty-state">No matches to plot.</div>';
  const W = 520;
  const H = 178;
  const padL = 34;
  const padR = 36;
  const padT = 16;
  const padB = 28;
  const pw = W - padL - padR;
  const ph = H - padT - padB;
  const maxKd = Math.max(2.5, ...history.map((h) => h.kd));
  const xAt = (i) => history.length === 1 ? padL + pw / 2 : padL + (i / (history.length - 1)) * pw;
  const yKd = (v) => padT + (1 - Math.min(maxKd, v) / maxKd) * ph;
  const yKost = (v) => padT + (1 - Math.min(100, v) / 100) * ph;

  const kdPath = history.map((h, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yKd(h.kd).toFixed(1)}`).join(' ');
  const kostPath = history.map((h, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yKost(h.kostPct).toFixed(1)}`).join(' ');

  return `
    <svg class="svg-chart" viewBox="0 0 ${W} ${H}">
      ${[0, 1, 2].map((v) => v <= maxKd ? `
        <line x1="${padL}" y1="${yKd(v)}" x2="${W - padR}" y2="${yKd(v)}" stroke="rgba(216,228,242,0.08)" stroke-dasharray="${v === 1 ? '' : '3 3'}" />
        <text x="${padL - 6}" y="${yKd(v) + 4}" text-anchor="end" fill="#68778a" font-size="10" font-family="JetBrains Mono, monospace">${v.toFixed(1)}</text>
      ` : '').join('')}
      <text x="${W - padR + 6}" y="${yKost(100) + 4}" fill="#2fa0ea" font-size="9.5" font-family="JetBrains Mono, monospace">100%</text>
      <text x="${W - padR + 6}" y="${yKost(50) + 4}" fill="#2fa0ea" font-size="9.5" font-family="JetBrains Mono, monospace">50%</text>
      ${history.length > 1 ? `<path d="${kostPath}" fill="none" stroke="#2fa0ea" stroke-width="2" stroke-opacity="0.75" />` : ''}
      ${history.length > 1 ? `<path d="${kdPath}" fill="none" stroke="#ec9a29" stroke-width="2.2" />` : ''}
      ${history.map((h, i) => `
        <circle cx="${xAt(i).toFixed(1)}" cy="${yKd(h.kd).toFixed(1)}" r="4.5" fill="${h.result === 'W' ? '#2ec27e' : h.result === 'L' ? '#e25555' : '#9aa8ba'}" stroke="#0c0f13" stroke-width="1.5">
          <title>${esc(h.map)} (${h.scoreStr}): ${h.kills}-${h.deaths} (${h.kd.toFixed(2)} K/D, ${h.kostPct.toFixed(0)}% KOST)</title>
        </circle>
        <text x="${xAt(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#68778a" font-size="9.5" font-family="JetBrains Mono, monospace">M${i + 1}</text>
      `).join('')}
    </svg>
  `;
}
