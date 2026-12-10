// render-intel.js — Camera & Drone Watch Analytics ("Which cameras the enemy checks") + Gadgets, Destruction, Reinforcements & Pings

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function renderIntelView(container, { analytics, rounds, getDisplayName }) {
  if (!rounds.length) {
    container.innerHTML = `<div class="panel"><div class="empty-state" style="padding:44px 20px">Import your <code>MatchReplay</code> folder to inspect camera watch analytics, gadgets, breaches, and pings.</div></div>`;
    return;
  }
  const { cameras, droneWatchStats, gadgets, destruction, effects, pings, reinforcements } = analytics;
  const maxCamSec = Math.max(1, ...cameras.map((c) => c.watchSecTotal));
  const maxHits = Math.max(1, ...destruction.map((d) => d.hits));
  const totalPings = pings.yellow + pings.red + pings.smart;

  const mapsPresent = Array.from(new Set(cameras.map((c) => c.map)));
  const activeMap = mapsPresent[0] || '';
  const mapCams = cameras.filter((c) => !activeMap || c.map === activeMap);

  container.innerHTML = `
    <div class="kpi-grid" style="grid-template-columns:repeat(5,minmax(0,1fr))">
      <div class="kpi-card">
        <div class="kpi-label">Map Cameras Tracked</div>
        <div class="kpi-value">${cameras.length}</div>
        <div class="kpi-sub">Consistent CAM labels per map</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Cam Watch Time</div>
        <div class="kpi-value">${cameras.reduce((s, c) => s + c.watchSecTotal, 0).toFixed(0)}s</div>
        <div class="kpi-sub">${cameras.reduce((s, c) => s + c.checksTotal, 0)} camera checks</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Drone Watch Time</div>
        <div class="kpi-value">${droneWatchStats.totalSec.toFixed(0)}s</div>
        <div class="kpi-sub">${droneWatchStats.checks} drone checks</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Reinforcements</div>
        <div class="kpi-value">${reinforcements.placed}</div>
        <div class="kpi-sub">Avg setup: ${reinforcements.avgTimeSec ? `${reinforcements.avgTimeSec.toFixed(2)}s` : '—'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Pings</div>
        <div class="kpi-value">${totalPings}</div>
        <div class="kpi-sub"><span style="color:var(--warn)">${pings.yellow}Y</span> · <span style="color:var(--def)">${pings.smart}S</span> · <span style="color:var(--bad)">${pings.red}R</span></div>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Most-Checked Map Cameras (watching.csv)</h2>
            <div class="panel-sub">Ranked by total seconds watched · Shows camera destruction rate &amp; top watchers</div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Camera</th>
                <th>Floor</th>
                <th class="num">Watch Time</th>
                <th class="num">Checks</th>
                <th class="num">Destroyed %</th>
                <th>Top Watchers</th>
              </tr>
            </thead>
            <tbody>
              ${cameras.map((c) => `
                <tr>
                  <td>
                    <strong>${esc(c.object)}</strong>
                    <div class="mono" style="font-size:11px;color:var(--text-muted)">(${c.x.toFixed(1)}, ${c.y.toFixed(1)})</div>
                  </td>
                  <td><span class="tag tag-neutral">${esc(c.floor)}</span></td>
                  <td class="num">
                    <strong style="color:var(--def)">${c.watchSecTotal.toFixed(1)}s</strong>
                    <div class="bar-track" style="height:5px;margin-top:4px;width:84px;margin-left:auto">
                      <div class="bar-fill" style="width:${((c.watchSecTotal / maxCamSec) * 100).toFixed(1)}%;background:var(--def)"></div>
                    </div>
                  </td>
                  <td class="num">${c.checksTotal}</td>
                  <td class="num" style="color:${c.destroyedPct >= 60 ? 'var(--bad)' : 'var(--good)'}">${c.destroyedPct.toFixed(0)}%</td>
                  <td style="font-size:12px;color:var(--text-secondary);white-space:normal;min-width:120px">
                    ${c.topWatchers.slice(0, 2).map(([pl, sec]) => `${esc(getDisplayName(pl))} (${sec.toFixed(0)}s)`).join(', ') || '—'}
                  </td>
                </tr>
              `).join('') || '<tr><td colspan="6" class="empty-state">No map camera watch telemetry in active rounds.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Spatial Camera Check Map${activeMap ? ` — ${esc(activeMap)}` : ''}</h2>
            <div class="panel-sub">Circle size = Total watch seconds · Red ring = Destroyed &ge;60% of rounds</div>
          </div>
        </div>
        <div class="panel-body" style="padding:12px">
          <div class="canvas-stage">
            <canvas id="intel-cam-canvas" style="height:360px"></canvas>
          </div>
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Breaches &amp; Destruction Causes (hits.csv)</h2>
            <div class="panel-sub">Deduced breach &amp; damage sources across walls, floors, barricades &amp; reinforcements</div>
          </div>
        </div>
        <div class="panel-body">
          ${destruction.length ? `
            <div class="bar-list">
              ${destruction.slice(0, 10).map((d) => `
                <div class="bar-row" style="grid-template-columns:145px minmax(0,1fr) 115px">
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(d.cause)}"><strong>${esc(d.cause.replace(/_/g, ' '))}</strong></span>
                  <div class="bar-track">
                    <div class="bar-fill" style="width:${((d.hits / maxHits) * 100).toFixed(1)}%;background:var(--atk)"></div>
                  </div>
                  <span class="mono" style="text-align:right;font-size:12px;white-space:nowrap">${d.hits} hits (${d.through} thru)</span>
                </div>
              `).join('')}
            </div>
          ` : '<div class="empty-state">No breach/destruction hits recorded.</div>'}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Gadgets &amp; Utility Effects (objects.csv / effects.csv)</h2>
            <div class="panel-sub">Deployed gadgets, destruction rate, and active cloud/explosive effects</div>
          </div>
        </div>
        <div class="panel-body">
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px">
            ${effects.map((e) => `
              <span class="tag ${e.kind === 'frag' || e.kind === 'fire' ? 'tag-bad' : e.kind === 'gas' || e.kind === 'stun' ? 'tag-warn' : 'tag-neutral'}" style="padding:4px 9px">
                ${esc(e.kind)}: ${e.count}
              </span>
            `).join('') || '<span style="font-size:12px;color:var(--text-muted)">No effects recorded.</span>'}
          </div>
          <div class="table-wrap" style="max-height:240px;overflow-y:auto">
            <table>
              <thead>
                <tr>
                  <th>Gadget / Object</th>
                  <th>Kind</th>
                  <th class="num">Seen</th>
                  <th class="num">Destroyed</th>
                </tr>
              </thead>
              <tbody>
                ${gadgets.slice(0, 14).map((g) => `
                  <tr>
                    <td><strong>${esc(g.name)}</strong></td>
                    <td><span class="tag tag-neutral">${esc(g.kind)}</span></td>
                    <td class="num">${g.count}</td>
                    <td class="num">${g.destroyed}</td>
                  </tr>
                `).join('') || '<tr><td colspan="4" class="empty-state">No gadgets recorded.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;

  // Draw spatial camera check canvas
  const canvas = container.querySelector('#intel-cam-canvas');
  if (canvas && mapCams.length) {
    requestAnimationFrame(() => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = Math.max(300, Math.round(rect.width));
      const H = Math.max(320, Math.round(rect.height));
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0b0e12';
      ctx.fillRect(0, 0, W, H);

      const mapRounds = rounds.filter((r) => !activeMap || r.info.map === activeMap);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const c of mapCams) {
        if (c.x < minX) minX = c.x; if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y; if (c.y > maxY) maxY = c.y;
      }
      for (const r of mapRounds) {
        for (const p of r.panels) {
          if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
        }
      }
      if (!Number.isFinite(minX)) { minX = -20; maxX = 20; minY = -15; maxY = 15; }
      const pad = 4;
      minX -= pad; maxX += pad; minY -= pad; maxY += pad;
      const scale = Math.min((W - 44) / (maxX - minX), (H - 44) / (maxY - minY));
      const ox = (W - (maxX - minX) * scale) / 2 - minX * scale;
      const oy = (H - (maxY - minY) * scale) / 2 + maxY * scale;
      const toScreen = (x, y) => ({ sx: x * scale + ox, sy: -y * scale + oy });

      // Panels outline
      ctx.strokeStyle = 'rgba(180, 198, 218, 0.22)';
      ctx.lineWidth = 1.6;
      const seen = new Set();
      for (const r of mapRounds) {
        for (const p of r.panels) {
          const k = `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          if (seen.has(k)) continue;
          seen.add(k);
          const sc = toScreen(p.x, p.y);
          const tx = -p.normal_y, ty = p.normal_x, half = 1.4 * scale;
          ctx.beginPath();
          ctx.moveTo(sc.sx - tx * half, sc.sy + ty * half);
          ctx.lineTo(sc.sx + tx * half, sc.sy - ty * half);
          ctx.stroke();
        }
      }

      // Camera bubbles sized by watch time
      for (const c of mapCams) {
        const { sx, sy } = toScreen(c.x, c.y);
        const rad = 7 + (c.watchSecTotal / maxCamSec) * 13;
        ctx.fillStyle = 'rgba(47, 160, 234, 0.25)';
        ctx.strokeStyle = c.destroyedPct >= 60 ? '#e25555' : '#2fa0ea';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#eef2f7';
        ctx.font = '600 10px JetBrains Mono, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(c.object, sx, sy - rad - 4);
        ctx.fillStyle = '#9aa8ba';
        ctx.font = '9.5px JetBrains Mono, monospace';
        ctx.fillText(`${c.watchSecTotal.toFixed(0)}s`, sx, sy + 3.5);
      }
    });
  }
}
