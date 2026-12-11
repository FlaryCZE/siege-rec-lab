// render-profiles.js — Decluttered Multi-Alias Player Profiles with sub-tabs
// (Overview & Splits | Ranked & RP Log | Squad & Radar | Combat DNA),
// interactive RP Progression SVG chart, Ranked Sessions, Squad Chemistry, and Cheater/Rollback Radar.

import {
  computePlayerProfile,
  getAllKnownPlayers,
  computeRankedSessions,
  computeSquadChemistry,
  evaluateCheaterRadar,
  computeTradeAndComboSynergy,
  computeVsLobbyRankBreakdown,
  renderRoleBadge,
} from './profiles.js?v=25';
import { formatRatingTooltip, renderRatingPill, registerRatingPopover, renderAwardBadge } from './analytics.js?v=25';
import { allProfileHandles, renderRankIcon, rpToRank, getRankProgress } from './storage.js?v=25';
import { renderOperatorIcon } from './operators.js?v=25';
import { getAllCachedStatsCcMatches } from './cloud.js?v=25';
import { profileSubtabHref } from './router.js?v=25';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function getProfileLiveRanks(profileObj, liveRanks) {
  if (!liveRanks || typeof liveRanks !== 'object') return [];
  const handles = allProfileHandles(profileObj);
  const out = [];
  for (const h of handles) {
    const data = liveRanks[h.toLowerCase()];
    if (data) out.push({ handle: h, data });
  }
  return out;
}

function formatShortTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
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

