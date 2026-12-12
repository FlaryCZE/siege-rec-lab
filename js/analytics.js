// analytics.js — Core Rainbow Six Siege tactical statistics & spatial engine
// Works on normalized recexport v0.1.1 / v0.1.2 rounds.

import { detectBombSite } from './map-blueprints.js?v=25';

// ---- SiegeGG-Style Rating 2.0 Engine ----
// Standardized 9-factor composite rating centered at 1.00, modeled on SiegeGG's
// Rating 2.0 architecture: KPR, KOST, Survival, Untraded Opening Picks/Picked,
// Multikills, Clutches, Trade Differential, Objectives (Plants + Disables), and Teamkills.
export const SIEGE_RATING_WEIGHTS = {
  kpr:         { mean: 0.70,  std: 0.28,  weight: 0.140, label: 'KPR' },
  kost:        { mean: 0.65,  std: 0.15,  weight: 0.105, label: 'KOST' },
  srv:         { mean: 0.31,  std: 0.15,  weight: 0.065, label: 'Survival' },
  openingDiff: { mean: 0.00,  std: 0.14,  weight: 0.060, label: 'Untraded Entry' },
  multikills:  { mean: 0.20,  std: 0.22,  weight: 0.055, label: 'Multikills' },
  clutches:    { mean: 0.025, std: 0.065, weight: 0.045, label: 'Clutches' },
  tradeDiff:   { mean: 0.00,  std: 0.14,  weight: 0.035, label: 'Trade Diff' },
  objectives:  { mean: 0.07,  std: 0.11,  weight: 0.045, label: 'Objectives' },
  teamKills:   { penaltyPerRound: 0.55,                  label: 'Teamkills' },
};

