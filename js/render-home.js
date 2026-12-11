// render-home.js — Modern Esports Command Home Page (#/home)
// Brings together active player spotlight, recent form & streak, headline KPI ribbon,
// 1-click latest 2D Replay round launcher, recent matches feed, RP trend sparkline,
// map pool snapshot, and tracked squad pulse.

import { computeAnalytics, computeStatsCcPlayerRating, computeMatchAwards, computeStatsCcMatchAwards, formatRatingTooltip, renderRatingPill, registerRatingPopover, renderAwardBadge } from './analytics.js?v=25';
import { computePlayerProfile, resolvePlayerInMatch, renderRoleBadge } from './profiles.js?v=25';
import { allProfileHandles, renderRankIcon, rpToRank, getRankProgress } from './storage.js?v=25';
import { renderOperatorIcon } from './operators.js?v=25';
import { getMapThumbnailUrl } from './map-blueprints.js?v=25';
import { getAllCachedStatsCcMatches, computeLobbyRanksFromCcMatch } from './cloud.js?v=25';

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
  if (s.includes('diamond')) return '#38bdf8';
  if (s.includes('emerald')) return '#22c55e';
  if (s.includes('platinum')) return '#38bdf8';
  if (s.includes('gold')) return '#f59e0b';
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

function getProfileLiveRanks(profileObj, liveRanks) {
  if (!liveRanks || typeof liveRanks !== 'object') return [];
  const out = [];
  for (const h of allProfileHandles(profileObj)) {
    const data = liveRanks[h.toLowerCase()];
    if (data) out.push({ handle: h, data });
  }
  return out;
}

function getBestRankFromLive(liveList) {
  let bestRp = 0;
  let bestLabel = null;
  let solo = null;
  let flex = null;
  let peakRp = 0;
  let peakLabel = null;
  for (const { data } of liveList) {
    const qs = data.queues || {};
    const cands = [
      { rp: Number(data.rankPoints || 0), label: data.rankLabel },
      { rp: Number(qs.solo?.rankPoints || 0), label: qs.solo?.rankLabel },
      { rp: Number(qs.flex?.rankPoints || 0), label: qs.flex?.rankLabel },
    ];
    for (const c of cands) {
      if (c.rp > bestRp) { bestRp = c.rp; bestLabel = c.label; }
    }
    const peakCands = [
      { rp: Number(data.maxRankPoints || 0), label: data.maxRankLabel },
      { rp: Number(qs.solo?.maxRankPoints || 0), label: qs.solo?.maxRankLabel },
      { rp: Number(qs.flex?.maxRankPoints || 0), label: qs.flex?.maxRankLabel },
    ];
    for (const c of peakCands) {
      if (c.rp > peakRp) { peakRp = c.rp; peakLabel = c.label; }
    }
    if (qs.solo?.rankPoints > 0 && (!solo || qs.solo.rankPoints > solo.rp)) {
      solo = { rp: qs.solo.rankPoints, badge: resolveRankBadge(qs.solo.rankPoints, qs.solo.rankLabel) };
    }
    if (qs.flex?.rankPoints > 0 && (!flex || qs.flex.rankPoints > flex.rp)) {
      flex = { rp: qs.flex.rankPoints, badge: resolveRankBadge(qs.flex.rankPoints, qs.flex.rankLabel) };
    }
  }
  return {
    bestRp,
    badge: bestRp > 0 ? resolveRankBadge(bestRp, bestLabel) : null,
    peakRp: Math.max(peakRp, bestRp),
    peakBadge: Math.max(peakRp, bestRp) > 0 ? resolveRankBadge(Math.max(peakRp, bestRp), peakLabel || bestLabel) : null,
    solo,
    flex,
  };
}

