// render-scoreboard-modal.js — In-app full 10-player match scoreboard modal fetched via
// the official stats.cc Siege v2 Match Details API (through the Cloudflare Worker KV cache).

import { fetchStatsCcMatch, normalizeStatsCcRoundScores } from './cloud.js?v=25';
import { allProfileHandles, renderRankIcon, rpToRank } from './storage.js?v=25';
import { renderOperatorIcon } from './operators.js?v=25';
import { computeStatsCcPlayerRating, computeStatsCcMatchAwards, renderRatingPill, renderAwardBadge } from './analytics.js?v=25';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function normSide(s) {
  const v = String(s || '').toLowerCase();
  if (v.startsWith('att')) return 'attack';
  if (v.startsWith('def')) return 'defense';
  return '';
}

function rankColorForLabel(label) {
  const s = String(label || '').toLowerCase();
  if (s.includes('champion') || s.includes('legend')) return '#e24b75';
  if (s.includes('diamond')) return '#7f8ff4';
  if (s.includes('emerald')) return '#2ec27e';
  if (s.includes('platinum')) return '#45c5d4';
  if (s.includes('gold')) return '#e6b83a';
  if (s.includes('silver')) return '#aeb8c4';
  if (s.includes('bronze')) return '#c4864b';
  if (s.includes('copper')) return '#b86842';
  return '#8a98a9';
}

function resolveRankBadge(rp, explicitLabel) {
  if (explicitLabel && !/^no rank$/i.test(explicitLabel)) {
    return {
      label: explicitLabel,
      rp: Number.isFinite(rp) ? Math.round(rp) : 0,
      color: rankColorForLabel(explicitLabel),
    };
  }
  if (!rp || rp <= 0) return null;
  return rpToRank(rp);
}

function formatVerifiedRpBadge(rpDelta, rpAfter, isPlacement) {
  const placement = Boolean(isPlacement) || (rpDelta !== null && rpDelta !== undefined && Math.abs(rpDelta) >= 500);
  if (placement) {
    return `<span class="rp-pill rp-pill-placed mono">PLACED${rpAfter ? ` · ${rpAfter}` : ''}</span>`;
  }
  if (rpDelta !== null && rpDelta !== undefined && Number.isFinite(rpDelta) && (rpDelta !== 0 || (rpAfter || 0) > 0)) {
    const cls = rpDelta > 0 ? 'rp-pill-pos' : rpDelta < 0 ? 'rp-pill-neg' : 'rp-pill-neutral';
    return `<span class="rp-pill ${cls} mono">${rpDelta > 0 ? '+' : ''}${rpDelta}</span>`;
  }
  if (rpAfter === 0) {
    return '<span class="rp-pill rp-pill-neutral mono">Unplaced</span>';
  }
  return '<span style="color:var(--text-muted)">—</span>';
}

function formatDateTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatDuration(sec) {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  return rem >= 30 ? `${mins + 1}m` : `${Math.max(1, mins)}m`;
}

