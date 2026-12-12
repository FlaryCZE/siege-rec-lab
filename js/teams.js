import { localStore, configured, sharedStore, replayKey } from './team-store.js?v=26';
import { beginDiscord, discordSession } from './team-discord.js?v=26';
import { teamConfig } from './team-config.js?v=25';
import { selectGames } from './team-stats.js?v=26';
import {
  esc, button, options, reportPanel, overview, library, reviewHeader, reviewScoreboards,
  details, members, welcomeHero, emptyLibraryHero, teamHero,
} from './team-views.js?v=26';
import { collectDroppedFiles, ingestFiles, mergeDatasets } from './parser.js?v=25';
import { RecExportWasmBridge } from './wasm-bridge.js?v=25';
import { computeAnalytics, bindRatingPopoverDelegation } from './analytics.js?v=25';
import { renderReplayView, stopReplayLoop } from './render-replay.js?v=25';
import { renderHeatmapView } from './render-heatmap.js?v=25';
import { createDemoDataset } from './sample-data.js?v=25';
import { loadAccentTheme, saveAccentTheme } from './storage.js?v=25';

const $ = (id) => document.getElementById(id);
const root = $('team-root');
const dialog = $('dialog');
const wasmBridge = new RecExportWasmBridge();
const primary = 'btn-primary';
const tabs = ['Overview', 'Replays', 'Map pool', 'Members'];

let shared, account, workspaces = [], current, info, tab = tabs[0], filters = {};
let reportDay, selected, mode, state, pending = [], busy = false, timer;

const store = () => (current.local ? localStore : shared);
const canWrite = () => Boolean(current && !current.demo && info?.role !== 'viewer');

function applyAccentTheme(theme) {
  const valid = ['amber', 'ice', 'emerald'].includes(theme) ? theme : 'amber';
  document.documentElement.dataset.accent = valid;
  document.querySelectorAll('[data-accent-pick]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.accentPick === valid);
  });
}

function setSidebarOpen(open) {
  const sb = $('sidebar');
  const bd = $('sidebar-backdrop');
  if (!sb || !bd) return;
  sb.classList.toggle('open', open);
  bd.classList.toggle('open', open);
}

function message(text, duration = 5000) {
  clearTimeout(timer);
  $('status').hidden = !text;
  $('status').textContent = text;
  if (duration) timer = setTimeout(() => { $('status').hidden = true; }, duration);
}

async function run(action) {
  if (busy) return;
  busy = true;
  root.inert = $('account').inert = dialog.inert = true;
  try {
    await action();
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      shared = account = null;
      current = selected = info = null;
      stopReplayLoop();
      root.replaceChildren();
      $('account').replaceChildren();
      dialog.close();
      await refresh();
    } else if ($('workspace')) {
      $('workspace').value = current?.id || '';
    }
    const output = dialog.querySelector('[role=alert]');
    if (dialog.open && output) output.textContent = error.message;
    else message(error.message, 9000);
  } finally {
    busy = false;
    root.inert = $('account').inert = dialog.inert = false;
    if (dialog.open) dialog.querySelector('input:not([type=checkbox],[type=hidden])')?.focus();
  }
}

async function refresh(preferred = '') {
  const local = (await localStore.list()).teams.map((t) => ({ ...t, local: true }));
  account = shared ? await shared.list() : null;
  workspaces = [...(account?.teams || []), ...local];
  const next = workspaces.find((t) => t.id === preferred) || workspaces[0];
  await switchTeam(next);
}

async function switchTeam(next) {
  let data;
  try {
    data = next ? await (next.local ? localStore : shared).load(next.id) : { games: [] };
  } catch (error) {
    current = null;
    info = { games: [] };
    reset();
    throw error;
  }
  current = next;
  info = data;
  reset();
}

function reset() {
  reportDay = null;
  selected = null;
  filters = {};
  tab = tabs[0];
  render();
}

async function reload() {
  if (!current || current.demo) return refresh();
  if (shared) account = await shared.list();
  info = await store().load(current.id, info.games);
  selected = null;
  render();
}

