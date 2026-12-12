// render-compare.js — Head-to-Head / Season Compare (#5) with 6-Axis SVG Radar Chart
// + Stack Map Ban Assistant (#4) combining .rec telemetry and stats.cc Ranked history.

import {
  computePlayerProfile,
  getAllKnownPlayers,
  computeMapBanPool,
  canonicalMapName,
  renderRoleBadge,
} from './profiles.js?v=25';
import { renderRatingPill } from './analytics.js?v=25';
import { renderOperatorIcon } from './operators.js?v=25';
import { renderRankIcon, rpToRank, seasonSortKey, allProfileHandles } from './storage.js?v=25';
import { compareSubtabHref } from './router.js?v=25';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function resolveProfileObj(name, tracked) {
  const q = String(name || '').toLowerCase();
  return (tracked || []).find(
    (p) => p.name.toLowerCase() === q || (p.aliases || []).some((a) => a.toLowerCase() === q),
  ) || { name: name || 'Unknown', aliases: [] };
}

function getBestLiveRank(profObj, liveRanks) {
  let bestRp = 0;
  let bestLabel = null;
  for (const h of allProfileHandles(profObj)) {
    const d = liveRanks?.[h.toLowerCase()];
    if (!d) continue;
    for (const c of [
      { rp: Number(d.rankPoints || 0), label: d.rankLabel },
      { rp: Number(d.queues?.solo?.rankPoints || 0), label: d.queues?.solo?.rankLabel },
      { rp: Number(d.queues?.flex?.rankPoints || 0), label: d.queues?.flex?.rankLabel },
    ]) {
      if (c.rp > bestRp) { bestRp = c.rp; bestLabel = c.label; }
    }
  }
  if (!bestRp) return null;
  return bestLabel ? { label: bestLabel, rp: bestRp } : rpToRank(bestRp);
}

// Compute 0..100 normalized radar axes for a profile snapshot
function buildRadarAxes(prof) {
  const ov = prof?.overall;
  if (!prof?.found || !ov) {
    return [
      { label: 'K/D', norm: 0, raw: '—' },
      { label: 'KOST', norm: 0, raw: '—' },
      { label: 'HS %', norm: 0, raw: '—' },
      { label: 'Entry', norm: 0, raw: '—' },
      { label: 'Survive', norm: 0, raw: '—' },
      { label: 'Clutch/Obj', norm: 0, raw: '—' },
    ];
  }
  const rounds = Math.max(1, ov.rounds);
  const entryRate = ((ov.openingKills - ov.openingDeaths) / rounds) * 100; // typically -25..+25
  const impactRate = ((ov.clutchesWon * 2 + ov.plants + ov.disables) / rounds) * 100; // 0..35+
  const clamp = (v) => Math.max(4, Math.min(100, v));
  return [
    { label: 'K/D', norm: clamp((ov.kd / 2.2) * 100), raw: ov.kd.toFixed(2) },
    { label: 'KOST', norm: clamp(ov.kostPct), raw: `${ov.kostPct.toFixed(0)}%` },
    { label: 'HS %', norm: clamp((ov.hsPct / 85) * 100), raw: `${ov.hsPct.toFixed(0)}%` },
    { label: 'Entry', norm: clamp(50 + entryRate * 2.2), raw: `${ov.entryDiff >= 0 ? '+' : ''}${ov.entryDiff}` },
    { label: 'Survive', norm: clamp((ov.srvPct / 75) * 100), raw: `${ov.srvPct.toFixed(0)}%` },
    { label: 'Clutch/Obj', norm: clamp(impactRate * 3.2), raw: `${ov.clutchesWon}C · ${ov.plants + ov.disables}O` },
  ];
}

