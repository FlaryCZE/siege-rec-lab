// command-palette.js — Raycast/Linear-style Ctrl+K Quick-Jump Command Palette
// Searches pages, tracked & lobby players, matches (by map/season/score), and quick actions.

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function cleanMap(name) {
  return String(name || 'Unknown')
    .replace(/Y\d+$/i, '')
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

export function createCommandPalette({ getItems, onClose }) {
  const backdrop = document.getElementById('cmd-palette-modal');
  const input = document.getElementById('cmd-palette-input');
  const listEl = document.getElementById('cmd-palette-list');
  if (!backdrop || !input || !listEl) return { open: () => {}, close: () => {}, isOpen: () => false };

  let openState = false;
  let filtered = [];
  let activeIdx = 0;

  const renderList = () => {
    const rawQ = input.value.trim();
    const q = rawQ.toLowerCase();
    const all = getItems(rawQ) || [];
    filtered = q
      ? all.filter((it) => it.alwaysMatch || `${it.label} ${it.sub || ''} ${it.group || ''} ${it.keywords || ''}`.toLowerCase().includes(q))
      : all;
    filtered = filtered.slice(0, 18);
    if (activeIdx >= filtered.length) activeIdx = 0;

    if (!filtered.length) {
      listEl.innerHTML = `<div class="cmd-empty">No matches for "${esc(input.value)}"</div>`;
      return;
    }

    let lastGroup = '';
    listEl.innerHTML = filtered.map((it, i) => {
      const grpHead = it.group && it.group !== lastGroup
        ? `<div class="cmd-group-label">${esc(it.group)}</div>`
        : '';
      lastGroup = it.group || lastGroup;
      return `
        ${grpHead}
        <button type="button" class="cmd-item ${i === activeIdx ? 'active' : ''}" data-cmd-idx="${i}">
          <div class="cmd-item-left">
            <span class="cmd-item-title">${esc(it.label)}</span>
            ${it.sub ? `<span class="cmd-item-sub">${esc(it.sub)}</span>` : ''}
          </div>
          ${it.badge ? `<span class="cmd-item-badge mono">${esc(it.badge)}</span>` : ''}
        </button>
      `;
    }).join('');

    listEl.querySelectorAll('[data-cmd-idx]').forEach((btn) => {
      btn.addEventListener('mouseenter', () => {
        activeIdx = Number(btn.dataset.cmdIdx);
        listEl.querySelectorAll('.cmd-item').forEach((el, idx) => el.classList.toggle('active', idx === activeIdx));
      });
      btn.addEventListener('click', () => runActive(Number(btn.dataset.cmdIdx)));
    });
  };

  const close = () => {
    if (!openState) return;
    openState = false;
    backdrop.classList.remove('open');
    onClose?.();
  };

  const runActive = (idx = activeIdx) => {
    const item = filtered[idx];
    if (!item) return;
    close();
    item.run?.();
  };

  const open = () => {
    openState = true;
    input.value = '';
    activeIdx = 0;
    backdrop.classList.add('open');
    renderList();
    requestAnimationFrame(() => input.focus());
  };

  input.addEventListener('input', () => {
    activeIdx = 0;
    renderList();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length) {
        activeIdx = (activeIdx + 1) % filtered.length;
        renderList();
        listEl.querySelector('.cmd-item.active')?.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length) {
        activeIdx = (activeIdx - 1 + filtered.length) % filtered.length;
        renderList();
        listEl.querySelector('.cmd-item.active')?.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      runActive(activeIdx);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (openState) close();
      else open();
      return;
    }
    if (e.key === '/' && !openState && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const tag = (e.target?.tagName || '').toUpperCase();
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && !e.target?.isContentEditable) {
        e.preventDefault();
        open();
      }
    }
  });

  return { open, close, isOpen: () => openState };
}