async function preview() {
  current = { name: 'Team Alpha', local: true, demo: true };
  info = { role: 'viewer', games: [] };
  for (const [i, match] of createDemoDataset().matches.entries()) {
    info.games.push({ match, id: await replayKey(match), team: 0, opponent: i ? 'Bravo' : 'Delta', kind: i ? 'Official' : 'Scrim' });
  }
  reset();
}

function renderWorkspaceToolbar() {
  const bar = $('team-toolbar');
  if (!bar) return;

  const hasFilters = Boolean(current && !selected && info?.games?.length && tab !== 'Members');
  const hasSwitcher = workspaces.length > 0;
  if (!hasSwitcher && !hasFilters) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }

  const values = (f) => [...new Set(info.games.map(f))].sort().map((v) => [v, v]);
  const filter = (name, label, list) =>
    `<select aria-label="${label}" data-filter="${name}">${options([['', label], ...list], filters[name])}</select>`;

  const filterActive = Boolean(filters.kind || filters.map || filters.opponent || filters.side);

  bar.style.display = 'flex';
  bar.innerHTML = `
    <span class="workspace-sep" aria-hidden="true"></span>
    ${hasSwitcher ? `<select id="workspace" aria-label="Switch team">${options([
      ...(!current || current.demo ? [['', current ? 'Sample team' : 'Choose team']] : []),
      ...workspaces.map((t) => [t.id, (t.local ? 'Local · ' : 'Shared · ') + t.name]),
    ], current?.id || '')}</select>` : ''}
    ${hasFilters ? `
      ${filter('kind', 'All matches', [['Scrim', 'Scrims'], ['Official', 'Officials']])}
      ${filter('map', 'All maps', values((g) => g.match.map))}
      ${filter('opponent', 'All opponents', values((g) => g.opponent))}
      ${tab === 'Overview' ? filter('side', 'Both sides', [['attack', 'Attack'], ['defense', 'Defense']]) : ''}
      ${filterActive ? button('clear', 'Reset', 'btn-sm btn-ghost') : ''}
    ` : ''}
  `;
}

