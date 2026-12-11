// render-heatmap.js — Interactive Spatial Heatmap Canvas (Deaths, Kills, Movement, Shots, Breaches, Pings)
// Includes calibrated Siege map floor blueprints, automatic Z-floor filtering, custom overlay alignment, hover tooltips, and PNG export.

import {
  getMapBlueprintSpec,
  computeAutoFitCalibration,
  loadMapAlignmentOverride,
  getMapFloorBands,
  pickBlueprintFloor,
  getBlueprintImage,
  drawCalibratedBlueprint,
} from './map-blueprints.js?v=25';

const escapeText = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const blueprintCache = new Map(); // mapName -> { img, scale, ox, oy, rot, opacity }

function loadSavedBlueprintMeta(mapName) {
  try {
    const raw = localStorage.getItem(`siege-rec-bp-meta::${mapName}`);
    if (raw) return JSON.parse(raw);
  } catch {}
  return { scale: 1.0, ox: 0, oy: 0, rot: 0, opacity: 0.45 };
}

function saveBlueprintMeta(mapName, meta) {
  try {
    localStorage.setItem(`siege-rec-bp-meta::${mapName}`, JSON.stringify(meta));
  } catch {}
}

export function renderHeatmapView(container, { analytics, rounds, state, getDisplayName }) {
  const playableRounds = (rounds || []).filter((r) => !r.isStatsCcFill);
  if (!playableRounds.length) {
    container.innerHTML = `<div class="panel"><div class="empty-state" style="padding:44px 20px">Import your <code>MatchReplay</code> folder or match folders to generate spatial heatmaps.</div></div>`;
    return;
  }
  const { floorBands } = analytics;
  const mapsPresent = Array.from(new Set(playableRounds.map((r) => r.info.map))).filter(Boolean);
  const activeMap = state.heatmap.map && mapsPresent.includes(state.heatmap.map)
    ? state.heatmap.map
    : (mapsPresent[0] || 'UnknownMap');
  state.heatmap.map = activeMap;

  const mapRounds = playableRounds.filter((r) => r.info.map === activeMap);
  const mapSpec = getMapBlueprintSpec(activeMap);
  const mapFloors = getMapFloorBands(activeMap, floorBands);
  if (!mapFloors.some((f) => f.id === state.heatmap.floor)) {
    state.heatmap.floor = 'all';
  }
  const baseCal = mapSpec ? computeAutoFitCalibration(mapSpec, mapRounds) : null;
  const alignOv = mapSpec ? loadMapAlignmentOverride(activeMap) : null;
  const showBuiltInBp = state.heatmap.showBlueprint !== false;
  const builtInOpacity = Number.isFinite(state.heatmap.blueprintOpacity) ? state.heatmap.blueprintOpacity : 0.65;

  const bp = blueprintCache.get(activeMap) || { img: null, ...loadSavedBlueprintMeta(activeMap) };
  blueprintCache.set(activeMap, bp);

  container.innerHTML = `
    <div class="grid-sidebar-left">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Heatmap Controls</h2>
            <div class="panel-sub">Filter coordinates by layer &amp; floor</div>
          </div>
        </div>
        <div class="panel-body">
          ${mapsPresent.length > 1 ? `
            <div class="control-group">
              <div class="control-label"><span>Map</span></div>
              <select id="hm-map">
                ${mapsPresent.map((m) => `<option value="${escapeText(m)}" ${m === activeMap ? 'selected' : ''}>${escapeText(m)}</option>`).join('')}
              </select>
            </div>
          ` : ''}

          <div class="control-group">
            <div class="control-label"><span>Data Layer</span></div>
            <select id="hm-layer">
              <option value="deaths" ${state.heatmap.layer === 'deaths' ? 'selected' : ''}>Where Players Die (Deaths)</option>
              <option value="kills" ${state.heatmap.layer === 'kills' ? 'selected' : ''}>Kill Positions (Frags)</option>
              <option value="movement" ${state.heatmap.layer === 'movement' ? 'selected' : ''}>Movement Density (10 Hz)</option>
              <option value="shots" ${state.heatmap.layer === 'shots' ? 'selected' : ''}>Shot Origins &amp; Impacts</option>
              <option value="breaches" ${state.heatmap.layer === 'breaches' ? 'selected' : ''}>Breaches &amp; Destruction</option>
              <option value="pings" ${state.heatmap.layer === 'pings' ? 'selected' : ''}>Pings &amp; Utility Effects</option>
            </select>
          </div>

          <div class="control-group">
            <div class="control-label"><span>Floor Elevation (Z)</span></div>
            <select id="hm-floor">
              ${mapFloors.map((f) => `<option value="${f.id}" ${state.heatmap.floor === f.id ? 'selected' : ''}>${f.label}</option>`).join('')}
            </select>
          </div>

          <div class="control-group">
            <div class="control-label"><span>Heat Radius</span><span class="mono" id="hm-radius-val">${state.heatmap.radius}px</span></div>
            <input id="hm-radius" type="range" min="14" max="72" value="${state.heatmap.radius}" />
          </div>

          <div class="control-group">
            <div class="control-label"><span>Intensity</span><span class="mono" id="hm-intensity-val">${Math.round(state.heatmap.intensity * 100)}%</span></div>
            <input id="hm-intensity" type="range" min="20" max="150" value="${Math.round(state.heatmap.intensity * 100)}" />
          </div>

          <div class="control-group">
            <div class="control-label"><span>Overlays</span></div>
            ${mapSpec ? `<label class="checkbox-row"><input type="checkbox" id="hm-builtin-bp" ${showBuiltInBp ? 'checked' : ''} /> Show ${mapSpec.name} blueprint</label>` : ''}
            <label class="checkbox-row" id="hm-opening-row" style="${state.heatmap.layer === 'deaths' || state.heatmap.layer === 'kills' ? '' : 'display:none'}"><input type="checkbox" id="hm-only-opening" ${state.heatmap.onlyOpening ? 'checked' : ''} /> First Deaths / Opening Kills only</label>
            <label class="checkbox-row"><input type="checkbox" id="hm-markers" ${state.heatmap.showMarkers ? 'checked' : ''} /> Show exact event markers</label>
            <label class="checkbox-row"><input type="checkbox" id="hm-sightlines" ${state.heatmap.showSightlines ? 'checked' : ''} /> Show kill sightlines</label>
            <label class="checkbox-row"><input type="checkbox" id="hm-panels" ${state.heatmap.showPanels ? 'checked' : ''} /> Show wall panels (panels.csv)</label>
            <label class="checkbox-row"><input type="checkbox" id="hm-cams" ${state.heatmap.showCameras ? 'checked' : ''} /> Show map cameras (CAM1…)</label>
          </div>

          ${mapSpec ? `
            <div class="control-group">
              <div class="control-label"><span>Blueprint Opacity</span><span class="mono" id="hm-bp-op-val">${Math.round(builtInOpacity * 100)}%</span></div>
              <input id="hm-builtin-op" type="range" min="15" max="95" value="${Math.round(builtInOpacity * 100)}" />
            </div>
          ` : ''}

          <div class="control-group" style="padding-top:12px;border-top:1px solid var(--border-subtle)">
            <div class="control-label"><span>Custom Floor Plan Override</span></div>
            <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px">
              ${mapSpec ? `Built-in ${mapSpec.name} blueprint active. Upload a custom PNG only if you want to override it.` : 'Upload a PNG/JPG blueprint and align it to your wall panels &amp; cameras.'}
            </div>
            <input id="hm-bp-file" type="file" accept="image/*" style="display:none" />
            <div style="display:flex;gap:6px;margin-bottom:10px">
              <button class="btn btn-sm" id="hm-bp-btn" style="flex:1">${bp.img ? 'Change Custom PNG' : 'Upload Custom PNG'}</button>
              ${bp.img ? '<button class="btn btn-sm btn-ghost" id="hm-bp-clear">Clear</button>' : ''}
            </div>
            <div id="hm-bp-controls" style="${bp.img ? '' : 'display:none'}">
              <div class="control-label"><span>Scale</span><span class="mono" id="bp-s-val">${bp.scale.toFixed(2)}×</span></div>
              <input id="bp-scale" type="range" min="0.3" max="2.5" step="0.02" value="${bp.scale}" />
              <div class="control-label" style="margin-top:6px"><span>Offset X / Y</span><span class="mono" id="bp-xy-val">${bp.ox}, ${bp.oy}</span></div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                <input id="bp-ox" type="range" min="-250" max="250" value="${bp.ox}" />
                <input id="bp-oy" type="range" min="-250" max="250" value="${bp.oy}" />
              </div>
              <div class="control-label" style="margin-top:6px"><span>Rotation &amp; Opacity</span><span class="mono" id="bp-ro-val">${bp.rot}° · ${Math.round(bp.opacity * 100)}%</span></div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
                <input id="bp-rot" type="range" min="-180" max="180" value="${bp.rot}" />
                <input id="bp-op" type="range" min="10" max="90" value="${Math.round(bp.opacity * 100)}" />
              </div>
            </div>
          </div>

          <div style="margin-top:14px">
            <button class="btn btn-primary btn-sm" id="hm-export-png" style="width:100%">Export Heatmap PNG</button>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title" id="hm-title">Spatial Heatmap — ${escapeText(activeMap)}</h2>
            <div class="panel-sub" id="hm-subtitle">Hover markers to inspect exact coordinates &amp; engagement details</div>
          </div>
          <div class="mono" id="hm-count" style="font-size:12px;color:var(--text-secondary)"></div>
        </div>
        <div class="panel-body" style="padding:12px">
          <div class="canvas-stage">
            <canvas id="hm-canvas"></canvas>
            <div class="canvas-overlay-top">
              <div class="hud-chip mono" id="hm-coords-chip">X: —  Y: —</div>
              <div class="hud-chip" id="hm-legend-chip">
                <span style="display:inline-block;width:64px;height:8px;border-radius:4px;background:linear-gradient(90deg, rgba(47,160,234,0.3), #2ec27e, #ec9a29, #e25555)"></span>
                <span style="font-size:11px;color:var(--text-secondary)">Low → Hot</span>
              </div>
            </div>
            <div class="canvas-tooltip" id="hm-tooltip"></div>
          </div>
        </div>
      </div>
    </div>
  `;

  const canvas = container.querySelector('#hm-canvas');
  const tooltip = container.querySelector('#hm-tooltip');
  const coordsChip = container.querySelector('#hm-coords-chip');
  const countEl = container.querySelector('#hm-count');

  // Compute world bounding box across active map rounds
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const expand = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (const r of mapRounds) {
    const step = Math.max(1, Math.floor(r.positions.length / 400));
    for (let i = 0; i < r.positions.length; i += step) expand(r.positions[i].x, r.positions[i].y);
    for (const p of r.panels) expand(p.x, p.y);
  }
  if (!Number.isFinite(minX)) { minX = -20; maxX = 20; minY = -15; maxY = 15; }
  const padX = Math.max(3, (maxX - minX) * 0.1);
  const padY = Math.max(3, (maxY - minY) * 0.1);
  minX -= padX; maxX += padX; minY -= padY; maxY += padY;

  let renderedPoints = [];
  let worldTransform = null;

  function filterByFloor(z) {
    if (state.heatmap.floor === 'all') return true;
    const band = mapFloors.find((f) => f.id === state.heatmap.floor);
    if (!band) return true;
    return z >= band.min && z <= band.max;
  }

  function gatherPoints() {
    const layer = state.heatmap.layer;
    const sf = state.sideFilter;
    const pf = state.resolvedPlayerFilter ?? state.playerFilter;
    const matchP = (lb) => !pf || pf === 'all' ? true : (pf instanceof Set ? pf.has(lb) : lb === pf);
    const pts = [];

    if (layer === 'deaths') {
      for (const d of analytics.deathPoints) {
        if (d.map !== activeMap) continue;
        if (state.heatmap.onlyOpening && !d.isOpening) continue;
        if (sf !== 'all' && d.side !== sf) continue;
        if (!matchP(d.player)) continue;
        if (!filterByFloor(d.z)) continue;
        pts.push({
          x: d.x, y: d.y, z: d.z, weight: 1.0, color: d.isOpening ? '#ff6b6b' : '#e25555',
          link: d.killerPos,
          title: `${getDisplayName(d.player)} (${d.operator}) ${d.isOpening ? 'FIRST DEATH' : 'died'}`,
          meta: `Killed by ${getDisplayName(d.killer)} · ${d.weapon}${d.headshot ? ' (HS)' : ''} · R${d.roundNum}`,
        });
      }
    } else if (layer === 'kills') {
      for (const k of analytics.killPoints) {
        if (k.map !== activeMap) continue;
        if (state.heatmap.onlyOpening && !k.isOpening) continue;
        if (sf !== 'all' && k.side !== sf) continue;
        if (!matchP(k.player)) continue;
        if (!filterByFloor(k.z)) continue;
        pts.push({
          x: k.x, y: k.y, z: k.z, weight: 1.0, color: '#ec9a29',
          link: k.victimPos,
          title: `${getDisplayName(k.player)} (${k.operator}) ${k.isOpening ? 'FIRST KILL' : 'kill'}`,
          meta: `Eliminated ${getDisplayName(k.victim)} · ${k.weapon}${k.headshot ? ' (HS)' : ''} · R${k.roundNum}`,
        });
      }
    } else if (layer === 'movement') {
      for (const r of mapRounds) {
        const step = Math.max(1, Math.floor(r.positions.length / 2200));
        for (let i = 0; i < r.positions.length; i += step) {
          const p = r.positions[i];
          const pl = r.playerMap.get(p.player);
          if (sf !== 'all' && pl && pl.side !== sf) continue;
          if (!matchP(p.player)) continue;
          if (!filterByFloor(p.z)) continue;
          pts.push({ x: p.x, y: p.y, z: p.z, weight: 0.22, color: '#2fa0ea', noMarker: true });
        }
      }
    } else if (layer === 'shots') {
      for (const r of mapRounds) {
        for (const s of r.shots) {
          const pl = r.playerMap.get(s.player);
          if (sf !== 'all' && pl && pl.side !== sf) continue;
          if (!matchP(s.player)) continue;
          if (!filterByFloor(s.z)) continue;
          pts.push({
            x: s.x, y: s.y, z: s.z, weight: 0.45, color: '#f3c653',
            link: s.end_x !== null ? { x: s.end_x, y: s.end_y, z: s.end_z } : null,
            title: `Shot by ${getDisplayName(s.player)}`,
            meta: `t=${s.t.toFixed(1)}s · R${r.roundNum}`,
          });
        }
      }
    } else if (layer === 'breaches') {
      for (const r of mapRounds) {
        for (const h of r.hits) {
          if (!filterByFloor(h.z)) continue;
          pts.push({
            x: h.x, y: h.y, z: h.z, weight: h.through ? 1.2 : 0.6,
            color: h.through ? '#ec9a29' : '#9aa8ba',
            title: `${h.cause || h.source || 'Hit'}${h.through ? ' (Breach Through)' : ''}`,
            meta: `On ${h.on || 'map'} · ${h.holes} holes · width ${h.width.toFixed(2)}m · R${r.roundNum}`,
          });
        }
      }
    } else if (layer === 'pings') {
      for (const r of mapRounds) {
        for (const pg of r.pings) {
          const pl = r.playerMap.get(pg.player);
          if (sf !== 'all' && pl && pl.side !== sf) continue;
          if (!matchP(pg.player)) continue;
          if (!filterByFloor(pg.z)) continue;
          pts.push({
            x: pg.x, y: pg.y, z: pg.z, weight: 0.85,
            color: pg.kind === 'red' ? '#e25555' : pg.kind === 'smart' ? '#2fa0ea' : '#e6a817',
            title: `${pg.kind.toUpperCase()} Ping by ${getDisplayName(pg.player)}`,
            meta: `t=${pg.t.toFixed(1)}s · R${r.roundNum}`,
          });
        }
        for (const ef of r.effects) {
          const pl = ef.player ? r.playerMap.get(ef.player) : null;
          if (sf !== 'all' && pl && pl.side !== sf) continue;
          if (ef.player && !matchP(ef.player)) continue;
          if (!filterByFloor(ef.z)) continue;
          pts.push({
            x: ef.x, y: ef.y, z: ef.z, weight: 1.0,
            color: ef.kind === 'smoke' ? '#9aa8ba' : ef.kind === 'gas' ? '#e6a817' : '#e25555',
            title: `Effect: ${ef.kind || 'utility'}${ef.player ? ` (${getDisplayName(ef.player)})` : ''}`,
            meta: `t=${ef.t.toFixed(1)}s · R${r.roundNum}`,
          });
        }
      }
    }
    return pts;
  }

  function draw() {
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

    // Base surface
    ctx.fillStyle = '#0b0e12';
    ctx.fillRect(0, 0, W, H);

    // Compute isotropic world-to-screen mapping
    const worldW = maxX - minX;
    const worldH = maxY - minY;
    const scale = Math.min((W - 48) / worldW, (H - 48) / worldH);
    const offsetX = (W - worldW * scale) / 2 - minX * scale;
    const offsetY = (H - worldH * scale) / 2 + maxY * scale; // flip Y so +Y is North/Up
    const toScreen = (x, y) => ({ sx: x * scale + offsetX, sy: -y * scale + offsetY });
    const toWorld = (sx, sy) => ({ x: (sx - offsetX) / scale, y: -(sy - offsetY) / scale });
    worldTransform = { toScreen, toWorld, scale };

    // Subtle metric coordinate ticks (10m spacing, crisp border marks only, no noisy grid mesh)
    ctx.strokeStyle = 'rgba(216, 228, 242, 0.05)';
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

    // Gather filtered points first so All Floors mode can auto-select the densest floor blueprint
    const pts = gatherPoints();
    countEl.textContent = `${pts.length} data points`;

    // Floor plan blueprint: custom user PNG override OR built-in calibrated Ubisoft map blueprint
    if (bp.img) {
      ctx.save();
      ctx.globalAlpha = bp.opacity;
      ctx.translate(W / 2 + bp.ox, H / 2 + bp.oy);
      ctx.rotate((bp.rot * Math.PI) / 180);
      const fit = Math.min((W * 0.88) / bp.img.width, (H * 0.88) / bp.img.height) * bp.scale;
      ctx.drawImage(bp.img, (-bp.img.width * fit) / 2, (-bp.img.height * fit) / 2, bp.img.width * fit, bp.img.height * fit);
      ctx.restore();
    } else if (mapSpec && baseCal && state.heatmap.showBlueprint !== false) {
      const sampleZs = pts.length > 0 ? pts.slice(0, 300).map((p) => p.z).filter(Number.isFinite) : [];
      const fl = pickBlueprintFloor(mapSpec, mapFloors, state.heatmap.floor, sampleZs);
      if (fl) {
        const img = getBlueprintImage(mapSpec.slug, fl.file, () => requestAnimationFrame(draw));
        if (img) {
          drawCalibratedBlueprint(ctx, img, {
            cal: baseCal,
            override: alignOv,
            scale,
            offsetX,
            offsetY,
            opacity: Number.isFinite(state.heatmap.blueprintOpacity) ? state.heatmap.blueprintOpacity : 0.65,
          });
        }
      }
    }

    // Wall panels (panels.csv)
    if (state.heatmap.showPanels) {
      ctx.strokeStyle = 'rgba(180, 198, 218, 0.28)';
      ctx.lineWidth = 2;
      const seenPanels = new Set();
      for (const r of mapRounds) {
        for (const p of r.panels) {
          if (!filterByFloor(p.z)) continue;
          const k = `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          if (seenPanels.has(k)) continue;
          seenPanels.add(k);
          const c = toScreen(p.x, p.y);
          // Wall tangent is perpendicular to normal
          const tx = -p.normal_y;
          const ty = p.normal_x;
          const half = 1.45 * scale;
          ctx.beginPath();
          ctx.moveTo(c.sx - tx * half, c.sy + ty * half);
          ctx.lineTo(c.sx + tx * half, c.sy - ty * half);
          ctx.stroke();
        }
      }
    }

    // Render smooth offscreen Gaussian KDE thermal heatmap

    if (pts.length > 0) {
      const heatCanvas = document.createElement('canvas');
      heatCanvas.width = W;
      heatCanvas.height = H;
      const hctx = heatCanvas.getContext('2d');
      const rad = state.heatmap.radius;
      const inten = state.heatmap.intensity;

      for (const pt of pts) {
        const { sx, sy } = toScreen(pt.x, pt.y);
        const alpha = Math.min(0.85, 0.18 * pt.weight * inten);
        const grad = hctx.createRadialGradient(sx, sy, 0, sx, sy, rad);
        grad.addColorStop(0, `rgba(255,255,255,${alpha})`);
        grad.addColorStop(0.5, `rgba(255,255,255,${alpha * 0.45})`);
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        hctx.fillStyle = grad;
        hctx.beginPath();
        hctx.arc(sx, sy, rad, 0, Math.PI * 2);
        hctx.fill();
      }

      // Colorize alpha channel using tactical thermal ramp (cyan -> emerald -> amber -> crimson)
      const imgData = hctx.getImageData(0, 0, W, H);
      const data = imgData.data;
      for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3] / 255;
        if (a < 0.02) {
          data[i + 3] = 0;
          continue;
        }
        let r, g, b;
        if (a < 0.35) {
          const t = a / 0.35;
          r = 47 * (1 - t) + 46 * t;
          g = 160 * (1 - t) + 194 * t;
          b = 234 * (1 - t) + 126 * t;
        } else if (a < 0.7) {
          const t = (a - 0.35) / 0.35;
          r = 46 * (1 - t) + 236 * t;
          g = 194 * (1 - t) + 154 * t;
          b = 126 * (1 - t) + 41 * t;
        } else {
          const t = (a - 0.7) / 0.3;
          r = 236 * (1 - t) + 226 * t;
          g = 154 * (1 - t) + 65 * t;
          b = 41 * (1 - t) + 65 * t;
        }
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = Math.min(220, Math.round(a * 230));
      }
      hctx.putImageData(imgData, 0, 0);
      ctx.drawImage(heatCanvas, 0, 0);
    }

    // Sightlines
    if (state.heatmap.showSightlines) {
      ctx.lineWidth = 1.25;
      for (const pt of pts) {
        if (!pt.link) continue;
        const a = toScreen(pt.x, pt.y);
        const b = toScreen(pt.link.x, pt.link.y);
        ctx.strokeStyle = state.heatmap.layer === 'deaths' ? 'rgba(226, 85, 85, 0.35)' : 'rgba(236, 154, 41, 0.35)';
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }
    }

    // Exact markers
    renderedPoints = [];
    if (state.heatmap.showMarkers) {
      for (const pt of pts) {
        if (pt.noMarker) continue;
        const { sx, sy } = toScreen(pt.x, pt.y);
        renderedPoints.push({ ...pt, sx, sy });
        ctx.fillStyle = pt.color || '#eef2f7';
        ctx.strokeStyle = '#0c0f13';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Map cameras overlay
    if (state.heatmap.showCameras) {
      for (const cam of analytics.cameras) {
        if (cam.map !== activeMap) continue;
        if (!filterByFloor(cam.z - 2.0)) continue;
        const { sx, sy } = toScreen(cam.x, cam.y);
        ctx.fillStyle = 'rgba(47, 160, 234, 0.22)';
        ctx.strokeStyle = '#2fa0ea';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#eef2f7';
        ctx.font = '600 10px JetBrains Mono, monospace';
        ctx.fillText(cam.object, sx + 9, sy + 3);
      }
    }

    // Scale bar (10m reference)
    const barPx = 10 * scale;
    ctx.strokeStyle = 'rgba(238, 242, 247, 0.65)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(16, H - 18);
    ctx.lineTo(16 + barPx, H - 18);
    ctx.moveTo(16, H - 22);
    ctx.lineTo(16, H - 14);
    ctx.moveTo(16 + barPx, H - 22);
    ctx.lineTo(16 + barPx, H - 14);
    ctx.stroke();
    ctx.fillStyle = 'rgba(238, 242, 247, 0.75)';
    ctx.font = '11px JetBrains Mono, monospace';
    ctx.fillText('10 m', 16 + barPx + 7, H - 14);
  }

  // Wire controls
  const bind = (id, fn) => {
    const el = container.querySelector(id);
    if (el) el.addEventListener('input', fn);
  };
  const mapSel = container.querySelector('#hm-map');
  if (mapSel) mapSel.addEventListener('change', (e) => {
    state.heatmap.map = e.target.value;
    renderHeatmapView(container, { analytics, rounds, state, getDisplayName });
  });
  bind('#hm-layer', (e) => {
    state.heatmap.layer = e.target.value;
    const row = container.querySelector('#hm-opening-row');
    if (row) row.style.display = (state.heatmap.layer === 'deaths' || state.heatmap.layer === 'kills') ? '' : 'none';
    draw();
  });
  container.querySelector('#hm-only-opening')?.addEventListener('change', (e) => {
    state.heatmap.onlyOpening = e.target.checked;
    draw();
  });
  bind('#hm-floor', (e) => { state.heatmap.floor = e.target.value; draw(); });
  bind('#hm-radius', (e) => {
    state.heatmap.radius = Number(e.target.value);
    container.querySelector('#hm-radius-val').textContent = `${state.heatmap.radius}px`;
    draw();
  });
  bind('#hm-intensity', (e) => {
    state.heatmap.intensity = Number(e.target.value) / 100;
    container.querySelector('#hm-intensity-val').textContent = `${e.target.value}%`;
    draw();
  });
  container.querySelector('#hm-builtin-bp')?.addEventListener('change', (e) => { state.heatmap.showBlueprint = e.target.checked; draw(); });
  bind('#hm-builtin-op', (e) => {
    state.heatmap.blueprintOpacity = Number(e.target.value) / 100;
    const vEl = container.querySelector('#hm-bp-op-val');
    if (vEl) vEl.textContent = `${e.target.value}%`;
    draw();
  });
  container.querySelector('#hm-markers').addEventListener('change', (e) => { state.heatmap.showMarkers = e.target.checked; draw(); });
  container.querySelector('#hm-sightlines').addEventListener('change', (e) => { state.heatmap.showSightlines = e.target.checked; draw(); });
  container.querySelector('#hm-panels').addEventListener('change', (e) => { state.heatmap.showPanels = e.target.checked; draw(); });
  container.querySelector('#hm-cams').addEventListener('change', (e) => { state.heatmap.showCameras = e.target.checked; draw(); });

  // Blueprint uploader & alignment
  const bpInput = container.querySelector('#hm-bp-file');
  container.querySelector('#hm-bp-btn').addEventListener('click', () => bpInput.click());
  bpInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      bp.img = img;
      renderHeatmapView(container, { analytics, rounds, state, getDisplayName });
    };
    img.src = URL.createObjectURL(file);
  });
  const bpClear = container.querySelector('#hm-bp-clear');
  if (bpClear) bpClear.addEventListener('click', () => {
    bp.img = null;
    renderHeatmapView(container, { analytics, rounds, state, getDisplayName });
  });

  const updateBp = () => {
    saveBlueprintMeta(activeMap, { scale: bp.scale, ox: bp.ox, oy: bp.oy, rot: bp.rot, opacity: bp.opacity });
    container.querySelector('#bp-s-val').textContent = `${bp.scale.toFixed(2)}×`;
    container.querySelector('#bp-xy-val').textContent = `${bp.ox}, ${bp.oy}`;
    container.querySelector('#bp-ro-val').textContent = `${bp.rot}° · ${Math.round(bp.opacity * 100)}%`;
    draw();
  };
  bind('#bp-scale', (e) => { bp.scale = Number(e.target.value); updateBp(); });
  bind('#bp-ox', (e) => { bp.ox = Number(e.target.value); updateBp(); });
  bind('#bp-oy', (e) => { bp.oy = Number(e.target.value); updateBp(); });
  bind('#bp-rot', (e) => { bp.rot = Number(e.target.value); updateBp(); });
  bind('#bp-op', (e) => { bp.opacity = Number(e.target.value) / 100; updateBp(); });

  // Hover inspection tooltip
  canvas.addEventListener('mousemove', (e) => {
    if (!worldTransform) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const w = worldTransform.toWorld(mx, my);
    coordsChip.textContent = `X: ${w.x.toFixed(1)}m  Y: ${w.y.toFixed(1)}m`;

    let nearest = null;
    let bestDist = 14;
    for (const pt of renderedPoints) {
      const d = Math.hypot(pt.sx - mx, pt.sy - my);
      if (d < bestDist) {
        bestDist = d;
        nearest = pt;
      }
    }
    if (nearest && nearest.title) {
      tooltip.style.display = 'block';
      tooltip.style.left = `${Math.min(rect.width - 250, mx + 14)}px`;
      tooltip.style.top = `${Math.max(10, my - 10)}px`;
      tooltip.innerHTML = `<strong>${escapeText(nearest.title)}</strong><div style="color:var(--text-secondary);margin-top:2px">${escapeText(nearest.meta)}</div><div class="mono" style="color:var(--text-muted);margin-top:3px">(${nearest.x.toFixed(1)}, ${nearest.y.toFixed(1)}, ${nearest.z.toFixed(1)})</div>`;
    } else {
      tooltip.style.display = 'none';
    }
  });
  canvas.addEventListener('mouseleave', () => { tooltip.style.display = 'none'; });

  // Export PNG snapshot
  container.querySelector('#hm-export-png').addEventListener('click', () => {
    const a = document.createElement('a');
    a.download = `r6-heatmap-${activeMap}-${state.heatmap.layer}.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
  });

  requestAnimationFrame(draw);
}