export function buildPaletteItems({ state, getAllKnownPlayers, actions, rawQuery = '' }) {
  const items = [];

  // Dynamic Pre-Match Scout shortcut when user types any username
  const cleanQ = String(rawQuery || '').trim();
  if (cleanQ.length >= 2 && actions.openScout) {
    items.push({
      group: 'Quick-Scout',
      label: `Scout "${cleanQ}" on stats.cc`,
      sub: 'Check live Solo/Flex rank, Ubisoft bans & past H2H history',
      badge: 'Scout',
      alwaysMatch: true,
      run: () => actions.openScout(cleanQ),
    });
  }

  // 1. Navigation Sections
  const pages = [
    { label: 'Home', sub: 'Player command hub, form & RP trend', badge: '#/home', keywords: 'dashboard hub start', run: () => actions.goTab('home') },
    { label: 'Match Log', sub: 'Browse replays & stats.cc matches', badge: '#/matchlog', keywords: 'matches history games', run: () => actions.goTab('matchlog') },
    { label: 'Player Profiles', sub: 'Live ranks, RP log, Squad & Combat DNA', badge: '#/profiles', keywords: 'stats rank rp cheater radar', run: () => actions.goTab('profiles') },
    { label: 'Compare Players & Seasons', sub: 'Head-to-head radar & side-by-side splits', badge: '#/compare', keywords: 'h2h versus radar', run: () => actions.goTab('compare') },
    { label: 'Map Ban Assistant', sub: 'Stack veto sheet & comfort picks', badge: '#/compare/bans', keywords: 'veto ban pick map pool', run: () => actions.goBans() },
    { label: '2D Tactical Replay', sub: 'Overhead floor blueprints & killfeed', badge: '#/replay', keywords: '2d watch vod round', run: () => actions.goTab('replay') },
    { label: 'Spatial Heatmaps', sub: 'Kills, deaths & first-death traps by floor', badge: '#/heatmap', keywords: 'death trap map', run: () => actions.goTab('heatmap') },
    { label: 'Match Overview', sub: 'Scoreboard, KOST & site breakdown', badge: '#/overview', keywords: 'scoreboard', run: () => actions.goTab('overview') },
    { label: 'Weapons & Combat', sub: 'Headshot rate, posture & weapon lethality', badge: '#/weapons', keywords: 'guns hs lean ads', run: () => actions.goTab('weapons') },
    { label: 'Pacing & Clutch Audit', sub: 'Plant timing, 5v3 throws & 1vX clutches', badge: '#/pacing', keywords: 'throw clutch swing plant', run: () => actions.goTab('pacing') },
    { label: 'Intel & Cameras', sub: 'Camera watch time & utility destruction', badge: '#/intel', keywords: 'cams drones', run: () => actions.goTab('intel') },
    { label: 'Info & Setup', sub: 'Credits, Windows Auto-Sync & links', badge: '#/info', keywords: 'about discord twitter x', run: () => actions.goTab('info') },
  ];
  for (const p of pages) items.push({ group: 'Navigate', ...p });

  // 2. Tracked Profiles
  const seenNames = new Set();
  for (const tp of state.trackedProfiles || []) {
    seenNames.add(tp.name.toLowerCase());
    items.push({
      group: 'Players',
      label: tp.name,
      sub: tp.aliases?.length ? `Tracked · aka ${tp.aliases.join(', ')}` : 'Tracked Profile',
      badge: 'Profile',
      keywords: (tp.aliases || []).join(' '),
      run: () => actions.openProfile(tp.name),
    });
  }
  for (const kp of getAllKnownPlayers(state.dataset).slice(0, 20)) {
    if (seenNames.has(kp.name.toLowerCase())) continue;
    seenNames.add(kp.name.toLowerCase());
    items.push({
      group: 'Players',
      label: kp.name,
      sub: `${kp.matches} match${kp.matches === 1 ? '' : 'es'} in log`,
      badge: 'Lobby',
      run: () => actions.openProfile(kp.name),
    });
  }

  // 3. Matches (quick jump to 2D Replay or Overview)
  for (const m of (state.dataset?.matches || []).slice(0, 20)) {
    const mapName = cleanMap(m.map);
    const score = m.finalScore ? `${m.finalScore.team0}–${m.finalScore.team1}` : `${m.rounds.length}R`;
    const firstPlayable = m.rounds.find((r) => !r.isStatsCcFill)?.id;
    items.push({
      group: 'Matches',
      label: `${mapName} (${score})`,
      sub: `${m.season || 'Ranked'} · ${m.dateLabel || ''} · ${m.rounds.length}R`,
      badge: firstPlayable ? '2D Replay' : 'Inspect',
      keywords: `${m.map} ${m.season} ${m.key} replay`,
      run: () => (firstPlayable ? actions.openReplay(firstPlayable) : actions.inspectMatch(m.key)),
    });
  }

  // 4. Quick Actions
  items.push(
    { group: 'Actions', label: 'Opponent Quick-Scout (stats.cc Lookup)', sub: 'Look up any player rank, ban status & past H2H', badge: 'Scout', keywords: 'lookup enemy opponent cheater stats.cc', run: () => actions.openScout?.('') },
    { group: 'Actions', label: 'Import Replays / MatchReplay Folder', sub: 'Decode .rec files locally via WASM', badge: 'Modal', keywords: 'upload add folder', run: actions.openImport },
    { group: 'Actions', label: 'Cloud & Rank Sync Settings', sub: 'Cloudflare Worker sync & backups', badge: 'Modal', keywords: 'cloud sync backup', run: actions.openCloud },
    { group: 'Actions', label: 'Toggle Player Name Privacy (Names / P1–P10)', sub: state.anonymize ? 'Currently anonymous P1–P10' : 'Currently showing real names', badge: 'Toggle', keywords: 'anonymize hide stream', run: actions.togglePrivacy },
    { group: 'Actions', label: 'Theme: Siege Amber', sub: 'Switch accent to Siege Amber', badge: 'Theme', keywords: 'color accent orange', run: () => actions.setAccent('amber') },
    { group: 'Actions', label: 'Theme: Tactical Ice', sub: 'Switch accent to Tactical Ice', badge: 'Theme', keywords: 'color accent blue cyan', run: () => actions.setAccent('ice') },
    { group: 'Actions', label: 'Theme: Emerald Ops', sub: 'Switch accent to Emerald Ops', badge: 'Theme', keywords: 'color accent green', run: () => actions.setAccent('emerald') },
  );

  return items;
}