function clampNum(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function escHtmlAttr(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function getRatingTier(rating) {
  if (rating === null || rating === undefined || !Number.isFinite(rating)) {
    return { id: 'none', label: '—', color: 'var(--text-muted)' };
  }
  if (rating >= 1.25) return { id: 'elite', label: 'MVP', color: 'var(--good)' };
  if (rating >= 1.08) return { id: 'good', label: 'Strong', color: '#4ade80' };
  if (rating >= 0.92) return { id: 'avg', label: 'Average', color: 'var(--text-primary)' };
  if (rating >= 0.78) return { id: 'below', label: 'Below Avg', color: 'var(--warn)' };
  return { id: 'poor', label: 'Rough', color: 'var(--bad)' };
}

export function computeSiegeRating(stats, { mode = 'full' } = {}) {
  const rounds = Number(stats?.rounds || 0);
  if (!Number.isFinite(rounds) || rounds <= 0) {
    return { rating: null, tier: getRatingTier(null), mode, rounds: 0, components: [] };
  }

  const W = SIEGE_RATING_WEIGHTS;
  const isPartial = mode === 'statscc';

  const kills = Number(stats.kills || 0);
  const kprVal = kills / rounds;

  const kostFrac = stats.kostFrac !== undefined && stats.kostFrac !== null
    ? clampNum(Number(stats.kostFrac), 0, 1)
    : clampNum(Number(stats.kostRounds || 0) / rounds, 0, 1);

  const srvFrac = stats.srvFrac !== undefined && stats.srvFrac !== null
    ? clampNum(Number(stats.srvFrac), 0, 1)
    : clampNum(Number(stats.survivedRounds ?? stats.survivals ?? 0) / rounds, 0, 1);

  const hasUntraded = !isPartial && (
    stats.untradedOpeningKills !== undefined || stats.untradedOpeningDeaths !== undefined
  );
  const uok = hasUntraded ? Number(stats.untradedOpeningKills || 0) : Number(stats.openingKills || 0) * 0.75;
  const uod = hasUntraded ? Number(stats.untradedOpeningDeaths || 0) : Number(stats.openingDeaths || 0) * 0.75;
  const openingDiffVal = (uok - uod) / rounds;

  const k2 = Number(stats.k2 ?? stats.multikills?.k2 ?? 0);
  const k3 = Number(stats.k3 ?? stats.multikills?.k3 ?? 0);
  const k4 = Number(stats.k4 ?? stats.multikills?.k4 ?? 0);
  const k5 = Number(stats.k5 ?? stats.multikills?.k5 ?? 0);
  const mkWeighted = k2 * 1.0 + k3 * 2.2 + k4 * 3.6 + k5 * 5.0;
  const mkRate = mkWeighted / rounds;
  const mkCount = k2 + k3 + k4 + k5;

  const clutchesWon = Number(stats.clutchesWon || 0);
  const clutchRate = clutchesWon / rounds;

  const hasExactTrades = !isPartial && (stats.killsTraded !== undefined || stats.tradedDeaths !== undefined);
  const tradedDeaths = Number(stats.tradedDeaths || 0);
  const killsTraded = Number(stats.killsTraded || 0);
  const trades = Number(stats.trades || 0);
  const tradeDiffVal = hasExactTrades
    ? (tradedDeaths - killsTraded) / rounds
    : ((trades / rounds) - 0.12) * 0.5;

  const plants = Number(stats.plants || 0);
  const disables = Number(stats.disables || 0);
  const objTotal = plants + disables;
  const objRate = objTotal / rounds;

  const teamKills = Number(stats.teamKills || 0);
  const tkRate = teamKills / rounds;

  const zDelta = (val, spec, zMin = -3.0, zMax = 3.5) => {
    const z = clampNum((val - spec.mean) / spec.std, zMin, zMax);
    return z * spec.weight;
  };

  const dKpr = zDelta(kprVal, W.kpr, -3.0, 4.0);
  const dKost = zDelta(kostFrac, W.kost, -3.5, 3.0);
  const dSrv = zDelta(srvFrac, W.srv, -2.5, 3.5);
  const dOpen = zDelta(openingDiffVal, W.openingDiff, -3.0, 3.5);
  const dMk = zDelta(mkRate, W.multikills, -1.5, 3.5);
  const dClutch = zDelta(clutchRate, W.clutches, -1.0, 3.5);
  const dTrade = zDelta(tradeDiffVal, W.tradeDiff, -2.5, 2.5);
  const dObj = isPartial ? 0 : zDelta(objRate, W.objectives, -1.0, 3.5);
  const dTk = -Math.min(0.45, tkRate * W.teamKills.penaltyPerRound);

  const rawRating = 1.0 + dKpr + dKost + dSrv + dOpen + dMk + dClutch + dTrade + dObj + dTk;
  const rating = clampNum(Math.round(rawRating * 1000) / 1000, 0.05, 2.50);

  const components = [
    { key: 'kpr', label: 'KPR', display: kprVal.toFixed(2), delta: dKpr, active: true },
    { key: 'kost', label: 'KOST', display: `${Math.round(kostFrac * 100)}%`, delta: dKost, active: true },
    { key: 'srv', label: 'Survival', display: `${Math.round(srvFrac * 100)}%`, delta: dSrv, active: true },
    {
      key: 'openingDiff',
      label: hasUntraded ? 'Untraded Entry' : 'Entry (est)',
      display: hasUntraded
        ? `${Number(stats.untradedOpeningKills || 0)}/${Number(stats.untradedOpeningDeaths || 0)}`
        : `${Number(stats.openingKills || 0)}/${Number(stats.openingDeaths || 0)}`,
      delta: dOpen,
      active: true,
    },
    { key: 'multikills', label: 'Multikills', display: mkCount > 0 ? `${mkCount}× (${k2}/${k3}/${k4}/${k5})` : '0', delta: dMk, active: true },
    { key: 'clutches', label: 'Clutches', display: `${clutchesWon}W`, delta: dClutch, active: true },
    {
      key: 'tradeDiff',
      label: hasExactTrades ? 'Trade Diff' : 'Trades',
      display: hasExactTrades ? `${tradedDeaths - killsTraded >= 0 ? '+' : ''}${tradedDeaths - killsTraded}` : `${trades}`,
      delta: dTrade,
      active: true,
    },
    {
      key: 'objectives',
      label: 'Objectives',
      display: isPartial ? 'N/A' : `${plants}P/${disables}D`,
      delta: dObj,
      active: !isPartial,
    },
  ];
  if (teamKills > 0) {
    components.push({ key: 'teamKills', label: 'Teamkills', display: `${teamKills} TK`, delta: dTk, active: true });
  }

  return {
    rating,
    tier: getRatingTier(rating),
    mode: isPartial ? 'statscc' : 'full',
    rounds,
    components,
  };
}

export function computeStatsCcPlayerRating(pl, matchRounds = []) {
  if (!pl) return computeSiegeRating(null, { mode: 'statscc' });
  const rounds = Number(pl.rounds || (Array.isArray(matchRounds) ? matchRounds.length : 0));
  if (rounds <= 0) return computeSiegeRating(null, { mode: 'statscc' });

  let kostFrac = null;
  if (Array.isArray(matchRounds) && matchRounds.length > 0 && pl.profileId) {
    let played = 0;
    let kostHits = 0;
    for (const rnd of matchRounds) {
      const rp = (rnd.players || []).find((x) => x.profileId === pl.profileId);
      if (!rp) continue;
      if (rp.outcome === 'abandon' && !rp.operator) continue;
      played++;
      if ((rp.kills || 0) > 0 || (rp.deaths || 0) === 0 || (rp.trades || 0) > 0) {
        kostHits++;
      }
    }
    if (played > 0) kostFrac = kostHits / played;
  }

  if (kostFrac === null) {
    const kpr = Number(pl.kills || 0) / rounds;
    const srv = clampNum(Number(pl.survivals || 0) / rounds, 0, 1);
    const trdRate = clampNum(Number(pl.trades || 0) / rounds, 0, 0.45);
    kostFrac = clampNum(1 - (1 - srv) * Math.exp(-kpr * 1.15) * (1 - trdRate), srv, 1);
  }

  return computeSiegeRating({
    rounds,
    kills: pl.kills,
    deaths: pl.deaths,
    kostFrac,
    survivedRounds: pl.survivals ?? 0,
    openingKills: pl.openingKills ?? 0,
    openingDeaths: pl.openingDeaths ?? 0,
    trades: pl.trades ?? 0,
    clutchesWon: pl.clutchesWon ?? 0,
    multikills: pl.multikills || {},
    teamKills: pl.teamKills ?? 0,
  }, { mode: 'statscc' });
}

export function formatRatingTooltip(ratingObj) {
  if (!ratingObj || ratingObj.rating === null || ratingObj.rating === undefined) return 'No rating data';
  const modeLbl = ratingObj.mode === 'statscc' ? 'stats.cc estimate · no plant telemetry' : '9-factor SiegeGG-style Rating 2.0';
  const lines = [`Siege Rating ${ratingObj.rating.toFixed(2)} (${ratingObj.tier.label}) — ${modeLbl}`];
  for (const c of ratingObj.components || []) {
    if (!c.active) continue;
    const sign = c.delta >= 0 ? '+' : '';
    lines.push(`${c.label}: ${c.display} (${sign}${c.delta.toFixed(2)})`);
  }
  return lines.join('\n');
}

// ---- Interactive Rating Breakdown Popover Registry (#2) ----
const ratingPopoverRegistry = new Map();
let ratingPopoverSeq = 0;

export function registerRatingPopover(ratingObj, meta = {}) {
  if (!ratingObj || ratingObj.rating === null || ratingObj.rating === undefined) return '';
  if (ratingPopoverRegistry.size > 1600) {
    const keys = Array.from(ratingPopoverRegistry.keys());
    for (let i = 0; i < 600; i++) ratingPopoverRegistry.delete(keys[i]);
  }
  const id = `rp_${++ratingPopoverSeq}`;
  ratingPopoverRegistry.set(id, { ratingObj, meta });
  return id;
}

export function getRatingPopoverEntry(id) {
  return ratingPopoverRegistry.get(id) || null;
}

export function renderRatingPill(ratingObj, { compact = false, showLabel = false, label = '', sub = '' } = {}) {
  if (!ratingObj || ratingObj.rating === null || ratingObj.rating === undefined) {
    return '<span class="mono" style="color:var(--text-muted)">—</span>';
  }
  const tierId = ratingObj.tier?.id || 'avg';
  const tip = formatRatingTooltip(ratingObj);
  const popId = registerRatingPopover(ratingObj, { label, sub });
  const estMark = ratingObj.mode === 'statscc' ? '<span class="rating-est" aria-hidden="true">~</span>' : '';
  return `<span class="rating-pill rating-${tierId} ${compact ? 'rating-compact' : ''} mono" data-rating-pop="${popId}" role="button" tabindex="0" title="${escHtmlAttr(`${tip}\n\nClick for interactive breakdown`)}">${estMark}${ratingObj.rating.toFixed(2)}${showLabel ? ` <span class="rating-lbl">${escHtmlAttr(ratingObj.tier.label)}</span>` : ''}</span>`;
}

// ---- Match MVP / SVP Awards (#1) ----
export function computeMatchAwards(scoreboard = [], finalScore = null) {
  const byPlayer = new Map();
  if (!Array.isArray(scoreboard) || scoreboard.length === 0 || !finalScore) {
    return { mvp: null, svp: null, byPlayer };
  }
  const t0 = Number(finalScore.team0 ?? 0);
  const t1 = Number(finalScore.team1 ?? 0);
  if (t0 === t1) return { mvp: null, svp: null, byPlayer };
  const winTeam = t0 > t1 ? 0 : 1;
  const loseTeam = 1 - winTeam;

  const rankSort = (a, b) => (b.rating ?? 0) - (a.rating ?? 0) || (b.kd ?? 0) - (a.kd ?? 0) || (b.kills ?? 0) - (a.kills ?? 0);
  const winners = scoreboard.filter((p) => p.team === winTeam && (p.rounds ?? 0) > 0).sort(rankSort);
  const losers = scoreboard.filter((p) => p.team === loseTeam && (p.rounds ?? 0) > 0).sort(rankSort);

  const mvp = winners[0]?.player || null;
  const svp = losers[0]?.player || null;
  if (mvp) byPlayer.set(mvp, 'MVP');
  if (svp) byPlayer.set(svp, 'SVP');
  return { mvp, svp, byPlayer };
}

export function computeStatsCcMatchAwards(players = [], scores = null, rounds = []) {
  const byKey = new Map();
  if (!Array.isArray(players) || players.length === 0) return { mvp: null, svp: null, byKey };
  let winTeam = null;
  if (Array.isArray(scores) && scores.length >= 2 && scores[0] !== scores[1]) {
    winTeam = scores[0] > scores[1] ? 0 : 1;
  } else {
    const wPl = players.find((p) => String(p.outcome || '').toLowerCase() === 'win');
    if (wPl && (wPl.team === 0 || wPl.team === 1)) winTeam = wPl.team;
  }
  if (winTeam === null) return { mvp: null, svp: null, byKey };
  const loseTeam = 1 - winTeam;

  const scored = players.map((pl) => {
    const rd = pl._ratingDetail || computeStatsCcPlayerRating(pl, rounds);
    const kd = pl.deaths > 0 ? pl.kills / pl.deaths : (pl.kills || 0);
    const key = String(pl.profileId || pl.username || '').toLowerCase();
    return { pl, key, rating: rd?.rating ?? 0, kd, kills: pl.kills || 0 };
  });
  const rankSort = (a, b) => b.rating - a.rating || b.kd - a.kd || b.kills - a.kills;
  const winTop = scored.filter((x) => x.pl.team === winTeam && (x.pl.rounds || 0) > 0).sort(rankSort)[0] || null;
  const loseTop = scored.filter((x) => x.pl.team === loseTeam && (x.pl.rounds || 0) > 0).sort(rankSort)[0] || null;

  if (winTop?.key) byKey.set(winTop.key, 'MVP');
  if (loseTop?.key) byKey.set(loseTop.key, 'SVP');
  return { mvp: winTop?.key || null, svp: loseTop?.key || null, byKey };
}

export function renderAwardBadge(award, { compact = false } = {}) {
  if (award !== 'MVP' && award !== 'SVP') return '';
  const isMvp = award === 'MVP';
  const tip = isMvp
    ? 'Match MVP — Highest Siege Rating on winning team'
    : 'Match SVP — Highest Siege Rating on losing team';
  return `<span class="award-pill ${isMvp ? 'award-mvp' : 'award-svp'} ${compact ? 'award-compact' : ''} mono" title="${tip}">${award}</span>`;
}

let popoverBound = false;
export function bindRatingPopoverDelegation() {
  if (popoverBound || typeof document === 'undefined') return;
  popoverBound = true;

  let popEl = document.getElementById('rating-popover');
  if (!popEl) {
    popEl = document.createElement('div');
    popEl.id = 'rating-popover';
    popEl.className = 'rating-popover';
    popEl.setAttribute('role', 'dialog');
    popEl.setAttribute('aria-label', 'Siege Rating 2.0 Breakdown');
    document.body.appendChild(popEl);
  }

  let activeAnchor = null;
  const closePopover = () => {
    popEl.classList.remove('open');
    activeAnchor = null;
  };

  const openPopover = (anchorEl) => {
    const id = anchorEl.getAttribute('data-rating-pop');
    const entry = id ? getRatingPopoverEntry(id) : null;
    if (!entry?.ratingObj || entry.ratingObj.rating === null) return;
    if (activeAnchor === anchorEl && popEl.classList.contains('open')) {
      closePopover();
      return;
    }
    activeAnchor = anchorEl;
    const { ratingObj, meta } = entry;
    const activeComps = (ratingObj.components || []).filter((c) => c.active);
    const maxAbs = Math.max(0.18, ...activeComps.map((c) => Math.abs(c.delta || 0)));
    const title = meta?.label || (ratingObj.mode === 'statscc' ? 'stats.cc Rating Estimate' : 'Siege Rating 2.0');
    const sub = meta?.sub || `${ratingObj.rounds} round${ratingObj.rounds === 1 ? '' : 's'} · ${ratingObj.mode === 'statscc' ? 'stats.cc (no plant telemetry)' : '9-factor .rec telemetry'}`;

    popEl.innerHTML = `
      <div class="rpop-head">
        <div class="rpop-head-left">
          <div class="rpop-title">${escHtmlAttr(title)}</div>
          <div class="rpop-sub mono">${escHtmlAttr(sub)}</div>
        </div>
        <div class="rpop-score-wrap">
          <span class="rpop-score mono" style="color:${ratingObj.tier?.color || 'var(--text-primary)'}">${ratingObj.mode === 'statscc' ? '~' : ''}${ratingObj.rating.toFixed(2)}</span>
          <span class="rpop-tier mono" style="color:${ratingObj.tier?.color || 'var(--text-muted)'}">${escHtmlAttr(ratingObj.tier?.label || '')}</span>
        </div>
        <button type="button" class="rpop-close" aria-label="Close breakdown">✕</button>
      </div>
      <div class="rpop-bars">
        ${activeComps.map((c) => {
          const d = Number(c.delta || 0);
          const pct = Math.min(100, (Math.abs(d) / maxAbs) * 100);
          const sign = d >= 0 ? '+' : '';
          const valCol = d > 0.005 ? 'var(--good)' : d < -0.005 ? 'var(--bad)' : 'var(--text-muted)';
          return `
            <div class="rpop-row">
              <div class="rpop-lbl">
                <strong>${escHtmlAttr(c.label)}</strong>
                <span class="mono">${escHtmlAttr(c.display)}</span>
              </div>
              <div class="rpop-track">
                <div class="rpop-half rpop-neg">
                  ${d < 0 ? `<div class="rpop-fill neg" style="width:${pct.toFixed(1)}%"></div>` : ''}
                </div>
                <div class="rpop-zero"></div>
                <div class="rpop-half rpop-pos">
                  ${d > 0 ? `<div class="rpop-fill pos" style="width:${pct.toFixed(1)}%"></div>` : ''}
                </div>
              </div>
              <div class="rpop-delta mono" style="color:${valCol}">${sign}${d.toFixed(2)}</div>
            </div>
          `;
        }).join('')}
      </div>
      <div class="rpop-foot mono">
        <span>Baseline 1.00 = average round</span>
        <span>${ratingObj.mode === 'statscc' ? 'Objectives neutral' : 'Full 9-factor model'}</span>
      </div>
    `;

    popEl.querySelector('.rpop-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      closePopover();
    });

    popEl.classList.add('open');
    const rect = anchorEl.getBoundingClientRect();
    const popW = Math.min(340, window.innerWidth - 20);
    const popH = popEl.offsetHeight || 290;
    let left = rect.left + rect.width / 2 - popW / 2;
    left = Math.max(10, Math.min(window.innerWidth - popW - 10, left));
    let top = rect.bottom + 8;
    if (top + popH > window.innerHeight - 10) {
      top = Math.max(10, rect.top - popH - 8);
    }
    popEl.style.left = `${Math.round(left)}px`;
    popEl.style.top = `${Math.round(top)}px`;
  };

  document.addEventListener('click', (e) => {
    const pill = e.target?.closest?.('[data-rating-pop]');
    if (pill) {
      e.stopPropagation();
      openPopover(pill);
      return;
    }
    if (popEl.classList.contains('open') && !e.target?.closest?.('#rating-popover')) {
      closePopover();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && popEl.classList.contains('open')) {
      closePopover();
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target?.hasAttribute?.('data-rating-pop')) {
      e.preventDefault();
      openPopover(e.target);
    }
  });

  window.addEventListener('scroll', () => {
    if (popEl.classList.contains('open')) closePopover();
  }, { passive: true, capture: true });
}

export function getPhaseBounds(round) {
  let prepStart = 0;
  let actionStart = null;
  let endStart = null;

  for (const ph of round.info.phases || []) {
    if (ph.name === 'prep') prepStart = ph.t;
    if (ph.name === 'action' && actionStart === null) actionStart = ph.t;
    if (ph.name === 'end' && endStart === null) endStart = ph.t;
  }
  for (const ev of round.events || []) {
    if (ev.type === 'phase') {
      if (ev.target === 'prep' && prepStart === 0) prepStart = ev.t;
      if (ev.target === 'action' && actionStart === null) actionStart = ev.t;
      if (ev.target === 'end' && endStart === null) endStart = ev.t;
    }
  }
  if (actionStart === null) actionStart = Math.min(45, round.duration * 0.25);
  if (endStart === null) endStart = round.duration;
  return { prepStart, actionStart, endStart };
}

export function getPositionAt(round, player, t) {
  const arr = round.posByPlayer.get(player);
  if (!arr || !arr.length) return null;
  // Binary search for largest index with arr[i].t <= t
  let lo = 0;
  let hi = arr.length - 1;
  if (t <= arr[0].t) return arr[0];
  if (t >= arr[hi].t) return arr[hi];
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t <= t) lo = mid + 1;
    else hi = mid - 1;
  }
  const a = arr[hi];
  const b = arr[hi + 1];
  if (!b || b.t === a.t || b.t - a.t > 2.0) return a;
  const f = (t - a.t) / (b.t - a.t);
  let yaw = a.yaw;
  if (a.yaw !== null && b.yaw !== null) {
    let diff = ((b.yaw - a.yaw + 540) % 360) - 180;
    yaw = a.yaw + diff * f;
  }
  return {
    t,
    player,
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    z: a.z + (b.z - a.z) * f,
    yaw,
    pitch: a.pitch !== null && b.pitch !== null ? a.pitch + (b.pitch - a.pitch) * f : a.pitch,
  };
}

