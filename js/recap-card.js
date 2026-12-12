// recap-card.js — Discord-Ready Match & Profile/Season Recap Card PNG Generator (#7)
// Renders crisp 1200x630 tactical Siege cards directly on HTML5 Canvas with Rank 3.0 emblems,
// Operator SVGs, round pips, and 1-click Copy Image / Download PNG.

import { rankLabelToIconUrl } from './storage.js?v=25';
import { operatorIconUrl } from './operators.js?v=25';

function loadImageSafe(url) {
  return new Promise((resolve) => {
    if (!url || typeof Image === 'undefined') { resolve(null); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawBaseCardShell(ctx, W, H, accentColor) {
  // Deep slate tactical base
  ctx.fillStyle = '#0b0e13';
  ctx.fillRect(0, 0, W, H);

  // Subtle ambient glow
  const g1 = ctx.createRadialGradient(W * 0.82, H * 0.14, 20, W * 0.82, H * 0.14, 480);
  g1.addColorStop(0, accentColor === 'win' ? 'rgba(46, 194, 126, 0.18)' : accentColor === 'loss' ? 'rgba(226, 85, 85, 0.18)' : 'rgba(47, 160, 234, 0.18)');
  g1.addColorStop(1, 'rgba(11, 14, 19, 0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, W, H);

  const g2 = ctx.createRadialGradient(W * 0.15, H * 0.9, 10, W * 0.15, H * 0.9, 420);
  g2.addColorStop(0, 'rgba(236, 154, 41, 0.12)');
  g2.addColorStop(1, 'rgba(11, 14, 19, 0)');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, W, H);

  // Outer tactical frame
  drawRoundedRect(ctx, 20, 20, W - 40, H - 40, 18);
  ctx.fillStyle = 'rgba(18, 23, 31, 0.9)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(216, 228, 242, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Left vertical accent bar
  const barCol = accentColor === 'win' ? '#2ec27e' : accentColor === 'loss' ? '#e25555' : '#ec9a29';
  drawRoundedRect(ctx, 20, 20, 7, H - 40, [18, 0, 0, 18]);
  ctx.fillStyle = barCol;
  ctx.fill();

  // Top brand header
  ctx.fillStyle = '#ec9a29';
  ctx.font = '700 15px "Space Grotesk", Inter, sans-serif';
  ctx.fillText('SIEGE REC LAB', 56, 64);

  ctx.fillStyle = '#6c7b8f';
  ctx.font = '500 13px "JetBrains Mono", monospace';
  ctx.fillText('flarycze.github.io/siege-rec-lab', W - 310, 64);

  // Header divider
  ctx.strokeStyle = 'rgba(216, 228, 242, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(56, 84);
  ctx.lineTo(W - 56, 84);
  ctx.stroke();
}

function drawStatTile(ctx, x, y, w, h, label, value, sub, valueColor = '#eef2f7') {
  drawRoundedRect(ctx, x, y, w, h, 12);
  ctx.fillStyle = '#151c27';
  ctx.fill();
  ctx.strokeStyle = 'rgba(216, 228, 242, 0.09)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#6c7b8f';
  ctx.font = '600 12px "JetBrains Mono", monospace';
  ctx.fillText(label.toUpperCase(), x + 18, y + 28);

  ctx.fillStyle = valueColor;
  ctx.font = '700 34px "JetBrains Mono", monospace';
  ctx.fillText(String(value), x + 18, y + 72);

  if (sub) {
    ctx.fillStyle = '#9ba9bc';
    ctx.font = '500 13px Inter, sans-serif';
    ctx.fillText(String(sub), x + 18, y + 98);
  }
}

/**
 * Render a 1200x630 Discord-ready Match Recap PNG onto a canvas and return it.
 * @param {object} data
 *   { map, result ('W'|'L'|'D'), scoreText, queueLabel, season, dateLabel,
 *     playerName, kills, deaths, assists, kd, hsPct, kostPct, fkFd,
 *     rpDelta, rpAfter, rankLabel, rankColor, operators: string[],
 *     roundPips: [{ side: 'attack'|'defense', won: boolean }] }
 */
export async function renderMatchRecapCanvas(data) {
  const W = 1200;
  const H = 630;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const isWin = data.result === 'W';
  const isLoss = data.result === 'L';
  drawBaseCardShell(ctx, W, H, isWin ? 'win' : isLoss ? 'loss' : 'neutral');

  // Preload Rank emblem & up to 4 operator SVGs in parallel
  const ops = (data.operators || []).filter(Boolean).slice(0, 4);
  const [rankImg, ...opImgs] = await Promise.all([
    data.rankLabel ? loadImageSafe(rankLabelToIconUrl(data.rankLabel)) : Promise.resolve(null),
    ...ops.map((op) => loadImageSafe(operatorIconUrl(op))),
  ]);

  // Result pill + Queue + Season tags
  const resText = isWin ? 'VICTORY' : isLoss ? 'DEFEAT' : 'MATCH';
  const resBg = isWin ? 'rgba(46, 194, 126, 0.16)' : isLoss ? 'rgba(226, 85, 85, 0.16)' : 'rgba(155, 169, 188, 0.16)';
  const resFg = isWin ? '#2ec27e' : isLoss ? '#e25555' : '#eef2f7';

  let tagX = 56;
  const drawPill = (txt, bg, fg, border = null) => {
    ctx.font = '700 13px "JetBrains Mono", monospace';
    const tw = ctx.measureText(txt).width;
    const pw = tw + 22;
    drawRoundedRect(ctx, tagX, 108, pw, 28, 6);
    ctx.fillStyle = bg;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = fg;
    ctx.fillText(txt, tagX + 11, 127);
    tagX += pw + 10;
  };

  drawPill(resText, resBg, resFg);
  if (data.queueLabel) {
    const isSolo = /solo/i.test(data.queueLabel);
    drawPill(data.queueLabel.toUpperCase(), isSolo ? 'rgba(47, 160, 234, 0.16)' : 'rgba(236, 154, 41, 0.16)', isSolo ? '#2fa0ea' : '#ec9a29');
  }
  if (data.season) {
    drawPill(data.season, '#1a2230', '#9ba9bc', 'rgba(216,228,242,0.12)');
  }
  if (data.award === 'MVP' || data.award === 'SVP') {
    const isMvp = data.award === 'MVP';
    drawPill(
      data.award,
      isMvp ? 'rgba(250, 204, 21, 0.22)' : 'rgba(148, 163, 184, 0.20)',
      isMvp ? '#fde047' : '#cbd5e1',
      isMvp ? 'rgba(250, 204, 21, 0.55)' : 'rgba(148, 163, 184, 0.45)',
    );
  }
  if (data.rating !== null && data.rating !== undefined && Number.isFinite(Number(data.rating))) {
    const rVal = Number(data.rating);
    const rFg = rVal >= 1.25 ? '#2ec27e' : rVal >= 1.08 ? '#4ade80' : rVal < 0.78 ? '#e25555' : rVal < 0.92 ? '#ec9a29' : '#eef2f7';
    const rBg = rVal >= 1.08 ? 'rgba(46, 194, 126, 0.16)' : rVal < 0.78 ? 'rgba(226, 85, 85, 0.16)' : 'rgba(236, 154, 41, 0.14)';
    drawPill(`RATING ${rVal.toFixed(2)}`, rBg, rFg);
  }

  // Big Map Name + Score
  ctx.fillStyle = '#eef2f7';
  ctx.font = '700 54px "Space Grotesk", Inter, sans-serif';
  ctx.fillText(String(data.map || 'Unknown Map'), 56, 202);

  // Score badge on top right
  const scoreStr = String(data.scoreText || '—');
  ctx.font = '700 52px "JetBrains Mono", monospace';
  const scW = ctx.measureText(scoreStr).width;
  ctx.fillStyle = resFg;
  ctx.fillText(scoreStr, W - 56 - scW, 198);

  // Player + Date subtitle
  ctx.fillStyle = '#9ba9bc';
  ctx.font = '600 18px Inter, sans-serif';
  const subTxt = `${data.playerName || 'Player'}${data.dateLabel ? `  ·  ${data.dateLabel}` : ''}`;
  ctx.fillText(subTxt, 56, 236);

  // Round pip strip
  const pips = Array.isArray(data.roundPips) ? data.roundPips : [];
  if (pips.length) {
    let px = 56;
    for (const pip of pips.slice(0, 12)) {
      drawRoundedRect(ctx, px, 256, 30, 8, 3);
      ctx.fillStyle = pip.side === 'attack'
        ? (pip.won ? '#ec9a29' : 'rgba(236, 154, 41, 0.28)')
        : (pip.won ? '#2fa0ea' : 'rgba(47, 160, 234, 0.28)');
      ctx.fill();
      px += 36;
    }
  }

  // 4 Big KPI Stat Tiles
  const tileY = 294;
  const tileH = 118;
  const gap = 16;
  const tileW = (W - 112 - gap * 3) / 4;
  const kdVal = Number(data.kd || 0);
  const kdCol = kdVal >= 1.15 ? '#2ec27e' : kdVal < 0.85 ? '#e25555' : '#eef2f7';
  const hsTxt = data.hsPct !== null && data.hsPct !== undefined ? `${Number(data.hsPct).toFixed(0)}%` : '—';
  const kostTxt = data.kostPct !== null && data.kostPct !== undefined ? `${Number(data.kostPct).toFixed(0)}%` : '—';
  const hasRating = data.rating !== null && data.rating !== undefined && Number.isFinite(Number(data.rating));
  const rVal = hasRating ? Number(data.rating) : null;
  const rCol = rVal !== null ? (rVal >= 1.25 ? '#2ec27e' : rVal >= 1.08 ? '#4ade80' : rVal < 0.78 ? '#e25555' : rVal < 0.92 ? '#ec9a29' : '#eef2f7') : '#2fa0ea';

  drawStatTile(ctx, 56, tileY, tileW, tileH, 'K – D', `${data.kills ?? 0}–${data.deaths ?? 0}`, data.assists ? `${data.assists} Assists · ${kdVal.toFixed(2)} KD` : `${kdVal.toFixed(2)} K/D Ratio`, kdCol);
  drawStatTile(ctx, 56 + (tileW + gap), tileY, tileW, tileH, 'Headshot %', hsTxt, data.fkFd ? `Entry ${data.fkFd}` : 'Precision rate', '#ec9a29');
  if (hasRating) {
    drawStatTile(ctx, 56 + (tileW + gap) * 2, tileY, tileW, tileH, 'Siege Rating', rVal.toFixed(2), kostTxt !== '—' ? `${kostTxt} KOST · Rating 2.0` : 'SiegeGG-style Rating 2.0', rCol);
  } else {
    drawStatTile(ctx, 56 + (tileW + gap) * 2, tileY, tileW, tileH, 'KOST %', kostTxt, 'Round impact', kostTxt !== '—' && Number(data.kostPct) >= 70 ? '#2ec27e' : '#2fa0ea');
  }

  const rpDeltaNum = typeof data.rpDelta === 'number' ? data.rpDelta : null;
  const rpStr = rpDeltaNum !== null ? `${rpDeltaNum > 0 ? '+' : ''}${rpDeltaNum} RP` : (data.rpAfter ? `${data.rpAfter} RP` : '—');
  const rpCol = rpDeltaNum !== null ? (rpDeltaNum > 0 ? '#2ec27e' : rpDeltaNum < 0 ? '#e25555' : '#eef2f7') : '#2fa0ea';
  drawStatTile(ctx, 56 + (tileW + gap) * 3, tileY, tileW, tileH, 'Verified RP', rpStr, data.rankLabel || 'Ranked 2.0', rpCol);

  // Bottom row: Operators on left + Rank Emblem on right
  const botY = 448;
  if (ops.length) {
    ctx.fillStyle = '#6c7b8f';
    ctx.font = '600 12px "JetBrains Mono", monospace';
    ctx.fillText('TOP OPERATORS', 56, botY + 14);

    let ox = 56;
    ops.forEach((op, idx) => {
      const img = opImgs[idx];
      ctx.font = '600 15px Inter, sans-serif';
      const tw = ctx.measureText(op).width;
      const chipW = (img ? 38 : 14) + tw + 20;
      drawRoundedRect(ctx, ox, botY + 28, chipW, 44, 9);
      ctx.fillStyle = '#151c27';
      ctx.fill();
      ctx.strokeStyle = 'rgba(216, 228, 242, 0.1)';
      ctx.stroke();
      if (img) ctx.drawImage(img, ox + 10, botY + 35, 30, 30);
      ctx.fillStyle = '#eef2f7';
      ctx.fillText(op, ox + (img ? 46 : 14), botY + 55);
      ox += chipW + 10;
    });
  }

  // Rank Emblem card on bottom right
  if (data.rankLabel) {
    const rw = 310;
    const rx = W - 56 - rw;
    drawRoundedRect(ctx, rx, botY + 12, rw, 78, 12);
    ctx.fillStyle = '#151c27';
    ctx.fill();
    ctx.strokeStyle = data.rankColor || 'rgba(216, 228, 242, 0.18)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    if (rankImg) ctx.drawImage(rankImg, rx + 14, botY + 21, 58, 58);
    ctx.fillStyle = data.rankColor || '#eef2f7';
    ctx.font = '700 22px "Space Grotesk", Inter, sans-serif';
    ctx.fillText(String(data.rankLabel), rx + (rankImg ? 84 : 18), botY + 49);
    ctx.fillStyle = '#9ba9bc';
    ctx.font = '600 14px "JetBrains Mono", monospace';
    ctx.fillText(data.rpAfter ? `${data.rpAfter} RP · stats.cc` : 'Verified via stats.cc', rx + (rankImg ? 84 : 18), botY + 72);
  }

  // Footer micro-caption
  ctx.fillStyle = '#6c7b8f';
  ctx.font = '500 12px "JetBrains Mono", monospace';
  ctx.fillText('LOCAL .REC TELEMETRY + VERIFIED STATS.CC RANKED DATA', 56, H - 40);

  return canvas;
}

/**
 * Render a 1200x630 Discord-ready Profile / Season Flex Recap PNG.
 */
export async function renderProfileRecapCanvas(data) {
  const W = 1200;
  const H = 630;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const accent = (data.winPct ?? 50) >= 50 ? 'win' : 'neutral';
  drawBaseCardShell(ctx, W, H, accent);

  const ops = (data.operators || []).filter(Boolean).slice(0, 4);
  const [rankImg, ...opImgs] = await Promise.all([
    data.rankLabel ? loadImageSafe(rankLabelToIconUrl(data.rankLabel)) : Promise.resolve(null),
    ...ops.map((op) => loadImageSafe(operatorIconUrl(op))),
  ]);

  // Season / Role / MVP badge row
  let pTagX = 56;
  const drawProfilePill = (txt, bg, fg, border = null) => {
    ctx.font = '700 13px "JetBrains Mono", monospace';
    const tw = ctx.measureText(txt).width;
    const pw = tw + 22;
    drawRoundedRect(ctx, pTagX, 108, pw, 28, 6);
    ctx.fillStyle = bg;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = fg;
    ctx.fillText(txt, pTagX + 11, 127);
    pTagX += pw + 10;
  };

  drawProfilePill(String(data.seasonLabel || 'SEASON RECAP').toUpperCase(), 'rgba(47, 160, 234, 0.16)', '#2fa0ea');
  if (data.roleLabel) {
    drawProfilePill(String(data.roleLabel).toUpperCase(), 'rgba(236, 154, 41, 0.16)', '#ec9a29', 'rgba(236, 154, 41, 0.35)');
  }
  if (Number(data.mvpCount || 0) > 0) {
    drawProfilePill(`${data.mvpCount}× MVP`, 'rgba(250, 204, 21, 0.20)', '#fde047', 'rgba(250, 204, 21, 0.5)');
  }

  // Player Name
  ctx.fillStyle = '#eef2f7';
  ctx.font = '700 54px "Space Grotesk", Inter, sans-serif';
  ctx.fillText(String(data.playerName || 'Player'), 56, 200);

  ctx.fillStyle = '#9ba9bc';
  ctx.font = '500 18px Inter, sans-serif';
  ctx.fillText(String(data.subtitle || 'Rainbow Six Siege Tactical Profile'), 56, 234);

  // Rank emblem top right
  if (data.rankLabel) {
    const rw = 340;
    const rx = W - 56 - rw;
    drawRoundedRect(ctx, rx, 114, rw, 108, 14);
    ctx.fillStyle = '#151c27';
    ctx.fill();
    ctx.strokeStyle = data.rankColor || 'rgba(216, 228, 242, 0.18)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    if (rankImg) ctx.drawImage(rankImg, rx + 16, 126, 82, 82);
    ctx.fillStyle = data.rankColor || '#eef2f7';
    ctx.font = '700 26px "Space Grotesk", Inter, sans-serif';
    ctx.fillText(String(data.rankLabel), rx + (rankImg ? 112 : 20), 164);
    ctx.fillStyle = '#9ba9bc';
    ctx.font = '600 15px "JetBrains Mono", monospace';
    ctx.fillText(data.rankSub || '', rx + (rankImg ? 112 : 20), 192);
  }

  // 4 Big Stat Tiles
  const tileY = 276;
  const tileH = 122;
  const gap = 16;
  const tileW = (W - 112 - gap * 3) / 4;
  const kdVal = Number(data.kd || 0);
  const kdCol = kdVal >= 1.15 ? '#2ec27e' : kdVal < 0.85 ? '#e25555' : '#eef2f7';

  drawStatTile(ctx, 56, tileY, tileW, tileH, 'Record', `${data.wins ?? 0}W–${data.losses ?? 0}L`, `${Number(data.winPct || 0).toFixed(0)}% Win Rate`, '#2ec27e');
  drawStatTile(ctx, 56 + (tileW + gap), tileY, tileW, tileH, 'K/D Ratio', kdVal.toFixed(2), data.kdSub || '', kdCol);
  drawStatTile(ctx, 56 + (tileW + gap) * 2, tileY, tileW, tileH, 'Headshot %', data.hsPct !== null && data.hsPct !== undefined ? `${Number(data.hsPct).toFixed(1)}%` : '—', data.entrySub || 'Precision', '#ec9a29');
  if (data.rating !== null && data.rating !== undefined && Number.isFinite(Number(data.rating))) {
    const rVal = Number(data.rating);
    const rCol = rVal >= 1.25 ? '#2ec27e' : rVal >= 1.08 ? '#4ade80' : rVal < 0.78 ? '#e25555' : rVal < 0.92 ? '#ec9a29' : '#eef2f7';
    const kostNote = data.kostPct !== null && data.kostPct !== undefined ? `${Number(data.kostPct).toFixed(0)}% KOST · ` : '';
    drawStatTile(ctx, 56 + (tileW + gap) * 3, tileY, tileW, tileH, 'Siege Rating', rVal.toFixed(2), `${kostNote}${data.clutchSub || 'Rating 2.0'}`, rCol);
  } else {
    drawStatTile(ctx, 56 + (tileW + gap) * 3, tileY, tileW, tileH, 'KOST %', data.kostPct !== null && data.kostPct !== undefined ? `${Number(data.kostPct).toFixed(0)}%` : '—', data.clutchSub || 'Round impact', '#2fa0ea');
  }

  // Bottom: Signature Operators + Top Map
  const botY = 438;
  if (ops.length) {
    ctx.fillStyle = '#6c7b8f';
    ctx.font = '600 12px "JetBrains Mono", monospace';
    ctx.fillText('SIGNATURE OPERATORS', 56, botY + 14);
    let ox = 56;
    ops.forEach((op, idx) => {
      const img = opImgs[idx];
      ctx.font = '600 15px Inter, sans-serif';
      const tw = ctx.measureText(op).width;
      const chipW = (img ? 38 : 14) + tw + 20;
      drawRoundedRect(ctx, ox, botY + 28, chipW, 44, 9);
      ctx.fillStyle = '#151c27';
      ctx.fill();
      ctx.strokeStyle = 'rgba(216, 228, 242, 0.1)';
      ctx.stroke();
      if (img) ctx.drawImage(img, ox + 10, botY + 35, 30, 30);
      ctx.fillStyle = '#eef2f7';
      ctx.fillText(op, ox + (img ? 46 : 14), botY + 55);
      ox += chipW + 10;
    });
  }

  if (data.bestMapLabel) {
    const mw = 340;
    const mx = W - 56 - mw;
    drawRoundedRect(ctx, mx, botY + 16, mw, 64, 10);
    ctx.fillStyle = '#151c27';
    ctx.fill();
    ctx.strokeStyle = 'rgba(216, 228, 242, 0.1)';
    ctx.stroke();
    ctx.fillStyle = '#6c7b8f';
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.fillText('BEST MAP', mx + 16, botY + 38);
    ctx.fillStyle = '#eef2f7';
    ctx.font = '700 18px "Space Grotesk", Inter, sans-serif';
    ctx.fillText(String(data.bestMapLabel), mx + 16, botY + 64);
  }

  ctx.fillStyle = '#6c7b8f';
  ctx.font = '500 12px "JetBrains Mono", monospace';
  ctx.fillText('SIEGE REC LAB · SEASON FLEX CARD', 56, H - 40);

  return canvas;
}

// Modal controller for Share Recap Card preview
let activeShareCanvas = null;
let activeShareFilename = 'siege-rec-lab-card.png';

export function closeShareCardModal() {
  document.getElementById('share-card-modal')?.classList.remove('open');
}

export async function openShareCardModal({ kind, data, filename, shareUrl }) {
  const modal = document.getElementById('share-card-modal');
  const preview = document.getElementById('share-card-preview');
  const status = document.getElementById('share-card-status');
  const titleEl = document.getElementById('share-card-title');
  if (!modal || !preview) return;

  if (titleEl) {
    titleEl.textContent = kind === 'profile'
      ? `Season Flex Card — ${data.playerName || 'Player'}`
      : `Match Recap Card — ${data.map || 'Match'}`;
  }
  if (status) status.textContent = 'Rendering high-DPI PNG…';
  preview.innerHTML = '<div class="sb-modal-state"><div class="sb-spinner"></div><div>Rendering Discord card…</div></div>';
  modal.classList.add('open');

  activeShareFilename = filename || 'siege-rec-lab-card.png';
  const canvas = kind === 'profile'
    ? await renderProfileRecapCanvas(data)
    : await renderMatchRecapCanvas(data);
  activeShareCanvas = canvas;

  preview.innerHTML = '';
  canvas.className = 'share-card-canvas';
  preview.appendChild(canvas);
  if (status) status.textContent = '1200×630 PNG ready — copy straight into Discord (Ctrl+V) or download.';

  const copyImgBtn = document.getElementById('btn-share-copy-img');
  const dlBtn = document.getElementById('btn-share-download');
  const copyLinkBtn = document.getElementById('btn-share-copy-link');

  if (copyImgBtn) {
    copyImgBtn.onclick = async () => {
      if (!activeShareCanvas) return;
      try {
        const blob = await new Promise((res) => activeShareCanvas.toBlob(res, 'image/png'));
        if (navigator.clipboard && window.ClipboardItem && blob) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          if (status) status.textContent = '✓ Image copied to clipboard — press Ctrl+V in Discord!';
          return;
        }
        throw new Error('Clipboard image unsupported');
      } catch {
        if (status) status.textContent = 'Browser blocked clipboard image — click Download PNG instead.';
      }
    };
  }

  if (dlBtn) {
    dlBtn.onclick = () => {
      if (!activeShareCanvas) return;
      const a = document.createElement('a');
      a.href = activeShareCanvas.toDataURL('image/png');
      a.download = activeShareFilename;
      a.click();
      if (status) status.textContent = `✓ Downloaded ${activeShareFilename}`;
    };
  }

  if (copyLinkBtn) {
    copyLinkBtn.onclick = async () => {
      const target = shareUrl || window.location.href;
      try {
        await navigator.clipboard.writeText(target);
        if (status) status.textContent = '✓ Direct sublink copied to clipboard.';
      } catch {
        if (status) status.textContent = target;
      }
    };
  }
}