function updateChrome() {
  // 1. Account slot in topbar right
  $('account').innerHTML = shared
    ? `<span class="account-pill mono" title="Signed in with Discord"><span class="account-dot"></span><span class="account-id-text">Discord · ${esc(account.discordId)}</span></span>${button('signout', 'Sign out', 'btn-sm btn-ghost')}`
    : configured
      ? (teamConfig.api === location.origin ? '<label class="remember-login"><input id="remember" type="checkbox" checked> Keep me signed in</label>' : '') + button('signin', 'Continue with Discord', 'btn-sm btn-primary')
      : '<span class="account-pill mono"><span class="account-dot local"></span>Local mode</span>';

  // 2. Workspace title & active layout width
  const titleEl = $('workspace-title');
  if (titleEl) {
    if (!current) titleEl.textContent = 'Team Workspaces';
    else if (selected) titleEl.textContent = `${selected.match.map.replace(/Y\d+$/i, '')} · ${mode}`;
    else titleEl.textContent = tab === 'Map pool' ? 'Map Pool & Sites' : tab;
  }

  root.dataset.activeTab = selected
    ? (mode === '2D replay' ? 'replay' : mode === 'Heatmap' ? 'heatmap' : 'overview')
    : 'overview';

  // 3. Sidebar navigation active states & counts
  const membersTab = $('nav-tab-members');
  if (membersTab) membersTab.hidden = Boolean(current?.demo);

  document.querySelectorAll('#nav-workspace-group [data-action="tab"]').forEach((btn) => {
    const isActive = Boolean(current && !selected && btn.dataset.id === tab);
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
    btn.disabled = !current;
  });

  const reviewGroup = $('nav-review-group');
  if (reviewGroup) {
    reviewGroup.hidden = !selected;
    reviewGroup.querySelectorAll('[data-action="view"]').forEach((btn) => {
      btn.classList.toggle('active', Boolean(selected && btn.dataset.id === mode));
    });
  }

  const replaysBadge = $('nav-replays-count');
  if (replaysBadge) {
    const n = info?.games?.length || 0;
    replaysBadge.hidden = !current || n === 0;
    replaysBadge.textContent = String(n);
  }

  const membersBadge = $('nav-members-count');
  if (membersBadge) {
    const mCount = (info?.members?.length || 0) + (info?.invites?.length || 0);
    membersBadge.hidden = !current || current.local || current.demo || mCount === 0;
    membersBadge.textContent = String(mCount);
  }

  // 4. Sidebar footer CTA & dataset status
  const ctaWrap = $('sidebar-team-cta');
  if (ctaWrap) {
    if (canWrite()) {
      ctaWrap.innerHTML = `
        <button type="button" class="btn btn-primary sidebar-cta" data-action="import">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
          <span>Import Replays</span>
        </button>
      `;
    } else if (!current) {
      ctaWrap.innerHTML = `
        <button type="button" class="btn btn-primary sidebar-cta" data-action="create">
          <span>+ Create Team</span>
        </button>
      `;
    } else {
      ctaWrap.innerHTML = '';
    }
  }

  const demoBtn = $('sidebar-demo-btn');
  if (demoBtn) {
    demoBtn.dataset.action = current?.demo ? 'refresh' : 'demo';
    const sp = demoBtn.querySelector('span');
    if (sp) sp.textContent = current?.demo ? 'Exit Demo' : 'Sample Team';
  }

  const dsPill = $('team-dataset-pill');
  if (dsPill) {
    if (!current) {
      dsPill.textContent = workspaces.length ? `${workspaces.length} team${workspaces.length === 1 ? '' : 's'}` : 'No team';
    } else {
      const m = info?.games?.length || 0;
      const r = (info?.games || []).reduce((acc, g) => acc + g.match.rounds.filter((x) => !x.isStatsCcFill).length, 0);
      const tag = current.demo ? 'Demo' : current.local ? 'Local' : 'Shared';
      dsPill.textContent = `${tag} · ${m}M · ${r}R`;
    }
  }

  const stBadge = $('team-storage-badge');
  if (stBadge) {
    if (info?.usage) {
      stBadge.classList.add('ready');
      stBadge.textContent = `D1 Trial · ${(info.usage.bytes * 0.75 / 1048576).toFixed(1)} / 192 MiB`;
    } else if (shared) {
      stBadge.classList.add('ready');
      stBadge.textContent = 'Shared Cloud Ready';
    } else if (current?.demo) {
      stBadge.classList.remove('ready');
      stBadge.textContent = 'Sample Demo (Read-only)';
    } else {
      stBadge.classList.toggle('ready', Boolean(current));
      stBadge.textContent = configured ? 'Local · Sign in for Shared' : 'Local IndexedDB';
    }
  }

  renderWorkspaceToolbar();
}

function render() {
  stopReplayLoop();
  updateChrome();

  const invitesHtml = (account?.invites || []).map((i) => `
    <div class="team-invite-banner">
      <span>Invited to <strong>${esc(i.name)}</strong> as <span class="tag tag-def mono">${esc(i.role.toUpperCase())}</span></span>
      ${button('join', 'Join Team', 'btn-sm btn-primary', i.id)}
    </div>
  `).join('');

  if (!current) {
    root.innerHTML = invitesHtml + welcomeHero();
    return;
  }

  if (selected) {
    review(root);
    return;
  }

  const filteredGames = selectGames(info.games, filters).sort((a, b) => b.match.timestamp - a.match.timestamp);
  const hero = teamHero(current, info, info.games, invitesHtml);

  if (tab === 'Members') {
    root.innerHTML = hero + members(current, info);
    return;
  }

  if (!info.games.length) {
    root.innerHTML = hero + emptyLibraryHero(canWrite());
    return;
  }

  if (!filteredGames.length) {
    root.innerHTML = hero + `
      <div class="panel">
        <div class="empty-state" style="padding:36px 20px">
          No replays match the active filters.
          <div style="margin-top:12px">${button('clear', 'Reset Filters', 'btn-sm btn-primary')}</div>
        </div>
      </div>
    `;
    return;
  }

  let bodyHtml = '';
  if (tab === 'Map pool') bodyHtml = overview(filteredGames, '', true);
  else if (tab === 'Replays') bodyHtml = library(filteredGames, canWrite(), false);
  else bodyHtml = reportPanel(filteredGames, reportDay, filters.side) + overview(filteredGames, filters.side) + library(filteredGames, canWrite(), true);

  root.innerHTML = hero + bodyHtml;
}

