// render-profiles.js — Multi-alias Player Profiles (Flary.RJCT, UncleRemix + TotallyNotRemix),
// Season-by-Season Breakdown, Manual Ranked 2.0 RP & Rank Progression, ATK/DEF Splits, and Combat DNA.

import { computePlayerProfile, getAllKnownPlayers } from './profiles.js?v=8';
import { allProfileHandles, rpToRank } from './storage.js?v=8';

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
    const d = new Date(iso);
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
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
  if (explicitLabel) {
    return {
      label: explicitLabel,
      rp: Number.isFinite(rp) ? Math.round(rp) : 0,
      color: rankColorForLabel(explicitLabel),
    };
  }
  if (!rp || rp <= 0) return null;
  return rpToRank(rp);
}

function renderLiveRankPanel(profileObj, liveRanks, cloudConnected, syncing) {
  const entries = getProfileLiveRanks(profileObj, liveRanks);
  const handles = allProfileHandles(profileObj);

  if (!cloudConnected && entries.length === 0) {
    return `
      <div class="panel live-rank-panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Live Ranked Stats &amp; RP</h2>
            <div class="panel-sub">Automatic live Rank, RP, Peak Rank, and RP delta snapshots for ${esc(handles.join(' & '))}</div>
          </div>
          <button class="btn btn-sm btn-primary" id="prof-open-cloud">Connect Cloud &amp; Live Rank</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="panel live-rank-panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Live Ranked Stats &amp; RP</h2>
          <div class="panel-sub">Pulled via your Cloudflare Worker (stats.cc / Arenyze) · Auto-tracks RP gain/loss sessions</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center">
          <button class="btn btn-sm btn-primary" id="prof-sync-rank" ${syncing ? 'disabled' : ''}>
            ${syncing ? 'Syncing…' : 'Refresh Live Rank'}
          </button>
          <button class="btn btn-sm btn-ghost" id="prof-open-cloud">Cloud Settings</button>
        </div>
      </div>
      <div class="panel-body">
        ${entries.length === 0 ? `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
            <span style="font-size:13px;color:var(--text-secondary)">
              Connected to Cloud API — click <strong>Refresh Live Rank</strong> to fetch current Ranked RP for <strong>${esc(handles.join(', '))}</strong>.
            </span>
          </div>
        ` : `
          <div class="live-rank-grid">
            ${entries.map(({ handle, data }) => {
              const cur = resolveRankBadge(data.rankPoints, data.rankLabel);
              const peak = resolveRankBadge(data.maxRankPoints, data.maxRankLabel);
              const kd = data.deaths > 0 ? (data.kills / data.deaths) : data.kills;
              const totalM = (data.wins || 0) + (data.losses || 0);
              const winPct = totalM > 0 ? (data.wins / totalM) * 100 : 0;
              const delta = data.lastDelta;
              const deltaStr = delta !== null && delta !== undefined ? `${delta > 0 ? '+' : ''}${delta} RP` : '—';
              const deltaCol = delta > 0 ? 'var(--good)' : delta < 0 ? 'var(--bad)' : 'var(--text-muted)';
              const snaps = Array.isArray(data.snapshots) ? [...data.snapshots].reverse().slice(0, 6) : [];
              const metaParts = [
                data.seasonId ? String(data.seasonId) : '',
                data.queueType ? data.queueType : '',
                data.level ? `Lvl ${data.level}` : '',
                data.source ? data.source : '',
                `Updated ${formatShortTime(data.fetchedAt)}`,
              ].filter(Boolean);
              const pastSeasons = Array.isArray(data.seasonRanks) ? data.seasonRanks.slice(1, 4) : [];
              return `
                <div class="live-rank-card">
                  <div class="live-rank-top">
                    <div>
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                        <strong style="font-size:14px">${esc(data.name || handle)}</strong>
                        ${handle.toLowerCase() !== profileObj.name.toLowerCase() ? '<span class="tag tag-warn">ALT</span>' : ''}
                        ${data.topRankPosition > 0 ? `<span class="tag tag-atk">CHAMP #${data.topRankPosition}</span>` : ''}
                        ${data.soloRankPoints ? `<span class="tag tag-def">${esc(data.soloRankLabel || 'Alt Queue')} (${data.soloRankPoints} RP)</span>` : ''}
                      </div>
                      <div class="mono" style="font-size:11px;color:var(--text-muted);margin-top:2px">
                        ${esc(metaParts.join(' · '))}
                      </div>
                    </div>
                    ${cur ? `
                      <span class="rank-badge mono" style="border-color:${cur.color};color:${cur.color};font-size:12.5px;padding:4px 10px">
                        ${esc(cur.label)}${data.rankPoints ? ` · ${data.rankPoints} RP` : ''}
                      </span>
                    ` : '<span class="tag tag-neutral">Unranked</span>'}
                  </div>

                  <div class="live-rank-metrics">
                    <div class="mini-stat">
                      <span>Peak Rank</span>
                      <strong class="mono" style="color:${peak?.color || 'var(--text-primary)'}">${peak ? `${esc(peak.label)}${data.maxRankPoints ? ` (${data.maxRankPoints})` : ''}` : '—'}</strong>
                    </div>
                    <div class="mini-stat">
                      <span>Last RP Δ</span>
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

                  ${snaps.length > 0 ? `
                    <div class="rp-snap-strip">
                      <span class="mono" style="font-size:10.5px;color:var(--text-muted);text-transform:uppercase">RP History:</span>
                      ${snaps.map((sn) => {
                        const dTxt = sn.delta !== null && sn.delta !== undefined
                          ? `<span style="color:${sn.delta > 0 ? 'var(--good)' : sn.delta < 0 ? 'var(--bad)' : 'var(--text-muted)'}">${sn.delta > 0 ? '+' : ''}${sn.delta}</span>`
                          : '';
                        return `<span class="rp-snap-chip mono" title="${esc(formatShortTime(sn.t))}">${sn.rp} ${dTxt}</span>`;
                      }).join('')}
                    </div>
                  ` : ''}

                  ${pastSeasons.length > 0 ? `
                    <div class="rp-snap-strip">
                      <span class="mono" style="font-size:10.5px;color:var(--text-muted);text-transform:uppercase">Past Seasons:</span>
                      ${pastSeasons.map((sr) => {
                        const col = rankColorForLabel(sr.rankLabel);
                        return `<span class="rp-snap-chip mono" style="border-color:${col}44;color:${col}">${esc(sr.season)}: ${esc(sr.rankLabel || 'Unranked')}${sr.rankPoints ? ` (${sr.rankPoints})` : ''}</span>`;
                      }).join('')}
                    </div>
                  ` : ''}

                  ${Array.isArray(data.recentMatches) && data.recentMatches.length > 0 ? `
                    <div class="rp-snap-strip">
                      <span class="mono" style="font-size:10.5px;color:var(--text-muted);text-transform:uppercase">Recent Ranked:</span>
                      ${data.recentMatches.slice(0, 5).map((rm) => {
                        const mapClean = String(rm.map || '').split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
                        const scoreTxt = Array.isArray(rm.scores) ? `${rm.scores[0]}-${rm.scores[1]}` : '';
                        const dTxt = rm.rpDelta !== null && rm.rpDelta !== undefined
                          ? `<span style="color:${rm.rpDelta > 0 ? 'var(--good)' : rm.rpDelta < 0 ? 'var(--bad)' : 'var(--text-muted)'}">${rm.rpDelta > 0 ? '+' : ''}${rm.rpDelta}</span>`
                          : '';
                        const resCol = rm.outcome === 'win' ? 'var(--good)' : rm.outcome === 'loss' ? 'var(--bad)' : 'var(--text-secondary)';
                        return `<span class="rp-snap-chip mono" title="${esc(formatShortTime(rm.startedAt))} · ${rm.kills}K/${rm.deaths}D">${esc(mapClean)} <span style="color:${resCol}">${esc(scoreTxt)}</span> ${dTxt}</span>`;
                      }).join('')}
                    </div>
                  ` : ''}

                  ${data.updateQueued ? `
                    <div class="mono" style="font-size:11px;color:var(--atk)">
                      ↻ Background Ubisoft refresh queued on <a href="https://stats.cc" target="_blank" rel="noopener">stats.cc</a> — click <strong>Refresh Live Rank</strong> again in ~10s to pull latest matches.
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
          <div style="margin-top:8px;font-size:11px;color:var(--text-muted);text-align:right">
            Live Ranked stats &amp; match RP powered by <a href="https://stats.cc" target="_blank" rel="noopener">stats.cc</a>
          </div>
        `}
      </div>
    </div>
  `;
}

export function renderProfilesView(container, {
  dataset,
  state,
  onSelectProfile,
  onAddTracked,
  onRemoveTracked,
  onAddAlias,
  onRemoveAlias,
  onSetSeason,
  onSetMatchRp,
  onSetSeasonStartRp,
  onInspectMatch,
  onOpenPlayerHeatmap,
  onPickFolder,
  onSyncLiveRank,
  onOpenCloud,
}) {
  const tracked = state.trackedProfiles || [];
  const knownPlayers = getAllKnownPlayers(dataset);
  const seasonFilter = state.seasonFilter || 'all';
  const liveRanks = state.liveRanks || {};
  const cloudConnected = Boolean(state.effectiveApiUrl);

  // Find active profile object (match tracked profile by main name or alias, else transient object)
  const activeQuery = state.activeProfile || tracked[0]?.name || knownPlayers[0]?.name || 'Flary.RJCT';
  const trackedMatch = tracked.find((p) =>
    p.name.toLowerCase() === activeQuery.toLowerCase() ||
    (p.aliases || []).some((a) => a.toLowerCase() === activeQuery.toLowerCase()));
  const activeProfileObj = trackedMatch || { name: activeQuery, aliases: [] };
  state.activeProfile = activeProfileObj.name;
  const isPinned = Boolean(trackedMatch);

  const trackedSummaries = tracked.map((profObj) => ({
    profObj,
    stats: computePlayerProfile(dataset, profObj, { seasonFilter, rpStore: state.rpStore }),
    live: getProfileLiveRanks(profObj, liveRanks),
  }));

  const profile = computePlayerProfile(dataset, activeProfileObj, { seasonFilter, rpStore: state.rpStore });
  const activeLiveRanks = getProfileLiveRanks(activeProfileObj, liveRanks);

  container.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Tracked Player Profiles${seasonFilter !== 'all' ? ` · ${esc(seasonFilter)}` : ''}</h2>
          <div class="panel-sub">Pin players &amp; link alt accounts (aliases) to combine stats across every match &amp; season</div>
        </div>
        <form id="prof-add-form" style="display:flex;gap:6px;align-items:center">
          <input id="prof-add-input" list="known-players-dl" type="text" placeholder="Track player (e.g. UncleRemix)…" style="width:220px" />
          <datalist id="known-players-dl">
            ${knownPlayers.map((kp) => `<option value="${esc(kp.name)}"></option>`).join('')}
          </datalist>
          <button type="submit" class="btn btn-primary btn-sm">+ Track</button>
        </form>
      </div>
      <div class="panel-body" style="padding:12px 16px">
        <div class="tracked-grid">
          ${trackedSummaries.map(({ profObj, stats, live }) => {
            const active = profObj.name.toLowerCase() === activeProfileObj.name.toLowerCase();
            const topLive = live.reduce((best, cur) => (!best || (cur.data.rankPoints || 0) > (best.data.rankPoints || 0)) ? cur : best, null);
            const liveBadge = topLive ? resolveRankBadge(topLive.data.rankPoints, topLive.data.rankLabel) : null;
            return `
              <div class="tracked-card ${active ? 'active' : ''}" data-select-prof="${esc(profObj.name)}">
                <div class="tracked-card-top">
                  <div style="display:flex;align-items:center;gap:6px;min-width:0">
                    <span class="star-on">★</span>
                    <strong style="overflow:hidden;text-overflow:ellipsis">${esc(profObj.name)}</strong>
                  </div>
                  <button class="btn-unpin" data-unpin-prof="${esc(profObj.name)}" title="Remove from tracked">✕</button>
                </div>
                ${profObj.aliases?.length ? `
                  <div class="mono" style="font-size:10.5px;color:var(--text-muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                    aka ${esc(profObj.aliases.join(', '))}
                  </div>
                ` : ''}
                ${liveBadge ? `
                  <div style="margin-top:5px">
                    <span class="rank-badge mono" style="border-color:${liveBadge.color};color:${liveBadge.color};font-size:10.5px;padding:1px 6px">
                      ${esc(liveBadge.label)} · ${topLive.data.rankPoints} RP
                    </span>
                  </div>
                ` : ''}
                ${stats.found ? `
                  <div class="mono tracked-card-stats">
                    <span>${stats.matchesWon}W–${stats.matchesLost}L</span>
                    <span>·</span>
                    <span style="color:${stats.overall.kd >= 1.1 ? 'var(--good)' : stats.overall.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${stats.overall.kd.toFixed(2)} K/D</span>
                    <span>·</span>
                    <span>${stats.overall.kostPct.toFixed(0)}% KOST</span>
                  </div>
                ` : `
                  <div style="font-size:11px;color:var(--text-muted);margin-top:4px">
                    ${dataset.matches.length ? 'Not found in active season' : 'Ready — import replays'}
                  </div>
                `}
              </div>
            `;
          }).join('')}
        </div>

        ${knownPlayers.length > 0 ? `
          <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border-subtle);display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-right:4px">Lobby Players:</span>
            ${knownPlayers.slice(0, 20).map((kp) => `
              <button class="pill-player ${kp.name.toLowerCase() === activeProfileObj.name.toLowerCase() ? 'active' : ''}" data-select-prof="${esc(kp.name)}">
                ${esc(kp.name)}${kp.isRecorder ? ' <span class="you-pill">YOU</span>' : ''} <span class="mono" style="color:var(--text-muted)">(${kp.matches}M)</span>
              </button>
            `).join('')}
          </div>
        ` : ''}
      </div>
    </div>

    ${renderLiveRankPanel(activeProfileObj, liveRanks, cloudConnected, Boolean(state.rankSyncing))}

    ${!profile.found ? `
      <div class="panel">
        <div class="panel-body" style="padding:36px 20px;text-align:center">
          <div class="mono" style="font-size:12px;color:var(--atk);margin-bottom:6px">TRACKED PROFILE READY</div>
          <h3 style="margin:0 0 6px 0;font-family:var(--font-display);font-size:20px">${esc(activeProfileObj.name)}</h3>
          ${activeProfileObj.aliases?.length ? `
            <div style="display:flex;justify-content:center;gap:6px;flex-wrap:wrap;margin-bottom:12px">
              ${activeProfileObj.aliases.map((al) => `
                <span class="tag tag-neutral">aka ${esc(al)} ${isPinned ? `<button class="alias-x" data-del-alias="${esc(al)}" title="Remove alias">✕</button>` : ''}</span>
              `).join('')}
            </div>
          ` : ''}
          <p style="margin:0 auto 18px;max-width:500px;color:var(--text-secondary);font-size:13px">
            ${dataset.matches.length === 0
              ? `No matches imported yet. Select your <code>MatchReplay</code> folder to automatically track <strong>${esc(activeProfileObj.name)}</strong>${activeProfileObj.aliases?.length ? ` (and <strong>${esc(activeProfileObj.aliases.join(', '))}</strong>)` : ''} across every season.`
              : `No matches in ${seasonFilter === 'all' ? 'the current log' : `<strong>${esc(seasonFilter)}</strong>`} contain <strong>${esc(activeProfileObj.name)}</strong>${activeProfileObj.aliases?.length ? ` or <strong>${esc(activeProfileObj.aliases.join(', '))}</strong>` : ''}.`}
          </p>
          <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap">
            ${seasonFilter !== 'all' ? `<button class="btn btn-sm" id="prof-clear-season">Show All Seasons</button>` : ''}
            <button class="btn btn-primary btn-sm" id="prof-import-btn">Select MatchReplay / Match Folder</button>
          </div>
        </div>
      </div>
    ` : renderLoadedProfile(profile, isPinned, seasonFilter, activeLiveRanks)}
  `;

  // Wire events
  container.querySelector('#prof-add-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = container.querySelector('#prof-add-input');
    const val = inp.value.trim();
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

  container.querySelector('#prof-import-btn')?.addEventListener('click', onPickFolder);
  container.querySelector('#prof-clear-season')?.addEventListener('click', () => onSetSeason('all'));
  container.querySelector('#prof-open-cloud')?.addEventListener('click', () => onOpenCloud?.());
  container.querySelector('#prof-sync-rank')?.addEventListener('click', () => {
    onSyncLiveRank?.(allProfileHandles(activeProfileObj));
  });

  container.querySelector('#prof-open-hm')?.addEventListener('click', () => {
    onOpenPlayerHeatmap(activeProfileObj);
  });

  container.querySelector('#prof-pin-toggle')?.addEventListener('click', () => {
    if (isPinned) onRemoveTracked(activeProfileObj.name);
    else onAddTracked(activeProfileObj.name);
  });

  // Alias add/remove inside profile hero
  container.querySelector('#prof-alias-form')?.addEventListener('submit', (e) => {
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

  // Season filter clicks & Starting RP inputs
  container.querySelectorAll('[data-filter-season]').forEach((el) => {
    el.addEventListener('click', () => onSetSeason(el.dataset.filterSeason));
  });

  container.querySelectorAll('[data-start-rp-season]').forEach((inp) => {
    const commit = () => {
      const raw = inp.value.trim();
      onSetSeasonStartRp(activeProfileObj.name, inp.dataset.startRpSeason, raw === '' ? null : Number(raw));
    };
    inp.addEventListener('change', commit);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
  });

  container.querySelectorAll('[data-prof-rp-match]').forEach((inp) => {
    inp.addEventListener('click', (e) => e.stopPropagation());
    const commit = () => {
      const raw = inp.value.trim().replace(/^\+/, '');
      onSetMatchRp(activeProfileObj.name, inp.dataset.profRpMatch, raw === '' ? null : Number(raw));
    };
    inp.addEventListener('change', commit);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
  });

  container.querySelectorAll('[data-inspect-match]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('input')) return;
      onInspectMatch(el.dataset.inspectMatch);
    });
  });
}

function renderLoadedProfile(p, isPinned, seasonFilter, activeLiveRanks = []) {
  const ov = p.overall;
  const atk = p.attack;
  const def = p.defense;
  const maxBr = Math.max(1, ...p.rangeBrackets.map((b) => b.kills));
  const totalLean = p.posture.leanLeft + p.posture.leanCenter + p.posture.leanRight;
  const totalStance = p.posture.stand + p.posture.crouch + p.posture.prone;
  const bestLive = activeLiveRanks.reduce((b, cur) => (!b || (cur.data.rankPoints || 0) > (b.data.rankPoints || 0)) ? cur : b, null);
  const heroRank = bestLive ? resolveRankBadge(bestLive.data.rankPoints, bestLive.data.rankLabel) : p.latestRank;

  return `
    <div class="panel">
      <div class="panel-body profile-hero">
        <div class="profile-hero-left">
          <div class="profile-avatar mono">${esc(p.displayName.slice(0, 2).toUpperCase())}</div>
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <h2 style="margin:0;font-family:var(--font-display);font-size:22px;letter-spacing:-0.02em">${esc(p.displayName)}</h2>
              ${heroRank ? `
                <span class="rank-badge mono" style="border-color:${heroRank.color};color:${heroRank.color}">
                  ${bestLive ? 'LIVE · ' : ''}${esc(heroRank.label)} · ${heroRank.rp} RP
                </span>
              ` : ''}
              <span class="tag tag-good">${p.matchesWon}W – ${p.matchesLost}L${p.matchesDrawn ? ` – ${p.matchesDrawn}D` : ''} (${p.matchWinPct.toFixed(0)}%)</span>
              <span class="tag tag-neutral">${p.matchesCount} Match${p.matchesCount === 1 ? '' : 'es'} · ${ov.rounds} Rounds</span>
              ${seasonFilter !== 'all' ? `<button class="tag tag-def" id="prof-clear-season" style="border:none;cursor:pointer">${esc(seasonFilter)} ✕</button>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:6px">
              ${p.aliases.map((al) => `
                <span class="tag tag-neutral">aka ${esc(al)} ${isPinned ? `<button class="alias-x" data-del-alias="${esc(al)}" title="Unlink alias">✕</button>` : ''}</span>
              `).join('')}
              ${isPinned ? `
                <form id="prof-alias-form" style="display:inline-flex;gap:4px;align-items:center">
                  <input id="prof-alias-input" type="text" placeholder="+ Link alt account…" style="width:145px;padding:3px 7px;font-size:11.5px" />
                  <button type="submit" class="btn btn-sm btn-ghost" style="padding:3px 7px;font-size:11px">Link</button>
                </form>
              ` : ''}
            </div>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-sm" id="prof-pin-toggle">${isPinned ? '★ Tracked' : '☆ Track Profile'}</button>
          <button class="btn btn-primary btn-sm" id="prof-open-hm">View Death Heatmap</button>
        </div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">K/D Ratio</div>
        <div class="kpi-value" style="color:${ov.kd >= 1.15 ? 'var(--good)' : ov.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${ov.kd.toFixed(2)}</div>
        <div class="kpi-sub">${ov.kills}K / ${ov.deaths}D (${ov.kpr.toFixed(2)} KPR)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Headshot %</div>
        <div class="kpi-value" style="color:var(--atk)">${ov.hsPct.toFixed(1)}%</div>
        <div class="kpi-sub">${ov.headshots} headshots</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">KOST %</div>
        <div class="kpi-value" style="color:${ov.kostPct >= 70 ? 'var(--good)' : 'var(--text-primary)'}">${ov.kostPct.toFixed(0)}%</div>
        <div class="kpi-sub">${ov.srvPct.toFixed(0)}% survived · ${ov.trades} trades</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Entry (FK / FD)</div>
        <div class="kpi-value" style="color:${ov.entryDiff > 0 ? 'var(--good)' : ov.entryDiff < 0 ? 'var(--bad)' : 'var(--text-primary)'}">${ov.entryDiff >= 0 ? '+' : ''}${ov.entryDiff}</div>
        <div class="kpi-sub">${ov.openingKills} First Kills · ${ov.openingDeaths} First Deaths</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Clutches / Obj</div>
        <div class="kpi-value">${ov.clutchesWon} / ${ov.plants + ov.disables}</div>
        <div class="kpi-sub">${ov.clutchesWon}× 1vX · ${ov.plants}P / ${ov.disables}D</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Logged Net RP</div>
        <div class="kpi-value" style="color:${p.totalRpEntries ? (p.totalNetRp >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--text-muted)'}">
          ${p.totalRpEntries ? `${p.totalNetRp >= 0 ? '+' : ''}${p.totalNetRp}` : '—'}
        </div>
        <div class="kpi-sub">${p.latestRank ? esc(p.latestRank.label) : 'Set Start RP below'}</div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Season-by-Season Breakdown &amp; Ranked 2.0 RP</h2>
          <div class="panel-sub">.rec files omit Ubisoft RP — enter a season Starting RP (e.g. 3500 = Emerald V) + match ±RP below to track Rank locally</div>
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
              <th class="num">K/D</th>
              <th class="num">HS %</th>
              <th class="num">KOST</th>
              <th class="num">Start RP</th>
              <th class="num">Net RP</th>
              <th>Current / Peak Rank</th>
            </tr>
          </thead>
          <tbody>
            ${p.seasons.map((s) => `
              <tr>
                <td>
                  <button class="tag tag-def" data-filter-season="${esc(s.season)}" style="border:none;cursor:pointer" title="Filter entire app to ${esc(s.season)}">${esc(s.season)}</button>
                </td>
                <td class="num">${s.matches}</td>
                <td class="num">${s.wins}–${s.losses}</td>
                <td class="num" style="color:${s.winPct >= 55 ? 'var(--good)' : s.winPct < 45 ? 'var(--bad)' : 'var(--text-primary)'}">${s.winPct.toFixed(0)}%</td>
                <td class="num" style="color:${s.kd >= 1.1 ? 'var(--good)' : s.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${s.kd.toFixed(2)}</td>
                <td class="num">${s.hsPct.toFixed(0)}%</td>
                <td class="num">${s.kostPct.toFixed(0)}%</td>
                <td class="num">
                  <input type="number" class="rp-start-input mono" data-start-rp-season="${esc(s.season)}" value="${s.startRp !== null ? s.startRp : ''}" placeholder="e.g. 3500" />
                </td>
                <td class="num" style="color:${s.rpEntries ? (s.netRp >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--text-muted)'}">
                  ${s.rpEntries ? `${s.netRp >= 0 ? '+' : ''}${s.netRp}` : '—'}
                </td>
                <td>
                  ${s.currentRank ? `
                    <span class="rank-badge mono" style="border-color:${s.currentRank.color};color:${s.currentRank.color}">${esc(s.currentRank.label)} (${s.currentRp})</span>
                    ${s.peakRank && s.peakRp > s.currentRp ? `<span class="mono" style="font-size:11px;color:var(--text-muted);margin-left:6px">Peak ${esc(s.peakRank.label)}</span>` : ''}
                  ` : '<span style="font-size:12px;color:var(--text-muted)">Set Start RP</span>'}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Attack vs Defense Splits</h2>
            <div class="panel-sub">Side-by-side performance across ${atk.rounds} ATK &amp; ${def.rounds} DEF rounds</div>
          </div>
        </div>
        <div class="panel-body">
          <div class="split-grid">
            <div class="split-box atk">
              <div class="split-box-head"><span class="tag tag-atk">ATTACK</span><span class="mono">${atk.rounds}R · ${atk.roundWinPct.toFixed(0)}% W</span></div>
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
              <div class="split-box-head"><span class="tag tag-def">DEFENSE</span><span class="mono">${def.rounds}R · ${def.roundWinPct.toFixed(0)}% W</span></div>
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
            <div class="panel-sub">Amber = K/D · Cyan = KOST% · Dot fill = Win/Loss</div>
          </div>
        </div>
        <div class="panel-body">
          ${renderTrendSVG(p.matchHistory)}
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Signature Weapons</h2>
            <div class="panel-sub">Personal weapon kills, headshot rate, and engagement range</div>
          </div>
        </div>
        <div class="table-wrap" style="max-height:300px;overflow-y:auto">
          <table>
            <thead>
              <tr><th>Weapon</th><th class="num">Kills</th><th class="num">HS %</th><th class="num">Avg Dist</th><th class="num">ADS %</th></tr>
            </thead>
            <tbody>
              ${p.weapons.slice(0, 12).map((w) => `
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
        <div class="table-wrap" style="max-height:300px;overflow-y:auto">
          <table>
            <thead>
              <tr><th>Operator</th><th>Side</th><th class="num">Rounds</th><th class="num">Win %</th><th class="num">K/D</th><th class="num">HS %</th></tr>
            </thead>
            <tbody>
              ${p.operators.slice(0, 12).map((o) => `
                <tr>
                  <td><strong>${esc(o.operator)}</strong></td>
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

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Map Performance</h2>
            <div class="panel-sub">Record, K/D, HS%, and KOST% per map</div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Map</th><th class="num">W–L</th><th class="num">Rnd W%</th><th class="num">K/D</th><th class="num">HS %</th><th class="num">KOST</th></tr>
            </thead>
            <tbody>
              ${p.maps.map((m) => `
                <tr>
                  <td><strong>${esc(m.map.replace(/Y\d+$/, ''))}</strong></td>
                  <td class="num">${m.wins}–${m.losses}</td>
                  <td class="num">${m.roundWinPct.toFixed(0)}%</td>
                  <td class="num" style="color:${m.kd >= 1.1 ? 'var(--good)' : m.kd < 0.85 ? 'var(--bad)' : 'var(--text-primary)'}">${m.kd.toFixed(2)}</td>
                  <td class="num">${m.hsPct.toFixed(0)}%</td>
                  <td class="num">${m.kostPct.toFixed(0)}%</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Combat DNA &amp; Habits</h2>
            <div class="panel-sub">Gunfight range, ADS discipline, leaning, and intel time</div>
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
          <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;padding-top:10px;border-top:1px solid var(--border-subtle)">
            <div class="mini-stat"><span>ADS Kills</span><strong class="mono">${ov.adsPct.toFixed(0)}%</strong></div>
            <div class="mini-stat"><span>Lean L/C/R</span><strong class="mono">${totalLean ? `${Math.round((p.posture.leanLeft / totalLean) * 100)}/${Math.round((p.posture.leanCenter / totalLean) * 100)}/${Math.round((p.posture.leanRight / totalLean) * 100)}` : '—'}</strong></div>
            <div class="mini-stat"><span>Crouch K%</span><strong class="mono">${totalStance ? `${Math.round((p.posture.crouch / totalStance) * 100)}%` : '—'}</strong></div>
            <div class="mini-stat"><span>Cam/Drone</span><strong class="mono">${ov.camWatchSec.toFixed(0)}s</strong></div>
          </div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">${esc(p.displayName)} — Match History</h2>
          <div class="panel-sub">Click any match row to inspect rounds · Enter ±RP inline to track Rank progression</div>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Result</th>
              <th>Season</th>
              <th>Map</th>
              <th>Account</th>
              <th>Operators</th>
              <th class="num">Score</th>
              <th class="num">K–D</th>
              <th class="num">HS %</th>
              <th class="num">KOST</th>
              <th class="num">±RP</th>
              <th>Rank</th>
            </tr>
          </thead>
          <tbody>
            ${[...p.matchHistory].reverse().map((mh) => {
              const rpVal = mh.rpDelta !== null ? (mh.rpDelta > 0 ? `+${mh.rpDelta}` : `${mh.rpDelta}`) : '';
              const rpCol = mh.rpDelta > 0 ? 'var(--good)' : mh.rpDelta < 0 ? 'var(--bad)' : 'var(--text-secondary)';
              const isAlt = mh.playedAs.toLowerCase() !== p.displayName.toLowerCase();
              return `
                <tr data-inspect-match="${esc(mh.matchKey)}" style="cursor:pointer">
                  <td><span class="tag ${mh.result === 'W' ? 'tag-good' : mh.result === 'L' ? 'tag-bad' : 'tag-neutral'}">${mh.result}</span></td>
                  <td><span class="tag tag-def">${esc(mh.season)}</span></td>
                  <td><strong>${esc(mh.map.replace(/Y\d+$/, ''))}</strong><div class="mono" style="font-size:10.5px;color:var(--text-muted)">${esc(mh.dateLabel)}</div></td>
                  <td><span class="tag ${isAlt ? 'tag-warn' : 'tag-neutral'}">${esc(mh.playedAs)}</span></td>
                  <td style="color:var(--text-secondary)">${esc(mh.topOps.join(', '))}</td>
                  <td class="num">${esc(mh.scoreStr)}</td>
                  <td class="num"><strong>${mh.kills}–${mh.deaths}</strong> <span style="color:var(--text-muted)">(${mh.kd.toFixed(2)})</span></td>
                  <td class="num">${mh.hsPct.toFixed(0)}%</td>
                  <td class="num">${mh.kostPct.toFixed(0)}%</td>
                  <td class="num">
                    <input type="text" class="rp-input mono" data-prof-rp-match="${esc(mh.matchKey)}" value="${esc(rpVal)}" placeholder="±RP" style="color:${rpCol}" />
                  </td>
                  <td>
                    ${mh.rankAfter ? `<span class="rank-badge mono" style="border-color:${mh.rankAfter.color};color:${mh.rankAfter.color}">${esc(mh.rankAfter.label)}</span>` : '<span style="color:var(--text-muted)">—</span>'}
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderTrendSVG(history) {
  if (!history.length) return '<div class="empty-state">No matches to plot.</div>';
  const W = 520, H = 178, padL = 34, padR = 36, padT = 16, padB = 28;
  const pw = W - padL - padR, ph = H - padT - padB;
  const maxKd = Math.max(2.5, ...history.map((h) => h.kd));
  const xAt = (i) => history.length === 1 ? padL + pw / 2 : padL + (i / (history.length - 1)) * pw;
  const yKd = (v) => padT + (1 - Math.min(maxKd, v) / maxKd) * ph;
  const yKost = (v) => padT + (1 - Math.min(100, v) / 100) * ph;

  const kdPath = history.map((h, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yKd(h.kd).toFixed(1)}`).join(' ');
  const kostPath = history.map((h, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yKost(h.kostPct).toFixed(1)}`).join(' ');

  return `
    <svg class="svg-chart" viewBox="0 0 ${W} ${H}">
      ${[0, 1, 2].map((v) => v <= maxKd ? `
        <line x1="${padL}" y1="${yKd(v)}" x2="${W - padR}" y2="${yKd(v)}" stroke="rgba(216,228,242,0.08)" stroke-dasharray="${v === 1 ? '' : '3 3'}" />
        <text x="${padL - 6}" y="${yKd(v) + 4}" text-anchor="end" fill="#68778a" font-size="10" font-family="JetBrains Mono, monospace">${v.toFixed(1)}</text>
      ` : '').join('')}
      <text x="${W - padR + 6}" y="${yKost(100) + 4}" fill="#2fa0ea" font-size="9.5" font-family="JetBrains Mono, monospace">100%</text>
      <text x="${W - padR + 6}" y="${yKost(50) + 4}" fill="#2fa0ea" font-size="9.5" font-family="JetBrains Mono, monospace">50%</text>
      ${history.length > 1 ? `<path d="${kostPath}" fill="none" stroke="#2fa0ea" stroke-width="2" stroke-opacity="0.75" />` : ''}
      ${history.length > 1 ? `<path d="${kdPath}" fill="none" stroke="#ec9a29" stroke-width="2.2" />` : ''}
      ${history.map((h, i) => `
        <circle cx="${xAt(i).toFixed(1)}" cy="${yKd(h.kd).toFixed(1)}" r="4.5" fill="${h.result === 'W' ? '#2ec27e' : h.result === 'L' ? '#e25555' : '#9aa8ba'}" stroke="#0c0f13" stroke-width="1.5">
          <title>${esc(h.season)} ${esc(h.map)} (${h.scoreStr}): ${h.kills}-${h.deaths} (${h.kd.toFixed(2)} K/D, ${h.kostPct.toFixed(0)}% KOST)${h.rpDelta !== null ? ` · ${h.rpDelta >= 0 ? '+' : ''}${h.rpDelta} RP` : ''}</title>
        </circle>
        <text x="${xAt(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#68778a" font-size="9.5" font-family="JetBrains Mono, monospace">M${i + 1}</text>
      `).join('')}
    </svg>
  `;
}
