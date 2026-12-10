// router.js — Clean hash-based sublink router (#/section/...) for GitHub Pages static hosting.
// Gives every section, profile sub-tab, match view, replay round, and modal a bookmarkable URL
// and proper browser Back / Forward history without ever breaking on page refresh.

export const VALID_TABS = [
  'matchlog',
  'profiles',
  'overview',
  'heatmap',
  'replay',
  'weapons',
  'pacing',
  'intel',
  'info',
];

export const VALID_PROFILE_SUBTABS = ['overview', 'ranked', 'squad', 'dna'];

const ANALYSIS_TABS = new Set(['overview', 'heatmap', 'replay', 'weapons', 'pacing', 'intel']);

const TAB_ALIASES = {
  '': 'matchlog',
  matches: 'matchlog',
  'match-log': 'matchlog',
  profile: 'profiles',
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
  combat: 'dna',
};

const TAB_TITLES = {
  matchlog: 'Match Log',
  profiles: 'Profiles',
  overview: 'Overview',
  heatmap: 'Heatmaps',
  replay: '2D Replay',
  weapons: 'Weapons',
  pacing: 'Pacing',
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
  let tab = VALID_TABS.includes(rawTab) ? rawTab : (TAB_ALIASES[rawTab] || 'matchlog');
  let profile = null;
  let profileSubTab = null;

  // Shorthand aliases straight to profile sub-tabs
  if (rawTab === 'radar' || rawTab === 'squad') {
    tab = 'profiles';
    profileSubTab = 'squad';
  } else if (rawTab === 'rp' || rawTab === 'ranked') {
    tab = 'profiles';
    profileSubTab = 'ranked';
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
  const scoreboardId = params.get('sb') || null;
  const modalRaw = (params.get('modal') || '').toLowerCase();
  const modal = modalRaw === 'cloud' || modalRaw === 'import' ? modalRaw : null;

  return {
    tab,
    profile,
    profileSubTab,
    season,
    match,
    side,
    player,
    round,
    scoreboardId,
    modal,
    isEmptyHash: !pathPart && !queryPart,
  };
}

/**
 * Build canonical hash sublink string ("#/...") from app state + active overlay.
 */
export function buildHashFromState(state, overlay = null) {
  const tab = VALID_TABS.includes(state?.activeTab) ? state.activeTab : 'matchlog';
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
