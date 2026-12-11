// router.js — Clean hash-based sublink router (#/section/...) for GitHub Pages static hosting.
// Gives every section, profile sub-tab, match view, replay round, and modal a bookmarkable URL
// and proper browser Back / Forward history without ever breaking on page refresh.

export const VALID_TABS = [
  'home',
  'matchlog',
  'profiles',
  'compare',
  'overview',
  'heatmap',
  'replay',
  'weapons',
  'pacing',
  'intel',
  'info',
];

export const VALID_PROFILE_SUBTABS = ['overview', 'ranked', 'squad', 'dna'];
export const VALID_COMPARE_SUBTABS = ['h2h', 'bans'];

const ANALYSIS_TABS = new Set(['overview', 'heatmap', 'replay', 'weapons', 'pacing', 'intel']);

const TAB_ALIASES = {
  '': 'home',
  dashboard: 'home',
  hub: 'home',
  matches: 'matchlog',
  'match-log': 'matchlog',
  profile: 'profiles',
  h2h: 'compare',
  'head-to-head': 'compare',
  heatmaps: 'heatmap',
  '2d-replay': 'replay',
  '2d': 'replay',
  about: 'info',
  credits: 'info',
};

const SUBTAB_ALIASES = {
  splits: 'overview',
  rp: 'ranked',
  log: 'ranked',
  radar: 'squad',
  cheaters: 'squad',
  chemistry: 'squad',
  synergy: 'squad',
  combat: 'dna',
};

const COMPARE_SUBTAB_ALIASES = {
  veto: 'bans',
  'map-bans': 'bans',
  maps: 'bans',
  players: 'h2h',
  seasons: 'h2h',
};

const TAB_TITLES = {
  home: 'Home',
  matchlog: 'Match Log',
  profiles: 'Profiles',
  compare: 'Compare & Map Bans',
  overview: 'Overview',
  heatmap: 'Heatmaps',
  replay: '2D Replay',
  weapons: 'Weapons',
  pacing: 'Pacing & Swings',
  intel: 'Intel',
  info: 'Info',
};

const SUBTAB_TITLES = {
  overview: 'Overview & Splits',
  ranked: 'Ranked & RP Log',
  squad: 'Squad & Radar',
  dna: 'Combat DNA',
};

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Parse a location.hash string (e.g. "#/profiles/Flary.RJCT/ranked?season=Y11S4&sb=uuid")
 * into a structured route object.
 */