function review(content) {
  const { match, team } = selected;
  const getDisplayName = (p) => match.identities.get(p) || p;
  const rounds = match.rounds;
  content.innerHTML = reviewHeader(selected, mode, state.replay.roundId);
  if (mode === '2D replay') {
    renderReplayView($('review'), {
      rounds,
      matches: [match],
      state,
      getDisplayName,
      onRoundChange: (id) => document.querySelectorAll('[data-action="round"]').forEach((b) =>
        b.setAttribute('aria-pressed', String(b.dataset.id === id))),
    });
  } else if (mode === 'Heatmap') {
    state.resolvedPlayerFilter = new Set(rounds.flatMap((r) => r.players.filter((p) => p.team === team).map((p) => p.player)));
    const analytics = computeAnalytics(rounds, { playerFilter: state.resolvedPlayerFilter });
    renderHeatmapView($('review'), { analytics, rounds, state, getDisplayName });
  } else {
    $('review').innerHTML = reviewScoreboards(selected);
  }
}

function openReview(game, roundId = game.match.rounds[0].id) {
  selected = game;
  mode = '2D replay';
  state = {
    sideFilter: 'all',
    replay: { roundId, t: null, floor: 'all', playing: false, speed: 1, showTrails: true, showCones: true, showMap: true, mapOpacity: 0.78, zoom: 1, panX: 0, panY: 0 },
    heatmap: { map: null, layer: 'deaths', floor: 'all', radius: 34, intensity: 0.95, showMarkers: true, showSightlines: true, showPanels: true, showCameras: true, showBlueprint: true, blueprintOpacity: 0.65 },
  };
  try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch { window.scrollTo(0, 0); }
  render();
}

function modal(title, sub, action, html, submit) {
  dialog.innerHTML = `
    <form id="${action}">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">${title}</h2>
          ${sub ? `<div class="panel-sub">${sub}</div>` : ''}
        </div>
        ${button('close', 'Close', 'btn-sm btn-ghost')}
      </div>
      <div class="panel-body">${html}</div>
      <div class="team-dialog-foot">
        <div class="team-alert" role="alert"></div>
        <div class="team-dialog-actions">
          ${button('close', 'Cancel', 'btn-sm btn-ghost')}
          ${submit ? `<button class="btn btn-sm btn-primary">${submit}</button>` : ''}
        </div>
      </div>
    </form>
  `;
  if (!dialog.open) dialog.showModal();
}

function showImport(games, editing = false, warning = '') {
  pending = games;
  modal(
    editing ? 'Edit Replay' : 'Review Import',
    current.local ? `Save locally in ${esc(current.name)}` : `Share decoded replays & player identities with members of ${esc(current.name)}`,
    editing ? 'edit-game' : 'save-games',
    `${warning ? `<div class="team-alert">${esc(warning)}</div>` : ''}`
      + games.map((g, i) => details(g, i, editing)).join('')
      + (editing ? `<div style="margin-top:4px">${button('delete', 'Delete Replay', 'btn-sm team-danger')}</div>` : ''),
    editing ? 'Save Changes' : 'Save Selected',
  );
}

