// render-matchlog.js — Unified Match Log combining imported .rec replays (stitched & verified
// against stats.cc) and auto-added stats.cc Ranked matches (with 1-click Scoreboard & Upload Replay).

import { computeAnalytics, computeSiegeRating, computeStatsCcPlayerRating, computeMatchAwards, computeStatsCcMatchAwards, formatRatingTooltip, renderRatingPill, registerRatingPopover, renderAwardBadge } from './analytics.js?v=25';
import { resolvePlayerInMatch, evaluateCheaterRadar } from './profiles.js?v=25';
import { allProfileHandles, renderRankIcon, rpToRank, seasonSortKey } from './storage.js?v=25';
import { renderOperatorIcon } from './operators.js?v=25';
import { getAllCachedStatsCcMatches, computeLobbyRanksFromCcMatch } from './cloud.js?v=25';
import { getMapThumbnailUrl } from './map-blueprints.js?v=25';

function renderLobbyAvgInline(lr) {
  if (!lr?.avgRank) return '';
  const parts = [`Lobby Avg: ${lr.avgRank.label} (${lr.avgRp} RP · ${lr.rankedCount}/${lr.totalPlayers} ranked)`];
  if (lr.peakRank) parts.push(`Peak: ${lr.peakRank.label} (${lr.peakRp} RP)`);
  if (lr.teamAvg?.[0] && lr.teamAvg?.[1]) {
    parts.push(`Teams: ${lr.teamAvg[0].shortLabel} (${lr.teamAvg[0].avgRp}) vs ${lr.teamAvg[1].shortLabel} (${lr.teamAvg[1].avgRp})`);
  }
  return `<span class="lobby-avg-inline" title="${esc(parts.join(' · '))}">${renderRankIcon(lr.avgRank.label, 14)}<span style="color:${lr.avgRank.color}">Avg ${esc(lr.avgRank.shortLabel || lr.avgRank.label)}</span></span>`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function cleanMapName(name) {
  return String(name || 'Unknown')
    .replace(/Y\d+$/i, '')
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

function formatShortDate(iso) {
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
    return { label: explicitLabel, rp: Number.isFinite(rp) ? Math.round(rp) : 0, color: rankColorForLabel(explicitLabel) };
  }
  if (!rp || rp <= 0) return null;
  return rpToRank(rp);
}

function orientScoresForOutcome(scores, outcome) {
  if (!Array.isArray(scores) || scores.length < 2) return { myScore: 0, oppScore: 0, hasScore: false };
  const a = Number(scores[0] ?? 0);
  const b = Number(scores[1] ?? 0);
  if (outcome === 'win') return { myScore: Math.max(a, b), oppScore: Math.min(a, b), hasScore: true };
  if (outcome === 'loss') return { myScore: Math.min(a, b), oppScore: Math.max(a, b), hasScore: true };
  return { myScore: a, oppScore: b, hasScore: true };
}

function renderReadOnlyRpPill(meta) {
  if (!meta) return '';
  if (meta.isPlacement) {
    return `<span class="rp-delta rp-delta-placed mono" title="Verified via stats.cc · Placement completed (${meta.rankLabel || ''})">PLACED · ${meta.rpAfter ?? meta.rawDelta}</span>`;
  }
  if (meta.rpDelta !== null && meta.rpDelta !== undefined) {
    const sign = meta.rpDelta > 0 ? '+' : '';
    const cls = meta.rpDelta > 0 ? 'rp-delta-pos' : meta.rpDelta < 0 ? 'rp-delta-neg' : 'rp-delta-neutral';
    const tip = `Verified via stats.cc${meta.rankLabel ? ` · ${meta.rankLabel}` : ''}${meta.rpAfter ? ` (${meta.rpAfter} RP)` : ''}`;
    return `<span class="rp-delta ${cls} mono" title="${esc(tip)}">${sign}${meta.rpDelta} RP</span>`;
  }
  if (meta.rpAfter === 0) {
    return `<span class="rp-delta rp-delta-neutral mono" title="Verified via stats.cc · Unplaced match">Unplaced</span>`;
  }
  return '';
}

export function renderMatchLogView(container, args) {
  const {
    dataset,
    state,
    getDisplayName,
    isTracked,
    onToggleTrack,
    onOpenProfile,
    onInspectMatch,
    onOpenReplay,
    onOpenHeatmap,
    onDeleteMatch,
    onSetSeason,
    onOpenImport,
    onPickFolder,
    onPickRecFiles,
    onOpenStatsCcMatch,
    onUploadReplayForMatch,
    onShareMatchCard,
  } = args;

  const allMatches = dataset?.matches || [];

  // Perspective profiles
  const perspectiveList = [...state.trackedProfiles];
  const firstRecMatch = allMatches.find((m) => m.recordedBy);
  const firstRecName = firstRecMatch?.identities.get(firstRecMatch.recordedBy);
  if (firstRecName && !perspectiveList.some((p) =>
    p.name.toLowerCase() === firstRecName.toLowerCase() ||
    (p.aliases || []).some((a) => a.toLowerCase() === firstRecName.toLowerCase()))) {
    perspectiveList.push({ name: firstRecName, aliases: [] });
  }

  const activePerspName = state.matchLog.perspective || perspectiveList[0]?.name || '';
  const activePerspObj = perspectiveList.find((p) => p.name.toLowerCase() === activePerspName.toLowerCase())
    || (activePerspName ? { name: activePerspName, aliases: [] } : null);
  const metaMap = state.matchMetaMap || {};
  const ccToRec = state.ccToRecKey || {};
  const liveRanks = state.liveRanks || {};

  // Build auto-added stats.cc-only entries (games without an uploaded .rec replay yet) for active perspective
  const allCcOnly = [];
  if (activePerspObj) {
    const seenCcIds = new Set();
    for (const h of allProfileHandles(activePerspObj)) {
      const lr = liveRanks[h.toLowerCase()];
      if (!lr || !Array.isArray(lr.recentMatches)) continue;
      for (const rm of lr.recentMatches) {
        if (!rm?.id || ccToRec[rm.id] || seenCcIds.has(rm.id)) continue;
        seenCcIds.add(rm.id);
        const queue = rm.queue || (rm.playlist === 'ranked-solo' ? 'solo' : 'flex');
        const hasDelta = rm.rpDelta !== null && rm.rpDelta !== undefined && Number.isFinite(Number(rm.rpDelta));
        const rawDelta = hasDelta ? Math.round(Number(rm.rpDelta)) : null;
        const isPlacement = Boolean(rm.isPlacement) || (rawDelta !== null && Math.abs(rawDelta) >= 500);
        const usableDelta = (!isPlacement && (rm.sessionMatches || 1) <= 1 && rawDelta !== null && (rawDelta !== 0 || (rm.rpAfter || 0) > 0))
          ? rawDelta
          : null;
        const { myScore, oppScore, hasScore } = orientScoresForOutcome(rm.scores, rm.outcome);
        const result = rm.outcome === 'win' ? 'W' : rm.outcome === 'loss' ? 'L' : 'D';
        const ts = Date.parse(rm.startedAt || rm.endedAt || '') || 0;
        const seasonKey = rm.season || lr.seasonId || 'Y11S4';
        const mapLabel = cleanMapName(rm.map);
        const playedHandle = lr.name || h;
        const isAltHandle = playedHandle.toLowerCase() !== activePerspObj.name.toLowerCase();
        const kills = Number(rm.kills ?? 0);
        const deaths = Number(rm.deaths ?? 0);
        const totalR = hasScore ? myScore + oppScore : 0;

        allCcOnly.push({
          isStatsCcOnly: true,
          ccMatch: rm,
          statsCcMatchId: rm.id,
          seasonKey,
          mapLabel,
          timestamp: ts,
          dateLabel: formatShortDate(rm.startedAt || rm.endedAt),
          perspDisplay: activePerspObj.name,
          playedHandle,
          isAltHandle,
          myScore,
          oppScore,
          hasScore,
          scoreText: hasScore ? `${myScore} – ${oppScore}` : '—',
          roundCount: totalR,
          result,
          queue,
          kills,
          deaths,
          kd: deaths > 0 ? kills / deaths : kills,
          rankBadge: resolveRankBadge(rm.rpAfter, rm.rankLabel),
          perspMeta: {
            statsCcMatchId: rm.id,
            queue,
            rpDelta: usableDelta,
            rawDelta,
            rpAfter: rm.rpAfter !== null && rm.rpAfter !== undefined ? Number(rm.rpAfter) : null,
            rankLabel: rm.rankLabel || null,
            isPlacement,
          },
          rpDelta: usableDelta,
          searchHaystack: `${mapLabel} ${rm.map} ${seasonKey} ${queue === 'solo' ? 'solo duo' : 'flex'} ${playedHandle} ${activePerspObj.name} stats.cc no replay`.toLowerCase(),
        });
      }
    }
  }

  // Show shimmer skeleton while initial Website Cloud sync is loading
  if (allMatches.length === 0 && allCcOnly.length === 0 && state.cloudSyncing) {
    container.innerHTML = `
      <div class="skel-stack">
        <div class="skel-ribbon">
          <div class="skel-cell skel-shimmer"></div>
          <div class="skel-cell skel-shimmer"></div>
          <div class="skel-cell skel-shimmer"></div>
          <div class="skel-cell skel-shimmer"></div>
          <div class="skel-cell skel-shimmer"></div>
        </div>
        <div class="skel-row skel-shimmer"></div>
        <div class="skel-row skel-shimmer"></div>
        <div class="skel-row skel-shimmer"></div>
        <div class="skel-row skel-shimmer"></div>
      </div>
    `;
    return;
  }

  // Clean empty onboarding state ONLY when BOTH 0 replays and 0 stats.cc games exist
  if (allMatches.length === 0 && allCcOnly.length === 0) {
    container.innerHTML = `
      <div class="empty-hero">
        <div class="empty-hero-inner">
          <div class="empty-hero-badge mono">GO WEBASSEMBLY .REC DECODER · CLOUD SYNC</div>
          <h2>Import Your Rainbow Six Siege Match Folders</h2>
          <p>
            Select your <code>MatchReplay</code> folder or drag multiple <code>Match-…</code> folders anywhere onto this window.
            Replays decode locally in your browser and pair automatically with verified <strong>stats.cc</strong> Ranked Solo/Duo &amp; Flex RP.
          </p>
          <div class="empty-hero-actions">
            <button class="btn btn-primary" id="ml-empty-folder">Select MatchReplay Folder</button>
            <button class="btn" id="ml-empty-rec">Select .rec Files</button>
            <button class="btn btn-ghost" id="ml-empty-modal">More Options</button>
          </div>
          <div class="empty-hero-tracked">
            <span style="color:var(--text-muted);font-size:12px">Tracked Profiles:</span>
            ${state.trackedProfiles.map((prof) => `
              <button class="profile-chip" data-open-prof="${esc(prof.name)}">
                <span class="star-on">★</span>
                <strong>${esc(prof.name)}</strong>
                ${prof.aliases?.length ? `<span class="mono" style="font-size:11px;color:var(--text-muted)">+${esc(prof.aliases.join(', '))}</span>` : ''}
              </button>
            `).join('')}
          </div>
        </div>
      </div>
    `;
    container.querySelector('#ml-empty-folder')?.addEventListener('click', onPickFolder);
    container.querySelector('#ml-empty-rec')?.addEventListener('click', onPickRecFiles);
    container.querySelector('#ml-empty-modal')?.addEventListener('click', onOpenImport);
    container.querySelectorAll('[data-open-prof]').forEach((b) => {
      b.addEventListener('click', () => onOpenProfile(b.dataset.openProf));
    });
    return;
  }

  // Seasons list across replays + stats.cc-only games (newest first)
  const seasonsList = Array.from(new Set([
    ...allMatches.map((m) => m.season || 'Unknown'),
    ...allCcOnly.map((c) => c.seasonKey || 'Unknown'),
  ])).sort((a, b) => seasonSortKey(b) - seasonSortKey(a));
  const seasonFilter = state.seasonFilter || 'all';
  const seasonMatches = seasonFilter === 'all'
    ? allMatches
    : allMatches.filter((m) => (m.season || 'Unknown') === seasonFilter);
  const seasonCcOnly = seasonFilter === 'all'
    ? allCcOnly
    : allCcOnly.filter((c) => (c.seasonKey || 'Unknown') === seasonFilter);

  // Enrich each .rec replay match with analytics, perspective stats & verified stats.cc metadata
  const enrichedRec = seasonMatches.map((m) => {
    const an = computeAnalytics(m.rounds);
    const resolved = activePerspObj ? resolvePlayerInMatch(m, activePerspObj) : null;
    const perspLabel = resolved?.label || (!activePerspObj ? m.recordedBy : '') || '';
    const perspStats = perspLabel ? an.scoreboard.find((p) => p.player === perspLabel) : null;
    let perspTeam = null;
    if (perspLabel) {
      for (const r of m.rounds) {
        const po = r.playerMap.get(perspLabel);
        if (po && (po.team === 0 || po.team === 1)) { perspTeam = po.team; break; }
      }
    }
    const fs = m.finalScore || { team0: 0, team1: 0 };
    const awards = computeMatchAwards(an.scoreboard, fs);
    const perspAward = perspLabel ? (awards.byPlayer.get(perspLabel) || null) : null;
    const myScore = perspTeam === 1 ? fs.team1 : fs.team0;
    const oppScore = perspTeam === 1 ? fs.team0 : fs.team1;
    let result = 'N';
    if (perspTeam !== null) {
      if (myScore > oppScore) result = 'W';
      else if (myScore < oppScore) result = 'L';
      else result = 'D';
    }
    const matchEntry = metaMap[m.key] || null;
    const perspMeta = (activePerspObj && matchEntry?.byProfile?.[activePerspObj.name.toLowerCase()]) || null;
    const anyProfMeta = matchEntry?.byProfile ? Object.values(matchEntry.byProfile)[0] || null : null;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(m.matchId || ''));
    const statsCcMatchId = perspMeta?.statsCcMatchId || matchEntry?.statsCcMatchId || anyProfMeta?.statsCcMatchId || (isUuid ? m.matchId : null);
    const queue = perspMeta?.queue || matchEntry?.queue || null;
    const rpDelta = perspMeta && typeof perspMeta.rpDelta === 'number' ? perspMeta.rpDelta : null;
    const mapLabel = cleanMapName(m.map);

    const allNames = Array.from(m.identities.values());
    const allOps = Array.from(new Set(m.rounds.flatMap((r) => r.players.map((p) => p.operator))));
    const playedHandle = resolved?.matchedHandle || (perspLabel ? getDisplayName(perspLabel) : '');
    const isAltHandle = Boolean(activePerspObj && playedHandle && playedHandle.toLowerCase() !== activePerspObj.name.toLowerCase());
    return {
      isStatsCcOnly: false,
      match: m,
      mapLabel,
      timestamp: m.timestamp || 0,
      roundCount: m.rounds.length,
      seasonKey: m.season || 'Unknown',
      an,
      awards,
      perspAward,
      perspLabel,
      perspDisplay: activePerspObj?.name || playedHandle,
      playedHandle,
      isAltHandle,
      perspStats,
      perspTeam,
      myScore,
      oppScore,
      result,
      queue,
      perspMeta,
      statsCcMatchId,
      rpDelta,
      kills: perspStats?.kills ?? 0,
      deaths: perspStats?.deaths ?? 0,
      searchHaystack: `${mapLabel} ${m.map} ${m.key} ${m.season} ${m.matchType} ${queue === 'solo' ? 'solo duo' : queue === 'flex' ? 'flex' : ''} ${allNames.join(' ')} ${allOps.join(' ')}`.toLowerCase(),
    };
  });

  const allItems = [...enrichedRec, ...seasonCcOnly];
  const mapsList = Array.from(new Set(allItems.map((e) => e.mapLabel))).sort();
  const q = (state.matchLog.search || '').trim().toLowerCase();
  const mapFilter = state.matchLog.map || 'all';
  const queueFilter = state.matchLog.queue || 'all';
  const resFilter = state.matchLog.result || 'all';
  const sortMode = state.matchLog.sort || 'newest';

  const filtered = allItems.filter((e) => {
    if (mapFilter !== 'all' && e.mapLabel !== mapFilter) return false;
    if (queueFilter !== 'all' && e.queue !== queueFilter) return false;
    if (resFilter !== 'all' && e.result !== resFilter) return false;
    if (q && !e.searchHaystack.includes(q)) return false;
    return true;
  });

  // Summary KPIs reflect the active queue & season filter across replays + stats.cc-only matches
  const kpiSource = queueFilter === 'all' ? allItems : allItems.filter((e) => e.queue === queueFilter);
  const kpiRec = kpiSource.filter((e) => !e.isStatsCcOnly);
  const kpiCcOnly = kpiSource.filter((e) => e.isStatsCcOnly);
  const wins = kpiSource.filter((e) => e.result === 'W').length;
  const losses = kpiSource.filter((e) => e.result === 'L').length;
  const draws = kpiSource.filter((e) => e.result === 'D').length;
  const totalRounds = kpiSource.reduce((s, e) => s + (e.roundCount || 0), 0);
  const perspK = kpiSource.reduce((s, e) => s + (e.isStatsCcOnly ? e.kills : (e.perspStats?.kills || 0)), 0);
  const perspD = kpiSource.reduce((s, e) => s + (e.isStatsCcOnly ? e.deaths : (e.perspStats?.deaths || 0)), 0);
  const perspHS = kpiRec.reduce((s, e) => s + (e.perspStats?.headshots || 0), 0);
  const recPerspK = kpiRec.reduce((s, e) => s + (e.perspStats?.kills || 0), 0);
  const perspKostR = kpiRec.reduce((s, e) => s + (e.perspStats?.kostRounds || 0), 0);
  const perspR = kpiRec.reduce((s, e) => s + (e.perspStats?.rounds || 0), 0);
  const perspAgg = kpiRec.reduce((acc, e) => {
    const p = e.perspStats;
    if (!p) return acc;
    acc.rounds += p.rounds || 0;
    acc.kills += p.kills || 0;
    acc.deaths += p.deaths || 0;
    acc.kostRounds += p.kostRounds || 0;
    acc.survivedRounds += p.survivedRounds || 0;
    acc.openingKills += p.openingKills || 0;
    acc.openingDeaths += p.openingDeaths || 0;
    acc.untradedOpeningKills += p.untradedOpeningKills || 0;
    acc.untradedOpeningDeaths += p.untradedOpeningDeaths || 0;
    acc.trades += p.trades || 0;
    acc.tradedDeaths += p.tradedDeaths || 0;
    acc.killsTraded += p.killsTraded || 0;
    acc.clutchesWon += p.clutchesWon || 0;
    acc.plants += p.plants || 0;
    acc.disables += p.disables || 0;
    acc.teamKills += p.teamKills || 0;
    acc.k2 += p.k2 || 0;
    acc.k3 += p.k3 || 0;
    acc.k4 += p.k4 || 0;
    acc.k5 += p.k5 || 0;
    return acc;
  }, {
    rounds: 0, kills: 0, deaths: 0, kostRounds: 0, survivedRounds: 0,
    openingKills: 0, openingDeaths: 0, untradedOpeningKills: 0, untradedOpeningDeaths: 0,
    trades: 0, tradedDeaths: 0, killsTraded: 0, clutchesWon: 0, plants: 0, disables: 0,
    teamKills: 0, k2: 0, k3: 0, k4: 0, k5: 0,
  });
  const perspRatingDetail = perspAgg.rounds > 0 ? computeSiegeRating(perspAgg, { mode: 'full' }) : null;
  const netRp = kpiSource.reduce((s, e) => s + (e.rpDelta ?? 0), 0);
  const rpCount = kpiSource.filter((e) => e.rpDelta !== null).length;

  const cachedCcMap = { ...getAllCachedStatsCcMatches(), ...(state.ccMatchDetails || {}) };
  const activeHandlesSet = new Set(activePerspObj ? allProfileHandles(activePerspObj).map((h) => h.toLowerCase()) : []);
  const getItemRatingDetail = (item) => {
    if (!item.isStatsCcOnly) return item.perspStats?.ratingDetail || null;
    const ccDetail = cachedCcMap[item.statsCcMatchId];
    if (!ccDetail || activeHandlesSet.size === 0) return null;
    const meCc = (ccDetail.players || []).find((pl) => pl.username && activeHandlesSet.has(String(pl.username).toLowerCase()));
    return meCc ? computeStatsCcPlayerRating(meCc, ccDetail.rounds || []) : null;
  };

  filtered.sort((a, b) => {
    if (sortMode === 'oldest') return (a.timestamp || 0) - (b.timestamp || 0);
    if (sortMode === 'map') return a.mapLabel.localeCompare(b.mapLabel);
    if (sortMode === 'rounds') return (b.roundCount || 0) - (a.roundCount || 0);
    if (sortMode === 'rating') {
      const ar = getItemRatingDetail(a)?.rating ?? -1;
      const br = getItemRatingDetail(b)?.rating ?? -1;
      return br - ar || (b.timestamp || 0) - (a.timestamp || 0);
    }
    if (sortMode === 'kills') {
      const ak = a.isStatsCcOnly ? a.kills : (a.perspStats?.kills ?? a.an.kpis.totalKills);
      const bk = b.isStatsCcOnly ? b.kills : (b.perspStats?.kills ?? b.an.kpis.totalKills);
      return bk - ak;
    }
    return (b.timestamp || 0) - (a.timestamp || 0);
  });

  const groupBySeason = seasonFilter === 'all' && (sortMode === 'newest' || sortMode === 'oldest');
  const seasonGroups = [];
  if (groupBySeason) {
    const bySeason = new Map();
    for (const item of filtered) {
      if (!bySeason.has(item.seasonKey)) bySeason.set(item.seasonKey, []);
      bySeason.get(item.seasonKey).push(item);
    }
    const keys = Array.from(bySeason.keys()).sort((a, b) =>
      sortMode === 'oldest' ? seasonSortKey(a) - seasonSortKey(b) : seasonSortKey(b) - seasonSortKey(a));
    for (const k of keys) seasonGroups.push({ season: k, items: bySeason.get(k) });
  } else {
    seasonGroups.push({ season: null, items: filtered });
  }

  const ccOnlyPreviewById = new Map(seasonCcOnly.map((c) => [c.statsCcMatchId, c]));
  const radarAffected = evaluateCheaterRadar(
    dataset,
    activePerspObj || { name: '', aliases: [] },
    [],
    getAllCachedStatsCcMatches(),
    state.banCache?.byProfileId || {},
  ).affectedMatchKeys;

  const renderCcOnlyCard = (item) => {
    const resClass = item.result === 'W' ? 'res-win' : item.result === 'L' ? 'res-loss' : 'res-neutral';
    const resLabel = item.result === 'W' ? 'WIN' : item.result === 'L' ? 'LOSS' : 'MATCH';
    const hasCheater = radarAffected.has(item.statsCcMatchId);
    const queueLabel = item.queue === 'solo' ? 'Solo/Duo' : 'Flex';
    const queueCls = item.queue === 'solo' ? 'meta-def' : 'meta-atk';
    const kdColor = item.kd >= 1.1 ? 'var(--good)' : item.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)';
    const mapThumb = getMapThumbnailUrl(item.ccMatch?.map || item.mapLabel);
    const ccDetails = cachedCcMap[item.statsCcMatchId] || null;
    const lobbyRanks = ccDetails ? computeLobbyRanksFromCcMatch(ccDetails) : null;
    const ccRatingDetail = getItemRatingDetail(item);
    let ccAward = null;
    if (ccDetails && activeHandlesSet.size > 0) {
      const meCc = (ccDetails.players || []).find((pl) => pl.username && activeHandlesSet.has(String(pl.username).toLowerCase()));
      if (meCc) {
        const aw = computeStatsCcMatchAwards(ccDetails.players || [], ccDetails.scores, ccDetails.rounds || []);
        ccAward = aw.byKey.get(String(meCc.profileId || meCc.username || '').toLowerCase()) || null;
      }
    }
    return `
      <div class="match-card cc-only-card ${resClass} ${mapThumb ? 'has-map-art' : ''}" ${mapThumb ? `style="--map-bg:url('${esc(mapThumb)}')"` : ''}>
        <div class="match-card-main" data-open-cc-match="${esc(item.statsCcMatchId)}" title="Click to open full 10-player stats.cc scoreboard">
          <div class="match-res-col">
            <span class="res-label ${resClass}">${resLabel}</span>
            <div class="match-score">${esc(item.scoreText)}</div>
          </div>

          <div class="match-info-col">
            <div class="match-title-row">
              <strong class="match-map-name">${esc(item.mapLabel)}</strong>
              <span class="match-inline-meta">
                <span class="${queueCls}">${queueLabel}</span>
                ${item.seasonKey ? `<span>·</span><span>${esc(item.seasonKey)}</span>` : ''}
              </span>
              <span class="match-flag flag-muted">No Replay</span>
              ${hasCheater ? '<span class="match-flag flag-bad" title="Banned/flagged cheater detected in this lobby — see Profiles → Squad &amp; Radar">Cheater</span>' : ''}
            </div>
            <div class="match-meta-row">
              <span>${esc(item.dateLabel)}</span>
              ${item.roundCount ? `<span>·</span><span>${item.roundCount}R</span>` : ''}
              ${lobbyRanks?.avgRank ? `<span>·</span>${renderLobbyAvgInline(lobbyRanks)}` : '<span>·</span><span>Synced via stats.cc</span>'}
            </div>
          </div>

          <div class="match-player-col">
            <div class="match-player-head">
              <strong data-open-prof="${esc(item.perspDisplay)}" class="link-inline match-player-name" title="Open Player Profile">${esc(item.perspDisplay)}</strong>
              ${item.isAltHandle ? `<span class="match-alt-note">as ${esc(item.playedHandle)}</span>` : ''}
              ${renderAwardBadge(ccAward, { compact: true })}
              ${ccRatingDetail?.rating != null ? renderRatingPill(ccRatingDetail, { compact: true, label: `${item.mapLabel} (${item.scoreText})` }) : ''}
              <span class="mono match-kd-line" style="color:${kdColor}">${item.kills}–${item.deaths} <span class="match-kd-val">(${item.kd.toFixed(2)})</span></span>
            </div>
            <div class="match-player-sub">
              ${item.rankBadge
                ? `<span class="rank-inline" style="color:${item.rankBadge.color}">${renderRankIcon(item.rankBadge.label, 16)}<span>${esc(item.rankBadge.label)}</span>${item.perspMeta?.rpAfter ? `<span class="mono" style="color:var(--text-muted)">· ${item.perspMeta.rpAfter}</span>` : ''}</span>`
                : 'Click row for 10-player stats.cc scoreboard'}
            </div>
          </div>

          <div class="match-actions-col">
            <div class="match-rp-cluster">
              ${item.rankBadge ? `<span class="match-rank-icon-wrap" title="${esc(item.rankBadge.label)}${item.perspMeta?.rpAfter ? ` (${item.perspMeta.rpAfter} RP)` : ''}">${renderRankIcon(item.rankBadge.label, 22)}</span>` : ''}
              ${renderReadOnlyRpPill(item.perspMeta)}
            </div>
            <div class="match-btn-cluster">
              <button class="btn btn-sm" data-open-cc-match="${esc(item.statsCcMatchId)}">Scoreboard</button>
              <button class="btn btn-sm btn-atk-soft" data-upload-cc-match="${esc(item.statsCcMatchId)}">Upload .rec</button>
              <button class="btn btn-sm btn-ghost match-hover-act" data-share-cc-match="${esc(item.statsCcMatchId)}" title="Create Discord-ready Match Recap PNG">Card</button>
            </div>
          </div>
        </div>
      </div>
    `;
  };

  const renderMatchCard = (item) => {
    if (item.isStatsCcOnly) return renderCcOnlyCard(item);
    const m = item.match;
    const isOpen = state.matchLog.expandedKey === m.key;
    const resClass = item.result === 'W' ? 'res-win' : item.result === 'L' ? 'res-loss' : 'res-neutral';
    const resLabel = item.result === 'W' ? 'WIN' : item.result === 'L' ? 'LOSS' : item.result === 'D' ? 'DRAW' : 'MATCH';
    const scoreText = item.perspTeam !== null ? `${item.myScore} – ${item.oppScore}` : `${m.finalScore.team0} – ${m.finalScore.team1}`;

    // Verify .rec K-D accuracy against official stats.cc record
    const hasCcVerify = Boolean(item.perspStats && item.perspMeta && typeof item.perspMeta.ccKills === 'number');
    const exactMatchCc = hasCcVerify && item.perspStats.kills === item.perspMeta.ccKills && item.perspStats.deaths === item.perspMeta.ccDeaths;
    const perspRankBadge = item.perspMeta ? resolveRankBadge(item.perspMeta.rpAfter, item.perspMeta.rankLabel) : null;
    const hasCheater = radarAffected.has(m.key) || (item.statsCcMatchId && radarAffected.has(item.statsCcMatchId));
    const queueLabel = item.queue === 'solo' ? 'Solo/Duo' : item.queue === 'flex' ? 'Flex' : (m.matchType || 'Ranked');
    const queueCls = item.queue === 'solo' ? 'meta-def' : item.queue === 'flex' ? 'meta-atk' : '';
    const opIconsOnly = item.perspStats?.topOps?.length
      ? `<div class="match-op-icons">${item.perspStats.topOps.slice(0, 4).map((op) => `<span class="match-op-dot" title="${esc(op)}">${renderOperatorIcon(op, 18)}</span>`).join('')}</div>`
      : '';
    const kdColor = item.perspStats
      ? (item.perspStats.kd >= 1.1 ? 'var(--good)' : item.perspStats.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)')
      : 'var(--text-primary)';
    const mapThumb = getMapThumbnailUrl(m.map || item.mapLabel);
    const lobbyRanks = m.lobbyRanks || (item.statsCcMatchId && cachedCcMap[item.statsCcMatchId] ? computeLobbyRanksFromCcMatch(cachedCcMap[item.statsCcMatchId], m) : null);

    return `
      <div class="match-card ${resClass} ${isOpen ? 'expanded' : ''} ${mapThumb ? 'has-map-art' : ''}" ${mapThumb ? `style="--map-bg:url('${esc(mapThumb)}')"` : ''}>
        <div class="match-card-main" data-toggle-match="${esc(m.key)}">
          <div class="match-res-col">
            <span class="res-label ${resClass}">${resLabel}</span>
            <div class="match-score">${scoreText}</div>
          </div>

          <div class="match-info-col">
            <div class="match-title-row">
              <strong class="match-map-name">${esc(item.mapLabel)}</strong>
              <span class="match-inline-meta">
                <span class="${queueCls}">${esc(queueLabel)}</span>
                ${m.season ? `<span>·</span><span>${esc(m.season)}</span>` : ''}
              </span>
              ${m.ccFillRoundCount > 0
                ? `<span class="match-flag flag-def" title="Stitched disconnected replay · ${m.ccFillRoundCount} missing round(s) backfilled from stats.cc">+${m.ccFillRoundCount}R Stitched</span>`
                : m.missingRoundNums?.length > 0
                  ? `<span class="match-flag flag-warn" title="Missing round(s) ${m.missingRoundNums.join(', ')} (disconnect)">Missing R${m.missingRoundNums.join(',')}</span>`
                  : ''}
              ${hasCheater ? '<span class="match-flag flag-bad" title="Banned/flagged cheater detected in this lobby — see Profiles → Squad &amp; Radar">Cheater</span>' : ''}
              <span class="match-chevron" aria-hidden="true" title="Click row to expand rounds &amp; scoreboard">▾</span>
            </div>
            <div class="match-meta-row">
              <span>${esc(m.dateLabel)}</span>
              <span>·</span>
              <span>${m.rounds.length}R</span>
              <span>·</span>
              <span>${item.an.kpis.totalKills}K</span>
              ${item.an.kpis.plantCompleted ? `<span>· ${item.an.kpis.plantCompleted}P</span>` : ''}
              ${lobbyRanks?.avgRank ? `<span>·</span>${renderLobbyAvgInline(lobbyRanks)}` : ''}
            </div>
            <div class="round-pips" title="Round winners (Amber = ATK, Cyan = DEF · Dashed = filled via stats.cc)">
              ${item.an.roundSummaries.map((rs) => {
                const myWon = item.perspTeam !== null ? rs.winnerTeam === item.perspTeam : rs.winnerSide === 'attack';
                return `<span class="pip ${rs.winnerSide === 'attack' ? 'pip-atk' : 'pip-def'} ${item.perspTeam !== null ? (myWon ? 'pip-mine' : 'pip-opp') : ''} ${rs.isStatsCcFill ? 'pip-cc' : ''}" title="R${rs.roundNum}: ${rs.winnerSide.toUpperCase()}${rs.bombSite ? ` · ${rs.bombSite.short}` : ''} (${rs.winCondition})${rs.isStatsCcFill ? ' · Filled via stats.cc' : ''}"></span>`;
              }).join('')}
            </div>
          </div>

          <div class="match-player-col">
            ${item.perspStats ? `
              <div class="match-player-head">
                ${opIconsOnly}
                <strong data-open-prof="${esc(item.perspDisplay)}" class="link-inline match-player-name" title="Open Player Profile">${esc(item.perspDisplay)}</strong>
                ${item.isAltHandle ? `<span class="match-alt-note">as ${esc(item.playedHandle)}</span>` : ''}
                ${renderAwardBadge(item.perspAward, { compact: true })}
                ${renderRatingPill(item.perspStats.ratingDetail, { compact: true, label: `${item.mapLabel} (${scoreText})` })}
                <span class="mono match-kd-line" style="color:${kdColor}">${item.perspStats.kills}–${item.perspStats.deaths} <span class="match-kd-val">(${item.perspStats.kd.toFixed(2)})</span></span>
                ${exactMatchCc
                  ? '<span class="verify-tick mono" title="Verified exact match with official stats.cc K–D">✓</span>'
                  : hasCcVerify
                    ? `<span class="match-alt-note mono" title="Official stats.cc K–D (${item.perspMeta.ccKills}–${item.perspMeta.ccDeaths})">cc ${item.perspMeta.ccKills}–${item.perspMeta.ccDeaths}</span>`
                    : ''}
              </div>
              <div class="mono match-player-sub">
                <span>${item.perspStats.hsPct.toFixed(0)}% HS</span>
                <span>·</span>
                <span>${item.perspStats.kostPct.toFixed(0)}% KOST</span>
                <span>·</span>
                <span>${item.perspStats.openingKills}/${item.perspStats.openingDeaths} FK/FD</span>
              </div>
            ` : `
              <div class="mono" style="font-size:12px;color:var(--text-secondary)">${item.an.kpis.hsPct.toFixed(0)}% Match HS</div>
              <div style="font-size:12px;color:var(--text-muted)">${activePerspObj ? `${esc(activePerspObj.name)} not in lobby` : `${m.identities.size || 10} players`}</div>
            `}
          </div>

          <div class="match-actions-col">
            <div class="match-rp-cluster">
              ${perspRankBadge ? `<span class="match-rank-icon-wrap" title="${esc(perspRankBadge.label)}${item.perspMeta?.rpAfter ? ` (${item.perspMeta.rpAfter} RP)` : ''}">${renderRankIcon(perspRankBadge.label, 22)}</span>` : ''}
              ${renderReadOnlyRpPill(item.perspMeta)}
            </div>
            <div class="match-btn-cluster">
              <button class="btn btn-sm" data-replay-match="${esc(m.rounds.find((r) => !r.isStatsCcFill)?.id || '')}">Replay</button>
              <button class="btn btn-sm btn-ghost" data-inspect-match="${esc(m.key)}">Inspect</button>
              <button class="btn btn-sm btn-ghost match-hover-act" data-hm-match="${esc(m.key)}" title="Open match death heatmap">Heatmap</button>
              <button class="btn btn-sm btn-ghost btn-icon match-hover-act" data-del-match="${esc(m.key)}" title="Remove match from log" style="color:var(--text-muted)">✕</button>
            </div>
          </div>
        </div>

        ${isOpen ? renderExpandedMatchBox(m, item.an, { getDisplayName, isTracked, statsCcMatchId: item.statsCcMatchId, queue: item.queue, lobbyRanks, awards: item.awards }) : ''}
      </div>
    `;
  };

  const winRatePct = wins + losses > 0 ? Math.round((wins / (wins + losses)) * 100) : null;
  const mlRatingPopId = perspRatingDetail
    ? registerRatingPopover(perspRatingDetail, { label: activePerspObj ? `${activePerspObj.name} · Match Log` : 'Siege Rating 2.0' })
    : '';

  container.innerHTML = `
    <div class="stat-ribbon stat-ribbon-5">
      <div class="stat-cell">
        <div class="stat-label">${seasonFilter === 'all' ? 'Matches' : `${esc(seasonFilter)} Matches`}</div>
        <div class="stat-value">${kpiSource.length}</div>
        <div class="stat-sub">${kpiRec.length} replay${kpiRec.length === 1 ? '' : 's'}${kpiCcOnly.length ? ` · ${kpiCcOnly.length} stats.cc` : ` · ${totalRounds}R`}</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">${activePerspObj ? `${esc(activePerspObj.name)} Record` : 'Record'}</div>
        <div class="stat-value">${wins + losses + draws > 0 ? `<span style="color:var(--good)">${wins}W</span><span class="stat-dim">–</span><span style="color:var(--bad)">${losses}L</span>${draws ? `<span class="stat-dim">–</span>${draws}D` : ''}` : '—'}</div>
        <div class="stat-sub">
          ${winRatePct !== null ? `${winRatePct}% Win Rate` : 'Select a tracked player'}
        </div>
        ${winRatePct !== null ? `<div class="stat-micro-bar"><span style="width:${winRatePct}%;background:${winRatePct >= 50 ? 'var(--good)' : 'var(--bad)'}"></span></div>` : ''}
      </div>
      <div class="stat-cell">
        <div class="stat-label">${activePerspObj ? 'K/D Ratio' : 'Total Kills'}</div>
        <div class="stat-value">${perspK + perspD > 0 ? (perspD ? (perspK / perspD).toFixed(2) : perspK.toFixed(2)) : kpiRec.reduce((s, e) => s + e.an.kpis.totalKills, 0)}</div>
        <div class="stat-sub">${perspK + perspD > 0 ? `${perspK}K / ${perspD}D${recPerspK ? ` · ${((perspHS / recPerspK) * 100).toFixed(0)}% HS` : ''}` : 'Across matches'}</div>
      </div>
      <div class="stat-cell ${mlRatingPopId ? 'stat-cell-clickable' : ''}" ${mlRatingPopId ? `data-rating-pop="${mlRatingPopId}" role="button" tabindex="0" title="${esc(`${formatRatingTooltip(perspRatingDetail)}\n\nClick for interactive 9-factor breakdown`)}"` : ''}>
        <div class="stat-label">${activePerspObj ? `Siege Rating ${mlRatingPopId ? '<span class="stat-pop-hint">ⓘ</span>' : ''}` : 'Maps Played'}</div>
        <div class="stat-value" style="color:${perspRatingDetail ? perspRatingDetail.tier.color : 'var(--text-primary)'}">${perspRatingDetail ? perspRatingDetail.rating.toFixed(2) : mapsList.length}</div>
        <div class="stat-sub">${perspR > 0 ? `${((perspKostR / perspR) * 100).toFixed(0)}% KOST · ${mapsList.length} maps` : `${mapsList.length} unique map${mapsList.length === 1 ? '' : 's'}`}</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">Net Ranked RP</div>
        <div class="stat-value" style="color:${rpCount ? (netRp >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--text-muted)'}">${rpCount ? `${netRp >= 0 ? '+' : ''}${netRp}` : '—'}</div>
        <div class="stat-sub">${rpCount ? `${rpCount} verified via stats.cc` : 'Sync live rank in Profiles'}</div>
      </div>
    </div>

    <div class="feed-toolbar">
      <div class="feed-toolbar-left">
        <div class="segmented" id="ml-queue" role="group" aria-label="Filter by Ranked queue">
          <button data-ml-queue="all" class="${queueFilter === 'all' ? 'active' : ''}">All</button>
          <button data-ml-queue="solo" class="${queueFilter === 'solo' ? 'active-def' : ''}">Solo/Duo</button>
          <button data-ml-queue="flex" class="${queueFilter === 'flex' ? 'active-atk' : ''}">Flex</button>
        </div>
        <span class="mono feed-count">${filtered.length} of ${allItems.length}</span>
      </div>
      <div class="feed-toolbar-right">
        <input id="ml-search" class="toolbar-control" type="text" placeholder="Search map, player…" value="${esc(state.matchLog.search || '')}" style="width:165px" />
        <select id="ml-map" class="toolbar-control">
          <option value="all">All Maps</option>
          ${mapsList.map((mp) => `<option value="${esc(mp)}" ${mapFilter === mp ? 'selected' : ''}>${esc(mp)}</option>`).join('')}
        </select>
        <select id="ml-result" class="toolbar-control">
          <option value="all" ${resFilter === 'all' ? 'selected' : ''}>All Results</option>
          <option value="W" ${resFilter === 'W' ? 'selected' : ''}>Wins</option>
          <option value="L" ${resFilter === 'L' ? 'selected' : ''}>Losses</option>
        </select>
        <select id="ml-sort" class="toolbar-control">
          <option value="newest" ${sortMode === 'newest' ? 'selected' : ''}>Newest</option>
          <option value="oldest" ${sortMode === 'oldest' ? 'selected' : ''}>Oldest</option>
          <option value="rating" ${sortMode === 'rating' ? 'selected' : ''}>Highest Rating</option>
          <option value="kills" ${sortMode === 'kills' ? 'selected' : ''}>Most Kills</option>
          <option value="map" ${sortMode === 'map' ? 'selected' : ''}>Map A–Z</option>
        </select>
        ${perspectiveList.length > 0 ? `
          <select id="ml-persp" class="toolbar-control" title="Player perspective">
            ${perspectiveList.map((p) => {
              const label = p.aliases?.length ? `${p.name} (+${p.aliases.length})` : p.name;
              return `<option value="${esc(p.name)}" ${activePerspObj?.name.toLowerCase() === p.name.toLowerCase() ? 'selected' : ''}>${esc(label)}</option>`;
            }).join('')}
          </select>
        ` : ''}
      </div>
    </div>

    ${filtered.length === 0 ? '<div class="panel"><div class="empty-state">No matches match your active filters.</div></div>' : `
      <div class="match-log-list">
        ${seasonGroups.map((grp) => {
          if (!grp.season) return grp.items.map(renderMatchCard).join('');
          const gw = grp.items.filter((x) => x.result === 'W').length;
          const gl = grp.items.filter((x) => x.result === 'L').length;
          const gRp = grp.items.reduce((s, x) => s + (x.rpDelta ?? 0), 0);
          const gRpCnt = grp.items.filter((x) => x.rpDelta !== null).length;
          return `
            <div class="season-divider">
              <div class="season-divider-left">
                <strong class="season-divider-name">${esc(grp.season)}</strong>
                <span class="mono season-divider-meta">${grp.items.length} matches</span>
                ${gw + gl > 0 ? `<span class="mono season-divider-meta"><span style="color:var(--good)">${gw}W</span>–<span style="color:var(--bad)">${gl}L</span> · ${Math.round((gw / (gw + gl)) * 100)}%</span>` : ''}
                ${gRpCnt ? `<span class="mono season-divider-meta" style="color:${gRp >= 0 ? 'var(--good)' : 'var(--bad)'};font-weight:600">${gRp >= 0 ? '+' : ''}${gRp} RP</span>` : ''}
              </div>
              <button class="season-filter-link" data-only-season="${esc(grp.season)}">Filter ${esc(grp.season)}</button>
            </div>
            ${grp.items.map(renderMatchCard).join('')}
          `;
        }).join('')}
      </div>
    `}
  `;

  // Wire controls
  container.querySelector('#ml-search')?.addEventListener('input', (e) => {
    state.matchLog.search = e.target.value;
    renderMatchLogView(container, args);
    const inp = container.querySelector('#ml-search');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  });
  container.querySelectorAll('[data-ml-queue]').forEach((b) => {
    b.addEventListener('click', () => {
      state.matchLog.queue = b.dataset.mlQueue;
      renderMatchLogView(container, args);
    });
  });
  container.querySelector('#ml-map')?.addEventListener('change', (e) => { state.matchLog.map = e.target.value; renderMatchLogView(container, args); });
  container.querySelector('#ml-result')?.addEventListener('change', (e) => { state.matchLog.result = e.target.value; renderMatchLogView(container, args); });
  container.querySelector('#ml-sort')?.addEventListener('change', (e) => { state.matchLog.sort = e.target.value; renderMatchLogView(container, args); });
  container.querySelector('#ml-persp')?.addEventListener('change', (e) => { state.matchLog.perspective = e.target.value; renderMatchLogView(container, args); });

  container.querySelectorAll('[data-only-season]').forEach((b) => {
    b.addEventListener('click', () => onSetSeason(b.dataset.onlySeason));
  });

  container.querySelectorAll('[data-toggle-match]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('[data-open-prof]') || e.target.closest('[data-rating-pop]')) return;
      const k = el.dataset.toggleMatch;
      state.matchLog.expandedKey = state.matchLog.expandedKey === k ? null : k;
      renderMatchLogView(container, args);
    });
  });

  container.querySelectorAll('[data-inspect-match]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); onInspectMatch(b.dataset.inspectMatch); }));
  container.querySelectorAll('[data-replay-match]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); if (b.dataset.replayMatch) onOpenReplay(b.dataset.replayMatch); }));
  container.querySelectorAll('[data-hm-match]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); onOpenHeatmap(b.dataset.hmMatch); }));
  container.querySelectorAll('[data-del-match]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); onDeleteMatch(b.dataset.delMatch); }));
  container.querySelectorAll('[data-open-prof]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); onOpenProfile(b.dataset.openProf); }));
  container.querySelectorAll('[data-track-name]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); onToggleTrack(b.dataset.trackName); }));
  container.querySelectorAll('[data-open-round]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); onOpenReplay(b.dataset.openRound); }));

  container.querySelectorAll('[data-open-cc-match]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-upload-cc-match]') || e.target.closest('[data-open-prof]') || e.target.closest('[data-rating-pop]')) return;
      e.stopPropagation();
      const id = el.dataset.openCcMatch;
      if (!id) return;
      const ccItem = ccOnlyPreviewById.get(id);
      const preview = ccItem
        ? ccItem.ccMatch
        : { map: el.dataset.ccMap || '', queue: el.dataset.ccQueue || '' };
      onOpenStatsCcMatch?.(id, preview);
    });
  });

  container.querySelectorAll('[data-upload-cc-match]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = b.dataset.uploadCcMatch;
      const item = ccOnlyPreviewById.get(id);
      onUploadReplayForMatch?.(item ? {
        id,
        map: item.mapLabel,
        queue: item.queue,
        scoreStr: item.scoreText,
        dateLabel: item.dateLabel,
      } : { id });
    });
  });
  const recItemByKey = new Map(enrichedRec.map((r) => [r.match.key, r]));
  container.querySelectorAll('[data-share-rec-match]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = recItemByKey.get(b.dataset.shareRecMatch);
      if (!item || !onShareMatchCard) return;
      const badge = item.perspMeta ? resolveRankBadge(item.perspMeta.rpAfter, item.perspMeta.rankLabel) : null;
      const scoreText = item.perspTeam !== null ? `${item.myScore} – ${item.oppScore}` : `${item.match.finalScore.team0} – ${item.match.finalScore.team1}`;
      onShareMatchCard({
        map: item.mapLabel,
        result: item.result,
        scoreText,
        queueLabel: item.queue === 'solo' ? 'Solo/Duo' : item.queue === 'flex' ? 'Flex' : (item.match.matchType || 'Ranked'),
        season: item.seasonKey,
        dateLabel: item.match.dateLabel,
        playerName: item.perspDisplay || 'Match Overview',
        kills: item.perspStats?.kills ?? item.an.kpis.totalKills,
        deaths: item.perspStats?.deaths ?? 0,
        kd: item.perspStats?.kd ?? 0,
        rating: item.perspStats?.rating ?? null,
        award: item.perspAward || null,
        hsPct: item.perspStats?.hsPct ?? item.an.kpis.hsPct,
        kostPct: item.perspStats?.kostPct ?? null,
        fkFd: item.perspStats ? `${item.perspStats.openingKills}/${item.perspStats.openingDeaths}` : '',
        rpDelta: item.rpDelta,
        rpAfter: item.perspMeta?.rpAfter ?? null,
        rankLabel: badge?.label || null,
        rankColor: badge?.color || null,
        operators: item.perspStats?.topOps || [],
        roundPips: item.an.roundSummaries.map((rs) => ({
          side: rs.winnerSide,
          won: item.perspTeam !== null ? rs.winnerTeam === item.perspTeam : rs.winnerSide === 'attack',
        })),
        statsCcMatchId: item.statsCcMatchId,
        matchKey: item.match.key,
      });
    });
  });

  container.querySelectorAll('[data-share-cc-match]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = ccOnlyPreviewById.get(b.dataset.shareCcMatch);
      if (!item || !onShareMatchCard) return;
      const ccRating = getItemRatingDetail(item)?.rating ?? null;
      onShareMatchCard({
        map: item.mapLabel,
        result: item.result,
        scoreText: item.scoreText,
        queueLabel: item.queue === 'solo' ? 'Solo/Duo' : 'Flex',
        season: item.seasonKey,
        dateLabel: item.dateLabel,
        playerName: item.perspDisplay,
        kills: item.kills,
        deaths: item.deaths,
        kd: item.kd,
        rating: ccRating,
        hsPct: null,
        kostPct: null,
        rpDelta: item.rpDelta,
        rpAfter: item.perspMeta?.rpAfter ?? null,
        rankLabel: item.rankBadge?.label || null,
        rankColor: item.rankBadge?.color || null,
        operators: [],
        roundPips: [],
        statsCcMatchId: item.statsCcMatchId,
      });
    });
  });
}

