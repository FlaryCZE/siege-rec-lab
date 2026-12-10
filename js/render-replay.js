// render-replay.js — Interactive 2D Tactical Round Replay Viewer
// Renders live positions, FOV aim cones, health arcs, shot tracers, breaches, effects, pings, cameras & killfeed.

import { getPositionAt, getHealthAt, getPostureAt, getPhaseBounds, detectFloorBands, getFloorLabel } from './analytics.js?v=11';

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

  let round = playableRounds.find((r) => r.id === state.replay.roundId) || playableRounds[0];
  state.replay.roundId = round.id;
  rounds = playableRounds;

  const { actionStart, endStart } = getPhaseBounds(round);
  const floorBands = detectFloorBands([round]);
  if (state.replay.t === null || state.replay.t > round.duration) {
    state.replay.t = Math.min(round.duration, actionStart);
  }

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

  container.innerHTML = `
    <div class="grid-sidebar-right">
      <div class="panel">
        <div class="panel-header">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <h2 class="panel-title">2D Tactical Replay</h2>
            <select id="rp-round-sel">
              ${rounds.map((r) => `<option value="${esc(r.id)}" ${r.id === round.id ? 'selected' : ''}>${esc(r.matchKey)} · ${esc(r.info.map)} R${r.roundNum}</option>`).join('')}
            </select>
            <select id="rp-floor-sel">
              ${floorBands.map((f) => `<option value="${f.id}" ${state.replay.floor === f.id ? 'selected' : ''}>${f.label}</option>`).join('')}
            </select>
          </div>
          <div style="display:flex;gap:8px;align-items:center">
            <label class="checkbox-row" style="padding:0;font-size:12px"><input type="checkbox" id="rp-trails" ${state.replay.showTrails ? 'checked' : ''} /> Trails</label>
            <label class="checkbox-row" style="padding:0;font-size:12px"><input type="checkbox" id="rp-cones" ${state.replay.showCones ? 'checked' : ''} /> FOV Cones</label>
          </div>
        </div>
        <div class="panel-body" style="padding:12px">
          <div class="canvas-stage">
            <canvas id="rp-canvas"></canvas>
            <div class="canvas-overlay-top">
              <div class="hud-chip mono" id="rp-clock-chip">ACTION · 00:00</div>
              <div class="hud-chip" id="rp-defuser-chip" style="display:none"></div>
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
  const rosterEl = container.querySelector('#rp-roster');
  const playBtn = container.querySelector('#rp-play');

  // Compute bounding box
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of round.positions) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  for (const p of round.panels) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) { minX = -20; maxX = 20; minY = -15; maxY = 15; }
  const padX = Math.max(3, (maxX - minX) * 0.1);
  const padY = Math.max(3, (maxY - minY) * 0.1);
  minX -= padX; maxX += padX; minY -= padY; maxY += padY;

  function matchesFloor(z) {
    if (state.replay.floor === 'all') return true;
    const b = floorBands.find((f) => f.id === state.replay.floor);
    return !b || (z >= b.min && z <= b.max);
  }

  function formatClock(t) {
    if (t < actionStart) {
      const rem = Math.max(0, Math.ceil(actionStart - t));
      return `PREP · 0:${String(rem).padStart(2, '0')}`;
    }
    if (t >= endStart) return 'ROUND END';
    // Check timer.csv anchor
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

    const worldW = maxX - minX;
    const worldH = maxY - minY;
    const scale = Math.min((W - 44) / worldW, (H - 44) / worldH);
    const offsetX = (W - worldW * scale) / 2 - minX * scale;
    const offsetY = (H - worldH * scale) / 2 + maxY * scale;
    const toScreen = (x, y) => ({ sx: x * scale + offsetX, sy: -y * scale + offsetY });

    // Subtle 10m metric reference lines
    ctx.strokeStyle = 'rgba(216, 228, 242, 0.045)';
    ctx.lineWidth = 1;
    const stepM = worldW > 50 ? 10 : 5;
    for (let x = Math.ceil(minX / stepM) * stepM; x <= maxX; x += stepM) {
      const p = toScreen(x, 0);
      ctx.beginPath(); ctx.moveTo(p.sx, 0); ctx.lineTo(p.sx, H); ctx.stroke();
    }
    for (let y = Math.ceil(minY / stepM) * stepM; y <= maxY; y += stepM) {
      const p = toScreen(0, y);
      ctx.beginPath(); ctx.moveTo(0, p.sy); ctx.lineTo(W, p.sy); ctx.stroke();
    }

    // Wall panels
    ctx.strokeStyle = 'rgba(180, 198, 218, 0.3)';
    ctx.lineWidth = 2.2;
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
      ctx.fillStyle = h.through ? 'rgba(236, 154, 41, 0.78)' : 'rgba(154, 168, 186, 0.45)';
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
      ctx.fillStyle = ef.kind === 'smoke' ? 'rgba(165, 178, 194, 0.34)'
        : ef.kind === 'gas' ? 'rgba(230, 168, 23, 0.34)'
        : 'rgba(226, 85, 85, 0.38)';
      ctx.strokeStyle = ef.kind === 'smoke' ? 'rgba(200, 210, 224, 0.55)'
        : ef.kind === 'gas' ? '#e6a817' : '#e25555';
      ctx.lineWidth = 1.5;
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
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(sx, sy, 6 + age * 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Map cameras (active / broken / currently watched!)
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
        ctx.fillStyle = 'rgba(47, 160, 234, 0.25)';
        ctx.beginPath();
        ctx.arc(sx, sy, 12, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = isBroken ? 'rgba(226, 85, 85, 0.25)' : isWatched ? '#2fa0ea' : '#2ec27e';
      ctx.strokeStyle = isBroken ? '#e25555' : '#0c0f13';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isBroken ? 'rgba(226,85,85,0.75)' : 'rgba(220,232,245,0.85)';
      ctx.font = '600 9.5px JetBrains Mono, monospace';
      ctx.fillText(cm.object, sx + 7, sy + 3);
    }

    // Shot tracer lines within last 0.65s
    for (const sh of round.shots) {
      if (t < sh.t || t - sh.t > 0.65 || sh.end_x === null) continue;
      if (!matchesFloor(sh.z)) continue;
      const a = toScreen(sh.x, sh.y);
      const b = toScreen(sh.end_x, sh.end_y);
      const fade = 1 - (t - sh.t) / 0.65;
      ctx.strokeStyle = `rgba(255, 224, 118, ${(fade * 0.9).toFixed(2)})`;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();
    }

    // Players: trails, FOV cones, bodies, HP arcs, death markers
    const rosterHtml = [];
    const sortedPlayers = [...round.players].sort((a, b) => (a.side === b.side ? a.player.localeCompare(b.player) : a.side === 'attack' ? -1 : 1));

    for (const p of sortedPlayers) {
      const dt = deathAt.get(p.player);
      const isDead = dt !== undefined && t >= dt;
      const sampleT = isDead ? dt : t;
      const pos = getPositionAt(round, p.player, sampleT);
      const hp = getHealthAt(round, p.player, t);
      const post = getPostureAt(round, p.player, t);
      const watchingObj = !isDead ? activeWatchByPlayer.get(p.player) : '';
      const color = p.side === 'attack' ? '#ec9a29' : '#2fa0ea';
      const hpVal = isDead ? 0 : (hp.health ?? 100);
      const hpMax = hp.max_health || 100;
      const floorStr = pos ? getFloorLabel(pos.z, floorBands) : '—';

      rosterHtml.push(`
        <div class="roster-item ${isDead ? 'dead' : ''}">
          <div class="roster-top">
            <div style="display:flex;align-items:center;gap:6px;min-width:0">
              <span class="team-dot" style="background:${color}"></span>
              <strong style="overflow:hidden;text-overflow:ellipsis">${esc(getDisplayName(p.player))}</strong>
              <span style="color:var(--text-muted)">${esc(p.operator)}</span>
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
      const alpha = onFloor ? 1.0 : 0.16;
      const { sx, sy } = toScreen(pos.x, pos.y);

      ctx.save();
      ctx.globalAlpha = alpha;

      // Movement trail (last 4.5s)
      if (!isDead && state.replay.showTrails) {
        const arr = round.posByPlayer.get(p.player) || [];
        ctx.strokeStyle = p.side === 'attack' ? 'rgba(236, 154, 41, 0.35)' : 'rgba(47, 160, 234, 0.35)';
        ctx.lineWidth = 2;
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
        // Draw death X
        ctx.strokeStyle = p.side === 'attack' ? 'rgba(236, 154, 41, 0.55)' : 'rgba(47, 160, 234, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx - 5, sy - 5); ctx.lineTo(sx + 5, sy + 5);
        ctx.moveTo(sx + 5, sy - 5); ctx.lineTo(sx - 5, sy + 5);
        ctx.stroke();
      } else {
        // FOV Aim Cone (note: screen Y is inverted so angle = -yaw)
        if (state.replay.showCones && pos.yaw !== null) {
          const rad = (-pos.yaw * Math.PI) / 180;
          const halfFov = post.ads ? 0.22 : 0.45;
          const coneLen = post.ads ? 44 : 28;
          ctx.fillStyle = p.side === 'attack' ? 'rgba(236, 154, 41, 0.18)' : 'rgba(47, 160, 234, 0.18)';
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.arc(sx, sy, coneLen, rad - halfFov, rad + halfFov);
          ctx.closePath();
          ctx.fill();
        }

        // Player disc + HP ring
        ctx.fillStyle = color;
        ctx.strokeStyle = '#0c0f13';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // HP arc around player
        ctx.strokeStyle = hp.state === 'dbno' ? '#e6a817' : '#eef2f7';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, 10.2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, hpVal / hpMax));
        ctx.stroke();

        // Label
        ctx.fillStyle = '#eef2f7';
        ctx.font = '600 10.5px Inter, sans-serif';
        ctx.fillText(`${p.operator} (${p.player})`, sx + 13, sy + 3.5);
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

    // Highlight nearest event row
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
    renderReplayView(container, { rounds, state, getDisplayName });
  });
  container.querySelector('#rp-floor-sel').addEventListener('change', (e) => {
    state.replay.floor = e.target.value;
    drawFrame();
  });
  container.querySelector('#rp-trails').addEventListener('change', (e) => { state.replay.showTrails = e.target.checked; drawFrame(); });
  container.querySelector('#rp-cones').addEventListener('change', (e) => { state.replay.showCones = e.target.checked; drawFrame(); });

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