function cleanMapSlug(slug) {
  return String(slug || 'Unknown')
    .replace(/Y\d+$/i, '')
    .split(/[-_]/)
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

function formatVerifiedRpBadge(rpDelta, rpAfter, isPlacement) {
  const placement = Boolean(isPlacement) || (rpDelta !== null && rpDelta !== undefined && Math.abs(rpDelta) >= 500);
  if (placement) {
    return `<span class="rp-pill rp-pill-placed mono">PLACED${rpAfter ? ` · ${rpAfter}` : ''}</span>`;
  }
  if (rpDelta !== null && rpDelta !== undefined && Number.isFinite(rpDelta) && (rpDelta !== 0 || (rpAfter || 0) > 0)) {
    const cls = rpDelta > 0 ? 'rp-pill-pos' : rpDelta < 0 ? 'rp-pill-neg' : 'rp-pill-neutral';
    return `<span class="rp-pill ${cls} mono">${rpDelta > 0 ? '+' : ''}${rpDelta} RP</span>`;
  }
  if (rpAfter === 0) {
    return `<span class="rp-pill rp-pill-neutral mono">Unplaced</span>`;
  }
  return '<span style="color:var(--text-muted)">—</span>';
}

function getSafeLastDelta(data) {
  if (!data) return null;
  if (typeof data.lastDelta === 'number' && Math.abs(data.lastDelta) < 500 && data.lastDelta !== 0) {
    return data.lastDelta;
  }
  const snaps = Array.isArray(data.snapshots) ? [...data.snapshots].reverse() : [];
  const valid = snaps.find((s) => typeof s.delta === 'number' && s.delta !== 0 && Math.abs(s.delta) < 500);
  return valid ? valid.delta : null;
}

function extractQueues(data) {
  if (!data) return { solo: null, flex: null };
  if (data.queues) return data.queues;
  const primary = {
    rankLabel: data.rankLabel,
    maxRankLabel: data.maxRankLabel,
    rankPoints: data.rankPoints,
    maxRankPoints: data.maxRankPoints,
    topRankPosition: data.topRankPosition,
  };
  const isSolo = /solo/i.test(data.queueType || '');
  return isSolo ? { solo: primary, flex: null } : { solo: null, flex: primary };
}

export function renderProfilesView(container, args) {
  const {
    dataset,
    state,
    onSelectProfile,
    onSelectSubTab,
    onAddTracked,
    onRemoveTracked,
    onAddAlias,
    onRemoveAlias,
    onSetSeason,
    onInspectMatch,
    onOpenPlayerHeatmap,
    onOpenFirstDeathsHeatmap,
    onShareProfileCard,
    onPickFolder,
    onSyncLiveRank,
    onOpenCloud,
    onOpenStatsCcMatch,
    onUploadReplayForMatch,
    onScanCheaterRadar,
    onScoutPlayer,
  } = args;

  const tracked = state.trackedProfiles || [];
  const knownPlayers = getAllKnownPlayers(dataset);
  const seasonFilter = state.seasonFilter || 'all';
  const liveRanks = state.liveRanks || {};
  const cloudConnected = Boolean(state.effectiveApiUrl);

  const activeQuery = state.activeProfile || tracked[0]?.name || knownPlayers[0]?.name || 'Flary.RJCT';
  const trackedMatch = tracked.find((p) =>
    p.name.toLowerCase() === activeQuery.toLowerCase() ||
    (p.aliases || []).some((a) => a.toLowerCase() === activeQuery.toLowerCase()));
  const activeProfileObj = trackedMatch || { name: activeQuery, aliases: [] };
  state.activeProfile = activeProfileObj.name;
  const isPinned = Boolean(trackedMatch);

  if (!state.profileSubTab) state.profileSubTab = 'overview';
  if (!state.profileQueueFilter) state.profileQueueFilter = 'all';

  const trackedSummaries = tracked.map((profObj) => ({
    profObj,
    stats: computePlayerProfile(dataset, profObj, { seasonFilter, rpStore: state.rpStore }),
    live: getProfileLiveRanks(profObj, liveRanks),
  }));

  const profile = computePlayerProfile(dataset, activeProfileObj, { seasonFilter, rpStore: state.rpStore });
  const activeLiveRanks = getProfileLiveRanks(activeProfileObj, liveRanks);

  // Build unified Recent Ranked Games list (Solo/Duo + Flex) across all handles of this profile
  const allCcGames = [];
  for (const { handle, data } of activeLiveRanks) {
    for (const rm of data.recentMatches || []) {
      const queue = rm.queue || (rm.playlist === 'ranked-solo' ? 'solo' : 'flex');
      allCcGames.push({ ...rm, queue, account: data.name || handle });
    }
  }
  allCcGames.sort((a, b) => Date.parse(b.startedAt || b.endedAt || 0) - Date.parse(a.startedAt || a.endedAt || 0));

  const ccDetailsMap = getAllCachedStatsCcMatches();
  const mergedCcDetails = { ...ccDetailsMap, ...(state.ccMatchDetails || {}) };
  const sessionInfo = computeRankedSessions(allCcGames);
  const squadInfo = computeSquadChemistry(dataset, activeProfileObj, mergedCcDetails, allCcGames);
  const radarInfo = evaluateCheaterRadar(dataset, activeProfileObj, allCcGames, mergedCcDetails, state.banCache?.byProfileId || {});
  const synergyInfo = computeTradeAndComboSynergy(dataset, activeProfileObj, { seasonFilter });
  const vsLobbyInfo = computeVsLobbyRankBreakdown(dataset, activeProfileObj, {
    seasonFilter,
    ccMatchDetailsMap: mergedCcDetails,
    liveRanks,
    ccToRecKey: state.ccToRecKey || {},
  });

  const subTab = state.profileSubTab;
  const qFilter = state.profileQueueFilter;

  // Resolve headline rank emblem & subtle accent color for active profile banner
  let heroBestRp = 0;
  let heroBestLabel = null;
  for (const { data } of activeLiveRanks) {
    const cands = [
      { rp: Number(data.rankPoints || 0), label: data.rankLabel },
      { rp: Number(data.queues?.solo?.rankPoints || 0), label: data.queues?.solo?.rankLabel },
      { rp: Number(data.queues?.flex?.rankPoints || 0), label: data.queues?.flex?.rankLabel },
    ];
    for (const c of cands) {
      if (c.rp > heroBestRp) { heroBestRp = c.rp; heroBestLabel = c.label; }
    }
  }
  const heroRankBadge = heroBestRp > 0 ? resolveRankBadge(heroBestRp, heroBestLabel) : null;
  const heroRankProg = heroBestRp > 0 ? getRankProgress(heroBestRp, heroRankBadge?.label) : null;
  const heroTint = heroRankBadge?.color && !heroRankBadge.label?.toLowerCase().includes('diamond')
    ? heroRankBadge.color
    : '#38bdf8';

  container.innerHTML = `
    <!-- Compact Tracked Squad Switcher -->
    <div class="squad-switcher">
      <div class="squad-tabs">
        ${trackedSummaries.map(({ profObj, stats, live }) => {
          const active = profObj.name.toLowerCase() === activeProfileObj.name.toLowerCase();
          let bestRp = 0;
          let bestLabel = null;
          for (const { data } of live) {
            const cands = [
              { rp: Number(data.rankPoints || 0), label: data.rankLabel },
              { rp: Number(data.queues?.solo?.rankPoints || 0), label: data.queues?.solo?.rankLabel },
              { rp: Number(data.queues?.flex?.rankPoints || 0), label: data.queues?.flex?.rankLabel },
            ];
            for (const c of cands) {
              if (c.rp > bestRp) { bestRp = c.rp; bestLabel = c.label; }
            }
          }
          const liveBadge = bestRp > 0 ? resolveRankBadge(bestRp, bestLabel) : null;
          return `
            <div class="squad-tab ${active ? 'active' : ''}" data-select-prof="${esc(profObj.name)}" title="${profObj.aliases?.length ? `aka ${esc(profObj.aliases.join(', '))}` : esc(profObj.name)}">
              ${liveBadge
                ? `<span class="squad-tab-ico">${renderRankIcon(liveBadge.label, 20)}</span>`
                : `<span class="squad-tab-mono mono">${esc(profObj.name.slice(0, 2).toUpperCase())}</span>`}
              <div class="squad-tab-copy">
                <strong class="squad-tab-name">${esc(profObj.name)}</strong>
                <span class="mono squad-tab-meta">
                  ${liveBadge ? `<span style="color:${liveBadge.color}">${bestRp} RP</span>` : ''}
                  ${liveBadge && stats.found ? ' · ' : ''}
                  ${stats.found ? `${stats.overall.kd.toFixed(2)} KD` : (!liveBadge ? 'No data' : '')}
                </span>
              </div>
              <button class="btn-unpin squad-tab-x" data-unpin-prof="${esc(profObj.name)}" title="Untrack">✕</button>
            </div>
          `;
        }).join('')}
      </div>

      <form id="prof-add-form" class="squad-add-form">
        <input id="prof-add-input" class="toolbar-control" list="known-players-dl" type="text" placeholder="+ Track player…" style="width:160px" />
        <datalist id="known-players-dl">
          ${knownPlayers.map((kp) => `<option value="${esc(kp.name)}"></option>`).join('')}
        </datalist>
        <button type="submit" class="btn btn-sm">Track</button>
      </form>
    </div>

    <!-- Unified Pro Player Hero Banner -->
    <div class="profile-banner" style="--hero-tint:${heroTint}">
      <div class="profile-banner-top">
        <div class="profile-hero-left">
          ${heroRankBadge
            ? `<div class="profile-rank-crest" title="${esc(heroRankBadge.label)} (${heroBestRp} RP)">${renderRankIcon(heroRankBadge.label, 52)}</div>`
            : `<div class="profile-avatar mono">${esc(activeProfileObj.name.slice(0, 2).toUpperCase())}</div>`}
          <div class="profile-identity">
            <div class="profile-name-row">
              <h2 class="profile-name">${esc(activeProfileObj.name)}</h2>
              ${profile.role ? renderRoleBadge(profile.role) : ''}
              ${seasonFilter !== 'all' ? `<button class="match-flag flag-def" id="prof-clear-season" style="cursor:pointer">${esc(seasonFilter)} ✕</button>` : ''}
            </div>
            <div class="profile-sub-row">
              ${profile.found ? `
                <span class="mono"><strong style="color:var(--good)">${profile.matchesWon}W</strong>–<strong style="color:var(--bad)">${profile.matchesLost}L</strong> (${profile.matchWinPct.toFixed(0)}%)</span>
                <span>·</span>
                <span class="mono">${profile.matchesCount}M · ${profile.overall.rounds}R</span>
                ${profile.mvpCount > 0 ? `<span>·</span><span class="mono" style="display:inline-flex;align-items:center;gap:4px">${renderAwardBadge('MVP', { compact: true })}<strong>${profile.mvpCount}×</strong></span>` : ''}
                ${profile.svpCount > 0 ? `<span>·</span><span class="mono" style="display:inline-flex;align-items:center;gap:4px">${renderAwardBadge('SVP', { compact: true })}<strong>${profile.svpCount}×</strong></span>` : ''}
              ` : '<span style="color:var(--text-muted)">No local replay telemetry yet</span>'}
              ${(activeProfileObj.aliases || []).map((al) => `
                <span>·</span>
                <span class="profile-alias-chip">aka ${esc(al)} ${isPinned ? `<button class="alias-x" data-del-alias="${esc(al)}" title="Unlink alt">✕</button>` : ''}</span>
              `).join('')}
              ${isPinned ? `
                <button type="button" class="alias-toggle-btn" id="prof-alias-toggle" title="Link an alt Ubisoft username to merge its replays &amp; RP into this profile">+ Link alt</button>
                <form id="prof-alias-form" class="alias-inline-form">
                  <input id="prof-alias-input" type="text" placeholder="Alt username…" style="width:130px;height:24px;padding:0 7px;font-size:11.5px" />
                  <button type="submit" class="btn btn-xs">Add</button>
                  <button type="button" class="btn btn-xs btn-ghost" id="prof-alias-cancel" title="Cancel">✕</button>
                </form>
              ` : ''}
            </div>
          </div>
        </div>

        <div class="profile-hero-actions">
          ${cloudConnected
            ? `<button class="btn btn-sm btn-primary" id="prof-sync-rank" ${state.rankSyncing ? 'disabled' : ''}>${state.rankSyncing ? 'Syncing…' : 'Sync Rank'}</button>`
            : `<button class="btn btn-sm btn-primary" id="prof-open-cloud">Connect Rank</button>`}
          ${(profile.found || activeLiveRanks.length > 0) ? `<button class="btn btn-sm" id="prof-share-card" title="Generate Discord-ready Season Flex PNG card">Share Card</button>` : ''}
          ${profile.found ? `<button class="btn btn-sm btn-ghost" id="prof-open-hm">Heatmap</button>` : ''}
          <button class="btn btn-sm btn-ghost" id="prof-pin-toggle" title="${isPinned ? 'Untrack player' : 'Track player'}">${isPinned ? '★' : '☆'}</button>
        </div>
      </div>

      ${heroRankProg ? `
        <div class="rank-prog-wrap rank-prog-banner">
          <div class="rank-prog-edge mono">
            ${renderRankIcon(heroRankProg.curLabel, 18)}
            <strong style="color:${heroRankProg.color}">${esc(heroRankProg.curLabel)}</strong>
            <span style="color:var(--text-muted)">${heroRankProg.rp} RP</span>
          </div>
          <div class="rank-prog-track" title="${heroRankProg.isTopTier ? 'Top Tier Achieved' : `${heroRankProg.pct}% to ${heroRankProg.nextLabel}`}">
            <span class="rank-prog-fill" style="width:${heroRankProg.pct}%;background:${heroRankProg.color}"></span>
          </div>
          <div class="rank-prog-edge mono">
            ${heroRankProg.isTopTier
              ? `<span style="color:${heroRankProg.color};font-weight:700">MAX TIER</span>`
              : `<span style="color:var(--text-secondary)"><strong>${heroRankProg.rpToNext}</strong> RP to <span style="color:${heroRankProg.nextColor}">${esc(heroRankProg.nextLabel)}</span></span>${renderRankIcon(heroRankProg.nextLabel, 18)}`}
          </div>
        </div>
      ` : ''}

      ${activeLiveRanks.length > 0 ? renderLiveRankCards(activeProfileObj, activeLiveRanks) : ''}

      <!-- Clean Underline Sub-Navigation -->
      <div class="subtab-bar">
        <div class="subtabs">
          <a class="subtab-btn ${subTab === 'overview' ? 'active' : ''}" href="${esc(profileSubtabHref(activeProfileObj.name, 'overview', seasonFilter))}" data-prof-subtab="overview">Overview</a>
          <a class="subtab-btn ${subTab === 'ranked' ? 'active' : ''}" href="${esc(profileSubtabHref(activeProfileObj.name, 'ranked', seasonFilter))}" data-prof-subtab="ranked">
            Ranked &amp; RP
            ${allCcGames.length > 0 ? `<span class="subtab-count mono">${allCcGames.length}</span>` : ''}
          </a>
          <a class="subtab-btn ${subTab === 'squad' ? 'active' : ''}" href="${esc(profileSubtabHref(activeProfileObj.name, 'squad', seasonFilter))}" data-prof-subtab="squad">
            Squad &amp; Radar
            ${radarInfo.flaggedMatchCount > 0 ? `<span class="subtab-count subtab-count-bad mono">${radarInfo.flaggedMatchCount}</span>` : ''}
          </a>
          <a class="subtab-btn ${subTab === 'dna' ? 'active' : ''}" href="${esc(profileSubtabHref(activeProfileObj.name, 'dna', seasonFilter))}" data-prof-subtab="dna">Combat DNA</a>
        </div>
        ${activeLiveRanks.length > 0 ? `
          <span class="subtab-credit">
            Live RP via <a href="https://stats.cc" target="_blank" rel="noopener">stats.cc</a>
          </span>
        ` : ''}
      </div>
    </div>

    ${subTab === 'ranked'
      ? renderRankedAndRpTab(profile, activeLiveRanks, allCcGames, state, qFilter, sessionInfo)
      : subTab === 'squad'
        ? renderSquadAndRadarTab(activeProfileObj, squadInfo, radarInfo, synergyInfo, state, cloudConnected, allCcGames)
        : !profile.found
          ? renderNoReplaysCard(activeProfileObj, dataset, seasonFilter)
          : subTab === 'dna'
            ? renderCombatDnaTab(profile)
            : renderOverviewSubTab(profile, activeLiveRanks, vsLobbyInfo, activeProfileObj)}
  `;

  // Wire events
  container.querySelector('#prof-add-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = container.querySelector('#prof-add-input');
    const val = inp?.value.trim();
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

  container.querySelectorAll('[data-prof-subtab]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      const nextSub = btn.dataset.profSubtab;
      if (onSelectSubTab) {
        onSelectSubTab(nextSub);
      } else {
        state.profileSubTab = nextSub;
        renderProfilesView(container, args);
      }
    });
  });

  container.querySelectorAll('[data-prof-queue]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.profileQueueFilter = btn.dataset.profQueue;
      renderProfilesView(container, args);
    });
  });

  container.querySelector('#prof-scan-bans')?.addEventListener('click', () => {
    onScanCheaterRadar?.(activeProfileObj, allCcGames);
  });

  container.querySelector('#prof-import-btn')?.addEventListener('click', onPickFolder);
  container.querySelector('#prof-clear-season')?.addEventListener('click', () => onSetSeason('all'));
  container.querySelector('#prof-open-cloud')?.addEventListener('click', () => onOpenCloud?.());
  container.querySelector('#prof-sync-rank')?.addEventListener('click', () => {
    onSyncLiveRank?.(allProfileHandles(activeProfileObj));
  });
  container.querySelector('#prof-open-hm')?.addEventListener('click', () => onOpenPlayerHeatmap(activeProfileObj));
  container.querySelector('#prof-share-card')?.addEventListener('click', () => {
    onShareProfileCard?.(activeProfileObj, profile, activeLiveRanks);
  });
  container.querySelectorAll('[data-open-fd-hm]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onOpenFirstDeathsHeatmap?.(activeProfileObj, btn.dataset.openFdHm || synergyInfo.topFirstDeathMap || null);
    });
  });
  container.querySelector('#prof-pin-toggle')?.addEventListener('click', () => {
    if (isPinned) onRemoveTracked(activeProfileObj.name);
    else onAddTracked(activeProfileObj.name);
  });

  const aliasToggle = container.querySelector('#prof-alias-toggle');
  const aliasForm = container.querySelector('#prof-alias-form');
  const aliasCancel = container.querySelector('#prof-alias-cancel');
  aliasToggle?.addEventListener('click', () => {
    aliasToggle.style.display = 'none';
    aliasForm?.classList.add('open');
    container.querySelector('#prof-alias-input')?.focus();
  });
  aliasCancel?.addEventListener('click', () => {
    aliasForm?.classList.remove('open');
    if (aliasToggle) aliasToggle.style.display = '';
  });

  aliasForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = container.querySelector('#prof-alias-input');
    const val = inp?.value.trim();
    if (!val) return;
    onAddAlias(activeProfileObj.name, val);
    inp.value = '';
  });

  container.querySelectorAll('[data-del-alias]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onRemoveAlias(activeProfileObj.name, btn.dataset.delAlias);
    });
  });

  container.querySelectorAll('[data-filter-season]').forEach((el) => {
    el.addEventListener('click', () => onSetSeason(el.dataset.filterSeason));
  });

  const ccGameById = new Map(allCcGames.map((g) => [g.id, g]));
  container.querySelectorAll('[data-open-cc-match]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-inspect-match]') || e.target.closest('[data-upload-cc-match]') || e.target.closest('a')) return;
      e.stopPropagation();
      const id = el.dataset.openCcMatch;
      if (!id) return;
      onOpenStatsCcMatch?.(id, ccGameById.get(id) || null);
    });
  });

  container.querySelectorAll('[data-upload-cc-match]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = el.dataset.uploadCcMatch;
      const g = ccGameById.get(id);
      if (!g) { onUploadReplayForMatch?.({ id }); return; }
      const scores = Array.isArray(g.scores) && g.scores.length >= 2 ? g.scores : null;
      const scoreStr = scores
        ? (g.outcome === 'win' ? `${Math.max(scores[0], scores[1])} – ${Math.min(scores[0], scores[1])}`
          : g.outcome === 'loss' ? `${Math.min(scores[0], scores[1])} – ${Math.max(scores[0], scores[1])}`
          : `${scores[0]} – ${scores[1]}`)
        : '';
      onUploadReplayForMatch?.({
        id,
        map: cleanMapSlug(g.map),
        queue: g.queue,
        scoreStr,
        dateLabel: formatShortTime(g.startedAt || g.endedAt),
      });
    });
  });

  container.querySelectorAll('[data-inspect-match]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-open-cc-match]') || e.target.closest('[data-upload-cc-match]') || e.target.closest('[data-rating-pop]')) return;
      e.stopPropagation();
      onInspectMatch(el.dataset.inspectMatch);
    });
  });

  container.querySelectorAll('[data-scout-player]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const target = btn.dataset.scoutPlayer;
      if (target) onScoutPlayer?.(target);
    });
  });
}