function cleanMapSlug(slug) {
  return String(slug || 'Unknown')
    .replace(/Y\d+$/i, '')
    .split(/[-_]/)
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

function shortEndReason(reason) {
  const s = String(reason || '').trim();
  if (!s) return '';
  if (/kill|eliminat/i.test(s)) return 'Elim';
  if (/detonat|explod/i.test(s)) return 'Detonated';
  if (/defus|disarm|disable|deactivat/i.test(s)) return 'Defused';
  if (/plant/i.test(s)) return 'Planted';
  if (/time/i.test(s)) return 'Time';
  return s.length > 14 ? `${s.slice(0, 13)}…` : s;
}

const PARTY_COLORS = ['#ec9a29', '#2fa0ea', '#2ec27e', '#38c9b4', '#e24b75'];

let activeRequestSeq = 0;

export function isStatsCcMatchModalOpen() {
  return Boolean(document.getElementById('statscc-match-modal')?.classList.contains('open'));
}

export function closeStatsCcMatchModal() {
  activeRequestSeq++;
  document.getElementById('statscc-match-modal')?.classList.remove('open');
}

function buildHandleSets(state) {
  const trackedHandles = new Set();
  for (const prof of state.trackedProfiles || []) {
    for (const h of allProfileHandles(prof)) trackedHandles.add(h.toLowerCase());
  }
  const activeHandles = new Set();
  if (state.activeProfile) {
    const activeProf = (state.trackedProfiles || []).find((p) =>
      p.name.toLowerCase() === state.activeProfile.toLowerCase() ||
      (p.aliases || []).some((a) => a.toLowerCase() === state.activeProfile.toLowerCase()),
    ) || { name: state.activeProfile, aliases: [] };
    for (const h of allProfileHandles(activeProf)) activeHandles.add(h.toLowerCase());
  }
  return { trackedHandles, activeHandles };
}

function renderLoadingBody(preview) {
  const mapName = preview?.map ? cleanMapSlug(preview.map) : 'Match Scoreboard';
  const scoreTxt = Array.isArray(preview?.scores) ? `${preview.scores[0]} – ${preview.scores[1]}` : '';
  return `
    <div class="skel-stack" style="padding:4px 0">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:4px">
        <div style="font-weight:600;color:var(--text-primary);font-size:13.5px">Loading ${esc(mapName)}${scoreTxt ? ` (${esc(scoreTxt)})` : ''}…</div>
        <span class="mono" style="font-size:11px;color:var(--text-muted)">stats.cc API</span>
      </div>
      <div class="skel-row skel-shimmer" style="height:40px"></div>
      <div class="skel-row skel-shimmer" style="height:36px"></div>
      <div class="skel-row skel-shimmer" style="height:36px"></div>
      <div class="skel-row skel-shimmer" style="height:36px"></div>
      <div class="skel-row skel-shimmer" style="height:36px"></div>
      <div class="skel-row skel-shimmer" style="height:36px;margin-top:8px"></div>
      <div class="skel-row skel-shimmer" style="height:36px"></div>
      <div class="skel-row skel-shimmer" style="height:36px"></div>
    </div>
  `;
}

function renderErrorBody(err, { matchId, apiUrl }) {
  const isOldWorker = err?.status === 404 && !err?.code;
  const noWorker = !apiUrl;
  const title = noWorker
    ? 'Cloud Worker Not Connected'
    : isOldWorker
      ? 'Worker Update Needed for In-App Scoreboards'
      : 'Could Not Load Match Scoreboard';
  const detail = noWorker
    ? 'Connect your Cloudflare Worker in Cloud & Rank to load full match scoreboards from stats.cc.'
    : isOldWorker
      ? 'Your Cloudflare Worker is running an older version without /api/statscc/matches/:id. Update worker/src/index.js and run npx wrangler deploy.'
      : (err?.message || 'Unexpected error while fetching match details.');

  return `
    <div class="sb-modal-state">
      <div style="font-weight:600;font-size:14px;color:var(--text-primary)">${esc(title)}</div>
      <div style="max-width:460px;font-size:12.5px;color:var(--text-secondary);line-height:1.5">${esc(detail)}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:6px">
        ${noWorker
          ? '<button class="btn btn-primary btn-sm" id="sb-open-cloud">Open Cloud &amp; Rank</button>'
          : '<button class="btn btn-primary btn-sm" id="sb-retry-btn">Retry</button>'}
        <a class="btn btn-sm" href="https://stats.cc/siege" target="_blank" rel="noopener">Open stats.cc ↗</a>
      </div>
      <div class="mono" style="font-size:11px;color:var(--text-muted);margin-top:4px">Match ID: ${esc(matchId)}</div>
    </div>
  `;
}

function renderScoreboardContent(match, {
  cached,
  state,
  selectedRoundNum,
  trackedHandles,
  activeHandles,
}) {
  const players = Array.isArray(match.players) ? match.players : [];
  const rounds = Array.isArray(match.rounds) ? match.rounds : [];
  const cumScores = normalizeStatsCcRoundScores(rounds);
  const playerById = new Map(players.map((p) => [p.profileId, p]));

  // Find which team belongs to the active / tracked player (for friendly team ordering & round strip)
  const focusPlayer = players.find((p) => !p.hidden && activeHandles.has(String(p.username || '').toLowerCase()))
    || players.find((p) => !p.hidden && trackedHandles.has(String(p.username || '').toLowerCase()))
    || null;
  const focusTeam = focusPlayer ? focusPlayer.team : null;

  const teamOrder = focusTeam === 1 ? [1, 0] : [0, 1];
  const scores = Array.isArray(match.scores) && match.scores.length >= 2 ? match.scores : [0, 0];
  const playersScored = players.map((pl) => ({ ...pl, _ratingDetail: computeStatsCcPlayerRating(pl, rounds) }));
  const ccAwards = computeStatsCcMatchAwards(playersScored, scores, rounds);

  const renderTeamBlock = (teamIdx) => {
    const roster = playersScored
      .filter((p) => p.team === teamIdx)
      .sort((a, b) => (b._ratingDetail.rating ?? 0) - (a._ratingDetail.rating ?? 0) || b.kills - a.kills || a.deaths - b.deaths);
    const otherIdx = teamIdx === 0 ? 1 : 0;
    const teamScore = scores[teamIdx] ?? 0;
    const oppScore = scores[otherIdx] ?? 0;
    const sampleOutcome = roster.find((p) => p.outcome)?.outcome || '';
    const isWin = sampleOutcome === 'win' || (sampleOutcome === '' && teamScore > oppScore);
    const isLoss = sampleOutcome === 'loss' || (sampleOutcome === '' && teamScore < oppScore);
    const isMyTeam = focusTeam !== null && focusTeam === teamIdx;
    const teamTitle = isMyTeam
      ? 'YOUR TEAM'
      : focusTeam !== null
        ? 'OPPONENTS'
        : (teamIdx === 0 ? 'TEAM A' : 'TEAM B');

    return `
      <div class="sb-team-block">
        <div class="sb-team-head">
          <div style="display:flex;align-items:center;gap:8px">
            <span class="team-dot t${teamIdx}"></span>
            <strong class="mono" style="font-size:12px;letter-spacing:0.05em">${teamTitle}</strong>
            ${isWin ? '<span class="tag tag-good">VICTORY</span>' : isLoss ? '<span class="tag tag-bad">DEFEAT</span>' : ''}
          </div>
          <div class="mono sb-team-score" style="color:${isWin ? 'var(--good)' : isLoss ? 'var(--bad)' : 'var(--text-primary)'}">${teamScore}</div>
        </div>
        <div class="table-wrap">
          <table class="sb-table">
            <thead>
              <tr>
                <th>Player</th>
                <th>Ops</th>
                <th>Rank</th>
                <th class="num">RP Δ</th>
                <th class="num" title="SiegeGG-style Rating 2.0 estimate from stats.cc telemetry (~ omits plant/disable telemetry)">Rating</th>
                <th class="num">K–D</th>
                <th class="num">A</th>
                <th class="num">K/D</th>
                <th class="num">HS%</th>
                <th class="num">FK/FD</th>
                <th class="num">TRD</th>
                <th class="num">1vX</th>
                <th class="num">SRV</th>
              </tr>
            </thead>
            <tbody>
              ${roster.map((pl) => {
                const nameLower = String(pl.username || '').toLowerCase();
                const isTrackedPl = !pl.hidden && trackedHandles.has(nameLower);
                const isActivePl = !pl.hidden && activeHandles.has(nameLower);
                const kd = pl.deaths > 0 ? pl.kills / pl.deaths : pl.kills;
                const hsPct = pl.kills > 0 ? (pl.headshots / pl.kills) * 100 : 0;
                const srvPct = pl.rounds > 0 ? (pl.survivals / pl.rounds) * 100 : 0;
                const badge = resolveRankBadge(pl.rpAfter, pl.rankLabel);
                const topOpList = (pl.operators || []).slice(0, 3);
                const topOpsHtml = topOpList.length
                  ? `<div class="op-strip">${topOpList.map((o) => `<span class="op-icon-wrap" title="${esc(o.name)} (${o.count})">${renderOperatorIcon(o.name, 20) || `<span style="font-size:11px">${esc(o.name)}</span>`}</span>`).join('')}</div>`
                  : '<span style="color:var(--text-muted)">—</span>';
                const partyCol = pl.partyIndex ? PARTY_COLORS[(pl.partyIndex - 1) % PARTY_COLORS.length] : null;
                const multiTotal = (pl.multikills?.k3 || 0) + (pl.multikills?.k4 || 0) + (pl.multikills?.k5 || 0);
                const multiTitle = multiTotal > 0
                  ? `${pl.multikills.k5 ? `${pl.multikills.k5}×Ace ` : ''}${pl.multikills.k4 ? `${pl.multikills.k4}×4K ` : ''}${pl.multikills.k3 ? `${pl.multikills.k3}×3K` : ''}`.trim()
                  : '';
                const cachedBan = pl.profileId ? state?.banCache?.byProfileId?.[String(pl.profileId).toLowerCase()] : null;
                const isBanned = Boolean(pl.isCheatingBanned || cachedBan?.isCheatingBanned);
                const isFlagged = Boolean(!isBanned && (pl.isCheatingFlagged || cachedBan?.isCheatingFlagged));
                const award = ccAwards.byKey.get(String(pl.profileId || pl.username || '').toLowerCase()) || null;

                return `
                  <tr class="${isActivePl || isTrackedPl ? 'highlight-row' : ''}">
                    <td>
                      <div class="player-cell" style="gap:6px">
                        ${partyCol ? `<span class="sb-party-bar" style="background:${partyCol}" title="Stacked Party #${pl.partyIndex}"></span>` : ''}
                        ${isTrackedPl ? '<span class="star-on" title="Tracked player">★</span>' : ''}
                        ${pl.hidden
                          ? `<span style="color:var(--text-secondary)">${esc(pl.username)}</span><span class="tag tag-neutral" style="font-size:9.5px;padding:1px 4px">PRIV</span>`
                          : `<strong class="link-inline" data-sb-open-prof="${esc(pl.username)}" title="View ${esc(pl.username)} profile">${esc(pl.username)}</strong>`}
                        ${renderAwardBadge(award, { compact: true })}
                        ${isBanned ? '<span class="tag tag-bad" style="font-size:9.5px;padding:1px 4px" title="Ubisoft cheating ban active">BANNED</span>' : ''}
                        ${isFlagged ? '<span class="tag tag-warn" style="font-size:9.5px;padding:1px 4px" title="Flagged by third-party anti-cheat">FLAGGED</span>' : ''}
                      </div>
                    </td>
                    <td style="color:var(--text-secondary);font-size:12px" title="${esc((pl.operators || []).map((o) => `${o.name} (${o.count})`).join(', '))}">
                      ${topOpsHtml}
                    </td>
                    <td>
                      ${badge
                        ? `<span class="rank-badge rank-badge-icon mono" style="border-color:${badge.color};color:${badge.color};font-size:10.5px;padding:1px 6px 1px 4px" title="${pl.rpAfter ? `${pl.rpAfter} RP` : ''}">${renderRankIcon(badge.label, 18)}${esc(badge.label)}</span>`
                        : '<span style="color:var(--text-muted)">—</span>'}
                    </td>
                    <td class="num">${formatVerifiedRpBadge(pl.rpDelta, pl.rpAfter, pl.isPlacement)}</td>
                    <td class="num">${renderRatingPill(pl._ratingDetail, { compact: true, label: pl.username })}</td>
                    <td class="num">
                      <strong>${pl.kills}–${pl.deaths}</strong>
                      ${multiTitle ? `<span class="sb-multi-pill mono" title="${esc(multiTitle)}">${pl.multikills.k5 ? '5K' : pl.multikills.k4 ? '4K' : '3K'}</span>` : ''}
                    </td>
                    <td class="num" style="color:var(--text-secondary)">${pl.assists}</td>
                    <td class="num" style="color:${kd >= 1.15 ? 'var(--good)' : kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${kd.toFixed(2)}</td>
                    <td class="num" style="color:${hsPct >= 55 ? 'var(--atk)' : 'var(--text-secondary)'}">${pl.kills > 0 ? `${hsPct.toFixed(0)}%` : '—'}</td>
                    <td class="num" style="color:${pl.openingKills > pl.openingDeaths ? 'var(--good)' : pl.openingDeaths > pl.openingKills ? 'var(--bad)' : 'var(--text-secondary)'}">${pl.openingKills}/${pl.openingDeaths}</td>
                    <td class="num" style="color:var(--text-secondary)">${pl.trades || '—'}</td>
                    <td class="num" style="color:${pl.clutchesWon > 0 ? 'var(--atk)' : 'var(--text-muted)'}">${pl.clutchesWon > 0 ? `${pl.clutchesWon}×` : '—'}</td>
                    <td class="num" style="color:var(--text-secondary)">${pl.rounds > 0 ? `${srvPct.toFixed(0)}%` : '—'}</td>
                  </tr>
                `;
              }).join('') || '<tr><td colspan="13" class="empty-state">No players listed for this team.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  };

  // Optional selected round breakdown
  const selectedIdx = selectedRoundNum !== null
    ? rounds.findIndex((r) => r.roundNum === selectedRoundNum)
    : -1;
  const selectedRound = selectedIdx >= 0 ? rounds[selectedIdx] : null;
  const selectedCumScore = selectedIdx >= 0 ? cumScores[selectedIdx] : null;

  const renderRoundBreakdown = (rnd, cumSc) => {
    const byTeam = { 0: [], 1: [] };
    for (const rp of rnd.players || []) {
      const base = playerById.get(rp.profileId);
      const t = base ? base.team : 0;
      (byTeam[t] || byTeam[0]).push({ ...rp, username: base?.username || 'Unknown', hidden: Boolean(base?.hidden) });
    }
    const renderCol = (tIdx) => {
      const list = (byTeam[tIdx] || []).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
      return `
        <div class="sb-rnd-col">
          <div class="mono" style="font-size:11px;color:var(--text-muted);margin-bottom:6px;display:flex;align-items:center;gap:6px">
            <span class="team-dot t${tIdx}"></span>
            <span>${focusTeam !== null ? (tIdx === focusTeam ? 'YOUR TEAM' : 'OPPONENTS') : (tIdx === 0 ? 'TEAM A' : 'TEAM B')}</span>
            ${rnd.winnerTeam === tIdx ? '<span class="tag tag-good" style="font-size:9.5px;padding:1px 5px">WON</span>' : ''}
          </div>
          ${list.map((rp) => {
            const isFocus = focusPlayer && rp.profileId === focusPlayer.profileId;
            const side = normSide(rp.side);
            const isDc = rp.outcome === 'abandon' && !rp.operator;
            const opIco = rp.operator ? renderOperatorIcon(rp.operator, 15) : '';
            return `
              <div class="sb-rnd-row ${isFocus ? 'focus' : ''}">
                <span style="font-weight:${isFocus ? '600' : '500'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(rp.username)}</span>
                <span class="tag ${side === 'attack' ? 'tag-atk' : side === 'defense' ? 'tag-def' : 'tag-neutral'}" style="font-size:10px;padding:1px 6px 1px 4px;display:inline-flex;align-items:center;gap:4px">${opIco}${esc(rp.operator || (isDc ? 'DC' : '—'))}</span>
                <span class="mono" style="text-align:right;font-size:11.5px;color:${rp.kills > 0 ? 'var(--text-primary)' : 'var(--text-muted)'}">
                  ${isDc ? 'DC' : `${rp.kills}K${rp.deaths ? `/${rp.deaths}D` : ''}${rp.assists ? `/${rp.assists}A` : ''}`}
                  ${rp.openingKills ? ' <span style="color:var(--good)" title="Opening Kill">FK</span>' : ''}
                  ${rp.clutch > 0 ? ` <span style="color:var(--atk)" title="Clutch">1v${rp.clutch}</span>` : ''}
                </span>
              </div>
            `;
          }).join('')}
        </div>
      `;
    };

    const scoreTxt = Array.isArray(cumSc) ? `${cumSc[teamOrder[0]]}–${cumSc[teamOrder[1]]}` : '';
    return `
      <div class="sb-rnd-detail">
        <div class="sb-rnd-detail-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <strong class="mono">ROUND ${rnd.roundNum}</strong>
            ${scoreTxt ? `<span class="mono" style="color:var(--text-secondary)">Score ${scoreTxt}</span>` : ''}
            ${rnd.endReason ? `<span class="tag tag-neutral">${esc(rnd.endReason)}</span>` : ''}
            <span class="mono" style="font-size:11px;color:var(--text-muted)">${rnd.killsCount} kills</span>
          </div>
          <button class="btn btn-sm btn-ghost" id="sb-close-round" style="padding:2px 7px;font-size:11px">Hide ✕</button>
        </div>
        <div class="sb-rnd-grid">
          ${renderCol(teamOrder[0])}
          ${renderCol(teamOrder[1])}
        </div>
      </div>
    `;
  };

  return `
    ${rounds.length > 0 ? `
      <div class="sb-rounds-section">
        <div class="sb-section-label">
          <span class="mono">ROUNDS (${rounds.length})</span>
          <span style="font-size:11px;color:var(--text-muted)">Click any round to view operators &amp; kills</span>
        </div>
        <div class="round-strip">
          ${rounds.map((r, rIdx) => {
            const myWon = focusTeam !== null && r.winnerTeam !== null ? r.winnerTeam === focusTeam : null;
            const myRound = focusPlayer ? (r.players || []).find((rp) => rp.profileId === focusPlayer.profileId) : null;
            const mySide = normSide(myRound?.side);
            const myDc = myRound?.outcome === 'abandon' && !myRound?.operator;
            const isSel = selectedRoundNum === r.roundNum;
            const cSc = cumScores[rIdx];
            const scoreLbl = Array.isArray(cSc) ? `${cSc[teamOrder[0]]}–${cSc[teamOrder[1]]}` : '';
            const winCls = myWon === true ? 'sb-rchip-win' : myWon === false ? 'sb-rchip-loss' : '';
            return `
              <button class="round-chip sb-round-chip ${winCls} ${isSel ? 'active' : ''}" data-sb-round="${r.roundNum}">
                <div class="round-chip-top">
                  <span>R${r.roundNum}</span>
                  <span style="display:inline-flex;align-items:center;gap:4px">
                    ${r.winnerTeam !== null ? `<span class="team-dot t${r.winnerTeam}"></span>` : ''}
                    ${scoreLbl ? `<span>${esc(scoreLbl)}</span>` : ''}
                  </span>
                </div>
                <div class="sb-rchip-op">
                  ${myRound?.operator
                    ? `<span style="color:${mySide === 'attack' ? 'var(--atk)' : mySide === 'defense' ? 'var(--def)' : 'var(--text-primary)'}">${esc(myRound.operator)}</span>`
                    : myDc
                      ? '<span style="color:var(--warn)">Disconnected</span>'
                      : `<span>${esc(shortEndReason(r.endReason) || 'Round')}</span>`}
                </div>
                <div class="round-chip-meta mono">
                  ${myDc
                    ? `${esc(shortEndReason(r.endReason) || 'DC')}`
                    : myRound
                      ? `${myRound.kills}K${myRound.deaths ? `/${myRound.deaths}D` : ''}${r.endReason ? ` · ${esc(shortEndReason(r.endReason))}` : ''}`
                      : `${r.killsCount}K · ${esc(shortEndReason(r.endReason))}`}
                </div>
              </button>
            `;
          }).join('')}
        </div>
        ${selectedRound ? renderRoundBreakdown(selectedRound, selectedCumScore) : ''}
      </div>
    ` : ''}

    <div class="sb-teams-stack">
      ${teamOrder.map(renderTeamBlock).join('')}
    </div>

    <div class="sb-modal-footer">
      <div>
        Match scoreboard &amp; verified RP powered by <a href="https://stats.cc/siege" target="_blank" rel="noopener"><strong>stats.cc</strong></a>
        ${match.partyCount > 0 ? ' · Colored bars mark stacked parties' : ''}
      </div>
      <div class="mono" style="color:var(--text-muted);display:flex;align-items:center;gap:8px">
        ${cached ? '<span>KV cached</span><span>·</span>' : ''}
        <span title="${esc(match.id)}">ID ${esc(String(match.id || '').slice(0, 13))}${String(match.id || '').length > 13 ? '…' : ''}</span>
      </div>
    </div>
  `;
}

export async function openStatsCcMatchModal({
  matchId,
  preview = null,
  state,
  onInspectMatch,
  onOpenProfile,
  onOpenCloud,
  onUploadReplay,
  onShareMatchCard,
  onRequestClose,
}) {
  const backdrop = document.getElementById('statscc-match-modal');
  const titleEl = document.getElementById('sb-modal-title');
  const subEl = document.getElementById('sb-modal-sub');
  const actionsEl = document.getElementById('sb-modal-actions');
  const bodyEl = document.getElementById('sb-modal-body');
  if (!backdrop || !bodyEl) return;

  const seq = ++activeRequestSeq;
  const recKey = state.ccToRecKey?.[matchId] || null;

  const renderHeader = (info) => {
    const mapLabel = info?.map ? (info.mapSlug ? info.map : cleanMapSlug(info.map)) : 'Match Scoreboard';
    const queue = info?.queue || (info?.playlist === 'ranked-solo' ? 'solo' : 'flex');
    const scores = Array.isArray(info?.scores) && info.scores.length >= 2 ? info.scores : null;
    const scoreStr = scores ? `${scores[0]} – ${scores[1]}` : '';
    const durStr = formatDuration(info?.durationSec);
    const metaParts = [
      formatDateTime(info?.startedAt || info?.endedAt),
      durStr,
      info?.datacenter || '',
      info?.endReason && !/normal|standard|complete|finished/i.test(info.endReason) ? info.endReason : '',
    ].filter(Boolean);

    if (titleEl) {
      titleEl.innerHTML = `
        <span>${esc(mapLabel)}</span>
        ${queue === 'solo'
          ? '<span class="tag tag-def">SOLO/DUO</span>'
          : queue === 'flex'
            ? '<span class="tag tag-atk">FLEX</span>'
            : info?.playlist ? `<span class="tag tag-neutral">${esc(info.playlist)}</span>` : ''}
        ${scoreStr ? `<span class="mono sb-header-score">${esc(scoreStr)}</span>` : ''}
      `;
    }
    if (subEl) {
      subEl.textContent = metaParts.join(' · ') || 'Official stats.cc match details';
    }
    if (actionsEl) {
      actionsEl.innerHTML = `
        ${loadedMatch && onShareMatchCard ? `<button class="btn btn-sm btn-atk-soft" id="sb-share-card" title="Generate Discord-ready Match Recap PNG">Share Card</button>` : ''}
        ${recKey
          ? `<button class="btn btn-primary btn-sm" id="sb-inspect-rec">Inspect .rec ↗</button>`
          : (onUploadReplay ? `<button class="btn btn-primary btn-sm" id="sb-upload-rec">Upload Replay</button>` : '')}
        <a class="btn btn-sm btn-ghost" href="https://stats.cc/siege" target="_blank" rel="noopener" title="Visit stats.cc Rainbow Six Siege tracker">stats.cc ↗</a>
        <button class="btn btn-sm btn-ghost" id="sb-copy-id" title="Copy stats.cc match UUID">Copy ID</button>
        <button class="btn btn-sm btn-ghost" id="btn-close-sb-modal">Close</button>
      `;
      actionsEl.querySelector('#sb-share-card')?.addEventListener('click', () => {
        if (!loadedMatch || !onShareMatchCard) return;
        const { trackedHandles, activeHandles } = buildHandleSets(state);
        const players = loadedMatch.players || [];
        const fp = players.find((p) => !p.hidden && activeHandles.has(String(p.username || '').toLowerCase()))
          || players.find((p) => !p.hidden && trackedHandles.has(String(p.username || '').toLowerCase()))
          || players[0];
        const scores = Array.isArray(loadedMatch.scores) && loadedMatch.scores.length >= 2 ? loadedMatch.scores : [0, 0];
        const myTeam = fp ? fp.team : 0;
        const mySc = scores[myTeam] ?? scores[0];
        const oppSc = scores[1 - myTeam] ?? scores[1];
        const res = fp?.outcome === 'win' || mySc > oppSc ? 'W' : fp?.outcome === 'loss' || mySc < oppSc ? 'L' : 'D';
        const kd = fp && fp.deaths > 0 ? fp.kills / fp.deaths : (fp?.kills || 0);
        const hsPct = fp && fp.kills > 0 ? (fp.headshots / fp.kills) * 100 : null;
        const badge = fp ? resolveRankBadge(fp.rpAfter, fp.rankLabel) : null;
        const fpRating = fp ? computeStatsCcPlayerRating(fp, loadedMatch.rounds || []).rating : null;
        const ccAwards = computeStatsCcMatchAwards(players, loadedMatch.scores, loadedMatch.rounds || []);
        const fpAward = fp ? (ccAwards.byKey.get(String(fp.profileId || fp.username || '').toLowerCase()) || null) : null;
        onShareMatchCard({
          map: mapLabel,
          result: res,
          scoreText: `${mySc} – ${oppSc}`,
          queueLabel: queue === 'solo' ? 'Solo/Duo' : queue === 'flex' ? 'Flex' : (loadedMatch.playlist || 'Ranked'),
          season: loadedMatch.season || '',
          dateLabel: formatDateTime(loadedMatch.startedAt || loadedMatch.endedAt),
          playerName: fp?.username || 'Player',
          kills: fp?.kills ?? 0,
          deaths: fp?.deaths ?? 0,
          assists: fp?.assists ?? 0,
          kd,
          rating: fpRating,
          award: fpAward,
          hsPct,
          kostPct: null,
          fkFd: fp ? `${fp.openingKills || 0}/${fp.openingDeaths || 0}` : '',
          rpDelta: typeof fp?.rpDelta === 'number' && Math.abs(fp.rpDelta) < 500 ? fp.rpDelta : null,
          rpAfter: fp?.rpAfter ?? null,
          rankLabel: badge?.label || null,
          rankColor: badge?.color || null,
          operators: (fp?.operators || []).slice(0, 4).map((o) => o.name),
          roundPips: (loadedMatch.rounds || []).map((r) => {
            const rp = (r.players || []).find((x) => fp && x.profileId === fp.profileId);
            return { side: normSide(rp?.side) || 'attack', won: r.winnerTeam === myTeam };
          }),
          statsCcMatchId: matchId,
        });
      });
      actionsEl.querySelector('#btn-close-sb-modal')?.addEventListener('click', () => {
        if (onRequestClose) onRequestClose();
        else closeStatsCcMatchModal();
      });
      actionsEl.querySelector('#sb-inspect-rec')?.addEventListener('click', () => {
        closeStatsCcMatchModal();
        onInspectMatch?.(recKey);
      });
      actionsEl.querySelector('#sb-upload-rec')?.addEventListener('click', () => {
        closeStatsCcMatchModal();
        onUploadReplay?.({
          id: matchId,
          map: mapLabel,
          queue,
          scoreStr,
          dateLabel: formatDateTime(info?.startedAt || info?.endedAt),
        });
      });
      actionsEl.querySelector('#sb-copy-id')?.addEventListener('click', (e) => {
        const btn = e.currentTarget;
        navigator.clipboard?.writeText(matchId).then(() => {
          btn.textContent = 'Copied ✓';
          setTimeout(() => { btn.textContent = 'Copy ID'; }, 1400);
        }).catch(() => {});
      });
    }
  };

  let loadedMatch = null;
  let wasCached = false;
  let selectedRoundNum = null;

  renderHeader(preview);
  bodyEl.innerHTML = renderLoadingBody(preview);
  backdrop.classList.add('open');

  const apiUrl = state.effectiveApiUrl || '';
  if (!apiUrl) {
    bodyEl.innerHTML = renderErrorBody(new Error('Cloud Worker not configured.'), { matchId, apiUrl });
    bodyEl.querySelector('#sb-open-cloud')?.addEventListener('click', () => {
      closeStatsCcMatchModal();
      onOpenCloud?.();
    });
    return;
  }

  const paintMatch = () => {
    if (!loadedMatch) return;
    const { trackedHandles, activeHandles } = buildHandleSets(state);
    renderHeader(loadedMatch);
    bodyEl.innerHTML = renderScoreboardContent(loadedMatch, {
      cached: wasCached,
      state,
      selectedRoundNum,
      trackedHandles,
      activeHandles,
    });

    bodyEl.querySelectorAll('[data-sb-round]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rNum = Number(btn.dataset.sbRound);
        selectedRoundNum = selectedRoundNum === rNum ? null : rNum;
        paintMatch();
      });
    });
    bodyEl.querySelector('#sb-close-round')?.addEventListener('click', () => {
      selectedRoundNum = null;
      paintMatch();
    });
    bodyEl.querySelectorAll('[data-sb-open-prof]').forEach((el) => {
      el.addEventListener('click', () => {
        const name = el.dataset.sbOpenProf;
        closeStatsCcMatchModal();
        onOpenProfile?.(name);
      });
    });
  };

  const load = async (force = false) => {
    if (force) bodyEl.innerHTML = renderLoadingBody(preview);
    try {
      const res = await fetchStatsCcMatch(apiUrl, matchId, { force });
      if (seq !== activeRequestSeq) return;
      if (!res?.match) throw new Error('Match details payload was empty.');
      loadedMatch = res.match;
      wasCached = Boolean(res.cached);
      paintMatch();
    } catch (err) {
      if (seq !== activeRequestSeq) return;
      bodyEl.innerHTML = renderErrorBody(err, { matchId, apiUrl });
      bodyEl.querySelector('#sb-retry-btn')?.addEventListener('click', () => load(true));
      bodyEl.querySelector('#sb-open-cloud')?.addEventListener('click', () => {
        closeStatsCcMatchModal();
        onOpenCloud?.();
      });
    }
  };

  await load(false);
}