function renderRadarSVG(labelA, axesA, labelB, axesB) {
  const W = 400;
  const H = 310;
  const cx = W / 2;
  const cy = H / 2 + 4;
  const R = 104;
  const N = axesA.length;

  const pt = (idx, frac) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / N;
    return {
      x: cx + Math.cos(angle) * R * frac,
      y: cy + Math.sin(angle) * R * frac,
    };
  };

  const polyStr = (axes) => axes.map((a, i) => {
    const p = pt(i, a.norm / 100);
    return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  }).join(' ');

  const rings = [0.25, 0.5, 0.75, 1.0];

  return `
    <div class="radar-wrap">
      <svg class="svg-chart" viewBox="0 0 ${W} ${H}" style="max-width:400px;margin:0 auto">
        ${rings.map((f) => `
          <polygon points="${Array.from({ length: N }, (_, i) => { const p = pt(i, f); return `${p.x.toFixed(1)},${p.y.toFixed(1)}`; }).join(' ')}"
            fill="none" stroke="rgba(216,228,242,${f === 1 ? '0.16' : '0.07'})" stroke-width="1" />
        `).join('')}

        ${axesA.map((a, i) => {
          const p = pt(i, 1);
          const lp = pt(i, 1.24);
          const anchor = Math.abs(lp.x - cx) < 10 ? 'middle' : lp.x > cx ? 'start' : 'end';
          return `
            <line x1="${cx}" y1="${cy}" x2="${p.x.toFixed(1)}" y2="${p.y.toFixed(1)}" stroke="rgba(216,228,242,0.08)" stroke-width="1" />
            <text x="${lp.x.toFixed(1)}" y="${(lp.y + 3).toFixed(1)}" text-anchor="${anchor}" fill="#9ba9bc" font-size="10.5" font-weight="600" font-family="JetBrains Mono, monospace">${esc(a.label)}</text>
          `;
        }).join('')}

        <polygon points="${polyStr(axesB)}" fill="rgba(47, 160, 234, 0.18)" stroke="#2fa0ea" stroke-width="2" stroke-linejoin="round" />
        <polygon points="${polyStr(axesA)}" fill="rgba(236, 154, 41, 0.22)" stroke="#ec9a29" stroke-width="2.2" stroke-linejoin="round" />

        ${axesB.map((a, i) => {
          const p = pt(i, a.norm / 100);
          return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.6" fill="#2fa0ea" stroke="#0b0e13" stroke-width="1.4"><title>${esc(labelB)} · ${esc(a.label)}: ${esc(a.raw)}</title></circle>`;
        }).join('')}
        ${axesA.map((a, i) => {
          const p = pt(i, a.norm / 100);
          return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.8" fill="#ec9a29" stroke="#0b0e13" stroke-width="1.4"><title>${esc(labelA)} · ${esc(a.label)}: ${esc(a.raw)}</title></circle>`;
        }).join('')}
      </svg>
      <div class="rp-chart-legend mono" style="justify-content:center;margin-top:4px">
        <span><i style="background:var(--atk)"></i> ${esc(labelA)}</span>
        <span><i style="background:var(--def)"></i> ${esc(labelB)}</span>
      </div>
    </div>
  `;
}

function renderDeltaRows(labelA, profA, labelB, profB) {
  const a = profA.overall;
  const b = profB.overall;
  const metrics = [
    { label: 'Siege Rating 2.0', va: a.rating || 0, vb: b.rating || 0, fmt: (v) => v.toFixed(2), diffFmt: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(2)}`, max: Math.max(1.8, a.rating || 0, b.rating || 0) },
    { label: 'Match Win %', va: profA.matchWinPct, vb: profB.matchWinPct, fmt: (v) => `${v.toFixed(0)}%`, diffFmt: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(0)}%`, max: 100 },
    { label: 'K/D Ratio', va: a.kd, vb: b.kd, fmt: (v) => v.toFixed(2), diffFmt: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(2)}`, max: Math.max(2, a.kd, b.kd) },
    { label: 'KOST %', va: a.kostPct, vb: b.kostPct, fmt: (v) => `${v.toFixed(0)}%`, diffFmt: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(0)}%`, max: 100 },
    { label: 'Headshot %', va: a.hsPct, vb: b.hsPct, fmt: (v) => `${v.toFixed(1)}%`, diffFmt: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(1)}%`, max: 100 },
    { label: 'Kills / Round', va: a.kpr, vb: b.kpr, fmt: (v) => v.toFixed(2), diffFmt: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(2)}`, max: Math.max(1.2, a.kpr, b.kpr) },
    { label: 'Survival %', va: a.srvPct, vb: b.srvPct, fmt: (v) => `${v.toFixed(0)}%`, diffFmt: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(0)}%`, max: 100 },
    { label: 'Entry Diff (FK−FD)', va: a.entryDiff, vb: b.entryDiff, fmt: (v) => `${v >= 0 ? '+' : ''}${v}`, diffFmt: (d) => `${d >= 0 ? '+' : ''}${d}`, max: Math.max(5, Math.abs(a.entryDiff), Math.abs(b.entryDiff)), signed: true },
    { label: 'Clutches (1vX)', va: a.clutchesWon, vb: b.clutchesWon, fmt: (v) => String(v), diffFmt: (d) => `${d >= 0 ? '+' : ''}${d}`, max: Math.max(3, a.clutchesWon, b.clutchesWon) },
    { label: 'Objectives (P+D)', va: a.plants + a.disables, vb: b.plants + b.disables, fmt: (v) => String(v), diffFmt: (d) => `${d >= 0 ? '+' : ''}${d}`, max: Math.max(4, a.plants + a.disables, b.plants + b.disables) },
  ];

  return `
    <div class="h2h-metric-list">
      ${metrics.map((m) => {
        const winA = m.va > m.vb + 0.001;
        const winB = m.vb > m.va + 0.001;
        const pctA = m.signed ? Math.max(6, Math.min(100, ((m.va + m.max) / (2 * m.max)) * 100)) : Math.max(4, Math.min(100, (m.va / Math.max(0.01, m.max)) * 100));
        const pctB = m.signed ? Math.max(6, Math.min(100, ((m.vb + m.max) / (2 * m.max)) * 100)) : Math.max(4, Math.min(100, (m.vb / Math.max(0.01, m.max)) * 100));
        const diff = m.va - m.vb;
        return `
          <div class="h2h-row">
            <div class="h2h-val-a mono ${winA ? 'winner-a' : ''}">${m.fmt(m.va)}</div>
            <div class="h2h-bars">
              <div class="h2h-bar-a-track"><div class="h2h-bar-a-fill" style="width:${pctA.toFixed(1)}%"></div></div>
              <div class="h2h-label">
                <span>${esc(m.label)}</span>
                <span class="mono" style="font-size:10px;color:${winA ? 'var(--atk)' : winB ? 'var(--def)' : 'var(--text-muted)'}">${m.diffFmt(diff)}</span>
              </div>
              <div class="h2h-bar-b-track"><div class="h2h-bar-b-fill" style="width:${pctB.toFixed(1)}%"></div></div>
            </div>
            <div class="h2h-val-b mono ${winB ? 'winner-b' : ''}">${m.fmt(m.vb)}</div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

