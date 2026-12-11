// render-scout-modal.js — Pre-Match Opponent Quick-Scout Modal (#6)
// Looks up any Rainbow Six Siege player via stats.cc (Solo/Flex ranks, peak, K/D, recent form,
// Ubisoft ban/cheater check) and pairs it with your historical H2H match log encounters.

import { syncLiveRanks, checkCloudBans, getAllCachedStatsCcMatches } from './cloud.js?v=25';
import { computeScoutHistoryVsTarget, computePlayerProfile, renderRoleBadge } from './profiles.js?v=25';
import { renderRankIcon, rpToRank } from './storage.js?v=25';
import { renderRatingPill } from './analytics.js?v=25';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function cleanMapName(name) {
  return String(name || 'Unknown')
    .replace(/Y\d+$/i, '')
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

function rankColor(label) {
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

function resolveBadge(rp, explicitLabel) {
  if (explicitLabel && !/^no rank$/i.test(explicitLabel)) {
    return { label: explicitLabel, rp: Number.isFinite(rp) ? Math.round(rp) : 0, color: rankColor(explicitLabel) };
  }
  if (!rp || rp <= 0) return null;
  return rpToRank(rp);
}

let scoutSeq = 0;
let scoutWired = false;
let currentContext = null;

export function isScoutModalOpen() {
  return Boolean(document.getElementById('scout-modal')?.classList.contains('open'));
}

export function closeScoutModal() {
  scoutSeq++;
  document.getElementById('scout-modal')?.classList.remove('open');
}

function getActivePerspectiveObj(state) {
  const tracked = state.trackedProfiles || [];
  const name = state.matchLog?.perspective || state.activeProfile || tracked[0]?.name || '';
  if (!name) return null;
  return tracked.find((p) => p.name.toLowerCase() === name.toLowerCase()) || { name, aliases: [] };
}

function renderScoutResults(bodyEl, { query, platform, rankData, banRec, history, localProf, errorMsg, loading, cloudConnected }, callbacks) {
  if (loading) {
    bodyEl.innerHTML = `
      <div class="skel-stack" style="padding:4px 0">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
          <strong style="font-size:13.5px">Scouting <span class="mono" style="color:var(--atk)">${esc(query)}</span>…</strong>
          <span class="mono" style="font-size:11px;color:var(--text-muted)">stats.cc live lookup</span>
        </div>
        <div class="skel-hero skel-shimmer" style="height:92px"></div>
        <div class="skel-row skel-shimmer" style="height:56px"></div>
        <div class="skel-row skel-shimmer" style="height:56px"></div>
      </div>
    `;
    return;
  }

  if (!query) {
    bodyEl.innerHTML = `
      <div class="scout-empty">
        <div style="font-weight:600;color:var(--text-primary);font-size:14px;margin-bottom:4px">Pre-Match Opponent Quick-Scout</div>
        <div style="font-size:12.5px;color:var(--text-secondary);max-width:460px;line-height:1.5">
          Enter any Ubisoft, PlayStation, or Xbox username above to inspect their live Ranked Solo/Duo &amp; Flex rank, peak RP, recent form, Ubisoft ban status, and your past H2H record against them.
        </div>
        <div class="mono" style="font-size:11px;color:var(--text-muted);margin-top:8px">Tip: You can also type any username in <kbd>Ctrl+K</kbd> and hit Enter to scout instantly.</div>
      </div>
    `;
    return;
  }

  const solo = rankData?.queues?.solo || null;
  const flex = rankData?.queues?.flex || null;
  const soloBadge = solo ? resolveBadge(solo.rankPoints, solo.rankLabel) : null;
  const flexBadge = flex ? resolveBadge(flex.rankPoints, flex.rankLabel) : null;
  const mainBadge = soloBadge && flexBadge
    ? ((solo.rankPoints || 0) >= (flex.rankPoints || 0) ? soloBadge : flexBadge)
    : (soloBadge || flexBadge || resolveBadge(rankData?.rankPoints, rankData?.rankLabel));
  const bestRp = Math.max(
    Number(rankData?.rankPoints || 0),
    Number(solo?.rankPoints || 0),
    Number(flex?.rankPoints || 0),
  );
  const peakRp = Math.max(
    bestRp,
    Number(rankData?.maxRankPoints || 0),
    Number(solo?.maxRankPoints || 0),
    Number(flex?.maxRankPoints || 0),
  );
  const peakBadge = peakRp > 0 ? resolveBadge(peakRp, rankData?.maxRankLabel || solo?.maxRankLabel || flex?.maxRankLabel) : null;

  const isBanned = Boolean(banRec?.isCheatingBanned);
  const isFlagged = Boolean(!isBanned && banRec?.isCheatingFlagged);
  const wins = Number(rankData?.wins || 0);
  const losses = Number(rankData?.losses || 0);
  const wr = wins + losses > 0 ? Math.round((wins / (wins + losses)) * 100) : null;
  const kd = rankData && (rankData.kills || rankData.deaths)
    ? (rankData.deaths > 0 ? rankData.kills / rankData.deaths : rankData.kills)
    : null;
  const recent = Array.isArray(rankData?.recentMatches) ? rankData.recentMatches.slice(0, 8) : [];

  const opp = history?.asOpponent || { matches: 0, wins: 0, losses: 0 };
  const mate = history?.asTeammate || { matches: 0, wins: 0, losses: 0 };
  const encounters = history?.encounters || [];

  bodyEl.innerHTML = `
    ${errorMsg ? `
      <div class="scout-alert scout-alert-warn">
        <strong>Live stats.cc lookup unavailable:</strong> ${esc(errorMsg)}
        ${!cloudConnected ? '<button class="btn btn-xs" id="scout-open-cloud" style="margin-left:8px">Connect Cloud</button>' : ''}
      </div>
    ` : ''}

    <div class="scout-hero">
      <div class="scout-hero-left">
        ${mainBadge
          ? `<div class="scout-crest">${renderRankIcon(mainBadge.label, 52)}</div>`
          : `<div class="profile-avatar mono" style="width:50px;height:50px;font-size:17px">${esc(query.slice(0, 2).toUpperCase())}</div>`}
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <h3 style="margin:0;font-family:var(--font-display);font-size:20px">${esc(rankData?.name || query)}</h3>
            ${rankData?.level ? `<span class="tag tag-neutral mono">Lvl ${rankData.level}</span>` : ''}
            ${rankData?.topRankPosition > 0 ? `<span class="tag tag-atk mono">Champ #${rankData.topRankPosition}</span>` : ''}
            ${localProf?.role ? renderRoleBadge(localProf.role, { compact: true }) : ''}
            ${isBanned ? '<span class="tag tag-bad mono" title="Active Ubisoft cheating ban">UBISOFT BANNED</span>' : isFlagged ? '<span class="tag tag-warn mono" title="Flagged by third-party anti-cheat">FLAGGED</span>' : banRec ? '<span class="tag tag-good mono" title="No active cheating ban detected">CLEAN</span>' : ''}
          </div>
          <div class="mono" style="font-size:11.5px;color:var(--text-secondary);margin-top:4px;display:flex;gap:10px;flex-wrap:wrap;align-items:center">
            ${soloBadge ? `<span class="rank-inline">Solo: ${renderRankIcon(soloBadge.label, 15)}<strong style="color:${soloBadge.color}">${esc(soloBadge.label)}</strong> (${solo.rankPoints})</span>` : ''}
            ${flexBadge ? `<span class="rank-inline">Flex: ${renderRankIcon(flexBadge.label, 15)}<strong style="color:${flexBadge.color}">${esc(flexBadge.label)}</strong> (${flex.rankPoints})</span>` : ''}
            ${peakBadge ? `<span class="rank-inline" style="color:var(--text-muted)">Peak: ${renderRankIcon(peakBadge.label, 14)}<span style="color:${peakBadge.color}">${esc(peakBadge.label)}</span> (${peakRp})</span>` : ''}
            ${!soloBadge && !flexBadge && !rankData ? `<span>Platform: ${esc(platform.toUpperCase())} · Showing local match log data</span>` : ''}
          </div>
        </div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${localProf?.found ? `<button class="btn btn-sm btn-primary" id="scout-open-profile">Open Profile</button>` : ''}
        <a class="btn btn-sm btn-ghost" href="https://stats.cc/siege/${encodeURIComponent(rankData?.name || query)}" target="_blank" rel="noopener">stats.cc ↗</a>
      </div>
    </div>

    ${(rankData || localProf?.found) ? `
      <div class="stat-ribbon" style="grid-template-columns:repeat(4,minmax(0,1fr));margin-bottom:14px">
        <div class="stat-cell" style="padding:12px 14px">
          <div class="stat-label">Ranked K/D</div>
          <div class="stat-value" style="font-size:21px;color:${kd !== null ? (kd >= 1.15 ? 'var(--good)' : kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)') : 'var(--text-muted)'}">${kd !== null ? kd.toFixed(2) : (localProf?.found ? localProf.overall.kd.toFixed(2) : '—')}</div>
          <div class="stat-sub">${rankData && (rankData.kills || rankData.deaths) ? `${rankData.kills}K / ${rankData.deaths}D` : localProf?.found ? `${localProf.overall.kills}K / ${localProf.overall.deaths}D (.rec)` : 'No stats'}</div>
        </div>
        <div class="stat-cell" style="padding:12px 14px">
          <div class="stat-label">Season Win %</div>
          <div class="stat-value" style="font-size:21px;color:${wr !== null ? (wr >= 55 ? 'var(--good)' : wr < 45 ? 'var(--bad)' : 'var(--text-primary)') : 'var(--text-muted)'}">${wr !== null ? `${wr}%` : '—'}</div>
          <div class="stat-sub">${wins + losses > 0 ? `${wins}W–${losses}L` : 'Unplaced'}</div>
        </div>
        <div class="stat-cell" style="padding:12px 14px">
          <div class="stat-label">Replay Rating</div>
          <div class="stat-value" style="font-size:21px">${localProf?.found ? renderRatingPill(localProf.overall.ratingDetail, { label: rankData?.name || query }) : '—'}</div>
          <div class="stat-sub">${localProf?.found ? `${localProf.overall.kostPct.toFixed(0)}% KOST · ${localProf.overall.rounds}R` : 'Not in .rec logs'}</div>
        </div>
        <div class="stat-cell" style="padding:12px 14px">
          <div class="stat-label">Your H2H vs Them</div>
          <div class="stat-value" style="font-size:21px">${opp.matches > 0 ? `<span style="color:var(--good)">${opp.wins}W</span>–<span style="color:var(--bad)">${opp.losses}L</span>` : '—'}</div>
          <div class="stat-sub">${opp.matches > 0 ? `Your KD ${opp.myKd.toFixed(2)} · Theirs ${opp.targetKd.toFixed(2)}` : mate.matches > 0 ? `${mate.matches}× teammate (${mate.wins}W–${mate.losses}L)` : 'First meeting'}</div>
        </div>
      </div>
    ` : ''}

    ${recent.length > 0 ? `
      <div class="scout-section">
        <div class="scout-sec-head">
          <strong class="mono">RECENT RANKED FORM (LAST ${recent.length})</strong>
          <div class="home-form-strip">
            ${recent.map((rm) => {
              const w = rm.outcome === 'win';
              const l = rm.outcome === 'loss';
              return `<span class="form-pip ${w ? 'w' : l ? 'l' : ''}" title="${esc(cleanMapName(rm.map))} · ${rm.kills ?? 0}–${rm.deaths ?? 0}">${w ? 'W' : l ? 'L' : 'D'}</span>`;
            }).join('')}
          </div>
        </div>
        <div class="scout-recent-grid">
          ${recent.slice(0, 6).map((rm) => {
            const w = rm.outcome === 'win';
            const l = rm.outcome === 'loss';
            const k = Number(rm.kills ?? 0);
            const d = Number(rm.deaths ?? 0);
            const mkd = d > 0 ? k / d : k;
            const sc = Array.isArray(rm.scores) && rm.scores.length >= 2 ? `${rm.scores[0]}–${rm.scores[1]}` : '';
            return `
              <div class="scout-recent-row ${w ? 'res-win' : l ? 'res-loss' : ''}" ${rm.id ? `data-scout-cc="${esc(rm.id)}"` : ''} style="cursor:${rm.id ? 'pointer' : 'default'}">
                <span class="mono" style="font-weight:700;color:${w ? 'var(--good)' : l ? 'var(--bad)' : 'var(--text-secondary)'}">${w ? 'W' : l ? 'L' : 'D'}</span>
                <strong style="font-size:12px">${esc(cleanMapName(rm.map))}</strong>
                <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(sc)}</span>
                <span class="mono" style="margin-left:auto;font-size:11.5px;color:${mkd >= 1.1 ? 'var(--good)' : mkd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${k}–${d}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    ` : ''}

    ${encounters.length > 0 ? `
      <div class="scout-section">
        <div class="scout-sec-head">
          <strong class="mono">PAST ENCOUNTERS IN YOUR LOG (${encounters.length})</strong>
          <span class="mono" style="font-size:11px;color:var(--text-muted)">Click any match to inspect</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Role</th>
                <th>Map</th>
                <th>Result</th>
                <th class="num">Their K–D</th>
                <th class="num">Their Rating</th>
                <th class="num">Your K–D</th>
              </tr>
            </thead>
            <tbody>
              ${encounters.map((en) => `
                <tr class="scout-enc-row" ${en.matchKey ? `data-scout-rec="${esc(en.matchKey)}"` : en.matchId ? `data-scout-cc="${esc(en.matchId)}"` : ''} style="cursor:pointer">
                  <td><span class="tag ${en.relation === 'opponent' ? 'tag-bad' : en.relation === 'teammate' ? 'tag-def' : 'tag-neutral'}">${en.relation === 'opponent' ? 'OPP' : en.relation === 'teammate' ? 'ALLY' : 'LOBBY'}</span></td>
                  <td><strong>${esc(en.map)}</strong> <span class="mono" style="font-size:10.5px;color:var(--text-muted)">${esc(en.dateLabel)}</span></td>
                  <td class="mono" style="color:${en.result === 'W' ? 'var(--good)' : en.result === 'L' ? 'var(--bad)' : 'var(--text-secondary)'}">${en.result} · ${esc(en.scoreStr)}</td>
                  <td class="num mono">${en.targetKills}–${en.targetDeaths}</td>
                  <td class="num mono">${en.targetRating != null ? en.targetRating.toFixed(2) : '—'}</td>
                  <td class="num mono">${en.myKills != null ? `${en.myKills}–${en.myDeaths}` : '—'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    ` : ''}
  `;

  bodyEl.querySelector('#scout-open-cloud')?.addEventListener('click', () => {
    closeScoutModal();
    callbacks.onOpenCloud?.();
  });
  bodyEl.querySelector('#scout-open-profile')?.addEventListener('click', () => {
    closeScoutModal();
    callbacks.onOpenProfile?.(rankData?.name || query);
  });
  bodyEl.querySelectorAll('[data-scout-rec]').forEach((row) => {
    row.addEventListener('click', () => {
      closeScoutModal();
      callbacks.onInspectMatch?.(row.dataset.scoutRec);
    });
  });
  bodyEl.querySelectorAll('[data-scout-cc]').forEach((row) => {
    row.addEventListener('click', () => {
      closeScoutModal();
      callbacks.onOpenStatsCcMatch?.(row.dataset.scoutCc);
    });
  });
}

async function runScoutLookup(username, platform) {
  const ctx = currentContext;
  if (!ctx) return;
  const bodyEl = document.getElementById('scout-modal-body');
  if (!bodyEl) return;

  const clean = String(username || '').trim();
  if (!clean) {
    renderScoutResults(bodyEl, { query: '', platform, cloudConnected: Boolean(ctx.state.effectiveApiUrl) }, ctx);
    return;
  }

  const seq = ++scoutSeq;
  const apiUrl = ctx.state.effectiveApiUrl;
  const activePersp = getActivePerspectiveObj(ctx.state);
  const cachedCc = { ...getAllCachedStatsCcMatches(), ...(ctx.state.ccMatchDetails || {}) };
  const localProf = computePlayerProfile(ctx.state.dataset, { name: clean, aliases: [] }, {
    seasonFilter: ctx.state.seasonFilter || 'all',
    rpStore: ctx.state.rpStore,
  });

  renderScoutResults(bodyEl, { query: clean, platform, loading: true, cloudConnected: Boolean(apiUrl) }, ctx);

  let rankData = ctx.state.liveRanks?.[clean.toLowerCase()] || null;
  let banRec = null;
  let errorMsg = '';

  if (apiUrl) {
    try {
      const res = await syncLiveRanks(apiUrl, [clean], platform, { refresh: true });
      if (seq !== scoutSeq) return;
      const found = (res?.ranks || []).find((r) => r && r.ok !== false && !r.error);
      if (found) {
        rankData = found;
      } else {
        const errItem = (res?.ranks || [])[0];
        if (!rankData) errorMsg = errItem?.error || `No stats.cc profile found for "${clean}" on ${platform}.`;
      }
    } catch (err) {
      if (seq !== scoutSeq) return;
      if (!rankData) errorMsg = err?.message || 'Failed to reach stats.cc proxy.';
    }

    const pid = rankData?.profileId || '';
    if (pid) {
      const cachedBan = ctx.state.banCache?.byProfileId?.[pid.toLowerCase()];
      if (cachedBan) {
        banRec = cachedBan;
      } else {
        try {
          const bRes = await checkCloudBans(apiUrl, [pid], { includeTimeline: false });
          if (seq !== scoutSeq) return;
          banRec = bRes?.results?.[pid.toLowerCase()] || null;
        } catch {
          // Ban check is optional — ignore transient rate-limit failures
        }
      }
    }
  } else if (!rankData) {
    errorMsg = 'Cloud Worker is not connected yet — connect in Cloud & Sync for live stats.cc scouting.';
  }

  if (seq !== scoutSeq) return;
  const history = computeScoutHistoryVsTarget(ctx.state.dataset, activePersp, rankData?.name || clean, rankData?.profileId || '', cachedCc);
  renderScoutResults(bodyEl, {
    query: clean,
    platform,
    rankData,
    banRec,
    history,
    localProf,
    errorMsg,
    loading: false,
    cloudConnected: Boolean(apiUrl),
  }, ctx);
}

export function openScoutModal({
  initialQuery = '',
  platform = 'uplay',
  state,
  onInspectMatch,
  onOpenProfile,
  onOpenStatsCcMatch,
  onOpenCloud,
}) {
  const modal = document.getElementById('scout-modal');
  const input = document.getElementById('scout-input');
  const platSel = document.getElementById('scout-platform');
  const form = document.getElementById('scout-form');
  const bodyEl = document.getElementById('scout-modal-body');
  if (!modal || !input || !bodyEl) return;

  currentContext = { state, onInspectMatch, onOpenProfile, onOpenStatsCcMatch, onOpenCloud };

  if (!scoutWired) {
    scoutWired = true;
    document.getElementById('btn-close-scout-modal')?.addEventListener('click', closeScoutModal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeScoutModal();
    });
    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      runScoutLookup(input.value, platSel?.value || 'uplay');
    });
  }

  if (platSel) platSel.value = platform || 'uplay';
  input.value = String(initialQuery || '').trim();
  modal.classList.add('open');

  if (input.value) {
    runScoutLookup(input.value, platSel?.value || 'uplay');
  } else {
    renderScoutResults(bodyEl, { query: '', platform: platSel?.value || 'uplay', cloudConnected: Boolean(state.effectiveApiUrl) }, currentContext);
    requestAnimationFrame(() => input.focus());
  }
}