function buildRpSparklineSvg(points) {
  if (!points || points.length < 2) return '';
  const W = 320;
  const H = 84;
  const padX = 8;
  const padY = 10;
  const vals = points.map((p) => p.rp);
  let minV = Math.min(...vals);
  let maxV = Math.max(...vals);
  if (maxV - minV < 30) { minV -= 15; maxV += 15; }
  const span = maxV - minV || 1;
  const coords = points.map((p, i) => {
    const x = padX + (i / (points.length - 1)) * (W - padX * 2);
    const y = padY + (1 - (p.rp - minV) / span) * (H - padY * 2);
    return { x, y, ...p };
  });
  const rising = vals[vals.length - 1] >= vals[0];
  const stroke = rising ? '#22c55e' : '#ef4444';
  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${H} L${coords[0].x.toFixed(1)},${H} Z`;
  const last = coords[coords.length - 1];
  return `
    <svg class="home-spark-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Ranked RP trend">
      <defs>
        <linearGradient id="homeRpGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${stroke}" stop-opacity="0.26" />
          <stop offset="100%" stop-color="${stroke}" stop-opacity="0" />
        </linearGradient>
      </defs>
      <path d="${areaPath}" fill="url(#homeRpGrad)" />
      <path d="${linePath}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
      <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="3.5" fill="${stroke}" stroke="#11141c" stroke-width="1.5" />
    </svg>
  `;
}

export function renderHomeView(container, args) {
  const {
    dataset,
    state,
    getDisplayName,
    onNavigate,
    onOpenProfile,
    onOpenReplay,
    onInspectMatch,
    onOpenStatsCcMatch,
    onUploadReplayForMatch,
    onShareProfileCard,
    onOpenImport,
    onPickFolder,
    onPickRecFiles,
    onOpenCloud,
    onLoadDemo,
    onSyncLiveRank,
  } = args;

  const allMatches = dataset?.matches || [];
  const seasonFilter = state.seasonFilter || 'all';
  const liveRanks = state.liveRanks || {};
  const metaMap = state.matchMetaMap || {};
  const ccToRec = state.ccToRecKey || {};
  const cloudConnected = Boolean(state.effectiveApiUrl);

  // Build perspective list from tracked profiles + recordedBy fallback
  const perspectiveList = [...(state.trackedProfiles || [])];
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

  const activeLive = activePerspObj ? getProfileLiveRanks(activePerspObj, liveRanks) : [];
  const bestRank = getBestRankFromLive(activeLive);

  // Gather recent unified matches (replays + stats.cc-only) for active perspective & season
  const seasonMatches = seasonFilter === 'all'
    ? allMatches
    : allMatches.filter((m) => (m.season || 'Unknown') === seasonFilter);

  const recEntries = seasonMatches.map((m) => {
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
    const award = perspLabel ? (awards.byPlayer.get(perspLabel) || null) : null;
    const myScore = perspTeam === 1 ? fs.team1 : fs.team0;
    const oppScore = perspTeam === 1 ? fs.team0 : fs.team1;
    let result = 'N';
    if (perspTeam !== null) {
      result = myScore > oppScore ? 'W' : myScore < oppScore ? 'L' : 'D';
    }
    const matchEntry = metaMap[m.key] || null;
    const perspMeta = (activePerspObj && matchEntry?.byProfile?.[activePerspObj.name.toLowerCase()]) || null;
    const rpDelta = perspMeta && typeof perspMeta.rpDelta === 'number' ? perspMeta.rpDelta : null;
    const queue = perspMeta?.queue || matchEntry?.queue || null;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(m.matchId || ''));
    const statsCcMatchId = perspMeta?.statsCcMatchId || matchEntry?.statsCcMatchId || (isUuid ? m.matchId : null);

    return {
      isStatsCcOnly: false,
      match: m,
      an,
      mapLabel: cleanMapName(m.map),
      scoreText: perspTeam !== null ? `${myScore} – ${oppScore}` : `${fs.team0} – ${fs.team1}`,
      result,
      award,
      queue,
      seasonKey: m.season || 'Unknown',
      timestamp: m.timestamp || 0,
      dateLabel: m.dateLabel || '',
      kills: perspStats?.kills ?? 0,
      deaths: perspStats?.deaths ?? 0,
      kd: perspStats?.kd ?? 0,
      ratingDetail: perspStats?.ratingDetail || null,
      hasStats: Boolean(perspStats),
      topOps: perspStats?.topOps || [],
      rpDelta,
      rpAfter: perspMeta?.rpAfter ?? null,
      statsCcMatchId,
      firstPlayableRoundId: m.rounds.find((r) => !r.isStatsCcFill)?.id || null,
    };
  });

  const ccEntries = [];
  if (activePerspObj) {
    const seenIds = new Set();
    for (const { data } of activeLive) {
      for (const rm of data.recentMatches || []) {
        if (!rm?.id || ccToRec[rm.id] || seenIds.has(rm.id)) continue;
        seenIds.add(rm.id);
        const sk = rm.season || data.seasonId || 'Y11S4';
        if (seasonFilter !== 'all' && sk !== seasonFilter) continue;
        const queue = rm.queue || (rm.playlist === 'ranked-solo' ? 'solo' : 'flex');
        const hasDelta = rm.rpDelta !== null && rm.rpDelta !== undefined && Number.isFinite(Number(rm.rpDelta));
        const rawDelta = hasDelta ? Math.round(Number(rm.rpDelta)) : null;
        const isPlacement = Boolean(rm.isPlacement) || (rawDelta !== null && Math.abs(rawDelta) >= 500);
        const usableDelta = (!isPlacement && (rm.sessionMatches || 1) <= 1 && rawDelta !== null && (rawDelta !== 0 || (rm.rpAfter || 0) > 0))
          ? rawDelta
          : null;
        const result = rm.outcome === 'win' ? 'W' : rm.outcome === 'loss' ? 'L' : 'D';
        const scores = Array.isArray(rm.scores) && rm.scores.length >= 2 ? rm.scores : null;
        const myScore = scores ? (rm.outcome === 'win' ? Math.max(scores[0], scores[1]) : rm.outcome === 'loss' ? Math.min(scores[0], scores[1]) : scores[0]) : 0;
        const oppScore = scores ? (rm.outcome === 'win' ? Math.min(scores[0], scores[1]) : rm.outcome === 'loss' ? Math.max(scores[0], scores[1]) : scores[1]) : 0;
        const kills = Number(rm.kills ?? 0);
        const deaths = Number(rm.deaths ?? 0);
        ccEntries.push({
          isStatsCcOnly: true,
          ccMatch: rm,
          statsCcMatchId: rm.id,
          mapLabel: cleanMapName(rm.map),
          scoreText: scores ? `${myScore} – ${oppScore}` : '—',
          result,
          queue,
          seasonKey: sk,
          timestamp: Date.parse(rm.startedAt || rm.endedAt || '') || 0,
          dateLabel: formatShortDate(rm.startedAt || rm.endedAt),
          kills,
          deaths,
          kd: deaths > 0 ? kills / deaths : kills,
          hasStats: true,
          topOps: [],
          rpDelta: usableDelta,
          rpAfter: rm.rpAfter != null ? Number(rm.rpAfter) : null,
        });
      }
    }
  }

  const allTimeline = [...recEntries, ...ccEntries].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  // Smooth skeleton shimmer while initial Website Cloud sync is still loading
  if (allTimeline.length === 0 && activeLive.length === 0 && state.cloudSyncing) {
    container.innerHTML = `
      <div class="skel-stack">
        <div class="skel-hero skel-shimmer"></div>
        <div class="skel-ribbon">
          <div class="skel-cell skel-shimmer"></div>
          <div class="skel-cell skel-shimmer"></div>
          <div class="skel-cell skel-shimmer"></div>
          <div class="skel-cell skel-shimmer"></div>
          <div class="skel-cell skel-shimmer"></div>
        </div>
        <div class="home-grid">
          <div class="skel-stack">
            <div class="skel-row skel-shimmer"></div>
            <div class="skel-row skel-shimmer"></div>
            <div class="skel-row skel-shimmer"></div>
            <div class="skel-row skel-shimmer"></div>
          </div>
          <div class="skel-stack">
            <div class="skel-side skel-shimmer"></div>
            <div class="skel-side skel-shimmer"></div>
          </div>
        </div>
      </div>
    `;
    return;
  }

  // Brand-new empty state when zero matches & zero live rank data exist
  if (allTimeline.length === 0 && activeLive.length === 0) {
    container.innerHTML = `
      <div class="home-onboard">
        <div class="home-onboard-hero">
          <div class="home-onboard-eyebrow mono">LOCAL GO WEBASSEMBLY DECODER · LIVE STATS.CC RP</div>
          <h2 class="home-onboard-title">Your Rainbow Six Siege Telemetry Hub</h2>
          <p class="home-onboard-sub">
            Drop your Siege <code>MatchReplay</code> folder to decode <code>.rec</code> files locally in your browser — unlock calibrated 2D tactical replays, floor death heatmaps, clutch audits, and verified Solo/Duo &amp; Flex Ranked RP.
          </p>
          <div class="home-onboard-actions">
            <button class="btn btn-primary" id="home-empty-folder">Select MatchReplay Folder</button>
            <button class="btn" id="home-empty-rec">Select .rec Files</button>
            <button class="btn btn-ghost" id="home-empty-cloud">Connect Cloud &amp; Rank</button>
            <button class="btn btn-ghost" id="home-empty-demo">Try Sample Demo</button>
          </div>
        </div>
        <div class="home-onboard-pillars">
          <div class="onboard-pillar">
            <div class="onboard-pillar-kicker mono">01 · 2D TACTICAL REPLAY</div>
            <strong>Watch Every Round Overhead</strong>
            <p>Scrub live player movement, FOV cones, gunfights, utility, and bomb sites on calibrated Siege floor blueprints.</p>
          </div>
          <div class="onboard-pillar">
            <div class="onboard-pillar-kicker mono">02 · VERIFIED RANKED RP</div>
            <strong>Solo/Duo &amp; Flex Synced Automatically</strong>
            <p>Pairs local replays with official stats.cc Ranked scores, RP deltas, 10-player scoreboards, and disconnect stitching.</p>
          </div>
          <div class="onboard-pillar">
            <div class="onboard-pillar-kicker mono">03 · SQUAD &amp; MAP PREP</div>
            <strong>Heatmaps, Ban Assistant &amp; Synergy</strong>
            <p>Spot first-death traps, measure teammate trade chemistry, audit 5v3 throws, and prep map bans before queue.</p>
          </div>
        </div>
      </div>
    `;
    container.querySelector('#home-empty-folder')?.addEventListener('click', onPickFolder);
    container.querySelector('#home-empty-rec')?.addEventListener('click', onPickRecFiles);
    container.querySelector('#home-empty-cloud')?.addEventListener('click', onOpenCloud);
    container.querySelector('#home-empty-demo')?.addEventListener('click', onLoadDemo);
    return;
  }

  // Compute active profile telemetry stats
  const profile = activePerspObj
    ? computePlayerProfile(dataset, activePerspObj, { seasonFilter, rpStore: state.rpStore })
    : { found: false, overall: {}, maps: [] };

  // Aggregate headline stats across unified timeline (replays + stats.cc-only)
  const wins = allTimeline.filter((e) => e.result === 'W').length;
  const losses = allTimeline.filter((e) => e.result === 'L').length;
  const winRate = wins + losses > 0 ? Math.round((wins / (wins + losses)) * 100) : null;
  const totalK = allTimeline.reduce((s, e) => s + (e.hasStats ? e.kills : 0), 0);
  const totalD = allTimeline.reduce((s, e) => s + (e.hasStats ? e.deaths : 0), 0);
  const combinedKd = totalD > 0 ? totalK / totalD : totalK;
  const netRp = allTimeline.reduce((s, e) => s + (e.rpDelta ?? 0), 0);
  const rpCount = allTimeline.filter((e) => e.rpDelta !== null).length;

  // Compute current Win/Loss streak + recent 8 form strip
  const decided = allTimeline.filter((e) => e.result === 'W' || e.result === 'L');
  const recentForm = decided.slice(0, 8);
  let streakType = decided[0]?.result || null;
  let streakLen = 0;
  for (const m of decided) {
    if (m.result === streakType) streakLen++;
    else break;
  }

  // Latest playable .rec match for the 1-click 2D Replay launcher
  const latestRec = recEntries
    .filter((e) => e.firstPlayableRoundId)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))[0] || null;

  // RP trend sparkline points (oldest -> newest from stats.cc recent matches with rpAfter > 0)
  const rpPoints = [];
  for (const { data } of activeLive) {
    for (const rm of data.recentMatches || []) {
      const rp = Number(rm.rpAfter || 0);
      if (rp > 0) {
        rpPoints.push({
          t: Date.parse(rm.startedAt || rm.endedAt || '') || 0,
          rp,
          delta: rm.rpDelta,
        });
      }
    }
  }
  rpPoints.sort((a, b) => a.t - b.t);
  const sparkPoints = rpPoints.slice(-16);
  const sparkDelta = sparkPoints.length >= 2 ? sparkPoints[sparkPoints.length - 1].rp - sparkPoints[0].rp : null;

  // Map Pool Snapshot (combine replays + stats.cc-only by map)
  const mapPoolMap = new Map();
  for (const item of allTimeline) {
    const key = item.mapLabel;
    if (!mapPoolMap.has(key)) mapPoolMap.set(key, { map: key, wins: 0, losses: 0, kills: 0, deaths: 0, matches: 0 });
    const row = mapPoolMap.get(key);
    row.matches++;
    if (item.result === 'W') row.wins++;
    if (item.result === 'L') row.losses++;
    if (item.hasStats) { row.kills += item.kills; row.deaths += item.deaths; }
  }
  const mapPoolRows = Array.from(mapPoolMap.values())
    .map((m) => ({
      ...m,
      decided: m.wins + m.losses,
      wr: m.wins + m.losses > 0 ? (m.wins / (m.wins + m.losses)) * 100 : 50,
      kd: m.deaths > 0 ? m.kills / m.deaths : m.kills,
    }))
    .sort((a, b) => b.wr - a.wr || b.matches - a.matches || b.kd - a.kd);

  // Squad pulse summaries
  const squadRows = (state.trackedProfiles || []).map((profObj) => {
    const live = getProfileLiveRanks(profObj, liveRanks);
    const rank = getBestRankFromLive(live);
    const st = computePlayerProfile(dataset, profObj, { seasonFilter, rpStore: state.rpStore });
    return { profObj, rank, st };
  });

  const heroTint = bestRank.badge?.color || '#38bdf8';
  const rankProg = bestRank.bestRp > 0 ? getRankProgress(bestRank.bestRp, bestRank.badge?.label) : null;
  const latestMapThumb = latestRec ? getMapThumbnailUrl(latestRec.match.map || latestRec.mapLabel) : null;
  const topAtkOps = profile.found
    ? (profile.operators || []).filter((o) => o.side === 'attack').slice(0, 3)
    : [];
  const topDefOps = profile.found
    ? (profile.operators || []).filter((o) => o.side === 'defense').slice(0, 3)
    : [];
  const ccById = new Map(ccEntries.map((c) => [c.statsCcMatchId, c]));

  const renderOpCard = (op) => {
    const kdVal = op.deaths > 0 ? op.kills / op.deaths : op.kills;
    const wrVal = op.picks > 0 ? Math.round((op.wins / op.picks) * 100) : 0;
    const kdCol = kdVal >= 1.15 ? 'var(--good)' : kdVal < 0.85 ? 'var(--bad)' : 'var(--text-primary)';
    return `
      <div class="op-show-card">
        <div class="op-show-ico">${renderOperatorIcon(op.operator, 28)}</div>
        <div class="op-show-copy">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
            <strong>${esc(op.operator)}</strong>
            ${op.ratingDetail ? renderRatingPill(op.ratingDetail, { compact: true, label: op.operator }) : ''}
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
  const homeRatingPopId = profile.found
    ? registerRatingPopover(profile.overall.ratingDetail, { label: activePerspObj?.name || 'Siege Rating 2.0' })
    : '';

  container.innerHTML = `
    <!-- Player Command Hero -->
    <div class="home-hero" style="--hero-tint:${heroTint}">
      <div class="home-hero-main">
        <div class="home-hero-left">
          ${bestRank.badge
            ? `<div class="home-hero-crest" title="${esc(bestRank.badge.label)} (${bestRank.bestRp} RP)">${renderRankIcon(bestRank.badge.label, 56)}</div>`
            : `<div class="profile-avatar mono" style="width:56px;height:56px;font-size:18px">${esc((activePerspObj?.name || 'SR').slice(0, 2).toUpperCase())}</div>`}
          <div class="home-hero-copy">
            <div class="home-hero-name-row">
              <h2 class="home-hero-name">${esc(activePerspObj?.name || 'Siege Rec Lab')}</h2>
              ${profile.role ? renderRoleBadge(profile.role) : ''}
              ${streakLen >= 2 ? `<span class="home-streak ${streakType === 'W' ? 'streak-w' : 'streak-l'} mono">${streakLen}${streakType} Streak</span>` : ''}
              ${perspectiveList.length > 1 ? `
                <select id="home-persp" class="home-persp-sel" aria-label="Switch active player">
                  ${perspectiveList.map((p) => `<option value="${esc(p.name)}" ${activePerspObj?.name.toLowerCase() === p.name.toLowerCase() ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
                </select>
              ` : ''}
            </div>
            <div class="home-hero-meta">
              ${bestRank.solo?.badge ? `<span class="home-queue-chip rank-inline mono"><span class="queue-pill-lbl">Solo</span>${renderRankIcon(bestRank.solo.badge.label, 16)}<strong style="color:${bestRank.solo.badge.color}">${esc(bestRank.solo.badge.label)}</strong> <span>${bestRank.solo.rp}</span></span>` : ''}
              ${bestRank.flex?.badge ? `<span class="home-queue-chip rank-inline mono"><span class="queue-pill-lbl">Flex</span>${renderRankIcon(bestRank.flex.badge.label, 16)}<strong style="color:${bestRank.flex.badge.color}">${esc(bestRank.flex.badge.label)}</strong> <span>${bestRank.flex.rp}</span></span>` : ''}
              ${recentForm.length > 0 ? `
                <div class="home-form-strip" title="Recent match results (newest on left)">
                  <span class="home-form-lbl">Form</span>
                  ${recentForm.map((f) => `<span class="form-pip ${f.result === 'W' ? 'w' : 'l'}" title="${esc(f.mapLabel)} (${esc(f.scoreText)})">${f.result}</span>`).join('')}
                </div>
              ` : ''}
            </div>
          </div>
        </div>

        <div class="home-hero-actions">
          ${latestRec ? `<button class="btn btn-primary btn-sm" id="home-replay-latest">2D Replay Latest</button>` : `<button class="btn btn-primary btn-sm" id="home-import-btn">Import Replays</button>`}
          ${activePerspObj ? `<button class="btn btn-sm" id="home-open-profile">Profile</button>` : ''}
          ${(profile.found || activeLive.length > 0) && activePerspObj ? `<button class="btn btn-sm btn-ghost" id="home-share-card">Share Card</button>` : ''}
          ${cloudConnected && activePerspObj ? `<button class="btn btn-sm btn-ghost" id="home-sync-rank" ${state.rankSyncing ? 'disabled' : ''}>${state.rankSyncing ? 'Syncing…' : 'Sync'}</button>` : ''}
        </div>
      </div>

      ${rankProg ? `
        <div class="rank-prog-wrap">
          <div class="rank-prog-edge mono">
            ${renderRankIcon(rankProg.curLabel, 18)}
            <strong style="color:${rankProg.color}">${esc(rankProg.curLabel)}</strong>
            <span style="color:var(--text-muted)">${rankProg.rp} RP</span>
          </div>
          <div class="rank-prog-track" title="${rankProg.isTopTier ? 'Top Tier Achieved' : `${rankProg.pct}% to ${rankProg.nextLabel}`}">
            <span class="rank-prog-fill" style="width:${rankProg.pct}%;background:${rankProg.color}"></span>
          </div>
          <div class="rank-prog-edge mono">
            ${rankProg.isTopTier
              ? `<span style="color:${rankProg.color};font-weight:700">MAX TIER</span>`
              : `<span style="color:var(--text-secondary)"><strong>${rankProg.rpToNext}</strong> RP to <span style="color:${rankProg.nextColor}">${esc(rankProg.nextLabel)}</span></span>${renderRankIcon(rankProg.nextLabel, 18)}`}
          </div>
        </div>
      ` : ''}
    </div>

    <!-- Flush 5-Stat Headline Ribbon -->
    <div class="stat-ribbon stat-ribbon-5">
      <div class="stat-cell">
        <div class="stat-label">${seasonFilter === 'all' ? 'Record' : `${esc(seasonFilter)} Record`}</div>
        <div class="stat-value">${wins + losses > 0 ? `<span style="color:var(--good)">${wins}W</span><span class="stat-dim">–</span><span style="color:var(--bad)">${losses}L</span>` : '—'}</div>
        <div class="stat-sub">${winRate !== null ? `${winRate}% Win Rate · ${allTimeline.length}M` : `${allTimeline.length} matches`}</div>
        ${winRate !== null ? `<div class="stat-micro-bar"><span style="width:${winRate}%;background:${winRate >= 50 ? 'var(--good)' : 'var(--bad)'}"></span></div>` : ''}
      </div>
      <div class="stat-cell ${homeRatingPopId ? 'stat-cell-clickable' : ''}" ${homeRatingPopId ? `data-rating-pop="${homeRatingPopId}" role="button" tabindex="0" title="${esc(`${formatRatingTooltip(profile.overall.ratingDetail)}\n\nClick for interactive 9-factor breakdown`)}"` : ''}>
        <div class="stat-label">Siege Rating ${homeRatingPopId ? '<span class="stat-pop-hint">ⓘ</span>' : ''}</div>
        <div class="stat-value" style="color:${profile.found ? profile.overall.ratingDetail.tier.color : 'var(--text-muted)'}">${profile.found ? profile.overall.rating.toFixed(2) : '—'}</div>
        <div class="stat-sub">${profile.found ? `${profile.overall.ratingDetail.tier.label}${profile.mvpCount ? ` · ${profile.mvpCount} MVP` : ` · ${profile.overall.entryDiff >= 0 ? '+' : ''}${profile.overall.entryDiff} Entry`}` : 'Import .rec for Rating 2.0'}</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">K/D Ratio</div>
        <div class="stat-value" style="color:${combinedKd >= 1.15 ? 'var(--good)' : combinedKd > 0 && combinedKd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${totalK + totalD > 0 ? combinedKd.toFixed(2) : '—'}</div>
        <div class="stat-sub">${totalK + totalD > 0 ? `${totalK}K / ${totalD}D${profile.found ? ` · ${profile.overall.hsPct.toFixed(0)}% HS` : ''}` : 'No combat data'}</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">Replay KOST</div>
        <div class="stat-value" style="color:${profile.found && profile.overall.kostPct >= 70 ? 'var(--good)' : 'var(--text-primary)'}">${profile.found ? `${profile.overall.kostPct.toFixed(0)}%` : '—'}</div>
        <div class="stat-sub">${profile.found ? `${profile.overall.srvPct.toFixed(0)}% SRV · ${profile.overall.trades} trades` : 'Import .rec for KOST'}</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">Net Ranked RP</div>
        <div class="stat-value" style="color:${rpCount ? (netRp >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--text-muted)'}">${rpCount ? `${netRp >= 0 ? '+' : ''}${netRp}` : '—'}</div>
        <div class="stat-sub">${bestRank.peakBadge ? `Peak: ${esc(bestRank.peakBadge.label)} (${bestRank.peakRp})` : (rpCount ? `${rpCount} verified` : 'Sync live rank')}</div>
      </div>
    </div>

    <!-- Main 2-Column Command Grid -->
    <div class="home-grid">
      <div class="home-col-main">
        ${latestRec ? `
          <div class="panel home-replay-launcher ${latestMapThumb ? 'has-map-art' : ''}" ${latestMapThumb ? `style="--map-bg:url('${esc(latestMapThumb)}')"` : ''}>
            <div class="home-card-head">
              <div>
                <div class="home-card-kicker mono">LATEST 2D REPLAY</div>
                <div class="home-replay-title">
                  <strong>${esc(latestRec.mapLabel)}</strong>
                  <span class="mono" style="color:${latestRec.result === 'W' ? 'var(--good)' : latestRec.result === 'L' ? 'var(--bad)' : 'var(--text-secondary)'}">${esc(latestRec.scoreText)}</span>
                  <span class="home-muted-dot">· ${esc(latestRec.dateLabel)}</span>
                </div>
              </div>
              <div style="display:flex;gap:6px">
                <button class="btn btn-sm" data-home-inspect="${esc(latestRec.match.key)}">Inspect</button>
                <button class="btn btn-sm btn-primary" data-home-replay="${esc(latestRec.firstPlayableRoundId)}">Watch 2D ↗</button>
              </div>
            </div>
            <div class="home-round-strip">
              ${latestRec.an.roundSummaries.map((rs) => rs.isStatsCcFill ? `
                <span class="rp-rnd-pill disabled" title="Round ${rs.roundNum} backfilled from stats.cc (no .rec telemetry)">
                  <span class="rp-rnd-dot"></span>
                  <span class="mono">R${rs.roundNum}</span>
                  <span class="rp-rnd-site">cc</span>
                </span>
              ` : `
                <button class="rp-rnd-pill" data-home-replay="${esc(rs.id)}" title="Jump to Round ${rs.roundNum}${rs.bombSite ? ` · ${rs.bombSite.label}` : ''} (${rs.winnerSide.toUpperCase()} win)">
                  <span class="rp-rnd-dot ${rs.winnerSide === 'attack' ? 'atk' : 'def'}"></span>
                  <span class="mono" style="font-weight:700">R${rs.roundNum}</span>
                  ${rs.bombSite ? `<span class="rp-rnd-site">${esc(rs.bombSite.short)}</span>` : ''}
                </button>
              `).join('')}
            </div>
          </div>
        ` : ''}

        ${(topAtkOps.length > 0 || topDefOps.length > 0) ? `
          <div class="panel">
            <div class="home-card-head">
              <div>
                <h3 class="panel-title" style="margin:0">Signature Operators</h3>
                <div class="panel-sub">Most-played Attackers &amp; Defenders for ${esc(activePerspObj?.name || 'Active Player')}</div>
              </div>
              ${activePerspObj ? `<a class="home-more-link" href="#/profiles/${encodeURIComponent(activePerspObj.name)}" data-home-prof-tab="overview">Full Pool →</a>` : ''}
            </div>
            <div class="op-showcase">
              <div class="op-showcase-col">
                <div class="op-showcase-side atk mono">Attack</div>
                <div class="op-showcase-list">
                  ${topAtkOps.length ? topAtkOps.map(renderOpCard).join('') : '<div class="home-side-empty">No attack rounds</div>'}
                </div>
              </div>
              <div class="op-showcase-col">
                <div class="op-showcase-side def mono">Defense</div>
                <div class="op-showcase-list">
                  ${topDefOps.length ? topDefOps.map(renderOpCard).join('') : '<div class="home-side-empty">No defense rounds</div>'}
                </div>
              </div>
            </div>
          </div>
        ` : ''}

        <div class="panel">
          <div class="home-card-head">
            <div>
              <h3 class="panel-title" style="margin:0">Recent Matches</h3>
              <div class="panel-sub">Latest replays and synced stats.cc Ranked games</div>
            </div>
            <a class="home-more-link" href="#/matchlog" data-home-nav="matchlog">All Matches →</a>
          </div>
          <div class="home-match-list">
            ${(() => {
              const cachedCc = { ...getAllCachedStatsCcMatches(), ...(state.ccMatchDetails || {}) };
              const activeHandles = new Set(activePerspObj ? allProfileHandles(activePerspObj).map((h) => h.toLowerCase()) : []);
              return allTimeline.slice(0, 6).map((item) => {
                const resCls = item.result === 'W' ? 'res-win' : item.result === 'L' ? 'res-loss' : 'res-neutral';
                const qLabel = item.queue === 'solo' ? 'Solo/Duo' : item.queue === 'flex' ? 'Flex' : 'Ranked';
                const kdCol = item.kd >= 1.1 ? 'var(--good)' : item.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)';
                const rpText = item.rpDelta !== null
                  ? `<span class="mono rp-delta ${item.rpDelta > 0 ? 'rp-delta-pos' : item.rpDelta < 0 ? 'rp-delta-neg' : 'rp-delta-neutral'}">${item.rpDelta > 0 ? '+' : ''}${item.rpDelta} RP</span>`
                  : '<span class="mono rp-delta rp-delta-neutral">—</span>';
                const ccDetail = item.statsCcMatchId ? cachedCc[item.statsCcMatchId] : null;
                const lr = item.isStatsCcOnly
                  ? (ccDetail ? computeLobbyRanksFromCcMatch(ccDetail) : null)
                  : (item.match?.lobbyRanks || (ccDetail ? computeLobbyRanksFromCcMatch(ccDetail, item.match) : null));
                let itemRating = item.ratingDetail || null;
                let itemAward = item.award || null;
                if (!itemRating && item.isStatsCcOnly && ccDetail && activeHandles.size > 0) {
                  const meCc = (ccDetail.players || []).find((pl) => pl.username && activeHandles.has(String(pl.username).toLowerCase()));
                  if (meCc) {
                    itemRating = computeStatsCcPlayerRating(meCc, ccDetail.rounds || []);
                    const ccAw = computeStatsCcMatchAwards(ccDetail.players || [], ccDetail.scores, ccDetail.rounds || []);
                    itemAward = ccAw.byKey.get(String(meCc.profileId || meCc.username || '').toLowerCase()) || null;
                  }
                }
                return `
                  <div class="home-match-row ${resCls}" ${item.isStatsCcOnly ? `data-home-cc="${esc(item.statsCcMatchId)}"` : `data-home-inspect="${esc(item.match.key)}"`}>
                    <div class="hmr-res">
                      <span class="res-label ${resCls}">${item.result === 'W' ? 'WIN' : item.result === 'L' ? 'LOSS' : 'MATCH'}</span>
                      <span class="hmr-score">${esc(item.scoreText)}</span>
                    </div>
                    <div class="hmr-map">
                      <div class="hmr-map-top">
                        <strong>${esc(item.mapLabel)}</strong>
                        <span class="hmr-queue ${item.queue === 'solo' ? 'meta-def' : item.queue === 'flex' ? 'meta-atk' : ''}">${qLabel}</span>
                        ${item.isStatsCcOnly ? '<span class="match-flag flag-muted">No .rec</span>' : ''}
                      </div>
                      <div class="hmr-date">
                        <span>${esc(item.dateLabel)}</span>
                        ${lr?.avgRank ? ` <span>·</span> <span class="lobby-avg-inline" title="Lobby Avg: ${esc(lr.avgRank.label)} (${lr.avgRp} RP)">${renderRankIcon(lr.avgRank.label, 13)}<span style="color:${lr.avgRank.color}">Avg ${esc(lr.avgRank.shortLabel || lr.avgRank.label)}</span></span>` : ''}
                      </div>
                    </div>
                    <div class="hmr-perf">
                      ${item.topOps.length ? `<div class="match-op-icons">${item.topOps.slice(0, 3).map((op) => `<span class="match-op-dot" title="${esc(op)}">${renderOperatorIcon(op, 16)}</span>`).join('')}</div>` : ''}
                      ${renderAwardBadge(itemAward, { compact: true })}
                      ${itemRating?.rating != null ? renderRatingPill(itemRating, { compact: true, label: `${item.mapLabel} (${item.scoreText})` }) : ''}
                      ${item.hasStats ? `<span class="mono hmr-kd" style="color:${kdCol}">${item.kills}–${item.deaths} <span style="opacity:0.75">(${item.kd.toFixed(2)})</span></span>` : '<span class="mono" style="color:var(--text-muted)">—</span>'}
                    </div>
                    <div class="hmr-right">
                      ${rpText}
                      ${item.isStatsCcOnly
                        ? `<button class="btn btn-xs btn-atk-soft" data-home-upload="${esc(item.statsCcMatchId)}">Upload</button>`
                        : item.firstPlayableRoundId
                          ? `<button class="btn btn-xs" data-home-replay="${esc(item.firstPlayableRoundId)}">Replay</button>`
                          : ''}
                    </div>
                  </div>
                `;
              }).join('');
            })()}
          </div>
        </div>
      </div>

      <div class="home-col-side">
        <!-- Ranked RP Trend Sparkline -->
        <div class="panel">
          <div class="home-card-head">
            <div>
              <h3 class="panel-title" style="margin:0">Ranked RP Trend</h3>
              <div class="panel-sub">${sparkPoints.length >= 2 ? `Last ${sparkPoints.length} verified games` : 'Sync live rank to track RP curve'}</div>
            </div>
            ${activePerspObj ? `<a class="home-more-link" href="#/profiles/${encodeURIComponent(activePerspObj.name)}/ranked" data-home-prof-tab="ranked">RP Log →</a>` : ''}
          </div>
          <div class="panel-body" style="padding:14px 16px">
            ${sparkPoints.length >= 2 ? `
              <div class="home-spark-head">
                <div>
                  <span class="mono home-spark-val">${sparkPoints[sparkPoints.length - 1].rp} <span style="font-size:12px;color:var(--text-muted)">RP</span></span>
                  ${bestRank.badge ? `<span class="mono" style="font-size:11.5px;color:${bestRank.badge.color};margin-left:6px">${esc(bestRank.badge.label)}</span>` : ''}
                </div>
                <span class="mono" style="font-size:12.5px;font-weight:700;color:${sparkDelta >= 0 ? 'var(--good)' : 'var(--bad)'}">
                  ${sparkDelta >= 0 ? '+' : ''}${sparkDelta} RP
                </span>
              </div>
              ${buildRpSparklineSvg(sparkPoints)}
            ` : `
              <div class="home-side-empty">
                ${bestRank.badge
                  ? `<div class="rank-inline" style="justify-content:center;margin-bottom:6px">${renderRankIcon(bestRank.badge.label, 28)}<strong style="color:${bestRank.badge.color}">${esc(bestRank.badge.label)} · ${bestRank.bestRp} RP</strong></div><div style="font-size:12px;color:var(--text-muted)">Play 2+ ranked games to chart your RP curve.</div>`
                  : `<div style="font-size:12.5px;color:var(--text-muted);margin-bottom:8px">No live Ranked RP synced yet.</div><button class="btn btn-sm" id="home-side-cloud">Connect Cloud &amp; Rank</button>`}
              </div>
            `}
          </div>
        </div>

        <!-- Map Pool Snapshot -->
        <div class="panel">
          <div class="home-card-head">
            <div>
              <h3 class="panel-title" style="margin:0">Map Pool</h3>
              <div class="panel-sub">${mapPoolRows.length} map${mapPoolRows.length === 1 ? '' : 's'} played</div>
            </div>
            <a class="home-more-link" href="#/compare/bans" data-home-nav="bans">Ban Prep →</a>
          </div>
          <div class="panel-body" style="padding:10px 12px;display:flex;flex-direction:column;gap:7px">
            ${mapPoolRows.length === 0 ? '<div class="home-side-empty">No map records yet.</div>' : mapPoolRows.slice(0, 5).map((m) => {
              const barColor = m.wr >= 55 ? 'var(--good)' : m.wr < 45 ? 'var(--bad)' : 'var(--def)';
              const mThumb = getMapThumbnailUrl(m.map);
              return `
                <div class="home-map-row ${mThumb ? 'has-map-art' : ''}" ${mThumb ? `style="--map-bg:url('${esc(mThumb)}')"` : ''}>
                  <div class="home-map-row-top">
                    <strong>${esc(m.map)}</strong>
                    <span class="mono" style="font-size:11.5px">
                      <span style="color:var(--good)">${m.wins}W</span>–<span style="color:var(--bad)">${m.losses}L</span>
                      <span style="color:var(--text-muted)">·</span>
                      <span style="color:${barColor};font-weight:600">${Math.round(m.wr)}%</span>
                    </span>
                  </div>
                  <div class="home-map-bar"><span style="width:${Math.max(6, Math.round(m.wr))}%;background:${barColor}"></span></div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <!-- Tracked Squad Pulse -->
        ${squadRows.length > 0 ? `
          <div class="panel">
            <div class="home-card-head">
              <div>
                <h3 class="panel-title" style="margin:0">Squad Pulse</h3>
                <div class="panel-sub">${squadRows.length} tracked player${squadRows.length === 1 ? '' : 's'}</div>
              </div>
              <a class="home-more-link" href="#/compare" data-home-nav="compare">Compare →</a>
            </div>
            <div class="home-squad-list">
              ${squadRows.slice(0, 5).map(({ profObj, rank, st }) => `
                <button class="home-squad-row" data-home-prof="${esc(profObj.name)}">
                  <div class="home-squad-left">
                    ${rank.badge
                      ? renderRankIcon(rank.badge.label, 22)
                      : `<span class="squad-tab-mono mono">${esc(profObj.name.slice(0, 2).toUpperCase())}</span>`}
                    <div class="home-squad-copy">
                      <strong>${esc(profObj.name)}${st.mvpCount ? ` <span class="award-pill award-mvp award-compact mono" title="${st.mvpCount}× Match MVP">${st.mvpCount} MVP</span>` : ''}</strong>
                      <span class="mono">${rank.badge ? `${esc(rank.badge.label)} · ${rank.bestRp} RP` : 'Unranked'}</span>
                    </div>
                  </div>
                  <div class="mono home-squad-stat">
                    ${st.found ? `${renderRatingPill(st.overall.ratingDetail, { compact: true, label: profObj.name })} <span style="color:var(--text-muted)">·</span> <strong>${st.overall.kd.toFixed(2)}</strong> <span>KD</span>` : '<span>→</span>'}
                  </div>
                </button>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </div>
    </div>
  `;

  // Wire Home interactions
  container.querySelector('#home-persp')?.addEventListener('change', (e) => {
    state.matchLog.perspective = e.target.value;
    renderHomeView(container, args);
  });
  container.querySelector('#home-replay-latest')?.addEventListener('click', () => {
    if (latestRec?.firstPlayableRoundId) onOpenReplay(latestRec.firstPlayableRoundId);
  });
  container.querySelector('#home-import-btn')?.addEventListener('click', onOpenImport);
  container.querySelector('#home-open-profile')?.addEventListener('click', () => {
    if (activePerspObj) onOpenProfile(activePerspObj.name);
  });
  container.querySelector('#home-share-card')?.addEventListener('click', () => {
    if (activePerspObj) onShareProfileCard?.(activePerspObj, profile, activeLive);
  });
  container.querySelector('#home-sync-rank')?.addEventListener('click', () => {
    if (activePerspObj) onSyncLiveRank?.(allProfileHandles(activePerspObj));
  });
  container.querySelector('#home-side-cloud')?.addEventListener('click', onOpenCloud);

  container.querySelectorAll('[data-home-replay]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (b.dataset.homeReplay) onOpenReplay(b.dataset.homeReplay);
    });
  });
  container.querySelectorAll('[data-home-inspect]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('[data-rating-pop]')) return;
      onInspectMatch(el.dataset.homeInspect);
    });
  });
  container.querySelectorAll('button[data-home-inspect]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onInspectMatch(b.dataset.homeInspect);
    });
  });
  container.querySelectorAll('[data-home-cc]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('[data-rating-pop]')) return;
      const id = el.dataset.homeCc;
      onOpenStatsCcMatch?.(id, ccById.get(id)?.ccMatch || null);
    });
  });
  container.querySelectorAll('[data-home-upload]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = b.dataset.homeUpload;
      const item = ccById.get(id);
      onUploadReplayForMatch?.(item ? {
        id,
        map: item.mapLabel,
        queue: item.queue,
        scoreStr: item.scoreText,
        dateLabel: item.dateLabel,
      } : { id });
    });
  });
  container.querySelectorAll('[data-home-prof]').forEach((b) => {
    b.addEventListener('click', () => onOpenProfile(b.dataset.homeProf));
  });
  container.querySelectorAll('[data-home-prof-tab]').forEach((a) => {
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      if (activePerspObj) {
        state.profileSubTab = a.dataset.homeProfTab || 'overview';
        onOpenProfile(activePerspObj.name);
      }
    });
  });
  container.querySelectorAll('[data-home-nav]').forEach((a) => {
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      onNavigate?.(a.dataset.homeNav);
    });
  });
}