function renderLiveRankCards(profileObj, activeLiveRanks) {
  return `
    <div class="live-rank-grid">
      ${activeLiveRanks.map(({ handle, data }) => {
        const queues = extractQueues(data);
        const soloBadge = queues.solo ? resolveRankBadge(queues.solo.rankPoints, queues.solo.rankLabel) : null;
        const flexBadge = queues.flex ? resolveRankBadge(queues.flex.rankPoints, queues.flex.rankLabel) : null;
        const cur = resolveRankBadge(data.rankPoints, data.rankLabel);
        const bestPeakRp = Math.max(
          Number(data.maxRankPoints || 0),
          Number(data.rankPoints || 0),
          Number(queues.solo?.maxRankPoints || 0),
          Number(queues.solo?.rankPoints || 0),
          Number(queues.flex?.maxRankPoints || 0),
          Number(queues.flex?.rankPoints || 0),
        );
        const bestPeakLabel = bestPeakRp === Number(queues.solo?.maxRankPoints || 0) && queues.solo?.maxRankLabel
          ? queues.solo.maxRankLabel
          : bestPeakRp === Number(queues.flex?.maxRankPoints || 0) && queues.flex?.maxRankLabel
            ? queues.flex.maxRankLabel
            : bestPeakRp === Number(queues.solo?.rankPoints || 0) && queues.solo?.rankLabel
              ? queues.solo.rankLabel
              : data.maxRankLabel;
        const peak = resolveRankBadge(bestPeakRp, bestPeakLabel);
        const kd = data.deaths > 0 ? (data.kills / data.deaths) : data.kills;
        const totalM = (data.wins || 0) + (data.losses || 0);
        const winPct = totalM > 0 ? (data.wins / totalM) * 100 : 0;
        const delta = getSafeLastDelta(data);
        const deltaStr = delta !== null ? `${delta > 0 ? '+' : ''}${delta} RP` : '—';
        const deltaCol = delta > 0 ? 'var(--good)' : delta < 0 ? 'var(--bad)' : 'var(--text-muted)';
        const pastSeasons = Array.isArray(data.seasonRanks) ? data.seasonRanks.slice(1, 4) : [];
        const metaLine = [
          data.seasonId || '',
          data.seasonName && data.seasonName !== data.seasonId ? data.seasonName : '',
          data.level ? `Lvl ${data.level}` : '',
          `Updated ${formatShortTime(data.fetchedAt)}`,
        ].filter(Boolean).join(' · ');

        const headlineBadge = soloBadge && flexBadge
          ? ((queues.solo?.rankPoints || 0) >= (queues.flex?.rankPoints || 0) ? soloBadge : flexBadge)
          : (soloBadge || flexBadge || cur);

        const isSameSingle = activeLiveRanks.length === 1 && handle.toLowerCase() === profileObj.name.toLowerCase();
        const cardHeading = isSameSingle
          ? `${data.seasonId || 'Ranked'}${data.seasonName && data.seasonName !== data.seasonId ? ` · ${data.seasonName}` : ''}`
          : (data.name || handle);
        const cardSubline = isSameSingle
          ? [data.level ? `Lvl ${data.level}` : '', `Updated ${formatShortTime(data.fetchedAt)}`].filter(Boolean).join(' · ')
          : metaLine;

        const soloInfo = soloBadge
          ? { badge: soloBadge, rp: queues.solo.rankPoints }
          : (cur && /solo/i.test(data.queueType || '') ? { badge: cur, rp: data.rankPoints } : null);
        const flexInfo = flexBadge
          ? { badge: flexBadge, rp: queues.flex.rankPoints }
          : (cur && !/solo/i.test(data.queueType || '') ? { badge: cur, rp: data.rankPoints } : null);

        return `
          <div class="live-rank-strip">
            <div class="live-rank-strip-head">
              <div class="live-rank-strip-meta">
                <strong>${esc(cardHeading)}</strong>
                ${handle.toLowerCase() !== profileObj.name.toLowerCase() ? '<span class="match-flag flag-warn">Alt</span>' : ''}
                ${data.topRankPosition > 0 ? `<span class="match-flag flag-atk">Champ #${data.topRankPosition}</span>` : ''}
                <span class="mono live-rank-strip-sub">${esc(cardSubline)}</span>
              </div>
              <div class="live-rank-queues">
                <div class="queue-pill">
                  <span class="queue-pill-lbl">Solo/Duo</span>
                  ${soloInfo
                    ? `<span class="rank-inline mono" style="color:${soloInfo.badge.color};font-weight:600">${renderRankIcon(soloInfo.badge.label, 18)}${esc(soloInfo.badge.label)} <span style="color:var(--text-secondary)">${soloInfo.rp}</span></span>`
                    : '<span class="mono" style="color:var(--text-muted)">Unplaced</span>'}
                </div>
                <div class="queue-pill">
                  <span class="queue-pill-lbl">Flex</span>
                  ${flexInfo
                    ? `<span class="rank-inline mono" style="color:${flexInfo.badge.color};font-weight:600">${renderRankIcon(flexInfo.badge.label, 18)}${esc(flexInfo.badge.label)} <span style="color:var(--text-secondary)">${flexInfo.rp}</span></span>`
                    : '<span class="mono" style="color:var(--text-muted)">Unplaced</span>'}
                </div>
              </div>
            </div>

            <div class="live-rank-metrics">
              <div class="mini-stat">
                <span>Peak Rank</span>
                <strong class="mono rank-inline" style="color:${peak?.color || 'var(--text-primary)'}">${peak ? `${renderRankIcon(peak.label, 18)}${esc(peak.label)} (${bestPeakRp})` : '—'}</strong>
              </div>
              <div class="mini-stat">
                <span>Last Match Δ</span>
                <strong class="mono" style="color:${deltaCol}">${deltaStr}</strong>
              </div>
              <div class="mini-stat">
                <span>Season W–L</span>
                <strong class="mono">${data.wins}W–${data.losses}L <span style="font-size:11px;color:var(--text-muted)">(${winPct.toFixed(0)}%)</span></strong>
              </div>
              <div class="mini-stat">
                <span>Ranked K/D</span>
                <strong class="mono" style="color:${kd >= 1.1 ? 'var(--good)' : kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${kd.toFixed(2)} <span style="font-size:11px;color:var(--text-muted)">(${data.kills}/${data.deaths})</span></strong>
              </div>
            </div>

            ${pastSeasons.length > 0 ? `
              <div class="rp-snap-strip">
                <span class="mono" style="font-size:10.5px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">History</span>
                ${pastSeasons.map((sr) => {
                  const col = rankColorForLabel(sr.rankLabel);
                  return `<span class="rp-snap-chip rank-inline mono" style="color:${col}">${renderRankIcon(sr.rankLabel || 'Unranked', 15)}${esc(sr.season)} · ${esc(sr.rankLabel || 'Unranked')}${sr.rankPoints ? ` (${sr.rankPoints})` : ''}</span>`;
                }).join('')}
              </div>
            ` : ''}

            ${data.updateQueued ? `
              <div class="mono" style="font-size:11px;color:var(--atk)">
                ↻ Ubisoft refresh queued on stats.cc — click <strong>Sync Rank</strong> again in ~10s for newest matches.
              </div>
            ` : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderNoReplaysCard(activeProfileObj, dataset, seasonFilter) {
  return `
    <div class="panel">
      <div class="panel-body" style="padding:32px 20px;text-align:center">
        <h3 style="margin:0 0 6px 0;font-family:var(--font-display);font-size:18px">No Replay Telemetry for ${esc(activeProfileObj.name)}</h3>
        <p style="margin:0 auto 16px;max-width:480px;color:var(--text-secondary);font-size:13px">
          ${dataset.matches.length === 0
            ? 'Import your MatchReplay folder to unlock round-by-round telemetry, heatmaps, and Combat DNA — or switch to the <strong>Ranked &amp; RP Log</strong> tab above to view live stats.cc games.'
            : `No imported replays in ${seasonFilter === 'all' ? 'the log' : esc(seasonFilter)} contain ${esc(activeProfileObj.name)}.`}
        </p>
        <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap">
          ${seasonFilter !== 'all' ? `<button class="btn btn-sm" id="prof-clear-season">Show All Seasons</button>` : ''}
          <button class="btn btn-primary btn-sm" id="prof-import-btn">Import MatchReplay Folder</button>
        </div>
      </div>
    </div>
  `;
}

function renderOverviewSubTab(p, activeLiveRanks, vsLobbyInfo = null, activeProfileObj = null) {
  const ov = p.overall;
  const atk = p.attack;
  const def = p.defense;
  const profName = activeProfileObj?.name || p.player || 'Player';
  const profRatingPopId = registerRatingPopover(ov.ratingDetail, {
    label: `${profName} — Overall`,
    sub: `${p.matchesCount} matches · ${ov.rounds} rounds · 9-factor .rec telemetry`,
  });

  // Map season code -> best stats.cc rank for read-only Season Breakdown table
  const ccSeasonRankMap = new Map();
  for (const { data } of activeLiveRanks) {
    for (const sr of data.seasonRanks || []) {
      const prev = ccSeasonRankMap.get(sr.season);
      if (!prev || (sr.rankPoints || 0) > (prev.rankPoints || 0)) {
        ccSeasonRankMap.set(sr.season, sr);
      }
    }
  }

  // Operator Mastery best/worst callouts (#7)
  const opsAll = p.operators || [];
  const eligibleOps = opsAll.filter((o) => o.picks >= 2 && o.ratingDetail?.rating != null);
  const poolOps = eligibleOps.length >= 2 ? eligibleOps : opsAll.filter((o) => o.picks >= 1 && o.ratingDetail?.rating != null);
  const byOpRating = [...poolOps].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
  const bestOp = byOpRating[0] || null;
  const worstOp = byOpRating.length >= 2 ? byOpRating[byOpRating.length - 1] : null;

  return `
    <div class="stat-ribbon stat-ribbon-5">
      <div class="stat-cell stat-cell-clickable" ${profRatingPopId ? `data-rating-pop="${profRatingPopId}" role="button" tabindex="0"` : ''} title="${esc(`${formatRatingTooltip(ov.ratingDetail)}\n\nClick for interactive 9-factor breakdown`)}">
        <div class="stat-label">Siege Rating <span class="stat-pop-hint" aria-hidden="true">ⓘ</span></div>
        <div class="stat-value" style="color:${ov.ratingDetail.tier.color}">${ov.rating.toFixed(2)}</div>
        <div class="stat-sub">${ov.ratingDetail.tier.label} · ${ov.multikillsTotal || 0} MK · ${ov.kpr.toFixed(2)} KPR</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">Replay K/D</div>
        <div class="stat-value" style="color:${ov.kd >= 1.15 ? 'var(--good)' : ov.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${ov.kd.toFixed(2)}</div>
        <div class="stat-sub">${ov.kills}K / ${ov.deaths}D · ${ov.hsPct.toFixed(0)}% HS</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">KOST</div>
        <div class="stat-value" style="color:${ov.kostPct >= 70 ? 'var(--good)' : 'var(--text-primary)'}">${ov.kostPct.toFixed(0)}%</div>
        <div class="stat-sub">${ov.srvPct.toFixed(0)}% survived · ${ov.trades} trades</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">Entry (FK / FD)</div>
        <div class="stat-value" style="color:${ov.entryDiff > 0 ? 'var(--good)' : ov.entryDiff < 0 ? 'var(--bad)' : 'var(--text-primary)'}">${ov.entryDiff >= 0 ? '+' : ''}${ov.entryDiff}</div>
        <div class="stat-sub">${ov.openingKills} FK · ${ov.openingDeaths} FD</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">Clutches &amp; Obj</div>
        <div class="stat-value">${ov.clutchesWon} / ${ov.plants + ov.disables}</div>
        <div class="stat-sub">${ov.clutchesWon}× 1vX · ${ov.plants}P / ${ov.disables}D</div>
      </div>
    </div>

    ${(opsAll.length > 0) ? (() => {
      const topAtk = opsAll.filter((o) => o.side === 'attack').slice(0, 3);
      const topDef = opsAll.filter((o) => o.side === 'defense').slice(0, 3);
      const opTile = (op) => {
        const kdVal = op.deaths > 0 ? op.kills / op.deaths : op.kills;
        const wrVal = op.picks > 0 ? Math.round((op.wins / op.picks) * 100) : 0;
        const kdCol = kdVal >= 1.15 ? 'var(--good)' : kdVal < 0.85 ? 'var(--bad)' : 'var(--text-primary)';
        return `
          <div class="op-show-card">
            <div class="op-show-ico">${renderOperatorIcon(op.operator, 28)}</div>
            <div class="op-show-copy">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                <strong>${esc(op.operator)}</strong>
                ${op.ratingDetail ? renderRatingPill(op.ratingDetail, { compact: true, label: `${profName} on ${op.operator}` }) : ''}
              </div>
              <div class="mono op-show-stats">
                <span style="color:${kdCol};font-weight:700">${kdVal.toFixed(2)} KD</span>
                <span>·</span>
                <span>${wrVal}% WR</span>
                <span>·</span>
                <span>${op.picks}R</span>
              </div>
            </div>
          </div>
        `;
      };
      return `
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Signature Operators</h2>
              <div class="panel-sub">Top Attackers &amp; Defenders across imported replays with per-operator Siege Rating 2.0</div>
            </div>
          </div>
          <div class="op-showcase">
            <div class="op-showcase-col">
              <div class="op-showcase-side atk mono">Attack</div>
              <div class="op-showcase-list">
                ${topAtk.length ? topAtk.map(opTile).join('') : '<div class="home-side-empty">No attack rounds</div>'}
              </div>
            </div>
            <div class="op-showcase-col">
              <div class="op-showcase-side def mono">Defense</div>
              <div class="op-showcase-list">
                ${topDef.length ? topDef.map(opTile).join('') : '<div class="home-side-empty">No defense rounds</div>'}
              </div>
            </div>
          </div>
        </div>
      `;
    })() : ''}

    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Season-by-Season Breakdown</h2>
          <div class="panel-sub">Replay stats &amp; Siege Rating 2.0 paired with verified read-only stats.cc seasonal ranks</div>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Season</th>
              <th class="num">Matches</th>
              <th class="num">W–L</th>
              <th class="num">Win %</th>
              <th class="num" title="SiegeGG-style 9-factor Rating 2.0 (1.00 = average)">Rating</th>
              <th class="num">K/D</th>
              <th class="num">HS %</th>
              <th class="num">KOST</th>
              <th class="num">Verified Net RP</th>
              <th>Season Rank (stats.cc)</th>
            </tr>
          </thead>
          <tbody>
            ${p.seasons.map((s) => {
              const cc = ccSeasonRankMap.get(s.season);
              const ccBadge = cc ? resolveRankBadge(cc.rankPoints, cc.rankLabel) : null;
              return `
                <tr>
                  <td><button class="tag tag-def" data-filter-season="${esc(s.season)}" style="border:none;cursor:pointer">${esc(s.season)}</button></td>
                  <td class="num">${s.matches}</td>
                  <td class="num">${s.wins}–${s.losses}</td>
                  <td class="num" style="color:${s.winPct >= 55 ? 'var(--good)' : s.winPct < 45 ? 'var(--bad)' : 'var(--text-primary)'}">${s.winPct.toFixed(0)}%</td>
                  <td class="num">${renderRatingPill(s.ratingDetail, { label: `${profName} · ${s.season}` })}</td>
                  <td class="num" style="color:${s.kd >= 1.1 ? 'var(--good)' : s.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${s.kd.toFixed(2)}</td>
                  <td class="num">${s.hsPct.toFixed(0)}%</td>
                  <td class="num">${s.kostPct.toFixed(0)}%</td>
                  <td class="num" style="color:${s.rpEntries ? (s.netRp >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--text-muted)'}">
                    ${s.rpEntries ? `${s.netRp >= 0 ? '+' : ''}${s.netRp}` : '—'}
                  </td>
                  <td>
                    ${ccBadge ? `
                      <span class="rank-badge rank-badge-icon mono" style="border-color:${ccBadge.color};color:${ccBadge.color}">${renderRankIcon(ccBadge.label, 18)}${esc(ccBadge.label)} (${cc.rankPoints})</span>
                      ${cc.maxRankPoints > cc.rankPoints ? `<span class="mono" style="font-size:11px;color:var(--text-muted);margin-left:6px">Peak ${cc.maxRankPoints}</span>` : ''}
                    ` : '<span style="color:var(--text-muted)">—</span>'}
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>

    ${vsLobbyInfo && vsLobbyInfo.totalRankedMatches > 0 ? `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Performance vs. Lobby Rank</h2>
            <div class="panel-sub">Splits across ${vsLobbyInfo.totalRankedMatches} ranked match${vsLobbyInfo.totalRankedMatches === 1 ? '' : 'es'} with verified lobby RP (relative to your rank ±120 RP)</div>
          </div>
        </div>
        <div class="panel-body">
          ${vsLobbyInfo.relative ? `
            <div class="vs-rank-strip">
              ${[vsLobbyInfo.relative.tougher, vsLobbyInfo.relative.even, vsLobbyInfo.relative.lower].map((b) => `
                <div class="vs-rank-card" style="--vs-col:${b.color}">
                  <div class="vs-rank-card-top">
                    <strong>${esc(b.label)}</strong>
                    <span class="mono" style="font-size:10.5px;color:var(--text-muted)">${esc(b.sub)}</span>
                  </div>
                  ${b.matches > 0 ? `
                    <div class="vs-rank-metrics mono">
                      <div>
                        <span>Win %</span>
                        <strong style="color:${b.winPct >= 55 ? 'var(--good)' : b.winPct < 45 ? 'var(--bad)' : 'var(--text-primary)'}">${b.winPct.toFixed(0)}%</strong>
                      </div>
                      <div>
                        <span>Rating</span>
                        <strong style="color:${b.ratingTier?.color || 'var(--text-primary)'}">${b.avgRating !== null ? b.avgRating.toFixed(2) : '—'}</strong>
                      </div>
                      <div>
                        <span>K/D</span>
                        <strong style="color:${b.kd >= 1.1 ? 'var(--good)' : b.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${b.kd.toFixed(2)}</strong>
                      </div>
                    </div>
                    <div class="vs-rank-foot mono">${b.wins}W–${b.losses}L · ${b.matches}M${b.avgLobbyRp ? ` · avg ${b.avgLobbyRp} RP` : ''}</div>
                  ` : `
                    <div class="vs-rank-empty mono">No matches in this bracket yet</div>
                  `}
                </div>
              `).join('')}
            </div>
          ` : ''}

          <div class="table-wrap" style="margin-top:${vsLobbyInfo.relative ? '14px' : '0'}">
            <table>
              <thead>
                <tr>
                  <th>Lobby Tier</th>
                  <th class="num">Matches</th>
                  <th class="num">W–L</th>
                  <th class="num">Win %</th>
                  <th class="num">Avg Lobby RP</th>
                  <th class="num">Siege Rating</th>
                  <th class="num">K/D</th>
                </tr>
              </thead>
              <tbody>
                ${vsLobbyInfo.tiers.map((t) => `
                  <tr>
                    <td>
                      <span class="rank-inline" style="color:${t.color};font-weight:600">
                        ${renderRankIcon(t.iconLabel, 18)}
                        <span>${esc(t.label)}</span>
                      </span>
                    </td>
                    <td class="num mono">${t.matches}</td>
                    <td class="num mono">${t.wins}–${t.losses}</td>
                    <td class="num mono" style="color:${t.winPct >= 55 ? 'var(--good)' : t.winPct < 45 ? 'var(--bad)' : 'var(--text-primary)'}">${t.winPct.toFixed(0)}%</td>
                    <td class="num mono" style="color:var(--text-secondary)">${t.avgLobbyRp ? `${t.avgLobbyRp} RP` : '—'}</td>
                    <td class="num mono" style="color:${t.ratingTier?.color || 'var(--text-primary)'};font-weight:700">${t.avgRating !== null ? t.avgRating.toFixed(2) : '—'}</td>
                    <td class="num mono" style="color:${t.kd >= 1.1 ? 'var(--good)' : t.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${t.kd.toFixed(2)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    ` : ''}

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Attack vs Defense Splits</h2>
            <div class="panel-sub">${atk.rounds} ATK &amp; ${def.rounds} DEF rounds</div>
          </div>
        </div>
        <div class="panel-body">
          <div class="split-grid">
            <div class="split-box atk">
              <div class="split-box-head">
                <div style="display:flex;align-items:center;gap:6px"><span class="tag tag-atk">ATTACK</span>${atk.rounds ? renderRatingPill(atk.ratingDetail, { compact: true, label: `${profName} · Attack` }) : ''}</div>
                <span class="mono">${atk.rounds}R · ${atk.roundWinPct.toFixed(0)}% W</span>
              </div>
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
              <div class="split-box-head">
                <div style="display:flex;align-items:center;gap:6px"><span class="tag tag-def">DEFENSE</span>${def.rounds ? renderRatingPill(def.ratingDetail, { compact: true, label: `${profName} · Defense` }) : ''}</div>
                <span class="mono">${def.rounds}R · ${def.roundWinPct.toFixed(0)}% W</span>
              </div>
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
            <div class="panel-sub">Amber = Siege Rating (1.00 baseline) · Cyan = KOST%</div>
          </div>
        </div>
        <div class="panel-body">${renderTrendSVG(p.matchHistory)}</div>
      </div>
    </div>

    ${opsAll.length > 0 ? `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Operator Mastery &amp; Impact</h2>
            <div class="panel-sub">Full per-operator 9-factor Siege Rating 2.0, KOST%, and Opening Duel impact across ${opsAll.length} operators</div>
          </div>
          ${(bestOp || worstOp) ? `
            <div class="op-callout-strip">
              ${bestOp ? `
                <div class="op-callout-chip good">
                  <span class="mono op-callout-lbl">BEST</span>
                  ${renderOperatorIcon(bestOp.operator, 18)}
                  <strong>${esc(bestOp.operator)}</strong>
                  ${renderRatingPill(bestOp.ratingDetail, { compact: true, label: `${profName} on ${bestOp.operator}` })}
                </div>
              ` : ''}
              ${worstOp && worstOp.operator !== bestOp?.operator ? `
                <div class="op-callout-chip bad">
                  <span class="mono op-callout-lbl">LOWEST</span>
                  ${renderOperatorIcon(worstOp.operator, 18)}
                  <strong>${esc(worstOp.operator)}</strong>
                  ${renderRatingPill(worstOp.ratingDetail, { compact: true, label: `${profName} on ${worstOp.operator}` })}
                </div>
              ` : ''}
            </div>
          ` : ''}
        </div>
        <div class="table-wrap" style="max-height:360px;overflow-y:auto">
          <table>
            <thead>
              <tr>
                <th>Operator</th>
                <th>Side</th>
                <th class="num">Rnd</th>
                <th class="num">Win %</th>
                <th class="num" title="Per-operator 9-factor Siege Rating 2.0 — click any pill for breakdown">Rating</th>
                <th class="num">K/D</th>
                <th class="num">KOST</th>
                <th class="num">FK/FD</th>
                <th class="num">HS %</th>
              </tr>
            </thead>
            <tbody>
              ${opsAll.map((op) => {
                const entryStr = `${op.openingKills || 0}/${op.openingDeaths || 0}`;
                const entryCol = (op.entryDiff || 0) > 0 ? 'var(--good)' : (op.entryDiff || 0) < 0 ? 'var(--bad)' : 'var(--text-muted)';
                return `
                  <tr>
                    <td>
                      <span class="op-inline">
                        ${renderOperatorIcon(op.operator, 20)}
                        <strong>${esc(op.operator)}</strong>
                      </span>
                    </td>
                    <td><span class="tag ${op.side === 'attack' ? 'tag-atk' : 'tag-def'}">${op.side === 'attack' ? 'ATK' : 'DEF'}</span></td>
                    <td class="num mono">${op.picks}</td>
                    <td class="num mono" style="color:${op.winPct >= 55 ? 'var(--good)' : op.winPct < 45 ? 'var(--bad)' : 'var(--text-primary)'}">${op.winPct.toFixed(0)}%</td>
                    <td class="num">${renderRatingPill(op.ratingDetail, { compact: true, label: `${profName} on ${op.operator}` })}</td>
                    <td class="num mono" style="color:${op.kd >= 1.15 ? 'var(--good)' : op.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${op.kd.toFixed(2)}</td>
                    <td class="num mono">${(op.kostPct ?? 0).toFixed(0)}%</td>
                    <td class="num mono" style="color:${entryCol}">${entryStr}</td>
                    <td class="num mono">${(op.hsPct ?? 0).toFixed(0)}%</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    ` : ''}

    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Map Performance</h2>
          <div class="panel-sub">Record, Siege Rating 2.0, K/D, HS%, and KOST% per map</div>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>Map</th><th class="num">W–L</th><th class="num">Rnd W%</th><th class="num" title="SiegeGG-style 9-factor Rating 2.0 (1.00 = average)">Rating</th><th class="num">K/D</th><th class="num">HS %</th><th class="num">KOST</th></tr>
          </thead>
          <tbody>
            ${p.maps.map((m) => `
              <tr>
                <td><strong>${esc(m.map.replace(/Y\d+$/, ''))}</strong></td>
                <td class="num">${m.wins}–${m.losses}</td>
                <td class="num">${m.roundWinPct.toFixed(0)}%</td>
                <td class="num">${renderRatingPill(m.ratingDetail, { label: `${profName} on ${m.map.replace(/Y\d+$/, '')}` })}</td>
                <td class="num" style="color:${m.kd >= 1.1 ? 'var(--good)' : m.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${m.kd.toFixed(2)}</td>
                <td class="num">${m.hsPct.toFixed(0)}%</td>
                <td class="num">${m.kostPct.toFixed(0)}%</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderRpProgressionSVG(allCcGames, qFilter) {
  const pts = (allCcGames || [])
    .filter((g) => g && g.rpAfter && Number(g.rpAfter) > 0 && (qFilter === 'all' || g.queue === qFilter))
    .map((g) => ({
      ...g,
      rp: Number(g.rpAfter),
      ts: Date.parse(g.startedAt || g.endedAt || '') || 0,
    }))
    .sort((a, b) => a.ts - b.ts);

  if (pts.length < 2) {
    return `<div class="empty-state" style="padding:20px">Play &amp; sync at least 2 ranked matches with RP data to render your RP progression chart.</div>`;
  }

  const soloPts = pts.filter((p) => p.queue === 'solo');
  const flexPts = pts.filter((p) => p.queue !== 'solo');
  const allRps = pts.map((p) => p.rp);
  const rawMin = Math.min(...allRps);
  const rawMax = Math.max(...allRps);
  const yMin = Math.max(800, Math.floor((rawMin - 90) / 100) * 100);
  const yMax = Math.ceil((rawMax + 90) / 100) * 100;
  const span = Math.max(200, yMax - yMin);

  const W = 760, H = 210, padL = 54, padR = 20, padT = 18, padB = 30;
  const pw = W - padL - padR, ph = H - padT - padB;

  const xAtIdx = (i) => padL + (i / Math.max(1, pts.length - 1)) * pw;
  const idxById = new Map(pts.map((p, i) => [p, i]));
  const yAt = (rp) => padT + (1 - (rp - yMin) / span) * ph;

  // Major rank tier thresholds visible inside [yMin, yMax]
  const TIER_BANDS = [
    { rp: 1000, label: 'Copper', color: '#b86842' },
    { rp: 1500, label: 'Bronze', color: '#c4864b' },
    { rp: 2000, label: 'Silver', color: '#aeb8c4' },
    { rp: 2500, label: 'Gold', color: '#e6b83a' },
    { rp: 3000, label: 'Plat', color: '#45c5d4' },
    { rp: 3500, label: 'Emerald', color: '#2ec27e' },
    { rp: 4000, label: 'Diamond', color: '#7f8ff4' },
    { rp: 4500, label: 'Champ', color: '#e24b75' },
  ];

  // Grid ticks every 100–250 RP depending on span
  const step = span <= 500 ? 100 : span <= 1200 ? 250 : 500;
  const ticks = [];
  for (let v = Math.ceil(yMin / step) * step; v <= yMax; v += step) ticks.push(v);

  const buildPath = (series) => series.map((p, k) => `${k === 0 ? 'M' : 'L'} ${xAtIdx(idxById.get(p)).toFixed(1)} ${yAt(p.rp).toFixed(1)}`).join(' ');
  const buildArea = (series) => {
    if (series.length < 2) return '';
    const firstX = xAtIdx(idxById.get(series[0])).toFixed(1);
    const lastX = xAtIdx(idxById.get(series[series.length - 1])).toFixed(1);
    const baseY = (padT + ph).toFixed(1);
    return `${buildPath(series)} L ${lastX} ${baseY} L ${firstX} ${baseY} Z`;
  };

  const labelStep = Math.max(1, Math.ceil(pts.length / 8));

  return `
    <div class="rp-chart-wrap">
      <svg class="svg-chart" viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;max-height:225px">
        <defs>
          <linearGradient id="rpGradSolo" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#2fa0ea" stop-opacity="0.22" />
            <stop offset="100%" stop-color="#2fa0ea" stop-opacity="0.0" />
          </linearGradient>
          <linearGradient id="rpGradFlex" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ec9a29" stop-opacity="0.22" />
            <stop offset="100%" stop-color="#ec9a29" stop-opacity="0.0" />
          </linearGradient>
        </defs>

        ${ticks.map((v) => `
          <line x1="${padL}" y1="${yAt(v).toFixed(1)}" x2="${W - padR}" y2="${yAt(v).toFixed(1)}" stroke="rgba(216,228,242,0.08)" stroke-dasharray="3 3" />
          <text x="${padL - 8}" y="${(yAt(v) + 3.5).toFixed(1)}" text-anchor="end" fill="#6c7b8f" font-size="10" font-family="JetBrains Mono, monospace">${v}</text>
        `).join('')}

        ${TIER_BANDS.filter((b) => b.rp >= yMin && b.rp <= yMax).map((b) => `
          <line x1="${padL}" y1="${yAt(b.rp).toFixed(1)}" x2="${W - padR}" y2="${yAt(b.rp).toFixed(1)}" stroke="${b.color}" stroke-opacity="0.45" stroke-width="1.2" />
          <text x="${W - padR - 4}" y="${(yAt(b.rp) - 4).toFixed(1)}" text-anchor="end" fill="${b.color}" font-size="9.5" font-weight="600" font-family="JetBrains Mono, monospace">${b.label.toUpperCase()} (${b.rp})</text>
        `).join('')}

        ${flexPts.length >= 2 ? `<path d="${buildArea(flexPts)}" fill="url(#rpGradFlex)" />` : ''}
        ${soloPts.length >= 2 ? `<path d="${buildArea(soloPts)}" fill="url(#rpGradSolo)" />` : ''}
        ${flexPts.length >= 2 ? `<path d="${buildPath(flexPts)}" fill="none" stroke="#ec9a29" stroke-width="2.3" stroke-linejoin="round" />` : ''}
        ${soloPts.length >= 2 ? `<path d="${buildPath(soloPts)}" fill="none" stroke="#2fa0ea" stroke-width="2.4" stroke-linejoin="round" />` : ''}

        ${pts.map((p, i) => {
          const cx = xAtIdx(i);
          const cy = yAt(p.rp);
          const stroke = p.queue === 'solo' ? '#2fa0ea' : '#ec9a29';
          const fill = p.outcome === 'win' ? '#2ec27e' : p.outcome === 'loss' ? '#e25555' : stroke;
          const deltaTxt = p.rpDelta !== null && p.rpDelta !== undefined && !p.isPlacement ? `${p.rpDelta > 0 ? '+' : ''}${p.rpDelta} RP` : p.isPlacement ? 'PLACED' : '';
          const tip = `${formatShortTime(p.startedAt)} · ${cleanMapSlug(p.map)} (${p.queue === 'solo' ? 'Solo/Duo' : 'Flex'}) · ${(p.outcome || '').toUpperCase()} ${deltaTxt} → ${p.rankLabel || ''} (${p.rp} RP)`;
          const dateShort = p.ts ? new Date(p.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : `G${i + 1}`;
          return `
            <g class="rp-chart-pt" data-open-cc-match="${esc(p.id)}" style="cursor:pointer">
              <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.6" fill="${fill}" stroke="${stroke}" stroke-width="1.8">
                <title>${esc(tip)}</title>
              </circle>
              ${i % labelStep === 0 || i === pts.length - 1 ? `<text x="${cx.toFixed(1)}" y="${H - 9}" text-anchor="middle" fill="#6c7b8f" font-size="9.5" font-family="JetBrains Mono, monospace">${esc(dateShort)}</text>` : ''}
            </g>
          `;
        }).join('')}
      </svg>
      <div class="rp-chart-legend mono">
        <span><i style="background:var(--def)"></i> Solo/Duo (${soloPts.length})</span>
        <span><i style="background:var(--atk)"></i> Flex (${flexPts.length})</span>
        <span><i style="background:var(--good)"></i> Win · <i style="background:var(--bad)"></i> Loss · Click any dot for scoreboard</span>
      </div>
    </div>
  `;
}

function renderRankedSessionsPanel(sessionInfo) {
  const { sessions, streak, bestWinStreak } = sessionInfo || { sessions: [], streak: { type: null, count: 0 }, bestWinStreak: 0 };
  if (!sessions.length) return '';

  const streakHtml = streak.type && streak.count > 0
    ? `<span class="tag ${streak.type === 'W' ? 'tag-good' : 'tag-bad'} mono" style="font-size:11.5px;padding:3px 9px">${streak.type === 'W' ? '🔥' : '❄️'} ${streak.count}${streak.type} Streak</span>`
    : '';

  return `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Ranked Sessions &amp; Streak</h2>
          <div class="panel-sub">Games within 3 hours grouped into chronological play sessions</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          ${streakHtml}
          ${bestWinStreak > 1 ? `<span class="tag tag-neutral mono">Best Streak: ${bestWinStreak}W</span>` : ''}
        </div>
      </div>
      <div class="panel-body" style="padding:12px">
        <div class="session-strip">
          ${sessions.slice(0, 8).map((s) => {
            const rpCls = s.netRp === null ? '' : s.netRp > 0 ? 'var(--good)' : s.netRp < 0 ? 'var(--bad)' : 'var(--text-secondary)';
            const resBorder = s.wins > s.losses ? 'session-win' : s.losses > s.wins ? 'session-loss' : '';
            return `
              <div class="session-card ${resBorder}">
                <div class="session-card-top">
                  <span class="mono" style="font-size:11px;color:var(--text-secondary)">${esc(s.dateLabel)}</span>
                  <span class="tag ${s.queueMix === 'Solo/Duo' ? 'tag-def' : s.queueMix === 'Flex' ? 'tag-atk' : 'tag-neutral'}" style="font-size:9.5px;padding:1px 5px">${esc(s.queueMix)}</span>
                </div>
                <div class="session-card-mid mono">
                  <span><strong style="color:var(--good)">${s.wins}W</strong>–<strong style="color:var(--bad)">${s.losses}L</strong></span>
                  <strong style="color:${rpCls || 'var(--text-muted)'}">${s.netRp !== null ? `${s.netRp > 0 ? '+' : ''}${s.netRp} RP` : '—'}</strong>
                </div>
                <div class="session-card-bot mono">
                  <span>${s.gamesCount}M · ${s.kd.toFixed(2)} KD (${s.kills}/${s.deaths})</span>
                  <span>${s.winPct.toFixed(0)}%</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    </div>
  `;
}

function renderRankedAndRpTab(p, activeLiveRanks, allCcGames, state, qFilter, sessionInfo) {
  const filteredGames = qFilter === 'all' ? allCcGames : allCcGames.filter((g) => g.queue === qFilter);
  const soloCount = allCcGames.filter((g) => g.queue === 'solo').length;
  const flexCount = allCcGames.filter((g) => g.queue === 'flex').length;
  const ccToRec = state.ccToRecKey || {};
  const metaMap = state.matchMetaMap || {};

  const replayRows = p.found ? [...p.matchHistory].reverse().filter((mh) => {
    if (qFilter === 'all') return true;
    const entry = metaMap[mh.matchKey];
    const profMeta = entry?.byProfile?.[p.displayName.toLowerCase()];
    const q = profMeta?.queue || entry?.queue || null;
    return q === qFilter;
  }) : [];

  return `
    ${allCcGames.length >= 2 ? `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">RP Progression Trajectory</h2>
            <div class="panel-sub">Verified Solo/Duo &amp; Flex RP across synced Ranked games with tier lines</div>
          </div>
          <div class="segmented" role="group" aria-label="Filter RP graph queue">
            <button data-prof-queue="all" class="${qFilter === 'all' ? 'active' : ''}">All (${allCcGames.length})</button>
            <button data-prof-queue="solo" class="${qFilter === 'solo' ? 'active-def' : ''}">Solo/Duo (${soloCount})</button>
            <button data-prof-queue="flex" class="${qFilter === 'flex' ? 'active-atk' : ''}">Flex (${flexCount})</button>
          </div>
        </div>
        <div class="panel-body" style="padding:12px 14px">
          ${renderRpProgressionSVG(allCcGames, qFilter)}
        </div>
      </div>
    ` : ''}

    ${renderRankedSessionsPanel(sessionInfo)}

    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Recent Ranked Games — Solo/Duo &amp; Flex</h2>
          <div class="panel-sub">Click any game for the full 10-player stats.cc scoreboard, ranks &amp; round breakdown (includes games without .rec files)</div>
        </div>
        <div class="segmented" role="group" aria-label="Filter Ranked queue">
          <button data-prof-queue="all" class="${qFilter === 'all' ? 'active' : ''}">All (${allCcGames.length})</button>
          <button data-prof-queue="solo" class="${qFilter === 'solo' ? 'active-def' : ''}">Solo/Duo (${soloCount})</button>
          <button data-prof-queue="flex" class="${qFilter === 'flex' ? 'active-atk' : ''}">Flex (${flexCount})</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Result</th>
              <th>Queue</th>
              <th>Map</th>
              <th>Account</th>
              <th class="num">Score</th>
              <th class="num">K–D</th>
              <th class="num">Verified RP Δ</th>
              <th>Rank After</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            ${filteredGames.map((g) => {
              const recKey = ccToRec[g.id] || null;
              const isWin = g.outcome === 'win';
              const isLoss = g.outcome === 'loss';
              const resTag = isWin ? 'tag-good' : isLoss ? 'tag-bad' : 'tag-neutral';
              const resLbl = isWin ? 'W' : isLoss ? 'L' : '—';
              const scoreTxt = Array.isArray(g.scores) && g.scores.length >= 2
                ? (isWin ? `${Math.max(g.scores[0], g.scores[1])}–${Math.min(g.scores[0], g.scores[1])}`
                  : isLoss ? `${Math.min(g.scores[0], g.scores[1])}–${Math.max(g.scores[0], g.scores[1])}`
                  : `${g.scores[0]}–${g.scores[1]}`)
                : '—';
              const badge = resolveRankBadge(g.rpAfter, g.rankLabel);
              return `
                <tr class="clickable-row" data-open-cc-match="${esc(g.id)}" title="Click to open full 10-player scoreboard via stats.cc">
                  <td><span class="tag ${resTag}">${resLbl}</span></td>
                  <td><span class="tag ${g.queue === 'solo' ? 'tag-def' : 'tag-atk'}">${g.queue === 'solo' ? 'SOLO/DUO' : 'FLEX'}</span></td>
                  <td>
                    <strong>${esc(cleanMapSlug(g.map))}</strong>
                    <div class="mono" style="font-size:10.5px;color:var(--text-muted)">${esc(formatShortTime(g.startedAt))}</div>
                  </td>
                  <td><span class="tag tag-neutral">${esc(g.account)}</span></td>
                  <td class="num">${esc(scoreTxt)}</td>
                  <td class="num"><strong>${g.kills}–${g.deaths}</strong></td>
                  <td class="num">${formatVerifiedRpBadge(g.rpDelta, g.rpAfter, g.isPlacement)}</td>
                  <td>
                    ${badge ? `<span class="rank-badge rank-badge-icon mono" style="border-color:${badge.color};color:${badge.color}">${renderRankIcon(badge.label, 18)}${esc(badge.label)} (${g.rpAfter})</span>` : '<span style="color:var(--text-muted)">Unplaced</span>'}
                  </td>
                  <td>
                    <div style="display:inline-flex;gap:4px;align-items:center">
                      <button class="btn btn-sm" data-open-cc-match="${esc(g.id)}" style="padding:2px 8px;font-size:11px">Scoreboard</button>
                      ${recKey
                        ? `<button class="btn btn-sm btn-ghost" data-inspect-match="${esc(recKey)}" style="padding:2px 7px;font-size:11px" title="Inspect imported .rec replay telemetry">.rec ↗</button>`
                        : `<button class="btn btn-sm btn-ghost" data-upload-cc-match="${esc(g.id)}" style="padding:2px 7px;font-size:11px;color:var(--atk)" title="Upload .rec replay for this game">Upload .rec</button>`}
                    </div>
                  </td>
                </tr>
              `;
            }).join('') || `<tr><td colspan="9" class="empty-state">No ${qFilter === 'all' ? 'Ranked' : qFilter === 'solo' ? 'Solo/Duo' : 'Flex'} games synced yet — click <strong>Refresh Live Rank</strong> above.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>

    ${p.found ? `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Imported .rec Replay History</h2>
            <div class="panel-sub">Click any match row to inspect rounds &amp; heatmaps · RP locked read-only from stats.cc</div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Result</th>
                <th>Queue</th>
                <th>Season</th>
                <th>Map</th>
                <th>Account</th>
                <th>Operators</th>
                <th class="num">Score</th>
                <th class="num">K–D</th>
                <th class="num">KOST</th>
                <th class="num">Verified RP Δ</th>
                <th>Rank / stats.cc</th>
              </tr>
            </thead>
            <tbody>
              ${replayRows.map((mh) => {
                const entry = metaMap[mh.matchKey];
                const profMeta = entry?.byProfile?.[p.displayName.toLowerCase()] || null;
                const q = profMeta?.queue || entry?.queue || null;
                const badge = profMeta ? resolveRankBadge(profMeta.rpAfter, profMeta.rankLabel) : null;
                const isAlt = mh.playedAs.toLowerCase() !== p.displayName.toLowerCase();
                return `
                  <tr class="clickable-row" data-inspect-match="${esc(mh.matchKey)}">
                    <td><span class="tag ${mh.result === 'W' ? 'tag-good' : mh.result === 'L' ? 'tag-bad' : 'tag-neutral'}">${mh.result}</span></td>
                    <td>${q === 'solo' ? '<span class="tag tag-def">SOLO/DUO</span>' : q === 'flex' ? '<span class="tag tag-atk">FLEX</span>' : '<span style="color:var(--text-muted)">—</span>'}</td>
                    <td><span class="tag tag-neutral">${esc(mh.season)}</span></td>
                    <td><strong>${esc(mh.map.replace(/Y\d+$/, ''))}</strong><div class="mono" style="font-size:10.5px;color:var(--text-muted)">${esc(mh.dateLabel)}</div></td>
                    <td><span class="tag ${isAlt ? 'tag-warn' : 'tag-neutral'}">${esc(mh.playedAs)}</span></td>
                    <td style="color:var(--text-secondary)">
                      <div class="op-strip">${mh.topOps.map((op) => `<span class="op-chip" title="${esc(op)}">${renderOperatorIcon(op, 16)}<span>${esc(op)}</span></span>`).join('') || '—'}</div>
                    </td>
                    <td class="num">${esc(mh.scoreStr)}</td>
                    <td class="num"><strong>${mh.kills}–${mh.deaths}</strong> <span style="color:var(--text-muted)">(${mh.kd.toFixed(2)})</span></td>
                    <td class="num">${mh.kostPct.toFixed(0)}%</td>
                    <td class="num">${profMeta ? formatVerifiedRpBadge(profMeta.rpDelta, profMeta.rpAfter, profMeta.isPlacement) : '<span style="color:var(--text-muted)">—</span>'}</td>
                    <td>
                      <div style="display:inline-flex;align-items:center;gap:6px">
                        ${badge ? `<span class="rank-badge rank-badge-icon mono" style="border-color:${badge.color};color:${badge.color}">${renderRankIcon(badge.label, 18)}${esc(badge.label)}</span>` : '<span style="color:var(--text-muted)">—</span>'}
                        ${profMeta?.statsCcMatchId ? `<button class="btn btn-sm btn-ghost" data-open-cc-match="${esc(profMeta.statsCcMatchId)}" style="padding:1px 6px;font-size:10.5px" title="Open full stats.cc scoreboard">Scoreboard</button>` : ''}
                      </div>
                    </td>
                  </tr>
                `;
              }).join('') || '<tr><td colspan="11" class="empty-state">No replays match this queue filter.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    ` : ''}
  `;
}

function renderSquadAndRadarTab(profileObj, squadInfo, radarInfo, synergyInfo, state, cloudConnected, allCcGames) {
  const banCache = state.banCache || { byProfileId: {}, timeline: null, lastScanAt: null };
  const scannedPlayers = Object.keys(banCache.byProfileId || {}).length;
  const tl = banCache.timeline;
  const { splits, frequentTeammates, recurringOpponents } = squadInfo;

  const renderSplitCard = (b, accent) => `
    <div class="kpi-card" style="border-top:2px solid ${accent}">
      <div class="kpi-label">${esc(b.label)}</div>
      <div class="kpi-value">${b.matches ? `${b.winPct.toFixed(0)}%` : '—'}</div>
      <div class="kpi-sub mono">
        ${b.matches
          ? `<span style="color:var(--good)">${b.wins}W</span>–<span style="color:var(--bad)">${b.losses}L</span> · ${b.kd.toFixed(2)} KD${b.netRp !== null ? ` · <span style="color:${b.netRp >= 0 ? 'var(--good)' : 'var(--bad)'}">${b.netRp > 0 ? '+' : ''}${b.netRp} RP</span>` : ''}`
          : 'No matches in bucket yet'}
      </div>
    </div>
  `;

  return `
    <!-- Cheater / Rollback Radar (#4) -->
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Cheater &amp; Rollback Radar</h2>
          <div class="panel-sub">
            Scans lobbies from replays &amp; stats.cc scoreboards against Ubisoft bans + third-party flags
            ${banCache.lastScanAt ? ` · Last scan ${esc(formatShortTime(banCache.lastScanAt))} (${scannedPlayers} players)` : ''}
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          ${tl?.last7d?.cheating ? `<span class="tag tag-neutral mono" title="Global Ubisoft Siege cheating bans (stats.cc /v2/bans/timeline)">Global 7d Bans: ${tl.last7d.cheating.toLocaleString()}</span>` : ''}
          ${cloudConnected
            ? `<button class="btn btn-sm btn-primary" id="prof-scan-bans" ${state.banScanning ? 'disabled' : ''}>${state.banScanning ? 'Scanning Lobbies…' : 'Scan Lobbies for Bans'}</button>`
            : `<button class="btn btn-sm" id="prof-open-cloud">Connect Worker to Scan</button>`}
        </div>
      </div>
      <div class="panel-body">
        <div class="kpi-grid" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr));margin-bottom:14px">
          <div class="kpi-card">
            <div class="kpi-label">Banned Encountered</div>
            <div class="kpi-value" style="color:${radarInfo.totalBannedPlayers ? 'var(--bad)' : 'var(--good)'}">${radarInfo.totalBannedPlayers}</div>
            <div class="kpi-sub">${radarInfo.totalFlaggedPlayers} third-party flagged</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Expected RP Refund</div>
            <div class="kpi-value" style="color:${radarInfo.refundExpectedMatches ? 'var(--good)' : 'var(--text-primary)'}">${radarInfo.refundExpectedMatches}M</div>
            <div class="kpi-sub">${radarInfo.estimatedRpRefund ? `~+${radarInfo.estimatedRpRefund} RP recoverable` : 'Losses vs. banned opponent'}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Rollback Risk</div>
            <div class="kpi-value" style="color:${radarInfo.rollbackRiskMatches ? 'var(--warn)' : 'var(--text-primary)'}">${radarInfo.rollbackRiskMatches}M</div>
            <div class="kpi-sub">${radarInfo.estimatedRpRisk ? `~−${radarInfo.estimatedRpRisk} RP at risk` : 'Wins w/ banned teammate'}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Lobby Players Scanned</div>
            <div class="kpi-value">${scannedPlayers}</div>
            <div class="kpi-sub">${allCcGames.length} ranked games tracked</div>
          </div>
        </div>

        ${state.banScanMessage ? `<div class="mono" style="font-size:11.5px;color:var(--text-secondary);margin-bottom:10px">${esc(state.banScanMessage)}</div>` : ''}

        ${radarInfo.flaggedMatches.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Match</th>
                  <th>Outcome</th>
                  <th>Flagged Player(s)</th>
                  <th>RP Rollback Impact</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                ${radarInfo.flaggedMatches.map((fm) => {
                  const impBadge = fm.impact === 'refund_expected'
                    ? `<span class="tag tag-good">REFUND EXPECTED${fm.rpDelta && fm.rpDelta < 0 ? ` (+${Math.abs(fm.rpDelta)})` : ''}</span>`
                    : fm.impact === 'rollback_risk'
                      ? `<span class="tag tag-bad">ROLLBACK RISK${fm.rpDelta && fm.rpDelta > 0 ? ` (−${fm.rpDelta})` : ''}</span>`
                      : fm.impact === 'beat_cheater'
                        ? '<span class="tag tag-def">BEAT CHEATER</span>'
                        : '<span class="tag tag-neutral">IN LOBBY</span>';
                  return `
                    <tr>
                      <td>
                        <strong>${esc(cleanMapSlug(fm.map))}</strong>
                        <div class="mono" style="font-size:10.5px;color:var(--text-muted)">${esc(formatShortTime(fm.date))}</div>
                      </td>
                      <td>
                        <span class="tag ${fm.outcome === 'win' ? 'tag-good' : fm.outcome === 'loss' ? 'tag-bad' : 'tag-neutral'}">${esc((fm.outcome || '—').toUpperCase())}</span>
                      </td>
                      <td>
                        <div style="display:flex;flex-direction:column;gap:4px">
                          ${fm.flaggedPlayers.map((fp) => `
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                              <strong>${esc(fp.username)}</strong>
                              <span class="tag ${fp.relation === 'teammate' ? 'tag-warn' : 'tag-atk'}" style="font-size:9.5px;padding:1px 5px">${esc(fp.relation.toUpperCase())}</span>
                              ${fp.isCheatingBanned
                                ? '<span class="tag tag-bad" style="font-size:9.5px;padding:1px 5px">UBISOFT BAN</span>'
                                : '<span class="tag tag-warn" style="font-size:9.5px;padding:1px 5px">FLAGGED</span>'}
                              ${fp.externalBans?.[0]?.source ? `<a href="${esc(fp.externalBans[0].source)}" target="_blank" rel="noopener" style="font-size:11px">Report ↗</a>` : ''}
                            </div>
                          `).join('')}
                        </div>
                      </td>
                      <td>${impBadge}</td>
                      <td>
                        ${fm.matchId
                          ? `<button class="btn btn-sm" data-open-cc-match="${esc(fm.matchId)}" style="padding:2px 8px;font-size:11px">Scoreboard</button>`
                          : fm.matchKey
                            ? `<button class="btn btn-sm" data-inspect-match="${esc(fm.matchKey)}" style="padding:2px 8px;font-size:11px">Inspect</button>`
                            : ''}
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        ` : `
          <div class="empty-state" style="padding:18px;background:var(--bg-base);border-radius:var(--radius-sm);border:1px solid var(--border-subtle)">
            ${scannedPlayers > 0
              ? `No banned or flagged cheaters found across ${scannedPlayers} scanned lobby players.`
              : `Click <strong>Scan Lobbies for Bans</strong> to inspect your recent matches &amp; replays for banned or flagged cheaters (uses your stats.cc <code>bans</code> &amp; <code>profiles</code> API scopes).`}
          </div>
        `}
      </div>
    </div>

    <!-- Squad Chemistry & Duo/Stack Splits (#5) -->
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Squad Chemistry — Solo vs. Duo vs. Stack</h2>
          <div class="panel-sub">Analyzed across ${squadInfo.totalAnalyzedMatches} matches (${esc(profileObj.name)} · combines replays &amp; cached stats.cc scoreboards)</div>
        </div>
      </div>
      <div class="panel-body">
        <div class="kpi-grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));margin-bottom:14px">
          ${renderSplitCard(splits.solo, 'var(--def)')}
          ${renderSplitCard(splits.duo, 'var(--atk)')}
          ${renderSplitCard(splits.stack, 'var(--good)')}
        </div>

        <div class="grid-2">
          <div>
            <div class="kpi-label" style="margin-bottom:8px">Frequent Teammates</div>
            <div class="table-wrap" style="max-height:310px;overflow-y:auto">
              <table>
                <thead>
                  <tr>
                    <th>Teammate</th>
                    <th class="num">M</th>
                    <th class="num">W–L</th>
                    <th class="num">Win%</th>
                    <th class="num">Your KD</th>
                    <th class="num">Mate KD</th>
                  </tr>
                </thead>
                <tbody>
                  ${frequentTeammates.map((tm) => `
                    <tr>
                      <td>
                        <div class="scout-row-identity">
                          <strong>${esc(tm.username)}</strong>
                          ${tm.samePartyMatches > 0 ? `<span class="tag tag-def" style="font-size:9.5px;padding:1px 4px" title="In same party / recurring squadmate">SQUAD</span>` : ''}
                          <button type="button" class="scout-trigger-btn mono" data-scout-player="${esc(tm.username)}" title="Quick-Scout ${esc(tm.username)}">Scout</button>
                        </div>
                      </td>
                      <td class="num">${tm.matches}</td>
                      <td class="num">${tm.wins}–${tm.losses}</td>
                      <td class="num" style="color:${tm.winPct >= 55 ? 'var(--good)' : tm.winPct <= 40 ? 'var(--bad)' : 'var(--text-primary)'}">${tm.winPct.toFixed(0)}%</td>
                      <td class="num">${tm.myKdWith.toFixed(2)}</td>
                      <td class="num" style="color:var(--text-secondary)">${tm.peerKd.toFixed(2)}</td>
                    </tr>
                  `).join('') || '<tr><td colspan="6" class="empty-state">Import replays or open stats.cc match scoreboards to track teammates.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <div class="kpi-label" style="margin-bottom:8px">Recurring Opponents (Nemesis Tracker)</div>
            <div class="table-wrap" style="max-height:310px;overflow-y:auto">
              <table>
                <thead>
                  <tr>
                    <th>Opponent</th>
                    <th class="num">M</th>
                    <th class="num">Your W–L</th>
                    <th class="num">Win%</th>
                    <th class="num">Your KD</th>
                    <th class="num">Opp KD</th>
                  </tr>
                </thead>
                <tbody>
                  ${recurringOpponents.map((op) => `
                    <tr>
                      <td>
                        <div class="scout-row-identity">
                          <strong>${esc(op.username)}</strong>
                          ${op.winPct <= 35 && op.matches >= 2 ? '<span class="tag tag-bad" style="font-size:9.5px;padding:1px 4px">NEMESIS</span>' : ''}
                          <button type="button" class="scout-trigger-btn mono" data-scout-player="${esc(op.username)}" title="Quick-Scout ${esc(op.username)}">Scout</button>
                        </div>
                      </td>
                      <td class="num">${op.matches}</td>
                      <td class="num">${op.wins}–${op.losses}</td>
                      <td class="num" style="color:${op.winPct >= 55 ? 'var(--good)' : op.winPct <= 40 ? 'var(--bad)' : 'var(--text-primary)'}">${op.winPct.toFixed(0)}%</td>
                      <td class="num">${op.myKdWith.toFixed(2)}</td>
                      <td class="num" style="color:var(--text-secondary)">${op.peerKd.toFixed(2)}</td>
                    </tr>
                  `).join('') || '<tr><td colspan="6" class="empty-state">No repeat opponents encountered in 2+ matches yet.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Trade & Entry Synergy Matrix (#6) -->
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Trade &amp; Entry Synergy Matrix</h2>
          <div class="panel-sub">Who trades your deaths within 5s, winning duo operator combos, and First Death peek analysis (${synergyInfo.totalRounds} replay rounds)</div>
        </div>
        ${synergyInfo.totalFirstDeaths > 0 ? `
          <button class="btn btn-sm btn-atk-soft" data-open-fd-hm="${esc(synergyInfo.topFirstDeathMap || '')}" title="Open Heatmaps filtered strictly to your Opening / First Deaths">
            First Deaths Heatmap ↗
          </button>
        ` : ''}
      </div>
      <div class="panel-body">
        <div class="kpi-grid" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr));margin-bottom:14px">
          <div class="kpi-card">
            <div class="kpi-label">My Deaths Traded</div>
            <div class="kpi-value" style="color:${synergyInfo.myDeathTradeRate >= 35 ? 'var(--good)' : 'var(--text-primary)'}">${synergyInfo.totalMyDeaths ? `${synergyInfo.myDeathTradeRate.toFixed(0)}%` : '—'}</div>
            <div class="kpi-sub">${synergyInfo.totalMyDeathsTraded} of ${synergyInfo.totalMyDeaths} deaths avenged ≤5s</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Teammates Traded</div>
            <div class="kpi-value" style="color:var(--def)">${synergyInfo.totalMyTrades}</div>
            <div class="kpi-sub">Refrag kills within 5s</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Entry Duels (FK/FD)</div>
            <div class="kpi-value" style="color:${synergyInfo.totalFirstKills >= synergyInfo.totalFirstDeaths ? 'var(--good)' : 'var(--bad)'}">${synergyInfo.totalFirstKills} / ${synergyInfo.totalFirstDeaths}</div>
            <div class="kpi-sub">${synergyInfo.totalFirstKills - synergyInfo.totalFirstDeaths >= 0 ? '+' : ''}${synergyInfo.totalFirstKills - synergyInfo.totalFirstDeaths} net opening duels</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Riskiest Entry Map</div>
            <div class="kpi-value" style="font-size:17px;line-height:1.35">${synergyInfo.firstDeathsByMap[0] ? esc(synergyInfo.firstDeathsByMap[0].canonMap) : '—'}</div>
            <div class="kpi-sub">${synergyInfo.firstDeathsByMap[0] ? `${synergyInfo.firstDeathsByMap[0].firstDeaths} First Deaths (${synergyInfo.firstDeathsByMap[0].fdPct.toFixed(0)}% of rnds)` : 'No First Deaths logged'}</div>
          </div>
        </div>

        <div class="grid-2">
          <div>
            <div class="kpi-label" style="margin-bottom:8px">Teammate Trade Network (≤5s)</div>
            <div class="table-wrap" style="max-height:280px;overflow-y:auto">
              <table>
                <thead>
                  <tr>
                    <th>Teammate</th>
                    <th class="num">Traded You</th>
                    <th class="num">Rate</th>
                    <th class="num">You Traded</th>
                    <th class="num">Rate</th>
                  </tr>
                </thead>
                <tbody>
                  ${synergyInfo.tradePeers.map((tp) => `
                    <tr>
                      <td><strong>${esc(tp.username)}</strong></td>
                      <td class="num" style="color:${tp.theyTradedMe > 0 ? 'var(--good)' : 'var(--text-muted)'}">${tp.theyTradedMe}</td>
                      <td class="num" style="color:var(--text-secondary)">${tp.myDeathsWith ? `${tp.theyTradeRate.toFixed(0)}%` : '—'}</td>
                      <td class="num" style="color:${tp.iTradedThem > 0 ? 'var(--def)' : 'var(--text-muted)'}">${tp.iTradedThem}</td>
                      <td class="num" style="color:var(--text-secondary)">${tp.theirDeathsWith ? `${tp.iTradeRate.toFixed(0)}%` : '—'}</td>
                    </tr>
                  `).join('') || '<tr><td colspan="5" class="empty-state">Import .rec replays to compute teammate trade rates.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <div class="kpi-label" style="margin-bottom:8px">Top Winning Duo Operator Combos</div>
            <div class="table-wrap" style="max-height:280px;overflow-y:auto">
              <table>
                <thead>
                  <tr>
                    <th>Combo (You + Mate)</th>
                    <th>Side</th>
                    <th class="num">Rounds</th>
                    <th class="num">Win %</th>
                  </tr>
                </thead>
                <tbody>
                  ${synergyInfo.topCombos.map((c) => `
                    <tr>
                      <td>
                        <div class="op-cell">
                          ${renderOperatorIcon(c.myOp, 18)}<strong>${esc(c.myOp)}</strong>
                          <span style="color:var(--text-muted)">+</span>
                          ${renderOperatorIcon(c.mateOp, 18)}<span>${esc(c.mateOp)}</span>
                        </div>
                        ${c.topMate ? `<div class="mono" style="font-size:10px;color:var(--text-muted)">w/ ${esc(c.topMate)}</div>` : ''}
                      </td>
                      <td><span class="tag ${c.side === 'attack' ? 'tag-atk' : 'tag-def'}">${c.side === 'attack' ? 'ATK' : 'DEF'}</span></td>
                      <td class="num">${c.rounds}</td>
                      <td class="num" style="color:${c.winPct >= 60 ? 'var(--good)' : c.winPct <= 40 ? 'var(--bad)' : 'var(--text-primary)'}">${c.winPct.toFixed(0)}%</td>
                    </tr>
                  `).join('') || '<tr><td colspan="4" class="empty-state">Play 2+ replay rounds with a squadmate to surface duo operator combos.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderCombatDnaTab(p) {
  const ov = p.overall;
  const maxBr = Math.max(1, ...p.rangeBrackets.map((b) => b.kills));
  const totalLean = p.posture.leanLeft + p.posture.leanCenter + p.posture.leanRight;
  const totalStance = p.posture.stand + p.posture.crouch + p.posture.prone;

  return `
    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Signature Weapons</h2>
            <div class="panel-sub">Kills, headshot rate, engagement distance, and ADS%</div>
          </div>
        </div>
        <div class="table-wrap" style="max-height:360px;overflow-y:auto">
          <table>
            <thead>
              <tr><th>Weapon</th><th class="num">Kills</th><th class="num">HS %</th><th class="num">Avg Dist</th><th class="num">ADS %</th></tr>
            </thead>
            <tbody>
              ${p.weapons.slice(0, 14).map((w) => `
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
        <div class="table-wrap" style="max-height:360px;overflow-y:auto">
          <table>
            <thead>
              <tr><th>Operator</th><th>Side</th><th class="num">Rounds</th><th class="num">Win %</th><th class="num">K/D</th><th class="num">HS %</th></tr>
            </thead>
            <tbody>
              ${p.operators.slice(0, 14).map((o) => `
                <tr>
                  <td><div class="op-cell">${renderOperatorIcon(o.operator, 20)}<strong>${esc(o.operator)}</strong></div></td>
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

    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Gunfight Distance &amp; Mechanics</h2>
          <div class="panel-sub">Range brackets, ADS discipline, leaning, crouch kills, and camera/drone intel</div>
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
        <div class="mechanics-grid-4">
          <div class="mini-stat"><span>ADS Kills</span><strong class="mono">${ov.adsPct.toFixed(0)}%</strong></div>
          <div class="mini-stat"><span>Lean L/C/R</span><strong class="mono">${totalLean ? `${Math.round((p.posture.leanLeft / totalLean) * 100)}/${Math.round((p.posture.leanCenter / totalLean) * 100)}/${Math.round((p.posture.leanRight / totalLean) * 100)}` : '—'}</strong></div>
          <div class="mini-stat"><span>Crouch K%</span><strong class="mono">${totalStance ? `${Math.round((p.posture.crouch / totalStance) * 100)}%` : '—'}</strong></div>
          <div class="mini-stat"><span>Cam/Drone</span><strong class="mono">${ov.camWatchSec.toFixed(0)}s</strong></div>
        </div>
      </div>
    </div>
  `;
}

function renderTrendSVG(history) {
  if (!history.length) return '<div class="empty-state">No matches to plot.</div>';
  const W = 520, H = 178, padL = 34, padR = 36, padT = 16, padB = 28;
  const pw = W - padL - padR, ph = H - padT - padB;
  const maxRtg = Math.max(2.0, ...history.map((h) => h.rating || 1.0));
  const xAt = (i) => history.length === 1 ? padL + pw / 2 : padL + (i / (history.length - 1)) * pw;
  const yRtg = (v) => padT + (1 - Math.min(maxRtg, Math.max(0, v)) / maxRtg) * ph;
  const yKost = (v) => padT + (1 - Math.min(100, v) / 100) * ph;

  const rtgPath = history.map((h, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yRtg(h.rating || 0).toFixed(1)}`).join(' ');
  const kostPath = history.map((h, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yKost(h.kostPct).toFixed(1)}`).join(' ');

  return `
    <svg class="svg-chart" viewBox="0 0 ${W} ${H}">
      ${[0, 0.5, 1.0, 1.5, 2.0].map((v) => v <= maxRtg ? `
        <line x1="${padL}" y1="${yRtg(v)}" x2="${W - padR}" y2="${yRtg(v)}" stroke="${v === 1.0 ? 'rgba(236,154,41,0.28)' : 'rgba(216,228,242,0.08)'}" stroke-dasharray="${v === 1.0 ? '' : '3 3'}" />
        <text x="${padL - 6}" y="${yRtg(v) + 4}" text-anchor="end" fill="${v === 1.0 ? '#ec9a29' : '#68778a'}" font-size="10" font-family="JetBrains Mono, monospace">${v.toFixed(1)}</text>
      ` : '').join('')}
      <text x="${W - padR + 6}" y="${yKost(100) + 4}" fill="#2fa0ea" font-size="9.5" font-family="JetBrains Mono, monospace">100%</text>
      <text x="${W - padR + 6}" y="${yKost(50) + 4}" fill="#2fa0ea" font-size="9.5" font-family="JetBrains Mono, monospace">50%</text>
      ${history.length > 1 ? `<path d="${kostPath}" fill="none" stroke="#2fa0ea" stroke-width="2" stroke-opacity="0.72" />` : ''}
      ${history.length > 1 ? `<path d="${rtgPath}" fill="none" stroke="#ec9a29" stroke-width="2.2" />` : ''}
      ${history.map((h, i) => `
        <circle cx="${xAt(i).toFixed(1)}" cy="${yRtg(h.rating || 0).toFixed(1)}" r="4.5" fill="${h.result === 'W' ? '#2ec27e' : h.result === 'L' ? '#e25555' : '#9aa8ba'}" stroke="#0c0f13" stroke-width="1.5">
          <title>${esc(h.season)} ${esc(h.map)} (${h.scoreStr}): ${(h.rating || 0).toFixed(2)} Rating · ${h.kills}-${h.deaths} (${h.kd.toFixed(2)} K/D, ${h.kostPct.toFixed(0)}% KOST)</title>
        </circle>
        <text x="${xAt(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#68778a" font-size="9.5" font-family="JetBrains Mono, monospace">M${i + 1}</text>
      `).join('')}
    </svg>
  `;
}