async function ingest(files) {
  dialog.close();
  let errors = 0;
  const dataset = await ingestFiles(files, {
    wasmBridge,
    includeRecNames: true,
    onLog: (line) => { if (/SKIPPED|^Error|^Warning/.test(line)) errors++; },
    onProgress: ({ current: cur, total }) => message(`Decoding ${cur} / ${total}`, 0),
  });
  message('');
  if (!dataset.matches.length) throw Error('No usable rounds found. Choose .rec files or a recexport folder.');
  const games = [];
  for (const match of dataset.matches) {
    const id = await replayKey(match);
    const existing = info.games.find((g) => g.id === id);
    if (existing) {
      const merged = mergeDatasets(structuredClone(existing.match), match);
      if (!merged.addedRounds) continue;
      if (merged.dataset.matches.length !== 1) throw Error('Cannot stitch these matches.');
      games.push({ ...existing, match: merged.dataset.matches[0] });
    } else {
      games.push({ id, match, kind: 'Scrim', opponent: '' });
    }
  }
  if (!games.length) throw Error('These rounds are already in this team.');
  showImport(games, false, errors ? `${errors} files had decoding issues. Check the round counts.` : '');
}

async function saveGames(data, editing) {
  const chosen = [];
  pending.forEach((g, i) => {
    if (!editing && !data.has('include' + i)) return;
    const opponent = data.get('opponent' + i).trim();
    if (!opponent || !data.has('side' + i)) throw Error('Enter the opponent and choose your lineup for each selected replay.');
    chosen.push({ ...g, opponent, kind: data.get('kind' + i), team: Number(data.get('side' + i)) });
  });
  if (!chosen.length) throw Error('Select at least one match.');
  let saved = 0;
  try {
    for (const game of chosen) {
      game.version = await store().write(current.id, game);
      info.games = [...info.games.filter((g) => g.id !== game.id), game];
      pending.find((g) => g.id === game.id).version = game.version;
      saved++;
    }
  } catch (error) {
    if (saved) {
      reset();
      error.message = `Saved ${saved} of ${chosen.length} replays. ${error.message}`;
    }
    throw error;
  }
  dialog.close();
  reset();
  message(`Saved ${chosen.length} replay(s) to ${current.name}`);
}

async function click(action, id, roundId) {
  const game = info?.games.find((g) => g.id === id);
  switch (action) {
    case 'signin': return beginDiscord(teamConfig, window, $('remember')?.checked);
    case 'signout':
      await shared.logout();
      stopReplayLoop();
      try { localStorage.setItem('siege-teams:signed-out', String(Date.now())); } catch {}
      shared = account = null;
      current = selected = info = null;
      root.replaceChildren();
      return refresh();
    case 'refresh': return reload();
    case 'demo':
      setSidebarOpen(false);
      return preview();
    case 'create':
      setSidebarOpen(false);
      return modal(
        'Create Team Workspace',
        'Scrims and officials stay completely separate from your Individual ranked log',
        'new-team',
        `<label>Team name<input name="name" maxlength="60" placeholder="e.g. Rejects Main" required></label>
         <label>Storage<select name="mode">${shared && account.canCreate ? '<option value="shared">Shared · invite teammates</option>' : ''}
         <option value="local">Local · this browser only</option></select></label>
         <p class="team-note">${shared && !account.canCreate
           ? 'Only the trial owner can create shared teams. Accept an invitation to join one.'
           : shared
             ? 'Local and shared team libraries are independent.'
             : configured
               ? 'Sign in with Discord first to create a shared team.'
               : 'Shared teams require backend configuration.'}</p>`,
        'Create Team',
      );
    case 'join':
      await shared.join(id);
      return refresh(id);
    case 'remove':
    case 'cancel-invite':
      if (confirm(action === 'remove' ? 'Remove this member from the team?' : 'Revoke this invitation?')) {
        await shared.revoke(current.id, action === 'remove' ? 'members' : 'invites', id);
        await reload();
      }
      return;
    case 'tab':
      if (!current) return;
      selected = null;
      tab = id;
      setSidebarOpen(false);
      try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch { window.scrollTo(0, 0); }
      return render();
    case 'clear':
      filters = {};
      return render();
    case 'focus-round':
      if (game?.match.rounds.some(r => r.id === roundId)) return openReview(game, roundId);
      return;
    case 'review':
      return openReview(game);
    case 'round':
      return openReview(selected, id);
    case 'view':
      if (!selected) return;
      mode = id;
      state.replay.playing = false;
      setSidebarOpen(false);
      return render();
    case 'back':
      selected = null;
      return render();
    case 'close':
      return dialog.close();
    case 'import':
      setSidebarOpen(false);
      return modal(
        `Import into ${esc(current.name)}`,
        'All decoding happens strictly inside your browser — confirm lineup & opponent before saving',
        'import-files',
        `<div class="dropzone" style="padding:26px 18px">
           <h3>Drop your MatchReplay folder or .rec files here</h3>
           <p>Choose your <code>MatchReplay/</code> folder, individual <code>.rec</code> files, or <code>recexport</code> exports. Ranked &amp; unknown matches start unchecked.</p>
           <div class="dropzone-actions">
             ${button('folder', 'Select MatchReplay Folder', 'btn-sm btn-primary')}
             ${button('recs', 'Select .rec Files', 'btn-sm')}
           </div>
         </div>`,
      );
    case 'folder':
    case 'recs':
      dialog.close();
      $(action).value = '';
      return $(action).click();
    case 'edit':
      return showImport([game], true);
    case 'delete':
      if (confirm(`Delete this replay from ${current.name} for everyone with access?`)) {
        await store().write(current.id, pending[0], true);
        info.games = info.games.filter((g) => g.id !== pending[0].id);
        dialog.close();
        reset();
      }
  }
}

