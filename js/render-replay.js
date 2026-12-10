// render-replay.js — Interactive 2D Tactical Round Replay Viewer
// Renders official calibrated Siege floor blueprints, live positions, FOV aim cones, health arcs,
// shot tracers, breaches, utility effects, pings, cameras, zoom/pan, and clickable killfeed.

import { getPositionAt, getHealthAt, getPostureAt, getPhaseBounds, detectFloorBands, getFloorLabel } from './analytics.js?v=12';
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
} from './map-blueprints.js?v=12';

let animHandle = null;

export function stopReplayLoop() {
  if (animHandle) {
    cancelAnimationFrame(animHandle);
    animHandle = null;
  }
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function renderReplayView(container, { rounds, state, getDisplayName }) {
  stopReplayLoop();
  const playableRounds = (rounds || []).filter((r) => !r.isStatsCcFill);
  if (!playableRounds.length) {
    container.innerHTML = `<div class="panel"><div class="empty-state">No .rec telemetry rounds available to replay in this scope.</div></div>`;
    return;
  }

  const round = playableRounds.find((r) => r.id === state.replay.roundId) || playableRounds[0];
  state.replay.roundId = round.id;
  rounds = playableRounds;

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

  container.innerHTML = `
    <div class="grid-sidebar-right">
      <div class="panel">
        <div class="panel-header">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <h2 class="panel-title">2D Tactical Replay</h2>
            <select id="rp-round-sel">
              ${rounds.map((r) => `<option value="${esc(r.id)}" ${r.id === round.id ? 'selected' : ''}>${esc(r.matchKey)} · ${esc(String(r.info.map || '').replace(/Y\d+$/i, ''))} R${r.roundNum}</option>`).join('')}
            </select>
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
            <label class="checkbox-row" style="padding:0;font-size:12px"><input type="checkbox" id="rp-trails" ${state.replay.showTrails ? 'checked' : ''} /> Trails</label>
            <label class="checkbox-row" style="padding:0;font-size:12px"><input type="checkbox" id="rp-cones" ${state.replay.showCones ? 'checked' : ''} /> FOV Cones</label>
            ${mapSpec ? `<label class="checkbox-row" style="padding:0;font-size:12px"><input type="checkbox" id="rp-show-map" ${showMap ? 'checked' : ''} /> Map</label>` : ''}
          </div>
        </div>

        <div class="replay-map-bar">
          <div class="segmented" id="rp-floor-pills" role="group" aria-label="Select map floor">
            ${floorBands.map((f) => `
              <button data-floor="${esc(f.id)}" class="${state.replay.floor === f.id ? 'active-def' : ''}" title="${esc(f.label)}">${esc(f.short || f.label)}</button>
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
              <button id="rp-zoom-fit" title="Reset zoom and pan">Fit</button>
              <button id="rp-zoom-in" title="Zoom in">+</button>
            </div>
            ${mapSpec ? `<button class="btn btn-sm btn-ghost ${showAlign ? 'active' : ''}" id="rp-align-toggle" style="padding:3px 8px;font-size:11px" title="Fine-tune map alignment">Align</button>` : ''}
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
                <div class="hud-chip" id="rp-defuser-chip" style="display:none"></div>
              </div>
              <div class="hud-chip mono" id="rp-map-chip" style="font-size:11px;color:var(--text-secondary)">
                ${esc(mapSpec ? mapSpec.name.toUpperCase() : String(round.info.map || '').toUpperCase())}
              </div>
            </div>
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
                  const col = ev.type === 'defuser' ? '#2ec27e' : ev.headshot ? '#ec9a29' : ev.type === 'kill' ? '#e25555' : '#2fa0ea';
                  return `<span class="scrubber-tick" style="left:${pct.toFixed(2)}%;background:${col}" title="${ev.type} @ ${ev.t.toFixed(1)}s"></span>`;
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
  const padX = Math.max(4, (maxX - minX) * 0.12);
  const padY = Math.max(4, (maxY - minY) * 0.12);
  minX -= padX; maxX += padX; minY -= padY; maxY += padY;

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
    for (const { p, isDead, pos } of playerSnapshots) {
      const hp = getHealthAt(round, p.player, t);
      const post = getPostureAt(round, p.player, t);
      const watchingObj = !isDead ? activeWatchByPlayer.get(p.player) : '';
      const color = p.side === 'attack' ? '#ec9a29' : '#2fa0ea';
      const hpVal = isDead ? 0 : (hp.health ?? 100);
      const hpMax = hp.max_health || 100;
      const floorStr = pos ? getFloorLabel(pos.z, floorBands) : '—';
      const dispName = getDisplayName(p.player);

      const opKnown = p.operator && !/^unknown$/i.test(p.operator);

      rosterHtml.push(`
        <div class="roster-item ${isDead ? 'dead' : ''}">
          <div class="roster-top">
            <div style="display:flex;align-items:center;gap:6px;min-width:0">
              <span class="team-dot" style="background:${color}"></span>
              <strong style="overflow:hidden;text-overflow:ellipsis">${esc(dispName)}</strong>
              ${opKnown ? `<span style="color:var(--text-muted)">${esc(p.operator)}</span>` : ''}
            </div>
            <div class="mono" style="font-size:11px;color:${isDead ? 'var(--bad)' : 'var(--text-secondary)'}">
              ${isDead ? 'DEAD' : `${hpVal} HP`} · ${esc(floorStr)}
            </div>
          </div>
          <div class="hp-track">
            <div class="hp-fill" style="width:${Math.min(100, (hpVal / hpMax) * 100)}%;background:${hp.state === 'dbno' ? 'var(--warn)' : color}"></div>
          </div>
          ${!isDead && (post.ads || watchingObj) ? `
            <div class="mono" style="font-size:10px;color:var(--text-muted)">
              ${post.ads ? 'ADS ' : ''}${post.stance !== 'stand' ? post.stance.toUpperCase() + ' ' : ''}${watchingObj ? `· CAM ${esc(watchingObj)}` : ''}
            </div>
          ` : ''}
        </div>
      `);

      if (!pos) continue;
      const onFloor = matchesFloor(pos.z);
      const alpha = onFloor ? 1.0 : 0.2;
      const { sx, sy } = toScreen(pos.x, pos.y);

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
        // FOV Aim Cone
        if (state.replay.showCones && pos.yaw !== null) {
          const rad = (-pos.yaw * Math.PI) / 180;
          const halfFov = post.ads ? 0.22 : 0.45;
          const coneLen = post.ads ? 44 : 28;
          ctx.fillStyle = p.side === 'attack' ? 'rgba(236, 154, 41, 0.28)' : 'rgba(47, 160, 234, 0.28)';
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.arc(sx, sy, coneLen, rad - halfFov, rad + halfFov);
          ctx.closePath();
          ctx.fill();
        }

        // Player disc + HP ring
        ctx.fillStyle = color;
        ctx.strokeStyle = '#090c10';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(sx, sy, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // HP arc around player
        ctx.strokeStyle = hp.state === 'dbno' ? '#e6a817' : '#ffffff';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(sx, sy, 10.4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, hpVal / hpMax));
        ctx.stroke();

        // High-contrast label pill (readable over detailed blueprints)
        const lbl = opKnown ? `${p.operator} · ${dispName}` : dispName;
        ctx.font = '600 10.5px Inter, sans-serif';
        const tw = ctx.measureText(lbl).width;
        const lx = sx + 13;
        const ly = sy - 7;
        ctx.fillStyle = 'rgba(10, 13, 18, 0.78)';
        ctx.beginPath();
        ctx.roundRect(lx - 4, ly, tw + 8, 15, 4);
        ctx.fill();
        ctx.fillStyle = '#f2f5f9';
        ctx.fillText(lbl, lx, sy + 3.5);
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
      }
      drawFrame();
    }
    lastFrameTs = ts;
    animHandle = requestAnimationFrame(tick);
  }

  // Wire UI
  container.querySelector('#rp-round-sel').addEventListener('change', (e) => {
    state.replay.roundId = e.target.value;
    state.replay.t = null;
    state.replay.playing = false;
    state.replay.zoom = 1;
    state.replay.panX = 0;
    state.replay.panY = 0;
    renderReplayView(container, { rounds, state, getDisplayName });
  });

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

  playBtn.addEventListener('click', () => {
    if (state.replay.t >= round.duration - 0.1) state.replay.t = actionStart;
    state.replay.playing = !state.replay.playing;
    playBtn.textContent = state.replay.playing ? 'Pause' : 'Play';
    if (state.replay.playing) {
      lastFrameTs = null;
      animHandle = requestAnimationFrame(tick);
    } else {
      stopReplayLoop();
    }
  });

  container.querySelector('#rp-jump-action').addEventListener('click', () => {
    state.replay.t = actionStart;
    drawFrame();
  });

  container.querySelectorAll('#rp-speeds button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.replay.speed = Number(btn.dataset.speed);
      container.querySelectorAll('#rp-speeds button').forEach((b) => b.classList.toggle('active', b === btn));
    });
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

  requestAnimationFrame(drawFrame);
  if (state.replay.playing) animHandle = requestAnimationFrame(tick);
}