export function getPostureAt(round, player, t) {
  let latest = { stance: 'stand', lean: 0, ads: false, gait: 'walk' };
  for (const p of round.posture || []) {
    if (p.player !== player) continue;
    if (p.t > t) break;
    latest = p;
  }
  return latest;
}

export function getHealthAt(round, player, t) {
  let latest = { health: 100, max_health: 100, state: 'alive', cause: '', by: '' };
  for (const h of round.health || []) {
    if (h.player !== player) continue;
    if (h.t > t) break;
    latest = h;
  }
  return latest;
}

export function dist3D(a, b) {
  if (!a || !b) return null;
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// Automatically cluster Z heights into discrete map floor elevation bands (e.g., B / 1F / 2F).
export function detectFloorBands(rounds) {
  const zs = [];
  for (const r of rounds) {
    const step = Math.max(1, Math.floor(r.positions.length / 800));
    for (let i = 0; i < r.positions.length; i += step) {
      const z = r.positions[i].z;
      if (Number.isFinite(z) && z > -40 && z < 80) zs.push(z);
    }
  }
  if (!zs.length) return [{ id: 'all', label: 'All Floors', min: -999, max: 999, center: 0 }];

  // Histogram with 0.5m bins, find local density peaks >= 2.2m apart
  const binSize = 0.5;
  const hist = new Map();
  for (const z of zs) {
    const b = Math.round(z / binSize);
    hist.set(b, (hist.get(b) || 0) + 1);
  }
  const bins = Array.from(hist.entries())
    .map(([b, count]) => ({ z: b * binSize, count }))
    .sort((a, b) => b.count - a.count);

  const peaks = [];
  const minThreshold = zs.length * 0.03;
  for (const b of bins) {
    if (b.count < minThreshold && peaks.length >= 1) continue;
    if (peaks.every((p) => Math.abs(p.z - b.z) >= 2.3)) {
      peaks.push(b);
    }
    if (peaks.length >= 4) break;
  }
  peaks.sort((a, b) => a.z - b.z);

  if (peaks.length <= 1) {
    const c = peaks[0] ? peaks[0].z : 0;
    return [
      { id: 'all', label: 'All Floors', min: -999, max: 999, center: c },
      { id: 'f0', label: `Main (${c.toFixed(1)}m)`, min: c - 2.5, max: c + 2.5, center: c },
    ];
  }

  // Name floors smartly: if lowest peak is <= -2m call it Basement, then 1F, 2F, 3F/Roof
  const hasBasement = peaks[0].z <= -2.0;
  const floorNames = peaks.map((p, idx) => {
    if (hasBasement) {
      if (idx === 0) return 'Basement';
      return `${idx}F`;
    }
    return `${idx + 1}F`;
  });

  const bands = [{ id: 'all', label: 'All Floors', min: -999, max: 999, center: 0 }];
  for (let i = 0; i < peaks.length; i++) {
    const prevMid = i === 0 ? peaks[i].z - 2.4 : (peaks[i - 1].z + peaks[i].z) / 2;
    const nextMid = i === peaks.length - 1 ? peaks[i].z + 2.8 : (peaks[i].z + peaks[i + 1].z) / 2;
    bands.push({
      id: `f${i}`,
      label: `${floorNames[i]} (${peaks[i].z >= 0 ? '+' : ''}${peaks[i].z.toFixed(1)}m)`,
      shortLabel: floorNames[i],
      min: prevMid,
      max: nextMid,
      center: peaks[i].z,
    });
  }
  return bands;
}

export function getFloorLabel(z, bands) {
  if (z === null || z === undefined) return '?';
  for (let i = 1; i < bands.length; i++) {
    if (z >= bands[i].min && z <= bands[i].max) return bands[i].shortLabel || bands[i].label;
  }
  return `${z.toFixed(1)}m`;
}

// Resolve official Rainbow Six Siege kill/death attribution for a .rec round:
// - When player A downs (DBNO) an enemy V and teammate B finishes V (or V bleeds out without revive),
//   Siege & stats.cc credit the official KILL to A (downer), not finisher B.
// - Team kills & self-kills count as deaths for the victim, NOT as kills for the killer.
// - Unattributed death events (bleedout/suicide without a kill event) are still counted as deaths.
export function resolveRoundKills(round) {
  const evs = Array.isArray(round?.events) ? round.events : [];
  const pMap = round?.playerMap || new Map();
  const teamOf = (lbl) => {
    const po = pMap.get(lbl);
    return po && (po.team === 0 || po.team === 1) ? po.team : null;
  };

  const downedBy = new Map(); // victim -> { player, t }
  const killedVictims = new Set();
  const kills = [];
  const teamKills = [];

  for (const ev of evs) {
    if (ev.type === 'dbno' && ev.player && ev.target) {
      const pt = teamOf(ev.player);
      const vt = teamOf(ev.target);
      if (pt !== null && vt !== null && pt !== vt) {
        downedBy.set(ev.target, { player: ev.player, t: ev.t });
      }
    } else if (ev.type === 'revive' && ev.target) {
      downedBy.delete(ev.target);
    } else if (ev.type === 'kill' && ev.target) {
      const victim = ev.target;
      const finisher = ev.player || '';
      killedVictims.add(victim);
      const down = downedBy.get(victim);
      downedBy.delete(victim);

      const ft = teamOf(finisher);
      const vt = teamOf(victim);
      const dt = down ? teamOf(down.player) : null;
      const isTeamKill = Boolean(finisher && ft !== null && vt !== null && ft === vt);

      if (isTeamKill) {
        teamKills.push({ ...ev, isTeamKill: true });
      } else {
        const creditedKiller = down && down.player !== finisher && dt !== null && dt === ft
          ? down.player
          : finisher;
        kills.push({
          ...ev,
          player: creditedKiller,
          finisher,
          wasDbnoFinish: creditedKiller !== finisher,
          isTeamKill: false,
        });
      }
    }
  }

  const unattributedDeaths = [];
  for (const ev of evs) {
    if (ev.type === 'death' && ev.player && !killedVictims.has(ev.player)) {
      const victim = ev.player;
      killedVictims.add(victim);
      const down = downedBy.get(victim);
      downedBy.delete(victim);
      if (down && down.player) {
        kills.push({
          t: ev.t,
          type: 'kill',
          player: down.player,
          target: victim,
          weapon: 'Bleedout',
          weapon_id: '',
          headshot: false,
          confidence: 'deduced',
          wasBleedout: true,
          isTeamKill: false,
        });
      } else {
        unattributedDeaths.push({ t: ev.t, target: victim });
      }
    }
  }

  kills.sort((a, b) => a.t - b.t);
  return { kills, teamKills, unattributedDeaths };
}

export function matchesPlayerFilter(label, playerFilter) {
  if (!playerFilter || playerFilter === 'all') return true;
  if (playerFilter instanceof Set) return playerFilter.has(label);
  return label === playerFilter;
}

// Compute full analytical metrics across a filtered set of rounds.
export function computeAnalytics(rounds, { sideFilter = 'all', playerFilter = 'all' } = {}) {
  const matchP = (lb) => matchesPlayerFilter(lb, playerFilter);
  const playerStats = new Map();
  const weaponStats = new Map();
  const operatorStats = new Map();
  const banCounts = new Map();
  const roundSummaries = [];
  const roundSwings = [];
  const killRecords = [];
  const deathPoints = [];
  const killPoints = [];
  const plantTimings = [];
  const plantCoords = [];
  const bombSiteMap = new Map(); // map::site -> { map, site, floor, rounds, atkWins, defWins, plants }
  const cameraMap = new Map(); // camKey -> stats
  const droneWatchStats = { totalSec: 0, checks: 0, bySide: { attack: 0, defense: 0 } };
  const gadgetUsage = new Map();
  const destructionCauses = new Map();
  const effectCounts = new Map();
  const pingCounts = { yellow: 0, red: 0, smart: 0, byPlayer: new Map() };
  const rangeBrackets = [
    { label: '0–5m', min: 0, max: 5, kills: 0, headshots: 0 },
    { label: '5–10m', min: 5, max: 10, kills: 0, headshots: 0 },
    { label: '10–15m', min: 10, max: 15, kills: 0, headshots: 0 },
    { label: '15–25m', min: 15, max: 25, kills: 0, headshots: 0 },
    { label: '25m+', min: 25, max: 9999, kills: 0, headshots: 0 },
  ];
  const combatPosture = {
    adsKills: 0,
    hipKills: 0,
    leanLeft: 0,
    leanCenter: 0,
    leanRight: 0,
    stanceStand: 0,
    stanceCrouch: 0,
    stanceProne: 0,
  };
  let reinforcePlaced = 0;
  let reinforceStopped = 0;
  let reinforceTimeSum = 0;
  let reinforceTimeCount = 0;

  let atkWins = 0;
  let defWins = 0;
  let openingKillWins = 0;
  let openingKillTotal = 0;
  let totalKillsFiltered = 0;
  let totalHSFiltered = 0;
  let totalDeathsFiltered = 0;
  let tradedDeathsFiltered = 0;
  let postPlantAtkWins = 0;
  let postPlantTotal = 0;
  let plantAttempts = 0;
  let plantCompleted = 0;

  const ensurePlayer = (label, team) => {
    if (!playerStats.has(label)) {
      playerStats.set(label, {
        player: label,
        team: team ?? 0,
        rounds: 0,
        kills: 0,
        deaths: 0,
        headshots: 0,
        dbnos: 0,
        revives: 0,
        openingKills: 0,
        openingDeaths: 0,
        untradedOpeningKills: 0,
        untradedOpeningDeaths: 0,
        trades: 0,
        tradedDeaths: 0,
        killsTraded: 0,
        teamKills: 0,
        k2: 0,
        k3: 0,
        k4: 0,
        k5: 0,
        kostRounds: 0,
        survivedRounds: 0,
        clutchesWon: 0,
        clutchesAttempted: 0,
        plants: 0,
        disables: 0,
        reloads: 0,
        shots: 0,
        adsKills: 0,
        pings: 0,
        camWatchSec: 0,
        operators: new Map(),
        surviveHpSum: 0,
        surviveHpCount: 0,
      });
    }
    return playerStats.get(label);
  };

  const floorBands = detectFloorBands(rounds);

  // Track unique matches for bans
  const seenBanMatches = new Set();

  for (const r of rounds) {
    const { prepStart, actionStart, endStart } = getPhaseBounds(r);

    // Operator bans (counted once per match)
    if (!seenBanMatches.has(r.matchKey)) {
      seenBanMatches.add(r.matchKey);
      for (const b of r.info.bans || []) {
        if (!b.operator) continue;
        const key = `${b.operator}|${b.side || ''}`;
        const cur = banCounts.get(key) || { operator: b.operator, side: b.side || '', count: 0 };
        cur.count++;
        banCounts.set(key, cur);
      }
    }

    // Determine attacker/defender teams for this round
    let atkTeam = null;
    let defTeam = null;
    for (const p of r.players) {
      if (p.side === 'attack') atkTeam = p.team;
      if (p.side === 'defense') defTeam = p.team;
    }

    const winnerTeam = r.info.winner_team;
    const winnerSide = winnerTeam === atkTeam ? 'attack' : winnerTeam === defTeam ? 'defense' : 'unknown';
    if (winnerSide === 'attack') atkWins++;
    if (winnerSide === 'defense') defWins++;

    // Players participating (matching sideFilter)
    const activePlayers = r.players.filter((p) => {
      if (sideFilter !== 'all' && p.side !== sideFilter) return false;
      return true;
    });

    // Special fast path for missing disconnected rounds backfilled from official stats.cc match details
    if (r.isStatsCcFill && r.ccRoundStats) {
      let ccKillsSum = 0;
      let ccHsSum = 0;
      for (const p of activePlayers) {
        const st = r.ccRoundStats.get(p.player);
        if (!st || st.abandoned) continue;
        const ps = ensurePlayer(p.player, p.team);
        ps.rounds++;
        if (p.operator && p.operator !== 'Disconnected' && p.operator !== 'Unknown') {
          ps.operators.set(p.operator, (ps.operators.get(p.operator) || 0) + 1);
        }
        ps.kills += st.kills;
        ps.deaths += st.deaths;
        ps.headshots += st.headshots;
        ps.openingKills += st.openingKills;
        ps.openingDeaths += st.openingDeaths;
        ps.untradedOpeningKills += st.openingKills;
        ps.untradedOpeningDeaths += st.openingDeaths;
        ps.trades += st.trades;
        if (st.kills === 2) ps.k2++;
        else if (st.kills === 3) ps.k3++;
        else if (st.kills === 4) ps.k4++;
        else if (st.kills >= 5) ps.k5++;
        if (st.survived) ps.survivedRounds++;
        if (st.clutch > 0) {
          ps.clutchesAttempted++;
          if (p.team === winnerTeam) ps.clutchesWon++;
        }
        if (st.kills > 0 || st.survived || st.trades > 0) ps.kostRounds++;

        if (matchP(p.player)) {
          totalKillsFiltered += st.kills;
          totalHSFiltered += st.headshots;
          totalDeathsFiltered += st.deaths;
        }
        ccKillsSum += st.kills;
        ccHsSum += st.headshots;
        if (st.openingKills > 0) {
          openingKillTotal++;
          if (p.team === winnerTeam) openingKillWins++;
        }

        if (p.operator && p.operator !== 'Disconnected' && p.operator !== 'Unknown') {
          const opKey = `${p.operator}|${p.side}`;
          const os = operatorStats.get(opKey) || {
            operator: p.operator, side: p.side, picks: 0, wins: 0, kills: 0, deaths: 0, headshots: 0,
            kostRounds: 0, survivedRounds: 0, openingKills: 0, openingDeaths: 0,
            untradedOpeningKills: 0, untradedOpeningDeaths: 0, trades: 0, tradedDeaths: 0,
            killsTraded: 0, clutchesWon: 0, plants: 0, disables: 0, teamKills: 0,
            k2: 0, k3: 0, k4: 0, k5: 0,
          };
          os.picks++;
          if (p.team === winnerTeam) os.wins++;
          os.kills += st.kills;
          os.deaths += st.deaths;
          os.headshots += st.headshots;
          os.openingKills += st.openingKills;
          os.openingDeaths += st.openingDeaths;
          os.untradedOpeningKills += st.openingKills;
          os.untradedOpeningDeaths += st.openingDeaths;
          os.trades += st.trades;
          if (st.kills === 2) os.k2++;
          else if (st.kills === 3) os.k3++;
          else if (st.kills === 4) os.k4++;
          else if (st.kills >= 5) os.k5++;
          if (st.survived) os.survivedRounds++;
          if (st.clutch > 0 && p.team === winnerTeam) os.clutchesWon++;
          if (st.kills > 0 || st.survived || st.trades > 0) os.kostRounds++;
          operatorStats.set(opKey, os);
        }
      }

      roundSummaries.push({
        id: r.id,
        matchKey: r.matchKey,
        roundNum: r.roundNum,
        map: r.info.map,
        season: r.info.season,
        scoreAfter: r.info.score_after,
        winnerTeam,
        winnerSide,
        winCondition: r.info.winCondition || 'Elimination',
        prepDuration: 0,
        actionDuration: 0,
        totalDuration: 0,
        firstBloodSec: null,
        firstBloodPlayer: '',
        plantedSec: null,
        killsCount: r.info.ccKillsCount ?? ccKillsSum,
        headshotsCount: ccHsSum,
        isStatsCcFill: true,
        warnings: [],
      });
      continue;
    }

    const resolvedKills = resolveRoundKills(r);
    const roundKills = resolvedKills.kills;
    const roundTeamKills = resolvedKills.teamKills;
    const roundUnattributedDeaths = resolvedKills.unattributedDeaths;
    const roundDeaths = r.events.filter((e) => e.type === 'death' && e.player);
    const roundDefuser = r.events.filter((e) => e.type === 'defuser');
    const roundDbnos = r.events.filter((e) => e.type === 'dbno');
    const roundRevives = r.events.filter((e) => e.type === 'revive');

    // Identify deaths set & death timestamps
    const deathTimeByPlayer = new Map();
    for (const d of roundDeaths) deathTimeByPlayer.set(d.player, d.t);
    for (const k of roundKills) {
      if (!deathTimeByPlayer.has(k.target)) deathTimeByPlayer.set(k.target, k.t);
    }
    for (const tk of roundTeamKills) {
      if (!deathTimeByPlayer.has(tk.target)) deathTimeByPlayer.set(tk.target, tk.t);
    }

    // Identify objective events (plant_started, planted, disable_started, disabled)
    const plantStartedEv = roundDefuser.find((e) => e.target === 'plant_started');
    const plantedEv = roundDefuser.find((e) => e.target === 'planted');
    const disabledEv = roundDefuser.find((e) => e.target === 'disabled');
    if (plantStartedEv) plantAttempts++;
    if (plantedEv) {
      plantCompleted++;
      postPlantTotal++;
      if (winnerSide === 'attack') postPlantAtkWins++;
      const secFromAction = Math.max(0, plantedEv.t - actionStart);
      const planterPos = plantedEv.player ? getPositionAt(r, plantedEv.player, plantedEv.t) : null;
      plantTimings.push({
        roundId: r.id,
        matchKey: r.matchKey,
        map: r.info.map,
        roundNum: r.roundNum,
        player: plantedEv.player || 'Unknown',
        t: plantedEv.t,
        secFromAction,
        winnerSide,
        disabled: Boolean(disabledEv),
      });
      if (planterPos) {
        plantCoords.push({
          ...planterPos,
          roundNum: r.roundNum,
          map: r.info.map,
          winnerSide,
        });
      }
    }

    // Determine win condition
    let winCondition = 'Elimination';
    if (disabledEv) winCondition = 'Defuser Disabled';
    else if (plantedEv && winnerSide === 'attack') winCondition = 'Defuser Detonated';
    else if (!plantedEv && winnerSide === 'defense') {
      const atkAliveAtEnd = r.players.some((p) => p.side === 'attack' && !deathTimeByPlayer.has(p.player));
      if (atkAliveAtEnd) winCondition = 'Time Expired';
    }

    // Track KOST per player in this round
    const kostFlags = new Map();
    for (const p of r.players) kostFlags.set(p.player, { k: false, o: false, s: false, t: false });

    if (plantedEv && plantedEv.player && kostFlags.has(plantedEv.player)) {
      kostFlags.get(plantedEv.player).o = true;
    }
    if (disabledEv && disabledEv.player && kostFlags.has(disabledEv.player)) {
      kostFlags.get(disabledEv.player).o = true;
    }

    // Opening kill
    let firstBlood = null;
    if (roundKills.length > 0) {
      firstBlood = roundKills[0];
      const killerInfo = r.playerMap.get(firstBlood.player);
      if (killerInfo) {
        openingKillTotal++;
        if (killerInfo.team === winnerTeam) openingKillWins++;
      }
    }

    // Detect clutch situations (1vX where X >= 1 and teammates all dead)
    const clutchState = detectClutches(r, roundKills, deathTimeByPlayer, winnerTeam);

    // Process credited Siege kills & trades (within 5.0 seconds)
    const tradedVictimSet = new Set();
    const roundKillCounts = new Map();
    const roundTradesByPl = new Map();
    const roundKillsTradedByPl = new Map();
    let firstBloodWasTraded = false;
    for (let i = 0; i < roundKills.length; i++) {
      const k = roundKills[i];
      const killerObj = r.playerMap.get(k.player);
      const victimObj = r.playerMap.get(k.target);
      if (k.player && kostFlags.has(k.player)) kostFlags.get(k.player).k = true;

      // Check if this kill traded a teammate killed within 5s by k.target
      let isTrade = false;
      for (let j = i - 1; j >= 0; j--) {
        const prev = roundKills[j];
        if (k.t - prev.t > 5.0) break;
        if (prev.player === k.target && prev.target !== k.player) {
          const prevVictim = r.playerMap.get(prev.target);
          if (prevVictim && killerObj && prevVictim.team === killerObj.team) {
            isTrade = true;
            tradedVictimSet.add(prev.target);
            if (kostFlags.has(prev.target)) kostFlags.get(prev.target).t = true;
          }
        }
      }

      // Check if this kill was immediately traded back within 5s by a teammate of k.target
      let wasKillTraded = false;
      if (k.player && victimObj) {
        for (let j = i + 1; j < roundKills.length; j++) {
          const nxt = roundKills[j];
          if (nxt.t - k.t > 5.0) break;
          if (nxt.target === k.player && nxt.player && nxt.player !== k.target) {
            const nxtKiller = r.playerMap.get(nxt.player);
            if (nxtKiller && nxtKiller.team === victimObj.team) {
              wasKillTraded = true;
              break;
            }
          }
        }
      }
      if (i === 0) firstBloodWasTraded = wasKillTraded;
      if (isTrade && k.player) roundTradesByPl.set(k.player, (roundTradesByPl.get(k.player) || 0) + 1);
      if (wasKillTraded && k.player) roundKillsTradedByPl.set(k.player, (roundKillsTradedByPl.get(k.player) || 0) + 1);

      const killerPos = k.player ? getPositionAt(r, k.player, k.t) : null;
      const victimPos = k.target ? getPositionAt(r, k.target, k.t) : null;
      const distance = dist3D(killerPos, victimPos);
      const kPosture = k.player ? getPostureAt(r, k.player, k.t) : null;

      // Determine whether this kill passes active global side/player filters for combat/weapon metrics
      const matchesKillerFilter =
        (sideFilter === 'all' || (killerObj && killerObj.side === sideFilter)) &&
        matchP(k.player);
      const matchesVictimFilter =
        (sideFilter === 'all' || (victimObj && victimObj.side === sideFilter)) &&
        matchP(k.target);

      killRecords.push({
        roundId: r.id,
        roundNum: r.roundNum,
        map: r.info.map,
        t: k.t,
        secFromAction: k.t - actionStart,
        killer: k.player,
        killerSide: killerObj?.side || '',
        killerOp: killerObj?.operator || '',
        victim: k.target,
        victimSide: victimObj?.side || '',
        victimOp: victimObj?.operator || '',
        weapon: k.weapon || killerObj?.primary_weapon || 'Unknown',
        headshot: k.headshot,
        confidence: k.confidence,
        distance,
        killerPos,
        victimPos,
        posture: kPosture,
        isOpening: i === 0,
        isTrade,
      });

      if (victimPos) {
        deathPoints.push({
          ...victimPos,
          player: k.target,
          side: victimObj?.side || '',
          operator: victimObj?.operator || '',
          killer: k.player,
          weapon: k.weapon || 'Unknown',
          headshot: k.headshot,
          isOpening: i === 0,
          roundId: r.id,
          roundNum: r.roundNum,
          map: r.info.map,
          killerPos,
        });
      }
      if (killerPos) {
        killPoints.push({
          ...killerPos,
          player: k.player,
          side: killerObj?.side || '',
          operator: killerObj?.operator || '',
          victim: k.target,
          weapon: k.weapon || 'Unknown',
          headshot: k.headshot,
          isOpening: i === 0,
          roundId: r.id,
          roundNum: r.roundNum,
          map: r.info.map,
          victimPos,
        });
      }

      if (matchesKillerFilter) {
        totalKillsFiltered++;
        if (k.headshot) totalHSFiltered++;
        const wName = k.weapon || 'Unknown';
        const ws = weaponStats.get(wName) || {
          weapon: wName,
          kills: 0,
          headshots: 0,
          distSum: 0,
          distCount: 0,
          adsKills: 0,
          openingKills: 0,
        };
        ws.kills++;
        if (k.headshot) ws.headshots++;
        if (distance !== null) {
          ws.distSum += distance;
          ws.distCount++;
          for (const br of rangeBrackets) {
            if (distance >= br.min && distance < br.max) {
              br.kills++;
              if (k.headshot) br.headshots++;
              break;
            }
          }
        }
        if (kPosture) {
          if (kPosture.ads) {
            ws.adsKills++;
            combatPosture.adsKills++;
          } else {
            combatPosture.hipKills++;
          }
          if (kPosture.lean < 0) combatPosture.leanLeft++;
          else if (kPosture.lean > 0) combatPosture.leanRight++;
          else combatPosture.leanCenter++;

          if (kPosture.stance === 'crouch') combatPosture.stanceCrouch++;
          else if (kPosture.stance === 'prone') combatPosture.stanceProne++;
          else combatPosture.stanceStand++;
        }
        if (i === 0) ws.openingKills++;
        weaponStats.set(wName, ws);
      }

      if (matchesVictimFilter) {
        totalDeathsFiltered++;
      }

      // Per-player stats (respecting sideFilter)
      if (k.player && killerObj && (sideFilter === 'all' || killerObj.side === sideFilter)) {
        const ps = ensurePlayer(k.player, killerObj.team);
        ps.kills++;
        roundKillCounts.set(k.player, (roundKillCounts.get(k.player) || 0) + 1);
        if (k.headshot) ps.headshots++;
        if (i === 0) {
          ps.openingKills++;
          if (!wasKillTraded) ps.untradedOpeningKills++;
        }
        if (isTrade) ps.trades++;
        if (wasKillTraded) ps.killsTraded++;
        if (kPosture && kPosture.ads) ps.adsKills++;
      }
      if (k.target && victimObj && (sideFilter === 'all' || victimObj.side === sideFilter)) {
        const ps = ensurePlayer(k.target, victimObj.team);
        ps.deaths++;
        if (i === 0) {
          ps.openingDeaths++;
          if (!wasKillTraded) ps.untradedOpeningDeaths++;
        }
      }
    }

    // Tally per-round multikills (2K / 3K / 4K / 5K)
    for (const [killerLabel, cnt] of roundKillCounts.entries()) {
      if (cnt < 2) continue;
      const ps = playerStats.get(killerLabel);
      if (!ps) continue;
      if (cnt === 2) ps.k2++;
      else if (cnt === 3) ps.k3++;
      else if (cnt === 4) ps.k4++;
      else if (cnt >= 5) ps.k5++;
    }

    // Count victim deaths from team kills & suicides/environmental deaths (without crediting kills)
    for (const tk of roundTeamKills) {
      if (tk.player && tk.player !== tk.target) {
        const tkObj = r.playerMap.get(tk.player);
        if (tkObj && (sideFilter === 'all' || tkObj.side === sideFilter)) {
          ensurePlayer(tk.player, tkObj.team).teamKills++;
        }
      }
    }
    for (const extraDeath of [...roundTeamKills, ...roundUnattributedDeaths]) {
      const victimObj = r.playerMap.get(extraDeath.target);
      if (victimObj && (sideFilter === 'all' || victimObj.side === sideFilter)) {
        ensurePlayer(extraDeath.target, victimObj.team).deaths++;
        if (matchP(extraDeath.target)) totalDeathsFiltered++;
      }
    }

    // Apply traded deaths
    for (const tv of tradedVictimSet) {
      const pObj = r.playerMap.get(tv);
      if (pObj && (sideFilter === 'all' || pObj.side === sideFilter)) {
        ensurePlayer(tv, pObj.team).tradedDeaths++;
        if (matchP(tv)) tradedDeathsFiltered++;
      }
    }

    // DBNOs & Revives
    for (const d of roundDbnos) {
      const pObj = r.playerMap.get(d.player);
      if (d.player && pObj && (sideFilter === 'all' || pObj.side === sideFilter)) {
        ensurePlayer(d.player, pObj.team).dbnos++;
      }
    }
    for (const rv of roundRevives) {
      const pObj = r.playerMap.get(rv.player);
      if (rv.player && pObj && (sideFilter === 'all' || pObj.side === sideFilter)) {
        ensurePlayer(rv.player, pObj.team).revives++;
      }
    }

    // Per-player participation, survival, KOST, operator pick/win rates, reloads, shots, pings
    for (const p of activePlayers) {
      const ps = ensurePlayer(p.player, p.team);
      ps.rounds++;
      ps.operators.set(p.operator, (ps.operators.get(p.operator) || 0) + 1);

      const died = deathTimeByPlayer.has(p.player);
      if (!died) {
        ps.survivedRounds++;
        kostFlags.get(p.player).s = true;
        const hpEnd = getHealthAt(r, p.player, endStart);
        if (hpEnd && hpEnd.health !== null) {
          ps.surviveHpSum += hpEnd.health;
          ps.surviveHpCount++;
        }
      }
      const kf = kostFlags.get(p.player);
      if (kf && (kf.k || kf.o || kf.s || kf.t)) ps.kostRounds++;

      if (plantedEv && plantedEv.player === p.player) ps.plants++;
      if (disabledEv && disabledEv.player === p.player) ps.disables++;

      if (clutchState.attempted.has(p.player)) ps.clutchesAttempted++;
      if (clutchState.won.has(p.player)) ps.clutchesWon++;

      // Operator stats (full 9-factor Rating 2.0 attribution)
      const opKey = `${p.operator}|${p.side}`;
      const os = operatorStats.get(opKey) || {
        operator: p.operator,
        side: p.side,
        picks: 0,
        wins: 0,
        kills: 0,
        deaths: 0,
        headshots: 0,
        kostRounds: 0,
        survivedRounds: 0,
        openingKills: 0,
        openingDeaths: 0,
        untradedOpeningKills: 0,
        untradedOpeningDeaths: 0,
        trades: 0,
        tradedDeaths: 0,
        killsTraded: 0,
        clutchesWon: 0,
        plants: 0,
        disables: 0,
        teamKills: 0,
        k2: 0,
        k3: 0,
        k4: 0,
        k5: 0,
      };
      os.picks++;
      if (p.team === winnerTeam) os.wins++;
      if (!died) os.survivedRounds++;
      if (kf && (kf.k || kf.o || kf.s || kf.t)) os.kostRounds++;
      if (plantedEv && plantedEv.player === p.player) os.plants++;
      if (disabledEv && disabledEv.player === p.player) os.disables++;
      if (clutchState.won.has(p.player)) os.clutchesWon++;
      if (tradedVictimSet.has(p.player)) os.tradedDeaths++;
      os.trades += roundTradesByPl.get(p.player) || 0;
      os.killsTraded += roundKillsTradedByPl.get(p.player) || 0;
      const myOpKills = roundKillCounts.get(p.player) || 0;
      if (myOpKills === 2) os.k2++;
      else if (myOpKills === 3) os.k3++;
      else if (myOpKills === 4) os.k4++;
      else if (myOpKills >= 5) os.k5++;

      for (let i = 0; i < roundKills.length; i++) {
        const k = roundKills[i];
        if (k.player === p.player) {
          os.kills++;
          if (k.headshot) os.headshots++;
          if (i === 0) {
            os.openingKills++;
            if (!firstBloodWasTraded) os.untradedOpeningKills++;
          }
        }
        if (k.target === p.player) {
          os.deaths++;
          if (i === 0) {
            os.openingDeaths++;
            if (!firstBloodWasTraded) os.untradedOpeningDeaths++;
          }
        }
      }
      for (const tk of roundTeamKills) {
        if (tk.player === p.player && tk.target !== p.player) os.teamKills++;
      }
      for (const extraDeath of [...roundTeamKills, ...roundUnattributedDeaths]) {
        if (extraDeath.target === p.player) os.deaths++;
      }
      operatorStats.set(opKey, os);
    }

    for (const rel of r.reloads) {
      const pObj = r.playerMap.get(rel.player);
      if (pObj && (sideFilter === 'all' || pObj.side === sideFilter)) {
        ensurePlayer(rel.player, pObj.team).reloads++;
      }
    }
    for (const sh of r.shots) {
      const pObj = r.playerMap.get(sh.player);
      if (pObj && (sideFilter === 'all' || pObj.side === sideFilter)) {
        ensurePlayer(sh.player, pObj.team).shots++;
      }
    }

    // Pings
    for (const pg of r.pings) {
      const pObj = r.playerMap.get(pg.player);
      if (sideFilter !== 'all' && pObj && pObj.side !== sideFilter) continue;
      if (!matchP(pg.player)) continue;
      if (pg.kind === 'red') pingCounts.red++;
      else if (pg.kind === 'smart') pingCounts.smart++;
      else pingCounts.yellow++;
      pingCounts.byPlayer.set(pg.player, (pingCounts.byPlayer.get(pg.player) || 0) + 1);
      if (pObj) ensurePlayer(pg.player, pObj.team).pings++;
    }

    // Camera & Drone watching analytics (watching.csv + objects.csv + object_states.csv)
    const objById = new Map();
    for (const o of r.objects) objById.set(o.object, o);

    // Track map camera positions & broken state
    const camPosInRound = new Map();
    const camBrokenAt = new Map();
    for (const st of r.object_states) {
      const o = objById.get(st.object);
      if (o && o.kind === 'map_camera') {
        if (st.x !== null && st.y !== null && !camPosInRound.has(st.object)) {
          camPosInRound.set(st.object, { x: st.x, y: st.y, z: st.z ?? 0 });
        }
        if (st.state === 'broken' && !camBrokenAt.has(st.object)) {
          camBrokenAt.set(st.object, st.t);
        }
      }
      // Reinforcement timing
      if (o && o.kind === 'reinforcement') {
        if (st.placed) {
          reinforcePlaced++;
        }
      }
    }

    // Compute reinforcement duration properly per object
    const reinfStart = new Map();
    const reinfDone = new Set();
    for (const st of r.object_states) {
      const o = objById.get(st.object);
      if (!o || o.kind !== 'reinforcement') continue;
      if (st.state === 'world' && !st.placed && !reinfStart.has(st.object)) {
        reinfStart.set(st.object, st.t);
      } else if (st.placed && !reinfDone.has(st.object)) {
        reinfDone.add(st.object);
        const t0 = reinfStart.get(st.object);
        if (t0 !== undefined && st.t >= t0 && st.t - t0 < 12) {
          reinforceTimeSum += st.t - t0;
          reinforceTimeCount++;
        }
      } else if (st.state === 'reserve' && reinfStart.has(st.object) && !reinfDone.has(st.object)) {
        reinforceStopped++;
        reinfStart.delete(st.object);
      }
    }

    // Ensure every map camera exists in cameraMap
    for (const o of r.objects) {
      if (o.kind !== 'map_camera') continue;
      const key = `${r.info.map}::${o.object}`;
      const pos = camPosInRound.get(o.object) || { x: 0, y: 0, z: 0 };
      const cm = cameraMap.get(key) || {
        key,
        map: r.info.map,
        object: o.object,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        floor: getFloorLabel(pos.z, floorBands),
        roundsSeen: 0,
        roundsBroken: 0,
        brokenTimeSum: 0,
        watchSecTotal: 0,
        watchSecAtk: 0,
        watchSecDef: 0,
        checksTotal: 0,
        checksByPlayer: new Map(),
      };
      cm.roundsSeen++;
      if (camBrokenAt.has(o.object)) {
        cm.roundsBroken++;
        cm.brokenTimeSum += Math.max(0, camBrokenAt.get(o.object) - actionStart);
      }
      cameraMap.set(key, cm);
    }

    // Compute watching intervals per player
    const watchByPlayer = new Map();
    for (const w of r.watching) {
      let arr = watchByPlayer.get(w.player);
      if (!arr) {
        arr = [];
        watchByPlayer.set(w.player, arr);
      }
      arr.push(w);
    }
    for (const [pl, arr] of watchByPlayer.entries()) {
      const pObj = r.playerMap.get(pl);
      if (sideFilter !== 'all' && pObj && pObj.side !== sideFilter) continue;
      if (!matchP(pl)) continue;
      const deathT = deathTimeByPlayer.get(pl) ?? endStart;
      for (let i = 0; i < arr.length; i++) {
        const cur = arr[i];
        if (!cur.object) continue;
        const nextT = i + 1 < arr.length ? arr[i + 1].t : deathT;
        const dur = Math.max(0, Math.min(nextT, deathT) - cur.t);
        if (dur <= 0 || dur > 180) continue;

        if (pObj) ensurePlayer(pl, pObj.team).camWatchSec += dur;

        const obj = objById.get(cur.object);
        const isMapCam = (obj && obj.kind === 'map_camera') || cur.object.startsWith('CAM');
        if (isMapCam) {
          const key = `${r.info.map}::${cur.object}`;
          const cm = cameraMap.get(key) || {
            key,
            map: r.info.map,
            object: cur.object,
            x: cur.x ?? 0,
            y: cur.y ?? 0,
            z: cur.z ?? 0,
            floor: getFloorLabel(cur.z ?? 0, floorBands),
            roundsSeen: 1,
            roundsBroken: 0,
            brokenTimeSum: 0,
            watchSecTotal: 0,
            watchSecAtk: 0,
            watchSecDef: 0,
            checksTotal: 0,
            checksByPlayer: new Map(),
          };
          cm.watchSecTotal += dur;
          if (pObj?.side === 'attack') cm.watchSecAtk += dur;
          else cm.watchSecDef += dur;
          cm.checksTotal++;
          cm.checksByPlayer.set(pl, (cm.checksByPlayer.get(pl) || 0) + dur);
          cameraMap.set(key, cm);
        } else {
          droneWatchStats.totalSec += dur;
          droneWatchStats.checks++;
          if (pObj?.side === 'attack') droneWatchStats.bySide.attack += dur;
          else droneWatchStats.bySide.defense += dur;
        }
      }
    }

    // Gadgets & Utility objects
    for (const o of r.objects) {
      if (!o.kind || o.kind === 'weapon' || o.kind === 'map_camera' || o.kind === 'defuser') continue;
      const ownerObj = o.owner ? r.playerMap.get(o.owner) : null;
      if (sideFilter !== 'all' && ownerObj && ownerObj.side !== sideFilter) continue;
      if (o.owner && !matchP(o.owner)) continue;
      const gName = o.name || o.kind;
      const cur = gadgetUsage.get(gName) || { name: gName, kind: o.kind, count: 0, destroyed: 0 };
      cur.count++;
      if (o.end_cause) cur.destroyed++;
      gadgetUsage.set(gName, cur);
    }

    // Destruction hits
    for (const h of r.hits) {
      const cause = h.cause || h.source || 'other';
      const cur = destructionCauses.get(cause) || { cause, hits: 0, through: 0, holes: 0 };
      cur.hits++;
      if (h.through) cur.through++;
      cur.holes += h.holes || 1;
      destructionCauses.set(cause, cur);
    }

    // Effects
    for (const ef of r.effects) {
      const pObj = ef.player ? r.playerMap.get(ef.player) : null;
      if (sideFilter !== 'all' && pObj && pObj.side !== sideFilter) continue;
      if (ef.player && !matchP(ef.player)) continue;
      const k = ef.kind || 'unknown';
      effectCounts.set(k, (effectCounts.get(k) || 0) + 1);
    }

    const bombSite = Object.hasOwn(r, 'cachedSite') ? r.cachedSite : detectBombSite(r, rounds);
    if (bombSite) {
      const bKey = `${r.info.map}::${bombSite.floorLabel}::${bombSite.name}`;
      const bs = bombSiteMap.get(bKey) || {
        map: r.info.map,
        site: bombSite.name,
        short: bombSite.short,
        floor: bombSite.floorLabel,
        label: bombSite.label,
        rounds: 0,
        atkWins: 0,
        defWins: 0,
        plants: 0,
      };
      bs.rounds++;
      if (winnerSide === 'attack') bs.atkWins++;
      else if (winnerSide === 'defense') bs.defWins++;
      if (plantedEv) bs.plants++;
      bombSiteMap.set(bKey, bs);
    }

    const swings = detectRoundSwings(r, roundKills, deathTimeByPlayer, winnerTeam, atkTeam, defTeam, actionStart, winCondition, bombSite);
    for (const sw of swings) roundSwings.push(sw);

    roundSummaries.push({
      id: r.id,
      matchKey: r.matchKey,
      roundNum: r.roundNum,
      map: r.info.map,
      season: r.info.season,
      scoreAfter: r.info.score_after,
      winnerTeam,
      winnerSide,
      winCondition,
      bombSite,
      prepDuration: Math.max(0, actionStart - prepStart),
      actionDuration: Math.max(0, endStart - actionStart),
      totalDuration: r.duration,
      firstBloodSec: firstBlood ? Math.max(0, firstBlood.t - actionStart) : null,
      firstBloodPlayer: firstBlood ? firstBlood.player : '',
      plantedSec: plantedEv ? Math.max(0, plantedEv.t - actionStart) : null,
      killsCount: roundKills.length,
      headshotsCount: roundKills.filter((k) => k.headshot).length,
      warnings: r.info.warnings || [],
    });
  }

  // Finalize scoreboard rows
  const scoreboard = Array.from(playerStats.values()).map((p) => {
    const topOps = Array.from(p.operators.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([op]) => op);
    const ratingDetail = computeSiegeRating(p, { mode: 'full' });
    return {
      ...p,
      topOps,
      rating: ratingDetail.rating ?? 0,
      ratingDetail,
      multikillsTotal: p.k2 + p.k3 + p.k4 + p.k5,
      kd: p.deaths > 0 ? p.kills / p.deaths : p.kills,
      kpr: p.rounds > 0 ? p.kills / p.rounds : 0,
      hsPct: p.kills > 0 ? (p.headshots / p.kills) * 100 : 0,
      kostPct: p.rounds > 0 ? (p.kostRounds / p.rounds) * 100 : 0,
      srvPct: p.rounds > 0 ? (p.survivedRounds / p.rounds) * 100 : 0,
      adsPct: p.kills > 0 ? (p.adsKills / p.kills) * 100 : 0,
      entryDiff: p.openingKills - p.openingDeaths,
      reloadsPerRound: p.rounds > 0 ? p.reloads / p.rounds : 0,
      avgSurviveHp: p.surviveHpCount > 0 ? p.surviveHpSum / p.surviveHpCount : null,
    };
  }).sort((a, b) => b.rating - a.rating || b.kostPct - a.kostPct || b.kd - a.kd);

  const weapons = Array.from(weaponStats.values())
    .map((w) => ({
      ...w,
      hsPct: w.kills > 0 ? (w.headshots / w.kills) * 100 : 0,
      avgDist: w.distCount > 0 ? w.distSum / w.distCount : null,
      adsPct: w.kills > 0 ? (w.adsKills / w.kills) * 100 : 0,
    }))
    .sort((a, b) => b.kills - a.kills || b.hsPct - a.hsPct);

  const operators = Array.from(operatorStats.values())
    .map((o) => {
      const ratingDetail = computeSiegeRating({ ...o, rounds: o.picks }, { mode: 'full' });
      return {
        ...o,
        rounds: o.picks,
        rating: ratingDetail.rating ?? 0,
        ratingDetail,
        winRate: o.picks > 0 ? (o.wins / o.picks) * 100 : 0,
        kd: o.deaths > 0 ? o.kills / o.deaths : o.kills,
        hsPct: o.kills > 0 ? (o.headshots / o.kills) * 100 : 0,
        kostPct: o.picks > 0 ? (o.kostRounds / o.picks) * 100 : 0,
        srvPct: o.picks > 0 ? (o.survivedRounds / o.picks) * 100 : 0,
        entryDiff: (o.openingKills || 0) - (o.openingDeaths || 0),
      };
    })
    .sort((a, b) => b.picks - a.picks || b.rating - a.rating || b.winRate - a.winRate);

  const bans = Array.from(banCounts.values()).sort((a, b) => b.count - a.count);

  const cameras = Array.from(cameraMap.values())
    .map((c) => ({
      ...c,
      destroyedPct: c.roundsSeen > 0 ? (c.roundsBroken / c.roundsSeen) * 100 : 0,
      avgSurvivalSec: c.roundsBroken > 0 ? c.brokenTimeSum / c.roundsBroken : null,
      topWatchers: Array.from(c.checksByPlayer.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3),
    }))
    .sort((a, b) => b.watchSecTotal - a.watchSecTotal);

  const plantSecs = plantTimings.map((p) => p.secFromAction).sort((a, b) => a - b);
  const avgPlantSec = plantSecs.length ? plantSecs.reduce((a, b) => a + b, 0) / plantSecs.length : null;
  const medianPlantSec = plantSecs.length
    ? plantSecs.length % 2 === 1
      ? plantSecs[(plantSecs.length - 1) / 2]
      : (plantSecs[plantSecs.length / 2 - 1] + plantSecs[plantSecs.length / 2]) / 2
    : null;

  // Cluster plant coordinates into bombsites (radius <= 6m & same floor)
  const siteClusters = [];
  for (const pc of plantCoords) {
    let found = null;
    for (const cl of siteClusters) {
      if (Math.hypot(cl.x - pc.x, cl.y - pc.y) <= 7.0 && Math.abs(cl.z - pc.z) <= 2.2 && cl.map === pc.map) {
        found = cl;
        break;
      }
    }
    if (found) {
      found.count++;
      if (pc.winnerSide === 'attack') found.atkWins++;
      found.x = (found.x * (found.count - 1) + pc.x) / found.count;
      found.y = (found.y * (found.count - 1) + pc.y) / found.count;
      found.z = (found.z * (found.count - 1) + pc.z) / found.count;
    } else {
      siteClusters.push({
        label: `Site Cluster ${String.fromCharCode(65 + siteClusters.length)}`,
        map: pc.map,
        x: pc.x,
        y: pc.y,
        z: pc.z,
        floor: getFloorLabel(pc.z, floorBands),
        count: 1,
        atkWins: pc.winnerSide === 'attack' ? 1 : 0,
      });
    }
  }

  const bombSites = Array.from(bombSiteMap.values())
    .map((bs) => ({
      ...bs,
      atkWinPct: bs.rounds ? (bs.atkWins / bs.rounds) * 100 : 0,
      defWinPct: bs.rounds ? (bs.defWins / bs.rounds) * 100 : 0,
      plantPct: bs.rounds ? (bs.plants / bs.rounds) * 100 : 0,
    }))
    .sort((a, b) => b.rounds - a.rounds || b.defWinPct - a.defWinPct);

  return {
    kpis: {
      roundsCount: rounds.length,
      atkWins,
      defWins,
      atkWinPct: rounds.length ? (atkWins / rounds.length) * 100 : 0,
      totalKills: totalKillsFiltered,
      hsPct: totalKillsFiltered ? (totalHSFiltered / totalKillsFiltered) * 100 : 0,
      avgPlantSec,
      medianPlantSec,
      fastestPlantSec: plantSecs.length ? plantSecs[0] : null,
      plantAttempts,
      plantCompleted,
      postPlantWinPct: postPlantTotal ? (postPlantAtkWins / postPlantTotal) * 100 : null,
      openingConvPct: openingKillTotal ? (openingKillWins / openingKillTotal) * 100 : null,
      tradeRatePct: totalDeathsFiltered ? (tradedDeathsFiltered / totalDeathsFiltered) * 100 : 0,
    },
    floorBands,
    scoreboard,
    roundSummaries,
    roundSwings,
    killRecords,
    deathPoints,
    killPoints,
    weapons,
    rangeBrackets,
    combatPosture,
    operators,
    bans,
    plantTimings,
    siteClusters,
    bombSites,
    cameras,
    droneWatchStats,
    gadgets: Array.from(gadgetUsage.values()).sort((a, b) => b.count - a.count),
    destruction: Array.from(destructionCauses.values()).sort((a, b) => b.hits - a.hits),
    effects: Array.from(effectCounts.entries())
      .map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => b.count - a.count),
    pings: pingCounts,
    reinforcements: {
      placed: reinforcePlaced,
      stopped: reinforceStopped,
      avgTimeSec: reinforceTimeCount ? reinforceTimeSum / reinforceTimeCount : null,
    },
  };
}