export function parseHashRoute(rawHash) {
  const cleaned = String(rawHash || '').replace(/^#/, '');
  const qIdx = cleaned.indexOf('?');
  const pathPart = (qIdx >= 0 ? cleaned.slice(0, qIdx) : cleaned).replace(/^\/+|\/+$/g, '');
  const queryPart = qIdx >= 0 ? cleaned.slice(qIdx + 1) : '';
  const segments = pathPart ? pathPart.split('/').filter(Boolean).map(safeDecode) : [];
  const params = new URLSearchParams(queryPart);

  const rawTab = (segments[0] || '').toLowerCase();
  let tab = VALID_TABS.includes(rawTab) ? rawTab : (TAB_ALIASES[rawTab] || 'home');
  let profile = null;
  let profileSubTab = null;
  let compareSubTab = null;

  // Shorthand aliases straight to profile or compare sub-tabs
  if (rawTab === 'radar' || rawTab === 'squad') {
    tab = 'profiles';
    profileSubTab = 'squad';
  } else if (rawTab === 'rp' || rawTab === 'ranked') {
    tab = 'profiles';
    profileSubTab = 'ranked';
  } else if (rawTab === 'bans' || rawTab === 'veto' || rawTab === 'map-bans') {
    tab = 'compare';
    compareSubTab = 'bans';
  } else if (tab === 'compare') {
    const seg1Lower = (segments[1] || '').toLowerCase();
    compareSubTab = VALID_COMPARE_SUBTABS.includes(seg1Lower)
      ? seg1Lower
      : (COMPARE_SUBTAB_ALIASES[seg1Lower] || 'h2h');
  } else if (tab === 'profiles') {
    if (segments[1]) {
      const seg1Lower = segments[1].toLowerCase();
      if (VALID_PROFILE_SUBTABS.includes(seg1Lower) || SUBTAB_ALIASES[seg1Lower]) {
        profileSubTab = VALID_PROFILE_SUBTABS.includes(seg1Lower) ? seg1Lower : SUBTAB_ALIASES[seg1Lower];
      } else {
        profile = segments[1];
        if (segments[2]) {
          const seg2Lower = segments[2].toLowerCase();
          profileSubTab = VALID_PROFILE_SUBTABS.includes(seg2Lower)
            ? seg2Lower
            : (SUBTAB_ALIASES[seg2Lower] || 'overview');
        } else {
          profileSubTab = 'overview';
        }
      }
    } else {
      profileSubTab = 'overview';
    }
  }

  const season = params.get('season') || 'all';
  const match = params.get('match') || 'all';
  const sideRaw = (params.get('side') || 'all').toLowerCase();
  const side = sideRaw === 'attack' || sideRaw === 'defense' ? sideRaw : 'all';
  const player = params.get('player') || 'all';
  const round = params.get('round') || null;
  const tRaw = params.get('t');
  const replayTime = tRaw !== null && Number.isFinite(Number(tRaw)) ? Math.max(0, Number(tRaw)) : null;
  const scoreboardId = params.get('sb') || null;
  const modalRaw = (params.get('modal') || '').toLowerCase();
  const modal = modalRaw === 'cloud' || modalRaw === 'import' ? modalRaw : null;

  return {
    tab,
    profile,
    profileSubTab,
    compareSubTab,
    season,
    match,
    side,
    player,
    round,
    replayTime,
    scoreboardId,
    modal,
    isEmptyHash: !pathPart && !queryPart,
  };
}

/**
 * Build canonical hash sublink string ("#/...") from app state + active overlay.
 */
export function buildHashFromState(state, overlay = null) {
  const tab = VALID_TABS.includes(state?.activeTab) ? state.activeTab : 'home';
  let path = `/${tab}`;

  if (tab === 'profiles') {
    const prof = String(state?.activeProfile || '').trim();
    const sub = VALID_PROFILE_SUBTABS.includes(state?.profileSubTab) ? state.profileSubTab : 'overview';
    if (prof) {
      path = sub === 'overview'
        ? `/profiles/${encodeURIComponent(prof)}`
        : `/profiles/${encodeURIComponent(prof)}/${sub}`;
    } else if (sub !== 'overview') {
      path = `/profiles/${sub}`;
    }
  } else if (tab === 'compare') {
    const cSub = state?.compare?.subTab === 'bans' ? 'bans' : 'h2h';
    path = cSub === 'bans' ? '/compare/bans' : '/compare';
  }

  const params = new URLSearchParams();
  if (state?.seasonFilter && state.seasonFilter !== 'all') {
    params.set('season', state.seasonFilter);
  }
  if (ANALYSIS_TABS.has(tab)) {
    if (state?.matchFilter && state.matchFilter !== 'all') {
      params.set('match', state.matchFilter);
    }
    if (state?.sideFilter && state.sideFilter !== 'all') {
      params.set('side', state.sideFilter);
    }
    if (state?.playerFilter && state.playerFilter !== 'all') {
      params.set('player', state.playerFilter);
    }
    if (tab === 'replay' && state?.replay?.roundId) {
      params.set('round', state.replay.roundId);
    }
  }

  if (overlay?.type === 'scoreboard' && overlay.matchId) {
    params.set('sb', overlay.matchId);
  } else if (overlay?.type === 'cloud') {
    params.set('modal', 'cloud');
  } else if (overlay?.type === 'import') {
    params.set('modal', 'import');
  }

  const qs = params.toString();
  return `#${path}${qs ? `?${qs}` : ''}`;
}

/**
 * Build a human-readable document title for the browser tab & Back/Forward history menu.
 */
export function buildPageTitle(state, overlay = null) {
  const base = 'Siege Rec Lab';
  if (overlay?.type === 'scoreboard') return `Scoreboard · ${base}`;
  if (overlay?.type === 'cloud') return `Cloud & Live Rank · ${base}`;
  if (overlay?.type === 'import') return `Import Replays · ${base}`;
  const tab = VALID_TABS.includes(state?.activeTab) ? state.activeTab : 'matchlog';
  if (tab === 'profiles') {
    const prof = String(state?.activeProfile || '').trim();
    const sub = SUBTAB_TITLES[state?.profileSubTab] || '';
    if (prof && sub && state?.profileSubTab !== 'overview') return `${prof} · ${sub} · ${base}`;
    if (prof) return `${prof} · ${base}`;
  }
  if (tab === 'compare') {
    return state?.compare?.subTab === 'bans' ? `Map Ban Assistant · ${base}` : `Head-to-Head Compare · ${base}`;
  }
  const label = TAB_TITLES[tab] || 'Match Log';
  return `${label} · ${base}`;
}

/**
 * Build an href sublink for a specific profile & sub-tab (for <a> links in Profiles view).
 */
export function profileSubtabHref(profileName, subTab = 'overview', seasonFilter = 'all') {
  return buildHashFromState({
    activeTab: 'profiles',
    activeProfile: profileName,
    profileSubTab: subTab,
    seasonFilter,
  });
}

/**
 * Build an href sublink for Compare sub-tabs ("h2h" | "bans").
 */
export function compareSubtabHref(subTab = 'h2h', seasonFilter = 'all') {
  return buildHashFromState({
    activeTab: 'compare',
    compare: { subTab },
    seasonFilter,
  });
}