async function submit(form, data) {
  switch (form) {
    case 'new-team': {
      const name = data.get('name').trim();
      if (!name) throw Error('Enter a team name.');
      const id = await (data.get('mode') === 'local' ? localStore : shared).create(name);
      dialog.close();
      return refresh(id);
    }
    case 'invite':
      await shared.invite(current.id, data.get('discordId').trim(), data.get('role'));
      await reload();
      return message('Invite created. Ask your teammate to sign in with Discord.');
    case 'edit-game': return saveGames(data, true);
    case 'save-games': return saveGames(data, false);
  }
}

// Sidebar mobile drawer & brand click (preserve in-memory Discord session!)
$('btn-mobile-nav')?.addEventListener('click', () => setSidebarOpen(true));
$('btn-close-sidebar')?.addEventListener('click', () => setSidebarOpen(false));
$('sidebar-backdrop')?.addEventListener('click', () => setSidebarOpen(false));
$('team-brand-home')?.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  if (current) {
    selected = null;
    tab = tabs[0];
    setSidebarOpen(false);
    render();
  }
});

// Accent theme switcher (shared localStorage preference with Individual)
applyAccentTheme(loadAccentTheme());
document.querySelectorAll('[data-accent-pick]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const pick = btn.dataset.accentPick;
    saveAccentTheme(pick);
    applyAccentTheme(pick);
  });
});

document.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-action]');
  if (btn) run(() => click(btn.dataset.action, btn.dataset.id, btn.dataset.round));
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const data = new FormData(e.target);
  run(() => submit(e.target.id, data));
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.hasAttribute('data-report-day')) { reportDay = el.value; render(); return; }
  if (el.dataset.filter) { filters[el.dataset.filter] = el.value; render(); }
  if (el.id === 'workspace') run(() => switchTeam(workspaces.find((t) => t.id === el.value)));
  if (el.id === 'folder' || el.id === 'recs') run(() => ingest(el.files));
  if (el.name?.startsWith('include')) dialog.querySelector('[data-fields="' + el.name.slice(7) + '"]').hidden = !el.checked;
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  if (!canWrite() || (dialog.open && !$('import-files'))) return;
  run(async () => ingest(await collectDroppedFiles(e.dataTransfer)));
});
dialog.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); });
dialog.addEventListener('close', () => { if (!dialog.open) { pending = []; dialog.replaceChildren(); } });

window.addEventListener('storage', e => {
  if (shared && e.key === 'siege-teams:signed-out') location.reload();
});
window.addEventListener('pageshow', e => { if (shared && e.persisted) location.reload(); });
bindRatingPopoverDelegation();
run(async () => {
  try {
    const token = configured && await discordSession(teamConfig);
    if (token) shared = sharedStore(token);
    await refresh();
  } catch (error) {
    shared = account = null;
    await refresh();
    throw error;
  }
});