function detectClutches(round, roundKills, deathTimeByPlayer, winnerTeam) {
  const attempted = new Set();
  const won = new Set();
  const aliveByTeam = { 0: new Set(), 1: new Set() };
  for (const p of round.players) {
    if (p.team === 0 || p.team === 1) aliveByTeam[p.team].add(p.player);
  }
  const deathsSorted = Array.from(deathTimeByPlayer.entries()).sort((a, b) => a[1] - b[1]);
  for (const [victim] of deathsSorted) {
    const pObj = round.playerMap.get(victim);
    if (!pObj || (pObj.team !== 0 && pObj.team !== 1)) continue;
    aliveByTeam[pObj.team].delete(victim);
    for (const tm of [0, 1]) {
      const opp = 1 - tm;
      if (aliveByTeam[tm].size === 1 && aliveByTeam[opp].size >= 2) {
        const last = Array.from(aliveByTeam[tm])[0];
        attempted.add(last);
        if (winnerTeam === tm) won.add(last);
      }
    }
  }
  return { attempted, won };
}

function detectRoundSwings(round, roundKills, deathTimeByPlayer, winnerTeam, atkTeam, defTeam, actionStart, winCondition, bombSite) {
  if (winnerTeam !== 0 && winnerTeam !== 1) return [];
  const loserTeam = 1 - winnerTeam;
  const alive = { 0: new Set(), 1: new Set() };
  for (const p of round.players) {
    if (p.team === 0 || p.team === 1) alive[p.team].add(p.player);
  }
  if (alive[0].size < 2 || alive[1].size < 2) return [];

  const sideOf = (tm) => (tm === atkTeam ? 'attack' : tm === defTeam ? 'defense' : 'unknown');
  const deathsSorted = Array.from(deathTimeByPlayer.entries()).sort((a, b) => a[1] - b[1]);

  let peakLoserDiff = 0;
  let peakLoserAlive = 0;
  let peakWinnerAlive = 0;
  let peakLeadTime = null;
  let firstCollapseTime = null;

  let clutchInfo = null; // { player, oppCount, t }

  for (const [victim, t] of deathsSorted) {
    const pObj = round.playerMap.get(victim);
    if (!pObj || (pObj.team !== 0 && pObj.team !== 1)) continue;
    alive[pObj.team].delete(victim);

    const lAlive = alive[loserTeam].size;
    const wAlive = alive[winnerTeam].size;
    const diff = lAlive - wAlive;

    // Record peak advantage held by the eventual LOSING team
    if (diff >= 2 && (diff > peakLoserDiff || (diff === peakLoserDiff && lAlive > peakLoserAlive))) {
      peakLoserDiff = diff;
      peakLoserAlive = lAlive;
      peakWinnerAlive = wAlive;
      peakLeadTime = t;
      firstCollapseTime = null; // reset until they lose someone after peak
    } else if (peakLeadTime !== null && firstCollapseTime === null && pObj.team === loserTeam) {
      firstCollapseTime = t;
    }

    // Record first moment the winning team dropped to 1vX (X >= 2)
    if (wAlive === 1 && lAlive >= 2 && !clutchInfo) {
      const lastPlayer = Array.from(alive[winnerTeam])[0];
      clutchInfo = { player: lastPlayer, oppCount: lAlive, t };
    }
  }

  // Find top killer for the winning team after the swing moment
  const swings = [];
  const base = {
    roundId: round.id,
    matchKey: round.matchKey,
    roundNum: round.roundNum,
    map: round.info.map,
    season: round.info.season,
    winCondition,
    bombSite,
    winnerTeam,
    winnerSide: sideOf(winnerTeam),
    loserTeam,
    loserSide: sideOf(loserTeam),
  };

  if (clutchInfo) {
    const postKills = roundKills.filter((k) => k.player === clutchInfo.player && k.t >= clutchInfo.t - 0.2).length;
    const swingTime = clutchInfo.t;
    swings.push({
      ...base,
      type: 'clutch',
      severity: clutchInfo.oppCount,
      situation: `1v${clutchInfo.oppCount}`,
      player: clutchInfo.player,
      playerOp: round.playerMap.get(clutchInfo.player)?.operator || '',
      killsInSwing: postKills,
      swingTime,
      jumpTime: Math.max(actionStart, swingTime - 3),
      secFromAction: Math.max(0, swingTime - actionStart),
    });
  }

  if (peakLoserDiff >= 2 && peakLeadTime !== null) {
    const swingTime = firstCollapseTime ?? peakLeadTime;
    // Identify who sparked the comeback for the winning team
    const killerCounts = new Map();
    for (const k of roundKills) {
      if (k.t >= peakLeadTime - 0.1 && round.playerMap.get(k.player)?.team === winnerTeam) {
        killerCounts.set(k.player, (killerCounts.get(k.player) || 0) + 1);
      }
    }
    const topSwingKiller = Array.from(killerCounts.entries()).sort((a, b) => b[1] - a[1])[0] || null;
    swings.push({
      ...base,
      type: 'throw',
      severity: peakLoserDiff,
      situation: `${peakLoserAlive}v${peakWinnerAlive}`,
      player: topSwingKiller ? topSwingKiller[0] : (clutchInfo?.player || ''),
      playerOp: topSwingKiller ? (round.playerMap.get(topSwingKiller[0])?.operator || '') : '',
      killsInSwing: topSwingKiller ? topSwingKiller[1] : 0,
      swingTime,
      jumpTime: Math.max(actionStart, swingTime - 3.5),
      secFromAction: Math.max(0, swingTime - actionStart),
    });
  }

  return swings;
}
