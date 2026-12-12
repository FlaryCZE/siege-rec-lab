// render-replay.js — Interactive 2D Tactical Round Replay Viewer
// Renders official calibrated Siege floor blueprints, live positions, FOV aim cones, health arcs,
// shot tracers, breaches, utility effects, pings, cameras, zoom/pan, and clickable killfeed.

import { getPositionAt, getHealthAt, getPostureAt, getPhaseBounds, detectFloorBands, getFloorLabel } from './analytics.js?v=25';
import {
  getMapBlueprintSpec,
  computeAutoFitCalibration,
  loadMapAlignmentOverride,
  saveMapAlignmentOverride,
  resetMapAlignmentOverride,
  getMapFloorBands,
  pickBlueprintFloor,
  getBlueprintImage,
  drawCalibratedBlueprint,
  detectBombSite,
} from './map-blueprints.js?v=25';
import { renderOperatorIcon, getOperatorCanvasImage } from './operators.js?v=25';

import { isDeferred, loadTelemetry } from './storage.js?v=27';
import { supportsMap, openSpatial } from './spatial.js?v=27';

let replayVersion = 0;
let closeSpatial;
let animHandle = null;
let activeKeyHandler = null;
let activeRecorder = null;

export function stopReplayLoop() {
  replayVersion++;
  closeSpatial?.();
  closeSpatial = null;
  if (animHandle) {
    cancelAnimationFrame(animHandle);
    animHandle = null;
  }
  if (activeKeyHandler) {
    window.removeEventListener('keydown', activeKeyHandler);
    activeKeyHandler = null;
  }
  if (activeRecorder && activeRecorder.state !== 'inactive') {
    try { activeRecorder.stop(); } catch {}
  }
  activeRecorder = null;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function renderReplayView(container, { rounds, matches = [], preferredMatchKey = null, state, getDisplayName, onRoundChange, onMatchChange }) {
  stopReplayLoop();
  const playableRounds = (rounds || []).filter((r) => !r.isStatsCcFill);
  if (!playableRounds.length) {
    container.innerHTML = `<div class="panel"><div class="empty-state">No .rec telemetry rounds available to replay in this scope.</div></div>`;
    return;
  }

  // Group playable rounds by match (newest match first, rounds sorted R1..RN inside each match)
  const matchMetaByKey = new Map((matches || []).map((m) => [m.key, m]));
  const matchGroupsMap = new Map();
  for (const r of playableRounds) {
    const mk = r.matchKey || 'Match';
    if (!matchGroupsMap.has(mk)) {
      const mObj = matchMetaByKey.get(mk);
      const mapClean = String(mObj?.map || r.info.map || 'Map').replace(/Y\d+$/i, '');
      const fs = mObj?.finalScore;
      const scoreText = fs ? `${fs.team0}–${fs.team1}` : '';
      let dateLabel = mObj?.dateLabel || '';
      if (!dateLabel) {
        const tsMatch = String(mk).match(/(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})/);
        if (tsMatch) dateLabel = `${tsMatch[2]}/${tsMatch[3]} ${tsMatch[4]}:${tsMatch[5]}`;
      }
      const ts = mObj?.timestamp || Date.parse(r.info?.timestamp || '') || 0;
      matchGroupsMap.set(mk, {
        matchKey: mk,
        mapClean,
        scoreText,
        dateLabel,
        season: mObj?.season || r.info.season || '',
        timestamp: ts,
        rounds: [],
      });
    }
    matchGroupsMap.get(mk).rounds.push(r);
  }
  const matchGroups = Array.from(matchGroupsMap.values());
  for (const grp of matchGroups) {
    grp.rounds.sort((a, b) => (a.roundNum || 0) - (b.roundNum || 0));
  }
  matchGroups.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  let round = playableRounds.find((r) => r.id === state.replay.roundId);
  if (preferredMatchKey && (!round || round.matchKey !== preferredMatchKey)) {
    const prefGrp = matchGroups.find((g) => g.matchKey === preferredMatchKey);
    if (prefGrp?.rounds[0]) {
      round = prefGrp.rounds[0];
      state.replay.t = null;
    }
  }
  if (!round) round = matchGroups[0].rounds[0];
  state.replay.roundId = round.id;
  if (isDeferred(round)) {
    const version = replayVersion;
    container.textContent = 'Loading replay…';
    loadTelemetry([round]).then(() => {
      if (version === replayVersion && container.isConnected) renderReplayView(container, {
        rounds, matches, preferredMatchKey, state, getDisplayName, onRoundChange, onMatchChange
      });
    }).catch(err => { if (version === replayVersion) container.textContent = err.message; });
    return;
  }
  rounds = playableRounds;

  const activeMatchGroup = matchGroups.find((g) => g.matchKey === round.matchKey) || matchGroups[0];
  const activeMatchRounds = activeMatchGroup.rounds;

  const { actionStart, endStart } = getPhaseBounds(round);
  const rawBands = detectFloorBands([round]);
  const mapSpec = getMapBlueprintSpec(round.info.map);
  const floorBands = getMapFloorBands(round.info.map, rawBands);
  if (!floorBands.some((f) => f.id === state.replay.floor)) {
    state.replay.floor = 'all';
  }
  if (state.replay.t === null || state.replay.t > round.duration) {
    state.replay.t = Math.min(round.duration, actionStart);
  }

  // Calibration for this map (verified preset for 9 live maps, auto-fit fallback for other Ranked maps)
  const mapRounds = playableRounds.filter((r) => r.info.map === round.info.map);
  const baseCal = mapSpec ? computeAutoFitCalibration(mapSpec, mapRounds) : null;
  let alignOv = mapSpec ? loadMapAlignmentOverride(round.info.map) : { scaleMul: 1, dx: 0, dy: 0, rotStep: 0 };
  const detectedSite = detectBombSite(round, mapRounds);

  // Precompute camera positions & break timestamps
  const camInfo = new Map();
  for (const o of round.objects) {
    if (o.kind === 'map_camera') {
      camInfo.set(o.object, { object: o.object, name: o.name, x: null, y: null, z: 0, brokenAt: Infinity });
    }
  }
  for (const st of round.object_states) {
    const cm = camInfo.get(st.object);
    if (!cm) continue;
    if (st.x !== null && st.y !== null && cm.x === null) {
      cm.x = st.x; cm.y = st.y; cm.z = st.z ?? 0;
    }
    if (st.state === 'broken' && st.t < cm.brokenAt) cm.brokenAt = st.t;
  }

  // Build watching intervals for quick lookup at time t
  const watchIntervals = [];
  const watchByPl = new Map();
  for (const w of round.watching) {
    if (!watchByPl.has(w.player)) watchByPl.set(w.player, []);
    watchByPl.get(w.player).push(w);
  }
  for (const [pl, arr] of watchByPl.entries()) {
    for (let i = 0; i < arr.length; i++) {
      if (!arr[i].object) continue;
      const tEnd = i + 1 < arr.length ? arr[i + 1].t : endStart;
      watchIntervals.push({ player: pl, object: arr[i].object, t0: arr[i].t, t1: tEnd });
    }
  }

  // Death timestamps per player
  const deathAt = new Map();
  for (const e of round.events) {
    if (e.type === 'death' && e.player) deathAt.set(e.player, e.t);
    if (e.type === 'kill' && e.target && !deathAt.has(e.target)) deathAt.set(e.target, e.t);
  }

  // Key feed events for scrubber ticks & clickable event feed
  const keyEvents = round.events.filter((e) => e.type === 'kill' || e.type === 'defuser' || e.type === 'dbno' || e.type === 'revive');

  const showMap = state.replay.showMap !== false;
  const mapOpacity = Number.isFinite(state.replay.mapOpacity) ? state.replay.mapOpacity : 0.78;
  const showAlign = Boolean(state.replay.showAlign);
  const supportsRec = typeof MediaRecorder !== 'undefined';

  const curRoundIdx = activeMatchRounds.findIndex((r) => r.id === round.id);

  container.innerHTML = `
    <div class="grid-sidebar-right">
      <div class="panel">
        <div class="panel-header">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <h2 class="panel-title">2D Tactical Replay</h2>
            <select id="rp-match-sel" class="toolbar-control" aria-label="Select match">
              ${matchGroups.map((g) => {
                const labelParts = [
                  g.mapClean,
                  g.scoreText ? `(${g.scoreText})` : '',
                  g.dateLabel ? `· ${g.dateLabel}` : '',
                  `· ${g.rounds.length}R`,
                ].filter(Boolean).join(' ');
                return `<option value="${esc(g.matchKey)}" ${g.matchKey === activeMatchGroup.matchKey ? 'selected' : ''}>${esc(labelParts)}</option>`;
              }).join('')}
            </select>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <label class="checkbox-row" style="padding:0;font-size:12px"><input type="checkbox" id="rp-trails" ${state.replay.showTrails ? 'checked' : ''} /> Trails</label>
            <label class="checkbox-row" style="padding:0;font-size:12px"><input type="checkbox" id="rp-cones" ${state.replay.showCones ? 'checked' : ''} /> FOV</label>
            ${mapSpec ? `<label class="checkbox-row" style="padding:0;font-size:12px"><input type="checkbox" id="rp-show-map" ${showMap ? 'checked' : ''} /> Map</label>` : ''}
            <button class="btn btn-sm btn-ghost" id="rp-export-png" style="padding:3px 8px;font-size:11px" title="Download PNG snapshot">PNG</button>
            ${supportsRec ? `<button class="btn btn-sm btn-ghost" id="rp-export-clip" style="padding:3px 8px;font-size:11px" title="Record live replay as WebM video clip">Rec Clip</button>` : ''}
            <button class="btn btn-sm btn-ghost" id="rp-keys-btn" style="padding:3px 7px;font-size:11px" title="Keyboard shortcuts (?)">?</button>
          </div>
        </div>

        <div class="replay-round-bar" aria-label="Select round in match">
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
            <span class="mono" style="font-size:10.5px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.06em">Round</span>
            <div class="segmented" role="group" aria-label="Previous or next round">
              <button id="rp-prev-rnd" title="Previous round in match (Key J)" ${activeMatchRounds.length <= 1 ? 'disabled' : ''}>‹</button>
              <button id="rp-next-rnd" title="Next round in match (Key K)" ${activeMatchRounds.length <= 1 ? 'disabled' : ''}>›</button>
            </div>
          </div>
          <div class="replay-round-pills" id="rp-round-pills">
            ${activeMatchRounds.map((r) => {
              const isCur = r.id === round.id;
              const winSide = r.players?.find((p) => p.team === r.info.winner_team)?.side || '';
              const s = isDeferred(r) ? r.cachedSite : detectBombSite(r, mapRounds);
              const tip = `Round ${r.roundNum}${s ? ` · ${s.label}` : ''}${winSide ? ` · ${winSide.toUpperCase()} win` : ''}`;
              return `
                <button class="rp-rnd-pill ${isCur ? 'active' : ''}" data-rp-round="${esc(r.id)}" title="${esc(tip)}">
                  <span class="rp-rnd-dot ${winSide === 'attack' ? 'atk' : winSide === 'defense' ? 'def' : ''}"></span>
                  <span class="mono" style="font-weight:700">R${r.roundNum}</span>
                  ${s ? `<span class="rp-rnd-site">${esc(s.short)}</span>` : ''}
                </button>
              `;
            }).join('')}
          </div>
          <span class="mono" style="font-size:11px;color:var(--text-muted);flex-shrink:0">${curRoundIdx + 1}/${activeMatchRounds.length}</span>
        </div>

        <div class="replay-map-bar">
          ${supportsMap(mapSpec?.slug) ? '<button class="btn btn-primary btn-sm" id="rp-spatial">3D Replay</button>' : ''}
          <div class="segmented" id="rp-floor-pills" role="group" aria-label="Select map floor">
            ${floorBands.map((f, idx) => `
              <button data-floor="${esc(f.id)}" class="${state.replay.floor === f.id ? 'active-def' : ''}" title="${esc(f.label)} (Key ${idx})">${esc(f.short || f.label)}</button>
            `).join('')}
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            ${mapSpec ? `
              <label class="replay-align-field mono" style="font-size:11px;color:var(--text-secondary)" title="Map blueprint opacity">
                <span>Map</span>
                <input id="rp-map-opacity" type="range" min="15" max="100" value="${Math.round(mapOpacity * 100)}" style="width:72px" />
              </label>
            ` : ''}
            <div class="segmented" role="group" aria-label="Zoom controls">
              <button id="rp-zoom-out" title="Zoom out">−</button>
              <button id="rp-zoom-fit" title="Reset zoom and pan (Key F)">Fit</button>
              <button id="rp-zoom-in" title="Zoom in">+</button>
            </div>
            ${mapSpec ? `<button class="btn btn-sm btn-ghost ${showAlign ? 'active' : ''}" id="rp-align-toggle" style="padding:3px 8px;font-size:11px" title="Fine-tune map alignment">Align</button>` : ''}
          </div>
        </div>

        <div class="replay-keys-popover" id="rp-keys-popover" style="display:none">
          <div class="replay-keys-grid mono">
            <span><kbd>Space</kbd> Play / Pause</span>
            <span><kbd>←</kbd> <kbd>→</kbd> Seek ±5s</span>
            <span><kbd>,</kbd> <kbd>.</kbd> Step ±1s</span>
            <span><kbd>0</kbd>–<kbd>5</kbd> Floor Layer</span>
            <span><kbd>J</kbd> / <kbd>K</kbd> Prev / Next Round</span>
            <span><kbd>Z</kbd> / <kbd>X</kbd> Speed − / +</span>
            <span><kbd>F</kbd> Fit View</span>
            <span><kbd>?</kbd> Toggle Help</span>
          </div>
        </div>

        ${mapSpec ? `
          <div class="replay-align-drawer ${showAlign ? 'open' : ''}" id="rp-align-drawer">
            <span class="mono" style="color:var(--text-muted);font-size:11px">
              ${mapSpec.calibrated ? 'Calibrated preset' : 'Auto-fit preset'} · ${esc(mapSpec.name)}
            </span>
            <label class="replay-align-field mono">
              <span>Scale</span>
              <input id="rp-al-scale" type="range" min="0.5" max="1.6" step="0.01" value="${alignOv.scaleMul.toFixed(2)}" />
              <span id="rp-al-scale-v">${alignOv.scaleMul.toFixed(2)}×</span>
            </label>
            <label class="replay-align-field mono">
              <span>X</span>
              <input id="rp-al-dx" type="range" min="-250" max="250" step="1" value="${Math.round(alignOv.dx)}" />
            </label>
            <label class="replay-align-field mono">
              <span>Y</span>
              <input id="rp-al-dy" type="range" min="-250" max="250" step="1" value="${Math.round(alignOv.dy)}" />
            </label>
            <button class="btn btn-sm" id="rp-al-rot" style="padding:2px 8px;font-size:11px">Rot ${(alignOv.rotStep * 90)}°</button>
            <button class="btn btn-sm btn-ghost" id="rp-al-reset" style="padding:2px 8px;font-size:11px">Reset</button>
          </div>
        ` : ''}

        <div class="panel-body" style="padding:12px">
          <div class="canvas-stage" style="cursor:grab">
            <canvas id="rp-canvas"></canvas>
            <div class="canvas-overlay-top">
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                <div class="hud-chip mono" id="rp-clock-chip">ACTION · 00:00</div>
                ${detectedSite ? `<div class="hud-chip mono" id="rp-site-chip" style="font-size:11px;color:#fcd34d;border-color:rgba(245,158,11,0.35)" title="Auto-detected bomb site (${esc(detectedSite.source)})">SITE · ${esc(detectedSite.label.toUpperCase())}</div>` : ''}
                <div class="hud-chip" id="rp-defuser-chip" style="display:none"></div>
              </div>
              <div class="hud-chip mono" id="rp-map-chip" style="font-size:11px;color:var(--text-secondary)">
                ${esc(mapSpec ? mapSpec.name.toUpperCase() : String(round.info.map || '').toUpperCase())}
              </div>
            </div>
            <div class="rp-live-kf" id="rp-live-kf" aria-live="off"></div>
          </div>
        </div>
        <div class="replay-controls">
          <div class="replay-transport">
            <button class="btn btn-primary btn-sm" id="rp-play">${state.replay.playing ? 'Pause' : 'Play'}</button>
            <button class="btn btn-sm" id="rp-jump-action" title="Jump to Action Phase">Action</button>
            <div class="segmented" id="rp-speeds">
              ${[0.5, 1, 2, 4].map((sp) => `<button data-speed="${sp}" class="${state.replay.speed === sp ? 'active' : ''}">${sp}×</button>`).join('')}
            </div>
            <div class="scrubber-wrap">
              <div class="scrubber-markers">
                ${keyEvents.map((ev) => {
                  const pct = Math.min(100, Math.max(0, (ev.t / Math.max(1, round.duration)) * 100));
                  const isPlant = ev.type === 'defuser';
                  const isKill = ev.type === 'kill';
                  const col = isPlant ? '#22c55e' : ev.headshot ? '#f59e0b' : isKill ? '#ef4444' : '#38bdf8';
                  const tip = isKill
                    ? `${ev.t.toFixed(1)}s · ${getDisplayName(ev.player || '?')} → ${getDisplayName(ev.target)} (${ev.weapon || '?'}${ev.headshot ? ' ★HS' : ''})`
                    : isPlant
                      ? `${ev.t.toFixed(1)}s · DEFUSER ${String(ev.target || '').replace('_', ' ').toUpperCase()}`
                      : `${ev.t.toFixed(1)}s · ${ev.type.toUpperCase()} ${getDisplayName(ev.target || ev.player || '')}`;
                  return `<button type="button" class="scrubber-tick ${isPlant ? 'tick-plant' : isKill ? 'tick-kill' : 'tick-util'}" data-scrub-jump="${ev.t.toFixed(2)}" style="left:${pct.toFixed(2)}%;background:${col}" title="${esc(tip)}" aria-label="${esc(tip)}"></button>`;
                }).join('')}
              </div>
              <input id="rp-scrub" type="range" min="0" max="${round.duration.toFixed(1)}" step="0.1" value="${state.replay.t.toFixed(1)}" />
            </div>
            <span class="mono" id="rp-time-readout" style="font-size:12px;color:var(--text-secondary);min-width:92px;text-align:right">
              ${state.replay.t.toFixed(1)}s / ${round.duration.toFixed(0)}s
            </span>
          </div>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:14px">
        <div class="panel" style="margin-bottom:0">
          <div class="panel-header">
            <h2 class="panel-title">Live Operator Status</h2>
            <span class="panel-sub mono">HP · Floor · State</span>
          </div>
          <div class="panel-body" style="padding:10px">
            <div class="roster-list" id="rp-roster"></div>
          </div>
        </div>

        <div class="panel" style="margin-bottom:0">
          <div class="panel-header">
            <h2 class="panel-title">Round Event Feed</h2>
            <span class="panel-sub">Click event to jump</span>
          </div>
          <div class="panel-body" style="padding:10px">
            <div class="feed-list" id="rp-feed">
              ${keyEvents.length ? keyEvents.map((ev, idx) => {
                let text = '';
                if (ev.type === 'kill') {
                  text = `<strong>${esc(getDisplayName(ev.player || '?'))}</strong> → ${esc(getDisplayName(ev.target))} <span style="color:var(--text-muted)">(${esc(ev.weapon || '?')}${ev.headshot ? ' ★HS' : ''})</span>`;
                } else if (ev.type === 'defuser') {
                  text = `<span style="color:var(--good)">DEFUSER ${esc(ev.target.replace('_', ' ').toUpperCase())}</span> ${ev.player ? `by ${esc(getDisplayName(ev.player))}` : ''}`;
                } else if (ev.type === 'dbno') {
                  text = `<span style="color:var(--warn)">DBNO</span> ${esc(getDisplayName(ev.target))}`;
                } else {
                  text = `<span style="color:var(--def)">REVIVE</span> ${esc(getDisplayName(ev.target))}`;
                }
                return `
                  <div class="feed-row" data-jump-t="${Math.max(0, ev.t - 1.5).toFixed(1)}" data-ev-t="${ev.t.toFixed(2)}" data-ev-idx="${idx}">
                    <div>${text}</div>
                    <span class="mono" style="color:var(--text-muted);flex-shrink:0">${ev.t.toFixed(1)}s</span>
                  </div>
                `;
              }).join('') : '<div class="empty-state" style="padding:14px">No combat or defuser events recorded.</div>'}
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const canvas = container.querySelector('#rp-canvas');
  const scrub = container.querySelector('#rp-scrub');
  const timeReadout = container.querySelector('#rp-time-readout');
  const clockChip = container.querySelector('#rp-clock-chip');
  const defuserChip = container.querySelector('#rp-defuser-chip');
  const mapChip = container.querySelector('#rp-map-chip');
  const rosterEl = container.querySelector('#rp-roster');
  const playBtn = container.querySelector('#rp-play');

  // Compute tight framing bounding box centered on the playable building + routes (trimmed so far spawn outliers don't shrink the building)
  const xs = [];
  const ys = [];
  for (const p of round.panels) { xs.push(p.x); ys.push(p.y); }
  const posStep = Math.max(1, Math.floor(round.positions.length / 800));
  for (let i = 0; i < round.positions.length; i += posStep) {
    xs.push(round.positions[i].x);
    ys.push(round.positions[i].y);
  }
  let minX = -20, maxX = 20, minY = -15, maxY = 15;
  if (xs.length >= 4) {
    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    const trim = Math.floor(xs.length * 0.015);
    minX = xs[trim];
    maxX = xs[xs.length - 1 - trim];
    minY = ys[trim];
    maxY = ys[ys.length - 1 - trim];
  }
  const padX = Math.max(4.5, (maxX - minX) * 0.13);
  const padY = Math.max(6, (maxY - minY) * 0.17);
  minX -= padX; maxX += padX; minY -= padY; maxY += padY;

  container.querySelector('#rp-spatial')?.addEventListener('click', () => {
    state.replay.playing = false;
    playBtn.textContent = 'Play';
    closeSpatial = openSpatial(mapSpec, round, state.replay, deathAt, getDisplayName, drawFrame);
  });

  function matchesFloor(z) {
    if (state.replay.floor === 'all') return true;
    const b = floorBands.find((f) => f.id === state.replay.floor);
    return !b || (z >= b.min && z < b.max);
  }

  function formatClock(t) {
    if (t < actionStart) {
      const rem = Math.max(0, Math.ceil(actionStart - t));
      return `PREP · 0:${String(rem).padStart(2, '0')}`;
    }
    if (t >= endStart) return 'ROUND END';
    let rem = Math.max(0, Math.round(180 - (t - actionStart)));
    for (let i = round.timer.length - 1; i >= 0; i--) {
      if (round.timer[i].t <= t) {
        rem = Math.max(0, Math.round(round.timer[i].seconds - (t - round.timer[i].t)));
        break;
      }
    }
    const mins = Math.floor(rem / 60);
    const secs = rem % 60;
    return `ACTION · ${mins}:${String(secs).padStart(2, '0')}`;
  }

  function drawFrame() {
    const t = state.replay.t;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.max(320, Math.round(rect.width));
    const H = Math.max(360, Math.round(rect.height));
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#0b0e12';
    ctx.fillRect(0, 0, W, H);

    const worldW = Math.max(10, maxX - minX);
    const worldH = Math.max(10, maxY - minY);
    const zoom = Math.max(0.5, Math.min(5, state.replay.zoom || 1));
    const baseScale = Math.min((W - 36) / worldW, (H - 36) / worldH);
    const scale = baseScale * zoom;
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    const offsetX = W / 2 - midX * scale + (state.replay.panX || 0);
    const offsetY = H / 2 + midY * scale + (state.replay.panY || 0);
    const toScreen = (x, y) => ({ sx: x * scale + offsetX, sy: -y * scale + offsetY });

    // Pre-sample alive player Z elevations so All Floors mode can auto-display the primary active floor blueprint
    const sortedPlayers = [...round.players].sort((a, b) => (a.side === b.side ? a.player.localeCompare(b.player) : a.side === 'attack' ? -1 : 1));
    const playerSnapshots = [];
    const aliveZs = [];
    for (const p of sortedPlayers) {
      const dt = deathAt.get(p.player);
      const isDead = dt !== undefined && t >= dt;
      const sampleT = isDead ? dt : t;
      const pos = getPositionAt(round, p.player, sampleT);
      if (pos && !isDead && Number.isFinite(pos.z)) aliveZs.push(pos.z);
      playerSnapshots.push({ p, dt, isDead, pos });
    }

    // Official calibrated Siege map floor blueprint backdrop
    let drewBlueprint = false;
    let activeBpFloor = null;
    if (mapSpec && baseCal && state.replay.showMap !== false) {
      activeBpFloor = pickBlueprintFloor(mapSpec, floorBands, state.replay.floor, aliveZs);
      if (activeBpFloor) {
        const img = getBlueprintImage(mapSpec.slug, activeBpFloor.file, () => requestAnimationFrame(drawFrame));
        if (img) {
          drewBlueprint = drawCalibratedBlueprint(ctx, img, {
            cal: baseCal,
            override: alignOv,
            scale,
            offsetX,
            offsetY,
            opacity: Number.isFinite(state.replay.mapOpacity) ? state.replay.mapOpacity : 0.78,
          });
        }
      }
    }

    if (mapChip) {
      const mapTitle = mapSpec ? mapSpec.name.toUpperCase() : String(round.info.map || '').replace(/Y\d+$/i, '').toUpperCase();
      if (activeBpFloor && state.replay.showMap !== false) {
        mapChip.textContent = `${mapTitle} · ${activeBpFloor.label.toUpperCase()}${state.replay.floor === 'all' ? ' (AUTO)' : ''}`;
      } else {
        const fl = floorBands.find((f) => f.id === state.replay.floor);
        mapChip.textContent = `${mapTitle}${fl && fl.id !== 'all' ? ` · ${fl.short || fl.label}` : ''}`;
      }
    }

    // Subtle 10m metric reference lines (lighter when map blueprint is active)
    ctx.strokeStyle = drewBlueprint ? 'rgba(216, 228, 242, 0.03)' : 'rgba(216, 228, 242, 0.05)';
    ctx.lineWidth = 1;
    const stepM = worldW > 50 ? 10 : 5;
    for (let x = Math.ceil((minX - 40) / stepM) * stepM; x <= maxX + 40; x += stepM) {
      const p = toScreen(x, 0);
      if (p.sx < -2 || p.sx > W + 2) continue;
      ctx.beginPath(); ctx.moveTo(p.sx, 0); ctx.lineTo(p.sx, H); ctx.stroke();
    }
    for (let y = Math.ceil((minY - 40) / stepM) * stepM; y <= maxY + 40; y += stepM) {
      const p = toScreen(0, y);
      if (p.sy < -2 || p.sy > H + 2) continue;
      ctx.beginPath(); ctx.moveTo(0, p.sy); ctx.lineTo(W, p.sy); ctx.stroke();
    }

    // Wall panels (subtle when blueprint is visible, stronger when map is off)
    ctx.strokeStyle = drewBlueprint ? 'rgba(236, 185, 72, 0.24)' : 'rgba(180, 198, 218, 0.34)';
    ctx.lineWidth = drewBlueprint ? 1.5 : 2.2;
    for (const p of round.panels) {
      if (!matchesFloor(p.z)) continue;
      const c = toScreen(p.x, p.y);
      const tx = -p.normal_y;
      const ty = p.normal_x;
      const half = 1.45 * scale;
      ctx.beginPath();
      ctx.moveTo(c.sx - tx * half, c.sy + ty * half);
      ctx.lineTo(c.sx + tx * half, c.sy - ty * half);
      ctx.stroke();
    }

    // Cumulative breaches / wall hits up to t
    for (const h of round.hits) {
      if (h.t > t || !matchesFloor(h.z)) continue;
      const { sx, sy } = toScreen(h.x, h.y);
      ctx.fillStyle = h.through ? 'rgba(236, 154, 41, 0.85)' : 'rgba(190, 206, 224, 0.52)';
      ctx.beginPath();
      ctx.arc(sx, sy, h.through ? 4.5 : 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Active utility effects (smoke, gas, frag, fire)
    for (const ef of round.effects) {
      const tEnd = ef.t_end ?? ef.t + 3.0;
      if (t < ef.t || t > tEnd || !matchesFloor(ef.z)) continue;
      const { sx, sy } = toScreen(ef.x, ef.y);
      const rPx = (ef.kind === 'smoke' ? 3.5 : ef.kind === 'gas' ? 3.2 : 2.2) * scale;
      ctx.fillStyle = ef.kind === 'smoke' ? 'rgba(180, 195, 212, 0.42)'
        : ef.kind === 'gas' ? 'rgba(230, 168, 23, 0.42)'
        : 'rgba(226, 85, 85, 0.46)';
      ctx.strokeStyle = ef.kind === 'smoke' ? 'rgba(215, 226, 238, 0.7)'
        : ef.kind === 'gas' ? '#e6a817' : '#e25555';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(10, rPx), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Active pings (last 4s)
    for (const pg of round.pings) {
      if (t < pg.t || t - pg.t > 4.0 || !matchesFloor(pg.z)) continue;
      const { sx, sy } = toScreen(pg.x, pg.y);
      const age = (t - pg.t) / 4.0;
      const col = pg.kind === 'red' ? '#e25555' : pg.kind === 'smart' ? '#2fa0ea' : '#e6a817';
      ctx.strokeStyle = col;
      ctx.globalAlpha = 1 - age * 0.7;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, 6 + age * 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Map cameras (active / broken / currently watched)
    const activeWatchedObjs = new Set();
    const activeWatchByPlayer = new Map();
    for (const wi of watchIntervals) {
      if (t >= wi.t0 && t <= wi.t1) {
        activeWatchedObjs.add(wi.object);
        activeWatchByPlayer.set(wi.player, wi.object);
      }
    }

    for (const cm of camInfo.values()) {
      if (cm.x === null || !matchesFloor(cm.z - 2.0)) continue;
      const { sx, sy } = toScreen(cm.x, cm.y);
      const isBroken = t >= cm.brokenAt;
      const isWatched = !isBroken && activeWatchedObjs.has(cm.object);
      if (isWatched) {
        ctx.fillStyle = 'rgba(47, 160, 234, 0.32)';
        ctx.beginPath();
        ctx.arc(sx, sy, 12, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = isBroken ? 'rgba(226, 85, 85, 0.35)' : isWatched ? '#2fa0ea' : '#2ec27e';
      ctx.strokeStyle = isBroken ? '#e25555' : '#0b0e12';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isBroken ? 'rgba(226,85,85,0.85)' : '#eef2f7';
      ctx.font = '600 9.5px JetBrains Mono, monospace';
      ctx.strokeStyle = 'rgba(9, 12, 16, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.strokeText(cm.object, sx + 7, sy + 3);
      ctx.fillText(cm.object, sx + 7, sy + 3);
    }

    // Shot tracer lines within last 0.65s
    for (const sh of round.shots) {
      if (t < sh.t || t - sh.t > 0.65 || sh.end_x === null) continue;
      if (!matchesFloor(sh.z)) continue;
      const a = toScreen(sh.x, sh.y);
      const b = toScreen(sh.end_x, sh.end_y);
      const fade = 1 - (t - sh.t) / 0.65;
      ctx.strokeStyle = `rgba(255, 224, 118, ${(fade * 0.95).toFixed(2)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();
    }

    // Players: trails, FOV cones, bodies, HP arcs, crisp labels, death markers
    const rosterHtml = [];
    const atkAlive = playerSnapshots.filter((s) => s.p.side === 'attack' && !s.isDead).length;
    const defAlive = playerSnapshots.filter((s) => s.p.side !== 'attack' && !s.isDead).length;
    let lastSideHeader = null;
    for (const { p, isDead, pos } of playerSnapshots) {
      const sideKey = p.side === 'attack' ? 'attack' : 'defense';
      if (sideKey !== lastSideHeader) {
        lastSideHeader = sideKey;
        const aliveCnt = sideKey === 'attack' ? atkAlive : defAlive;
        rosterHtml.push(`
          <div class="roster-team-head ${sideKey === 'attack' ? 'atk' : 'def'}">
            <span>${sideKey === 'attack' ? 'Attackers' : 'Defenders'}</span>
            <span>${aliveCnt} alive</span>
          </div>
        `);
      }
      const hp = getHealthAt(round, p.player, t);
      const post = getPostureAt(round, p.player, t);
      const watchingObj = !isDead ? activeWatchByPlayer.get(p.player) : '';
      const color = p.side === 'attack' ? '#ec9a29' : '#2fa0ea';
      const hpVal = isDead ? 0 : (hp.health ?? 100);
      const hpMax = hp.max_health || 100;
      const floorStr = pos ? getFloorLabel(pos.z, floorBands) : '—';
      const dispName = getDisplayName(p.player);

      const opKnown = p.operator && !/^unknown$/i.test(p.operator);
      const opBadgeHtml = opKnown ? renderOperatorIcon(p.operator, 16, 'op-icon-roster') : '';
      const stateTag = !isDead
        ? (watchingObj ? `CAM ${watchingObj}` : post.ads ? 'ADS' : post.stance && post.stance !== 'stand' ? post.stance.toUpperCase() : '')
        : '';

      rosterHtml.push(`
        <div class="roster-item ${isDead ? 'dead' : ''}">
          <div class="roster-top">
            <div style="display:flex;align-items:center;gap:5px;min-width:0">
              <span class="team-dot" style="background:${color}"></span>
              ${opBadgeHtml}
              <strong style="overflow:hidden;text-overflow:ellipsis">${esc(dispName)}</strong>
              ${opKnown ? `<span class="roster-op-name">${esc(p.operator)}</span>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:5px;flex-shrink:0">
              ${stateTag ? `<span class="roster-state-pill">${esc(stateTag)}</span>` : ''}
              <span class="mono" style="font-size:11px;color:${isDead ? 'var(--bad)' : 'var(--text-secondary)'}">
                ${isDead ? 'DEAD' : `${hpVal}`} · ${esc(floorStr)}
              </span>
            </div>
          </div>
          <div class="hp-track">
            <div class="hp-fill" style="width:${Math.min(100, (hpVal / hpMax) * 100)}%;background:${hp.state === 'dbno' ? 'var(--warn)' : color}"></div>
          </div>
        </div>
      `);

      if (!pos) continue;
      const onFloor = matchesFloor(pos.z);
      const alpha = onFloor ? 1.0 : 0.2;
      const rawSc = toScreen(pos.x, pos.y);
      const margin = 16;
      const topMargin = 42;
      const isClamped = rawSc.sx < margin || rawSc.sx > W - margin || rawSc.sy < topMargin || rawSc.sy > H - margin;
      const sx = isClamped ? Math.max(margin, Math.min(W - margin, rawSc.sx)) : rawSc.sx;
      const sy = isClamped ? Math.max(topMargin, Math.min(H - margin, rawSc.sy)) : rawSc.sy;

      ctx.save();
      ctx.globalAlpha = alpha;

      // Movement trail (last 4.5s)
      if (!isDead && state.replay.showTrails) {
        const arr = round.posByPlayer.get(p.player) || [];
        ctx.strokeStyle = p.side === 'attack' ? 'rgba(236, 154, 41, 0.55)' : 'rgba(47, 160, 234, 0.55)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        let started = false;
        for (const pt of arr) {
          if (pt.t < t - 4.5 || pt.t > t) continue;
          const sc = toScreen(pt.x, pt.y);
          if (!started) { ctx.moveTo(sc.sx, sc.sy); started = true; }
          else ctx.lineTo(sc.sx, sc.sy);
        }
        ctx.stroke();
      }

      if (isDead) {
        // High-contrast death X
        ctx.strokeStyle = 'rgba(10, 12, 16, 0.85)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(sx - 5.5, sy - 5.5); ctx.lineTo(sx + 5.5, sy + 5.5);
        ctx.moveTo(sx + 5.5, sy - 5.5); ctx.lineTo(sx - 5.5, sy + 5.5);
        ctx.stroke();
        ctx.strokeStyle = p.side === 'attack' ? 'rgba(236, 154, 41, 0.8)' : 'rgba(47, 160, 234, 0.8)';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        // FOV Aim Cone (skip when clamped to viewport edge)
        if (!isClamped && state.replay.showCones && pos.yaw !== null) {
          const rad = (-pos.yaw * Math.PI) / 180;
          const halfFov = post.ads ? 0.22 : 0.45;
          const coneLen = post.ads ? 46 : 30;
          ctx.fillStyle = p.side === 'attack' ? 'rgba(236, 154, 41, 0.28)' : 'rgba(47, 160, 234, 0.28)';
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.arc(sx, sy, coneLen, rad - halfFov, rad + halfFov);
          ctx.closePath();
          ctx.fill();
        }

        // Player disc with crisp Operator SVG icon inside team-colored ring
        const opImg = opKnown ? getOperatorCanvasImage(p.operator, () => requestAnimationFrame(drawFrame)) : null;
        if (opImg) {
          ctx.fillStyle = '#0e131b';
          ctx.strokeStyle = color;
          ctx.lineWidth = 2.5;
          if (isClamped) ctx.setLineDash([3, 2]);
          ctx.beginPath();
          ctx.arc(sx, sy, 10.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.save();
          ctx.beginPath();
          ctx.arc(sx, sy, 9.2, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(opImg, sx - 9, sy - 9, 18, 18);
          ctx.restore();
        } else {
          ctx.fillStyle = color;
          ctx.strokeStyle = '#090c10';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(sx, sy, 8.0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // HP arc around player
        const hpRadius = opImg ? 13.0 : 10.8;
        ctx.strokeStyle = hp.state === 'dbno' ? '#e6a817' : '#ffffff';
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.arc(sx, sy, hpRadius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, hpVal / hpMax));
        ctx.stroke();

        // High-contrast label pill (flips left if near right canvas edge so text never clips)
        const lbl = opKnown ? (opImg ? dispName : `${p.operator} · ${dispName}`) : dispName;
        ctx.font = '600 10.5px Inter, sans-serif';
        const tw = ctx.measureText(lbl).width;
        const offset = opImg ? 16 : 13;
        const flipLeft = sx + offset + tw + 8 > W - 6;
        const lx = flipLeft ? Math.max(6, sx - offset - tw) : sx + offset;
        const ly = Math.max(6, Math.min(H - 18, sy - 7));
        ctx.fillStyle = 'rgba(10, 13, 18, 0.84)';
        ctx.beginPath();
        ctx.roundRect(lx - 4, ly, tw + 8, 15, 4);
        ctx.fill();
        ctx.fillStyle = '#f2f5f9';
        ctx.fillText(lbl, lx, ly + 11);
      }
      ctx.restore();
    }

    // Update HUD overlays
    clockChip.textContent = formatClock(t);
    const plantedEv = round.events.find((e) => e.type === 'defuser' && e.target === 'planted');
    const disabledEv = round.events.find((e) => e.type === 'defuser' && e.target === 'disabled');
    if (disabledEv && t >= disabledEv.t) {
      defuserChip.style.display = 'inline-flex';
      defuserChip.innerHTML = `<span class="tag tag-def">DEFUSER DISABLED</span>`;
    } else if (plantedEv && t >= plantedEv.t) {
      defuserChip.style.display = 'inline-flex';
      const elapsed = (t - plantedEv.t).toFixed(1);
      defuserChip.innerHTML = `<span class="tag tag-atk">DEFUSER PLANTED</span><span class="mono">+${elapsed}s</span>`;
    } else {
      defuserChip.style.display = 'none';
    }

    const liveKfEl = container.querySelector('#rp-live-kf');
    if (liveKfEl) {
      const recentBroadcast = keyEvents
        .filter((ev) => (ev.type === 'kill' || ev.type === 'defuser') && ev.t <= t && t - ev.t <= 7.5)
        .slice(-4);
      if (recentBroadcast.length === 0) {
        if (liveKfEl.innerHTML !== '') liveKfEl.innerHTML = '';
      } else {
        liveKfEl.innerHTML = recentBroadcast.map((ev) => {
          const age = t - ev.t;
          const fade = age > 6.2 ? Math.max(0, (7.5 - age) / 1.3) : 1;
          if (ev.type === 'defuser') {
            const act = String(ev.target || '').replace('_', ' ').toUpperCase();
            return `
              <div class="kf-toast kf-toast-obj" style="opacity:${fade.toFixed(2)}">
                <span class="kf-badge-obj mono">OBJ</span>
                <strong>DEFUSER ${esc(act)}</strong>
                ${ev.player ? `<span class="kf-muted">by ${esc(getDisplayName(ev.player))}</span>` : ''}
              </div>
            `;
          }
          const kSide = round.playerMap.get(ev.player)?.side === 'attack' ? 'atk' : 'def';
          const vSide = round.playerMap.get(ev.target)?.side === 'attack' ? 'atk' : 'def';
          const wep = ev.weapon ? String(ev.weapon) : '';
          return `
            <div class="kf-toast" style="opacity:${fade.toFixed(2)}">
              <span class="kf-name kf-${kSide}">${esc(getDisplayName(ev.player || '?'))}</span>
              <span class="kf-wep mono">${esc(wep)}${ev.headshot ? ' <em class="kf-hs">HS</em>' : ''}</span>
              <span class="kf-name kf-${vSide}">${esc(getDisplayName(ev.target || '?'))}</span>
            </div>
          `;
        }).join('');
      }
    }

    rosterEl.innerHTML = rosterHtml.join('');
    scrub.value = t.toFixed(1);
    timeReadout.textContent = `${t.toFixed(1)}s / ${round.duration.toFixed(0)}s`;

    container.querySelectorAll('.feed-row').forEach((row) => {
      const et = Number(row.dataset.evT);
      row.classList.toggle('current', Math.abs(et - t) <= 1.6);
    });
  }

  let lastFrameTs = null;
  function tick(ts) {
    if (!state.replay.playing) {
      lastFrameTs = null;
      return;
    }
    if (lastFrameTs !== null) {
      const dt = Math.min(0.1, (ts - lastFrameTs) / 1000) * state.replay.speed;
      state.replay.t += dt;
      if (state.replay.t >= round.duration) {
        state.replay.t = round.duration;
        state.replay.playing = false;
        playBtn.textContent = 'Play';
        if (activeRecorder && activeRecorder.state === 'recording') {
          try { activeRecorder.stop(); } catch {}
        }
      }
      drawFrame();
    }
    lastFrameTs = ts;
    animHandle = requestAnimationFrame(tick);
  }

  const switchToRound = (targetId, nextPreferredMatchKey = preferredMatchKey) => {
    if (!targetId || targetId === round.id) return;
    state.replay.roundId = targetId;
    state.replay.t = null;
    state.replay.playing = false;
    state.replay.zoom = 1;
    state.replay.panX = 0;
    state.replay.panY = 0;
    onRoundChange?.(state.replay.roundId);
    renderReplayView(container, {
      rounds,
      matches,
      preferredMatchKey: nextPreferredMatchKey,
      state,
      getDisplayName,
      onRoundChange,
      onMatchChange,
    });
  };

  // Wire UI
  container.querySelector('#rp-match-sel')?.addEventListener('change', (e) => {
    const grp = matchGroups.find((g) => g.matchKey === e.target.value);
    if (!grp?.rounds[0]) return;
    onMatchChange?.(grp.matchKey);
    switchToRound(grp.rounds[0].id, preferredMatchKey ? grp.matchKey : null);
  });

  container.querySelectorAll('[data-rp-round]').forEach((btn) => {
    btn.addEventListener('click', () => switchToRound(btn.dataset.rpRound));
  });

  const selectRoundByDelta = (delta) => {
    const idx = activeMatchRounds.findIndex((r) => r.id === round.id);
    if (idx < 0 || activeMatchRounds.length <= 1) return;
    const nextIdx = (idx + delta + activeMatchRounds.length) % activeMatchRounds.length;
    if (nextIdx !== idx) switchToRound(activeMatchRounds[nextIdx].id);
  };

  container.querySelector('#rp-prev-rnd')?.addEventListener('click', () => selectRoundByDelta(-1));
  container.querySelector('#rp-next-rnd')?.addEventListener('click', () => selectRoundByDelta(1));

  container.querySelectorAll('#rp-floor-pills button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.replay.floor = btn.dataset.floor;
      container.querySelectorAll('#rp-floor-pills button').forEach((b) => b.classList.toggle('active-def', b === btn));
      drawFrame();
    });
  });

  container.querySelector('#rp-trails').addEventListener('change', (e) => { state.replay.showTrails = e.target.checked; drawFrame(); });
  container.querySelector('#rp-cones').addEventListener('change', (e) => { state.replay.showCones = e.target.checked; drawFrame(); });
  container.querySelector('#rp-show-map')?.addEventListener('change', (e) => { state.replay.showMap = e.target.checked; drawFrame(); });
  container.querySelector('#rp-map-opacity')?.addEventListener('input', (e) => {
    state.replay.mapOpacity = Number(e.target.value) / 100;
    drawFrame();
  });

  // Zoom & Pan controls
  const applyZoom = (factor) => {
    state.replay.zoom = Math.max(0.5, Math.min(5, (state.replay.zoom || 1) * factor));
    drawFrame();
  };
  container.querySelector('#rp-zoom-in')?.addEventListener('click', () => applyZoom(1.25));
  container.querySelector('#rp-zoom-out')?.addEventListener('click', () => applyZoom(0.8));
  container.querySelector('#rp-zoom-fit')?.addEventListener('click', () => {
    state.replay.zoom = 1;
    state.replay.panX = 0;
    state.replay.panY = 0;
    drawFrame();
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    applyZoom(e.deltaY < 0 ? 1.15 : 0.87);
  }, { passive: false });

  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let panStartX = 0;
  let panStartY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    panStartX = state.replay.panX || 0;
    panStartY = state.replay.panY || 0;
    canvas.setPointerCapture?.(e.pointerId);
    canvas.parentElement.style.cursor = 'grabbing';
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    state.replay.panX = panStartX + (e.clientX - dragStartX);
    state.replay.panY = panStartY + (e.clientY - dragStartY);
    drawFrame();
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    canvas.parentElement.style.cursor = 'grab';
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // Alignment drawer controls (persisted per-map)
  container.querySelector('#rp-align-toggle')?.addEventListener('click', () => {
    state.replay.showAlign = !state.replay.showAlign;
    container.querySelector('#rp-align-drawer')?.classList.toggle('open', state.replay.showAlign);
    container.querySelector('#rp-align-toggle')?.classList.toggle('active', state.replay.showAlign);
  });

  const saveAndRedrawAlign = () => {
    if (mapSpec) saveMapAlignmentOverride(round.info.map, alignOv);
    drawFrame();
  };
  container.querySelector('#rp-al-scale')?.addEventListener('input', (e) => {
    alignOv.scaleMul = Number(e.target.value);
    const vEl = container.querySelector('#rp-al-scale-v');
    if (vEl) vEl.textContent = `${alignOv.scaleMul.toFixed(2)}×`;
    saveAndRedrawAlign();
  });
  container.querySelector('#rp-al-dx')?.addEventListener('input', (e) => { alignOv.dx = Number(e.target.value); saveAndRedrawAlign(); });
  container.querySelector('#rp-al-dy')?.addEventListener('input', (e) => { alignOv.dy = Number(e.target.value); saveAndRedrawAlign(); });
  container.querySelector('#rp-al-rot')?.addEventListener('click', (e) => {
    alignOv.rotStep = (alignOv.rotStep + 1) % 4;
    e.target.textContent = `Rot ${alignOv.rotStep * 90}°`;
    saveAndRedrawAlign();
  });
  container.querySelector('#rp-al-reset')?.addEventListener('click', () => {
    if (mapSpec) resetMapAlignmentOverride(round.info.map);
    alignOv = { scaleMul: 1, dx: 0, dy: 0, rotStep: 0 };
    const sEl = container.querySelector('#rp-al-scale'); if (sEl) sEl.value = '1.00';
    const svEl = container.querySelector('#rp-al-scale-v'); if (svEl) svEl.textContent = '1.00×';
    const dxEl = container.querySelector('#rp-al-dx'); if (dxEl) dxEl.value = '0';
    const dyEl = container.querySelector('#rp-al-dy'); if (dyEl) dyEl.value = '0';
    const rEl = container.querySelector('#rp-al-rot'); if (rEl) rEl.textContent = 'Rot 0°';
    drawFrame();
  });

  const togglePlay = () => {
    if (state.replay.t >= round.duration - 0.1) state.replay.t = actionStart;
    state.replay.playing = !state.replay.playing;
    playBtn.textContent = state.replay.playing ? 'Pause' : 'Play';
    if (state.replay.playing) {
      lastFrameTs = null;
      animHandle = requestAnimationFrame(tick);
    } else if (animHandle) {
      cancelAnimationFrame(animHandle);
      animHandle = null;
    }
  };
  playBtn.addEventListener('click', togglePlay);

  container.querySelector('#rp-jump-action').addEventListener('click', () => {
    state.replay.t = actionStart;
    drawFrame();
  });

  const SPEEDS = [0.5, 1, 2, 4];
  const setSpeed = (sp) => {
    state.replay.speed = sp;
    container.querySelectorAll('#rp-speeds button').forEach((b) => b.classList.toggle('active', Number(b.dataset.speed) === sp));
  };
  container.querySelectorAll('#rp-speeds button').forEach((btn) => {
    btn.addEventListener('click', () => setSpeed(Number(btn.dataset.speed)));
  });

  scrub.addEventListener('input', (e) => {
    state.replay.t = Number(e.target.value);
    drawFrame();
  });

  container.querySelectorAll('.feed-row').forEach((row) => {
    row.addEventListener('click', () => {
      state.replay.t = Number(row.dataset.jumpT);
      drawFrame();
    });
  });

  container.querySelectorAll('[data-scrub-jump]').forEach((tick) => {
    tick.addEventListener('click', () => {
      const targetT = Number(tick.dataset.scrubJump);
      if (Number.isFinite(targetT)) {
        state.replay.t = Math.max(0, Math.min(round.duration, targetT));
        drawFrame();
      }
    });
  });

  // 1-Click PNG Snapshot with crisp HUD footer watermark
  container.querySelector('#rp-export-png')?.addEventListener('click', () => {
    drawFrame();
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const octx = out.getContext('2d');
    octx.drawImage(canvas, 0, 0);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    octx.save();
    octx.scale(dpr, dpr);
    const wCss = canvas.width / dpr;
    const hCss = canvas.height / dpr;
    const hudText = `${mapSpec ? mapSpec.name : round.info.map} · R${round.roundNum}${detectedSite ? ` · ${detectedSite.label}` : ''} · ${clockChip.textContent} · Siege Rec Lab`;
    octx.font = '600 11px JetBrains Mono, monospace';
    const tw = octx.measureText(hudText).width;
    octx.fillStyle = 'rgba(10, 14, 20, 0.84)';
    octx.beginPath();
    octx.roundRect(12, hCss - 30, tw + 18, 22, 5);
    octx.fill();
    octx.fillStyle = '#e2e8f0';
    octx.fillText(hudText, 21, hCss - 15);
    octx.restore();

    const cleanMap = String(mapSpec?.slug || round.info.map || 'map').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = `siege-rec-lab-${cleanMap}-R${round.roundNum}-${Math.round(state.replay.t)}s.png`;
    a.click();
  });

  // 1-Click WebM Clip Export via canvas.captureStream + MediaRecorder
  const clipBtn = container.querySelector('#rp-export-clip');
  let recChunks = [];
  const stopClipRec = () => {
    if (activeRecorder && activeRecorder.state !== 'inactive') {
      try { activeRecorder.stop(); } catch {}
    }
    if (clipBtn) {
      clipBtn.textContent = 'Rec Clip';
      clipBtn.classList.remove('btn-rec-active');
    }
  };
  clipBtn?.addEventListener('click', () => {
    if (activeRecorder && activeRecorder.state === 'recording') {
      stopClipRec();
      return;
    }
    try {
      const stream = canvas.captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recChunks = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recChunks.push(ev.data);
      };
      recorder.onstop = () => {
        if (recChunks.length) {
          const blob = new Blob(recChunks, { type: mimeType || 'video/webm' });
          const url = URL.createObjectURL(blob);
          const cleanMap = String(mapSpec?.slug || round.info.map || 'map').toLowerCase().replace(/[^a-z0-9]+/g, '');
          const a = document.createElement('a');
          a.href = url;
          a.download = `siege-rec-lab-${cleanMap}-R${round.roundNum}.webm`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
        }
        recChunks = [];
        activeRecorder = null;
        if (clipBtn) {
          clipBtn.textContent = 'Rec Clip';
          clipBtn.classList.remove('btn-rec-active');
        }
      };
      activeRecorder = recorder;
      recorder.start(250);
      clipBtn.textContent = '● Stop Rec';
      clipBtn.classList.add('btn-rec-active');
      if (!state.replay.playing) togglePlay();
    } catch {
      clipBtn.textContent = 'Rec Unsupported';
      setTimeout(() => { clipBtn.textContent = 'Rec Clip'; }, 2500);
    }
  });

  // Keyboard shortcuts popover toggle + global hotkeys while on Replay tab
  const keysBtn = container.querySelector('#rp-keys-btn');
  const keysPopover = container.querySelector('#rp-keys-popover');
  const toggleKeysHelp = () => {
    if (!keysPopover) return;
    const open = keysPopover.style.display === 'none';
    keysPopover.style.display = open ? 'block' : 'none';
    keysBtn?.classList.toggle('active', open);
  };
  keysBtn?.addEventListener('click', toggleKeysHelp);

  activeKeyHandler = (e) => {
    if (document.querySelector('#spatial-view')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    if (!container.isConnected) {
      stopReplayLoop();
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      state.replay.t = Math.max(0, state.replay.t - 5);
      drawFrame();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      state.replay.t = Math.min(round.duration, state.replay.t + 5);
      drawFrame();
    } else if (e.key === ',') {
      e.preventDefault();
      state.replay.t = Math.max(0, state.replay.t - 1);
      drawFrame();
    } else if (e.key === '.') {
      e.preventDefault();
      state.replay.t = Math.min(round.duration, state.replay.t + 1);
      drawFrame();
    } else if (e.key >= '0' && e.key <= '5') {
      const idx = Number(e.key);
      if (idx < floorBands.length) {
        e.preventDefault();
        state.replay.floor = floorBands[idx].id;
        container.querySelectorAll('#rp-floor-pills button').forEach((b) =>
          b.classList.toggle('active-def', b.dataset.floor === state.replay.floor)
        );
        drawFrame();
      }
    } else if (e.key === 'j' || e.key === 'J') {
      e.preventDefault();
      selectRoundByDelta(-1);
    } else if (e.key === 'k' || e.key === 'K') {
      e.preventDefault();
      selectRoundByDelta(1);
    } else if (e.key === 'z' || e.key === 'Z') {
      e.preventDefault();
      const idx = SPEEDS.indexOf(state.replay.speed);
      setSpeed(SPEEDS[Math.max(0, idx - 1)]);
    } else if (e.key === 'x' || e.key === 'X') {
      e.preventDefault();
      const idx = SPEEDS.indexOf(state.replay.speed);
      setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, (idx < 0 ? 1 : idx) + 1)]);
    } else if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      state.replay.zoom = 1;
      state.replay.panX = 0;
      state.replay.panY = 0;
      drawFrame();
    } else if (e.key === '?') {
      e.preventDefault();
      toggleKeysHelp();
    }
  };
  window.addEventListener('keydown', activeKeyHandler);

  container.querySelector('.rp-rnd-pill.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

  requestAnimationFrame(drawFrame);
  if (state.replay.playing) animHandle = requestAnimationFrame(tick);
}