export function renderCompareView(container, args) {
  const {
    dataset,
    state,
    onSelectCompareSubTab,
    onOpenProfile,
    onScoutPlayer,
  } = args;

  if (!state.compare) {
    state.compare = {
      subTab: 'h2h', // 'h2h' | 'bans'
      mode: 'players', // 'players' | 'seasons'
      playerA: '',
      playerB: '',
      seasonPlayer: '',
      seasonA: '',
      seasonB: '',
      banStack: [],
      banSharedOnly: false,
    };
  }
  const cmp = state.compare;
  const subTab = cmp.subTab === 'bans' ? 'bans' : 'h2h';
  const tracked = state.trackedProfiles || [];
  const known = getAllKnownPlayers(dataset);
  const seasonFilter = state.seasonFilter || 'all';

  // Build candidate player list (tracked first, then known players from replays)
  const playerPool = [];
  const seenPl = new Set();
  for (const tp of tracked) {
    const k = tp.name.toLowerCase();
    if (!seenPl.has(k)) { seenPl.add(k); playerPool.push(tp.name); }
  }
  for (const kp of known) {
    const k = kp.name.toLowerCase();
    if (!seenPl.has(k)) { seenPl.add(k); playerPool.push(kp.name); }
  }
  if (!cmp.playerA || !playerPool.some((n) => n.toLowerCase() === cmp.playerA.toLowerCase())) {
    cmp.playerA = playerPool[0] || 'Flary.RJCT';
  }
  if (!cmp.playerB || !playerPool.some((n) => n.toLowerCase() === cmp.playerB.toLowerCase())) {
    cmp.playerB = playerPool.find((n) => n.toLowerCase() !== cmp.playerA.toLowerCase()) || cmp.playerA;
  }
  if (!cmp.seasonPlayer || !playerPool.some((n) => n.toLowerCase() === cmp.seasonPlayer.toLowerCase())) {
    cmp.seasonPlayer = playerPool[0] || 'Flary.RJCT';
  }

  // Seasons available for season-vs-season compare
  const allSeasons = Array.from(new Set((dataset?.matches || []).map((m) => m.season || 'Unknown')))
    .sort((a, b) => seasonSortKey(b) - seasonSortKey(a));
  if (!cmp.seasonA || !allSeasons.includes(cmp.seasonA)) cmp.seasonA = allSeasons[0] || 'all';
  if (!cmp.seasonB || !allSeasons.includes(cmp.seasonB)) cmp.seasonB = allSeasons[1] || allSeasons[0] || 'all';

  // Default stack selection for Map Ban Assistant (all tracked profiles, up to 5)
  if (!Array.isArray(cmp.banStack) || cmp.banStack.length === 0) {
    cmp.banStack = tracked.slice(0, 5).map((p) => p.name);
    if (!cmp.banStack.length && playerPool.length) cmp.banStack = [playerPool[0]];
  }

  container.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Tactical Comparison &amp; Map Ban Lab</h2>
          <div class="panel-sub">Head-to-head radar analytics, seasonal progression diffs, and stack map-veto intelligence</div>
        </div>
        <button type="button" class="btn btn-sm" id="cmp-open-scout" title="Pre-match Quick-Scout any opponent on stats.cc">Scout Opponent</button>
      </div>
      <div class="subtab-bar" style="border-top:none">
        <div class="subtabs">
          <a class="subtab-btn ${subTab === 'h2h' ? 'active' : ''}" href="${esc(compareSubtabHref('h2h', seasonFilter))}" data-cmp-subtab="h2h">Head-to-Head &amp; Seasons</a>
          <a class="subtab-btn ${subTab === 'bans' ? 'active' : ''}" href="${esc(compareSubtabHref('bans', seasonFilter))}" data-cmp-subtab="bans">Map Ban Assistant</a>
        </div>
      </div>
    </div>

    ${subTab === 'bans'
      ? renderMapBanSubTab(dataset, state, cmp, playerPool, tracked)
      : renderH2HSubTab(dataset, state, cmp, playerPool, tracked, allSeasons)}
  `;

  container.querySelector('#cmp-open-scout')?.addEventListener('click', () => {
    onScoutPlayer?.('');
  });

  // Wire sub-tab links
  container.querySelectorAll('[data-cmp-subtab]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      const next = el.dataset.cmpSubtab;
      if (onSelectCompareSubTab) onSelectCompareSubTab(next);
      else {
        cmp.subTab = next;
        renderCompareView(container, args);
      }
    });
  });

  // Wire H2H controls
  container.querySelectorAll('[data-cmp-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      cmp.mode = btn.dataset.cmpMode;
      renderCompareView(container, args);
    });
  });
  container.querySelector('#cmp-player-a')?.addEventListener('change', (e) => { cmp.playerA = e.target.value; renderCompareView(container, args); });
  container.querySelector('#cmp-player-b')?.addEventListener('change', (e) => { cmp.playerB = e.target.value; renderCompareView(container, args); });
  container.querySelector('#cmp-swap')?.addEventListener('click', () => {
    if (cmp.mode === 'seasons') {
      [cmp.seasonA, cmp.seasonB] = [cmp.seasonB, cmp.seasonA];
    } else {
      [cmp.playerA, cmp.playerB] = [cmp.playerB, cmp.playerA];
    }
    renderCompareView(container, args);
  });
  container.querySelector('#cmp-season-player')?.addEventListener('change', (e) => { cmp.seasonPlayer = e.target.value; renderCompareView(container, args); });
  container.querySelector('#cmp-season-a')?.addEventListener('change', (e) => { cmp.seasonA = e.target.value; renderCompareView(container, args); });
  container.querySelector('#cmp-season-b')?.addEventListener('change', (e) => { cmp.seasonB = e.target.value; renderCompareView(container, args); });

  // Wire Map Ban Assistant controls
  container.querySelectorAll('[data-ban-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.banToggle;
      const idx = cmp.banStack.findIndex((n) => n.toLowerCase() === name.toLowerCase());
      if (idx >= 0) {
        if (cmp.banStack.length > 1) cmp.banStack.splice(idx, 1);
      } else if (cmp.banStack.length < 5) {
        cmp.banStack.push(name);
      }
      renderCompareView(container, args);
    });
  });
  container.querySelector('#ban-shared-only')?.addEventListener('change', (e) => {
    cmp.banSharedOnly = e.target.checked;
    renderCompareView(container, args);
  });
  container.querySelectorAll('[data-open-prof]').forEach((el) => {
    el.addEventListener('click', () => onOpenProfile?.(el.dataset.openProf));
  });
}

function renderH2HSubTab(dataset, state, cmp, playerPool, tracked, allSeasons) {
  const mode = cmp.mode === 'seasons' ? 'seasons' : 'players';
  const seasonFilter = state.seasonFilter || 'all';

  let labelA = '';
  let labelB = '';
  let profA = null;
  let profB = null;
  let rankA = null;
  let rankB = null;

  if (mode === 'seasons') {
    const pObj = resolveProfileObj(cmp.seasonPlayer, tracked);
    labelA = `${pObj.name} · ${cmp.seasonA}`;
    labelB = `${pObj.name} · ${cmp.seasonB}`;
    profA = computePlayerProfile(dataset, pObj, { seasonFilter: cmp.seasonA, rpStore: state.rpStore });
    profB = computePlayerProfile(dataset, pObj, { seasonFilter: cmp.seasonB, rpStore: state.rpStore });
  } else {
    const pObjA = resolveProfileObj(cmp.playerA, tracked);
    const pObjB = resolveProfileObj(cmp.playerB, tracked);
    labelA = pObjA.name;
    labelB = pObjB.name;
    profA = computePlayerProfile(dataset, pObjA, { seasonFilter, rpStore: state.rpStore });
    profB = computePlayerProfile(dataset, pObjB, { seasonFilter, rpStore: state.rpStore });
    rankA = getBestLiveRank(pObjA, state.liveRanks);
    rankB = getBestLiveRank(pObjB, state.liveRanks);
  }

  const axesA = buildRadarAxes(profA);
  const axesB = buildRadarAxes(profB);

  // Merge map performance across A & B
  const mapMap = new Map();
  for (const m of profA?.maps || []) {
    const cm = canonicalMapName(m.map);
    mapMap.set(cm, { map: cm, a: m, b: null });
  }
  for (const m of profB?.maps || []) {
    const cm = canonicalMapName(m.map);
    const cur = mapMap.get(cm) || { map: cm, a: null, b: null };
    cur.b = m;
    mapMap.set(cm, cur);
  }
  const combinedMaps = Array.from(mapMap.values()).sort(
    (x, y) => ((y.a?.matches || 0) + (y.b?.matches || 0)) - ((x.a?.matches || 0) + (x.b?.matches || 0)),
  );

  return `
    <div class="panel">
      <div class="panel-body" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 16px">
        <div class="segmented" role="group" aria-label="Comparison mode">
          <button data-cmp-mode="players" class="${mode === 'players' ? 'active' : ''}">Player vs Player</button>
          <button data-cmp-mode="seasons" class="${mode === 'seasons' ? 'active' : ''}">Season vs Season</button>
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          ${mode === 'players' ? `
            <span class="cmp-dot cmp-dot-a"></span>
            <select id="cmp-player-a" class="toolbar-control" aria-label="Player A">
              ${playerPool.map((n) => `<option value="${esc(n)}" ${n.toLowerCase() === cmp.playerA.toLowerCase() ? 'selected' : ''}>${esc(n)}</option>`).join('')}
            </select>
            <button class="btn btn-sm btn-ghost" id="cmp-swap" title="Swap sides">⇄</button>
            <span class="cmp-dot cmp-dot-b"></span>
            <select id="cmp-player-b" class="toolbar-control" aria-label="Player B">
              ${playerPool.map((n) => `<option value="${esc(n)}" ${n.toLowerCase() === cmp.playerB.toLowerCase() ? 'selected' : ''}>${esc(n)}</option>`).join('')}
            </select>
          ` : `
            <select id="cmp-season-player" class="toolbar-control" aria-label="Player">
              ${playerPool.map((n) => `<option value="${esc(n)}" ${n.toLowerCase() === cmp.seasonPlayer.toLowerCase() ? 'selected' : ''}>${esc(n)}</option>`).join('')}
            </select>
            <span class="cmp-dot cmp-dot-a"></span>
            <select id="cmp-season-a" class="toolbar-control" aria-label="Season A">
              ${(allSeasons.length ? allSeasons : ['all']).map((sn) => `<option value="${esc(sn)}" ${sn === cmp.seasonA ? 'selected' : ''}>${esc(sn === 'all' ? 'All Seasons' : sn)}</option>`).join('')}
            </select>
            <button class="btn btn-sm btn-ghost" id="cmp-swap" title="Swap seasons">⇄</button>
            <span class="cmp-dot cmp-dot-b"></span>
            <select id="cmp-season-b" class="toolbar-control" aria-label="Season B">
              ${(allSeasons.length ? allSeasons : ['all']).map((sn) => `<option value="${esc(sn)}" ${sn === cmp.seasonB ? 'selected' : ''}>${esc(sn === 'all' ? 'All Seasons' : sn)}</option>`).join('')}
            </select>
          `}
        </div>
      </div>
    </div>

    ${(!profA?.found && !profB?.found) ? `
      <div class="panel"><div class="empty-state" style="padding:36px">Import .rec replays to compare tactical metrics across players or seasons.</div></div>
    ` : `
      <div class="grid-2">
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Combat Profile Radar</h2>
              <div class="panel-sub">6-axis tactical fingerprint across K/D, KOST, HS%, Entry, Survival &amp; Clutches</div>
            </div>
          </div>
          <div class="panel-body">
            <div class="h2h-banner">
              <div class="h2h-banner-side a">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <strong class="link-inline" ${mode === 'players' ? `data-open-prof="${esc(labelA)}"` : ''}>${esc(labelA)}</strong>
                  ${profA?.found ? renderRatingPill(profA.overall.ratingDetail, { compact: true, label: labelA }) : ''}
                  ${profA?.role ? renderRoleBadge(profA.role, { compact: true }) : ''}
                </div>
                <div class="mono" style="font-size:11px;color:var(--text-secondary)">
                  ${profA?.found ? `${profA.matchesWon}W–${profA.matchesLost}L · ${profA.overall.rounds}R` : 'No replay data'}
                  ${rankA ? `<span class="rank-inline" style="margin-left:6px">${renderRankIcon(rankA.label, 16)}${esc(rankA.label)}</span>` : ''}
                </div>
              </div>
              <span class="mono" style="color:var(--text-muted);font-size:11px;font-weight:700">VS</span>
              <div class="h2h-banner-side b">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end">
                  ${profB?.role ? renderRoleBadge(profB.role, { compact: true }) : ''}
                  ${profB?.found ? renderRatingPill(profB.overall.ratingDetail, { compact: true, label: labelB }) : ''}
                  <strong class="link-inline" ${mode === 'players' ? `data-open-prof="${esc(labelB)}"` : ''}>${esc(labelB)}</strong>
                </div>
                <div class="mono" style="font-size:11px;color:var(--text-secondary)">
                  ${profB?.found ? `${profB.matchesWon}W–${profB.matchesLost}L · ${profB.overall.rounds}R` : 'No replay data'}
                  ${rankB ? `<span class="rank-inline" style="margin-left:6px">${renderRankIcon(rankB.label, 16)}${esc(rankB.label)}</span>` : ''}
                </div>
              </div>
            </div>
            ${renderRadarSVG(labelA, axesA, labelB, axesB)}
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Head-to-Head Metric Deltas</h2>
              <div class="panel-sub">Direct side-by-side splits (highlighted value leads)</div>
            </div>
          </div>
          <div class="panel-body">
            ${(profA?.found && profB?.found)
              ? renderDeltaRows(labelA, profA, labelB, profB)
              : '<div class="empty-state">Both sides need at least 1 replay match to compare metric deltas.</div>'}
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Map-by-Map Comparison</h2>
              <div class="panel-sub">Record &amp; K/D on every map played by either side</div>
            </div>
          </div>
          <div class="table-wrap" style="max-height:320px;overflow-y:auto">
            <table>
              <thead>
                <tr>
                  <th>Map</th>
                  <th class="num" style="color:var(--atk)">${esc(labelA)} W–L</th>
                  <th class="num" style="color:var(--atk)">K/D</th>
                  <th class="num" style="color:var(--def)">${esc(labelB)} W–L</th>
                  <th class="num" style="color:var(--def)">K/D</th>
                </tr>
              </thead>
              <tbody>
                ${combinedMaps.map((row) => `
                  <tr>
                    <td><strong>${esc(row.map)}</strong></td>
                    <td class="num">${row.a ? `${row.a.wins}–${row.a.losses}` : '—'}</td>
                    <td class="num" style="color:${row.a && row.b && row.a.kd > row.b.kd ? 'var(--atk)' : 'var(--text-primary)'}">${row.a ? row.a.kd.toFixed(2) : '—'}</td>
                    <td class="num">${row.b ? `${row.b.wins}–${row.b.losses}` : '—'}</td>
                    <td class="num" style="color:${row.a && row.b && row.b.kd > row.a.kd ? 'var(--def)' : 'var(--text-primary)'}">${row.b ? row.b.kd.toFixed(2) : '—'}</td>
                  </tr>
                `).join('') || '<tr><td colspan="5" class="empty-state">No map data available.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Top Operator Pools</h2>
              <div class="panel-sub">Most-played operators and win rate per side</div>
            </div>
          </div>
          <div class="panel-body">
            <div class="split-grid">
              <div>
                <div class="kpi-label" style="color:var(--atk);margin-bottom:8px">${esc(labelA)}</div>
                <div style="display:flex;flex-direction:column;gap:6px">
                  ${(profA?.operators || []).slice(0, 6).map((o) => `
                    <div class="h2h-op-row">
                      <div class="op-cell">${renderOperatorIcon(o.operator, 18)}<strong>${esc(o.operator)}</strong></div>
                      <span class="mono" style="font-size:11.5px;color:var(--text-secondary)">${o.picks}R · ${o.kd.toFixed(2)} KD · <span style="color:${o.winPct >= 55 ? 'var(--good)' : o.winPct <= 40 ? 'var(--bad)' : 'var(--text-primary)'}">${o.winPct.toFixed(0)}%</span></span>
                    </div>
                  `).join('') || '<div class="empty-state" style="padding:12px">No operators</div>'}
                </div>
              </div>
              <div>
                <div class="kpi-label" style="color:var(--def);margin-bottom:8px">${esc(labelB)}</div>
                <div style="display:flex;flex-direction:column;gap:6px">
                  ${(profB?.operators || []).slice(0, 6).map((o) => `
                    <div class="h2h-op-row">
                      <div class="op-cell">${renderOperatorIcon(o.operator, 18)}<strong>${esc(o.operator)}</strong></div>
                      <span class="mono" style="font-size:11.5px;color:var(--text-secondary)">${o.picks}R · ${o.kd.toFixed(2)} KD · <span style="color:${o.winPct >= 55 ? 'var(--good)' : o.winPct <= 40 ? 'var(--bad)' : 'var(--text-primary)'}">${o.winPct.toFixed(0)}%</span></span>
                    </div>
                  `).join('') || '<div class="empty-state" style="padding:12px">No operators</div>'}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `}
  `;
}

function renderMapBanSubTab(dataset, state, cmp, playerPool, tracked) {
  const selectedObjs = cmp.banStack.map((n) => resolveProfileObj(n, tracked));
  const pool = computeMapBanPool(dataset, selectedObjs, {
    liveRanks: state.liveRanks,
    ccToRecKey: state.ccToRecKey,
    seasonFilter: state.seasonFilter || 'all',
    sharedOnly: Boolean(cmp.banSharedOnly),
  });

  const selectedLower = new Set(cmp.banStack.map((n) => n.toLowerCase()));
  const stackTitle = selectedObjs.length === 1
    ? `${selectedObjs[0].name} (Solo)`
    : `${selectedObjs.map((p) => p.name).join(' + ')} (${selectedObjs.length}-Stack)`;

  const renderCalloutCard = (m, kind) => {
    const isPick = kind === 'pick';
    return `
      <div class="ban-card ${isPick ? 'ban-card-pick' : 'ban-card-ban'}">
        <div class="ban-card-top">
          <strong>${esc(m.map)}</strong>
          <span class="tag ${isPick ? 'tag-good' : 'tag-bad'}">${isPick ? 'COMFORT PICK' : 'AUTO-BAN'}</span>
        </div>
        <div class="ban-card-mid mono">
          <span style="font-size:20px;font-weight:700;color:${isPick ? 'var(--good)' : 'var(--bad)'}">${m.winPct.toFixed(0)}%</span>
          <span style="font-size:12px;color:var(--text-secondary)">${m.wins}W–${m.losses}L · ${m.kd.toFixed(2)} KD</span>
        </div>
        <div class="ban-card-bot mono">
          <span>${m.sideBias !== '—' ? esc(m.sideBias) : `${m.matches}M sample`}</span>
          <span>Conf: ${esc(m.confidence)}</span>
        </div>
      </div>
    `;
  };

  return `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Select Active Queue Stack</h2>
          <div class="panel-sub">Click up to 5 players to tailor your Map Ban phase cheat sheet (${esc(stackTitle)} · ${pool.totalMatches} matches analyzed)</div>
        </div>
        ${selectedObjs.length >= 2 ? `
          <label class="checkbox-row" style="padding:0;font-size:12px" title="Restrict map pool only to matches where 2+ selected players were in the same lobby">
            <input type="checkbox" id="ban-shared-only" ${cmp.banSharedOnly ? 'checked' : ''} />
            Shared lobbies only (${pool.sharedMatchesFound}M)
          </label>
        ` : ''}
      </div>
      <div class="panel-body" style="padding:12px 16px">
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${playerPool.slice(0, 12).map((name) => {
            const active = selectedLower.has(name.toLowerCase());
            const isTrk = tracked.some((t) => t.name.toLowerCase() === name.toLowerCase());
            return `
              <button class="pill-player ${active ? 'active' : ''}" data-ban-toggle="${esc(name)}" style="${active ? 'background:var(--def-soft);border-color:var(--def);color:var(--text-primary)' : ''}">
                ${isTrk ? '<span class="star-on">★</span>' : ''}
                <strong>${esc(name)}</strong>
                ${active ? '<span class="mono" style="font-size:10px;color:var(--def)">✓</span>' : ''}
              </button>
            `;
          }).join('')}
        </div>
      </div>
    </div>

    ${pool.maps.length === 0 ? `
      <div class="panel"><div class="empty-state" style="padding:36px">No matches found for this stack selection${cmp.banSharedOnly ? ' (try unchecking "Shared lobbies only")' : ''}.</div></div>
    ` : `
      <div class="grid-2">
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title" style="color:var(--good)">Top Comfort Maps — Play These</h2>
              <div class="panel-sub">Highest Bayesian-weighted win rate &amp; stack K/D</div>
            </div>
          </div>
          <div class="panel-body">
            <div class="ban-card-grid">
              ${pool.comfortPicks.map((m) => renderCalloutCard(m, 'pick')).join('') || '<div class="empty-state">Need at least one map with ≥50% win rate.</div>'}
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title" style="color:var(--bad)">Priority Auto-Bans — Veto These</h2>
              <div class="panel-sub">Lowest win rate &amp; toughest maps for your active stack</div>
            </div>
          </div>
          <div class="panel-body">
            <div class="ban-card-grid">
              ${pool.autoBans.map((m) => renderCalloutCard(m, 'ban')).join('') || '<div class="empty-state">No weak maps detected yet — undefeated across your pool!</div>'}
            </div>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Full Stack Map Pool</h2>
            <div class="panel-sub">Combines imported .rec replays (with ATK/DEF round splits) + synced stats.cc Ranked matches</div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Map</th>
                <th>Verdict</th>
                <th class="num">Matches</th>
                <th class="num">W–L</th>
                <th class="num">Win %</th>
                <th class="num">Stack K/D</th>
                <th class="num">ATK Rnd%</th>
                <th class="num">DEF Rnd%</th>
                <th>Side Bias</th>
                <th>Confidence</th>
              </tr>
            </thead>
            <tbody>
              ${pool.maps.map((m) => `
                <tr>
                  <td><strong>${esc(m.map)}</strong></td>
                  <td>
                    <span class="tag ${m.verdict === 'PICK' ? 'tag-good' : m.verdict === 'BAN' ? 'tag-bad' : 'tag-neutral'}">${m.verdict}</span>
                  </td>
                  <td class="num">${m.matches} <span style="font-size:10.5px;color:var(--text-muted)">(${m.recMatches}r/${m.ccMatches}cc)</span></td>
                  <td class="num"><span style="color:var(--good)">${m.wins}</span>–<span style="color:var(--bad)">${m.losses}</span></td>
                  <td class="num" style="color:${m.winPct >= 55 ? 'var(--good)' : m.winPct < 45 ? 'var(--bad)' : 'var(--text-primary)'}">${m.winPct.toFixed(0)}%</td>
                  <td class="num" style="color:${m.kd >= 1.1 ? 'var(--good)' : m.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${m.kd.toFixed(2)}</td>
                  <td class="num" style="color:var(--atk)">${m.atkWinPct !== null ? `${m.atkWinPct.toFixed(0)}%` : '—'}</td>
                  <td class="num" style="color:var(--def)">${m.defWinPct !== null ? `${m.defWinPct.toFixed(0)}%` : '—'}</td>
                  <td class="mono" style="font-size:11.5px;color:${m.sideBias.startsWith('ATK') ? 'var(--atk)' : m.sideBias.startsWith('DEF') ? 'var(--def)' : 'var(--text-muted)'}">${esc(m.sideBias)}</td>
                  <td><span class="tag ${m.confidence === 'High' ? 'tag-good' : m.confidence === 'Med' ? 'tag-def' : 'tag-neutral'}">${m.confidence}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `}
  `;
}