function renderExpandedMatchBox(match, an, { getDisplayName, isTracked, statsCcMatchId = null, queue = null, lobbyRanks = null, awards = null }) {
  const team0 = an.scoreboard.filter((p) => p.team === 0);
  const team1 = an.scoreboard.filter((p) => p.team === 1);
  const hasLobbyRanks = Boolean(lobbyRanks && (Object.keys(lobbyRanks.byLabel || {}).length > 0 || Object.keys(lobbyRanks.byName || {}).length > 0));
  const lookupRank = (p) => {
    if (!lobbyRanks) return null;
    const rawName = match.identities.get(p.player) || p.player;
    return lobbyRanks.byLabel?.[p.player]
      || lobbyRanks.byName?.[String(rawName).toLowerCase()]
      || null;
  };
  const colSpan = hasLobbyRanks ? 11 : 10;
  const renderTeamRows = (list, teamIdx) => list.map((p) => {
    const rawName = match.identities.get(p.player) || p.player;
    const shown = getDisplayName(p.player);
    const tracked = isTracked(rawName);
    const rk = lookupRank(p);
    const aw = awards?.byPlayer?.get(p.player) || null;
    return `
      <tr>
        <td>
          <div class="player-cell">
            <button class="star-btn ${tracked ? 'on' : ''}" data-track-name="${esc(rawName)}" title="${tracked ? 'Untrack player' : 'Track player profile'}">${tracked ? '★' : '☆'}</button>
            <span class="team-dot t${teamIdx}"></span>
            <strong class="link-inline" data-open-prof="${esc(rawName)}">${esc(shown)}</strong>
            ${renderAwardBadge(aw, { compact: true })}
          </div>
        </td>
        ${hasLobbyRanks ? `
          <td>
            ${rk?.rankLabel
              ? `<span class="rank-inline mono" style="font-size:11.5px;color:${rk.color}" title="${esc(rk.rankLabel)}${rk.rpAfter ? ` (${rk.rpAfter} RP)` : ''}">${renderRankIcon(rk.rankLabel, 17)}<span>${esc(rk.shortLabel || rk.rankLabel)}</span>${rk.rpAfter ? `<span style="color:var(--text-muted);font-size:10.5px">${rk.rpAfter}</span>` : ''}</span>`
              : '<span class="mono" style="font-size:11px;color:var(--text-muted)">Unranked</span>'}
          </td>
        ` : ''}
        <td style="color:var(--text-secondary)">
          <div class="op-strip">${p.topOps.map((op) => `<span class="op-chip" title="${esc(op)}">${renderOperatorIcon(op, 16)}<span>${esc(op)}</span></span>`).join('') || '—'}</div>
        </td>
        <td class="num">${renderRatingPill(p.ratingDetail, { label: shown })}</td>
        <td class="num"><strong>${p.kills}</strong></td>
        <td class="num">${p.deaths}</td>
        <td class="num">${p.kd.toFixed(2)}</td>
        <td class="num">${p.hsPct.toFixed(0)}%</td>
        <td class="num">${p.kostPct.toFixed(0)}%</td>
        <td class="num">${p.openingKills}/${p.openingDeaths}</td>
        <td class="num">${p.plants + p.disables > 0 ? `${p.plants}P/${p.disables}D` : '—'}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="match-drawer">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span class="mono" style="font-size:11px;color:var(--text-muted)">
            ${match.ccFillRoundCount > 0
              ? `Stitched ${match.recRoundCount} .rec round(s) + ${match.ccFillRoundCount} missing round(s) backfilled from stats.cc`
              : statsCcMatchId
                ? 'Verified & paired with official stats.cc Ranked match'
                : `${match.rounds.length} decoded .rec round(s)`}
          </span>
          ${lobbyRanks?.avgRank ? `
            <span class="lobby-rank-chip mono">
              <span style="color:var(--text-muted)">Lobby Avg</span>
              ${renderRankIcon(lobbyRanks.avgRank.label, 16)}
              <strong style="color:${lobbyRanks.avgRank.color}">${esc(lobbyRanks.avgRank.label)}</strong>
              <span style="color:var(--text-muted)">(${lobbyRanks.avgRp} RP)</span>
              ${lobbyRanks.peakRank ? `<span style="color:var(--text-muted)">· Peak</span> ${renderRankIcon(lobbyRanks.peakRank.label, 15)} <span style="color:${lobbyRanks.peakRank.color}">${esc(lobbyRanks.peakRank.shortLabel || lobbyRanks.peakRank.label)}</span>` : ''}
            </span>
          ` : ''}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn btn-xs btn-atk-soft" data-share-rec-match="${esc(match.key)}" title="Generate Discord-ready Match Recap PNG">Share Recap Card</button>
          ${statsCcMatchId ? `<button class="btn btn-xs" data-open-cc-match="${esc(statsCcMatchId)}" data-cc-map="${esc(match.map)}" data-cc-queue="${esc(queue || '')}">Full stats.cc Scoreboard ↗</button>` : ''}
        </div>
      </div>
      <div class="round-strip" style="margin-bottom:12px">
        ${an.roundSummaries.map((rs) => rs.isStatsCcFill ? `
          <button class="round-chip cc-fill-chip" style="min-width:102px;padding:6px 8px" ${statsCcMatchId ? `data-open-cc-match="${esc(statsCcMatchId)}" data-cc-map="${esc(match.map)}" data-cc-queue="${esc(queue || '')}"` : 'disabled'} title="Round ${rs.roundNum} backfilled from stats.cc (disconnected — click to view stats.cc scoreboard)">
            <div class="round-chip-top">
              <span>R${rs.roundNum}</span>
              <span class="tag tag-neutral" style="font-size:9px;padding:0 4px">stats.cc</span>
            </div>
            <div class="round-chip-meta">${esc(rs.winCondition)}</div>
          </button>
        ` : `
          <button class="round-chip" style="min-width:96px;padding:6px 8px" data-open-round="${esc(rs.id)}" title="${rs.bombSite ? esc(rs.bombSite.label) : ''}">
            <div class="round-chip-top">
              <span>R${rs.roundNum}</span>
              <span class="tag ${rs.winnerSide === 'attack' ? 'tag-atk' : 'tag-def'}">${rs.winnerSide === 'attack' ? 'ATK' : 'DEF'}</span>
            </div>
            <div class="round-chip-meta">${rs.bombSite ? esc(rs.bombSite.short) : esc(rs.winCondition)}</div>
          </button>
        `).join('')}
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Player</th>
              ${hasLobbyRanks ? '<th>Rank</th>' : ''}
              <th>Operators</th>
              <th class="num" title="SiegeGG-style 9-factor Rating 2.0 (1.00 = average)">Rating</th>
              <th class="num">K</th>
              <th class="num">D</th>
              <th class="num">K/D</th>
              <th class="num">HS%</th>
              <th class="num">KOST</th>
              <th class="num">FK/FD</th>
              <th class="num">Obj</th>
            </tr>
          </thead>
          <tbody>
            ${renderTeamRows(team0, 0)}
            ${team1.length ? `<tr><td colspan="${colSpan}" style="padding:3px 12px;background:var(--bg-base);font-size:11px;color:var(--text-muted)" class="mono">OPPOSING TEAM</td></tr>` : ''}
            ${renderTeamRows(team1, 1)}
          </tbody>
        </table>
      </div>
    </div>
  `;
}
