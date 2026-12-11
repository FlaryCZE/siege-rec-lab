import { localStore, configured, sharedStore, replayKey } from './team-store.js?v=25';
import { beginDiscord, finishDiscord } from './team-discord.js?v=25';
import { teamConfig } from './team-config.js?v=25';
import { selectGames } from './team-stats.js?v=25';
import { esc, button, options, overview, library, reviewHeader, details, members } from './team-views.js?v=25';
import { collectDroppedFiles, ingestFiles, mergeDatasets } from './parser.js?v=25';
import { RecExportWasmBridge } from './wasm-bridge.js?v=25';
import { computeAnalytics, bindRatingPopoverDelegation } from './analytics.js?v=25';
import { renderReplayView, stopReplayLoop } from './render-replay.js?v=25';
import { renderHeatmapView } from './render-heatmap.js?v=25';
import { createDemoDataset } from './sample-data.js?v=25';

const $ = id => document.getElementById(id);
const root = $('team-root'), dialog = $('dialog');
const wasmBridge = new RecExportWasmBridge();
const primary = 'btn-primary';
const tabs = ['Overview','Replays','Map pool','Members'];
let shared, account, workspaces = [], current, info, tab = tabs[0], filters = {};
let selected, mode, state, pending = [], busy = false, timer;
const store = () => current.local ? localStore : shared;
const canWrite = () => current && !current.demo && info.role !== 'viewer';

function message(text, duration = 5000) {
  clearTimeout(timer);
  $('status').hidden = !text;
  $('status').textContent = text;
  if (duration) timer = setTimeout(() => $('status').hidden = true, duration);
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
  const local = (await localStore.list()).teams.map(t => ({ ...t, local:true }));
  account = shared ? await shared.list() : null;
  workspaces = [...(account?.teams || []), ...local];
  const next = workspaces.find(t => t.id === preferred) || workspaces[0];
  await switchTeam(next);
}

async function switchTeam(next) {
  let data;
  try {
    data = next ? await (next.local ? localStore : shared).load(next.id) : { games:[] };
  } catch (error) {
    current = null;
    info = { games:[] };
    reset();
    throw error;
  }
  current = next;
  info = data;
  reset();
}

function reset() {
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
  current = { name:'Team Alpha', local:true, demo:true };
  info = { role:'viewer', games:[] };
  for (const [i,match] of createDemoDataset().matches.entries()) {
    info.games.push({ match, id:await replayKey(match), team:0, opponent:i ? 'Bravo' : 'Delta', kind:i ? 'Official' : 'Scrim' });
  }
  reset();
}

function filtersHTML() {
  const values = f => [...new Set(info.games.map(f))].sort().map(v => [v,v]);
  const filter = (name, label, list) => `<select aria-label="${label}" data-filter="${name}">${options([['',label],...list], filters[name])}</select>`;
  return `<div class="team-tools">${filter('kind','All matches',[['Scrim','Scrims'],['Official','Officials']])}
    ${filter('map','All maps',values(g => g.match.map))}${filter('opponent','All opponents',values(g => g.opponent))}
    ${tab === 'Overview' ? filter('side','Both sides',[['attack','Attack'],['defense','Defense']]) : ''}
    ${button('clear','Reset','btn-sm')}</div>`;
}

function render() {
  stopReplayLoop();
  $('account').innerHTML = shared
    ? 'Discord · ' + esc(account.discordId) + button('signout','Sign out')
    : configured ? button('signin','Continue with Discord','btn-primary') : 'Local mode · Shared teams not configured';
  const invites = (account?.invites || []).map(i =>
    `<div class="team-row team-box team-pad"><span>Invited to <strong>${esc(i.name)}</strong> as ${esc(i.role)}</span>${button('join','Join team',primary,i.id)}</div>`).join('');
  const header = `<div class="team-row"><div>
    <span class="team-label">${!current ? 'Competitive' : current.demo ? 'Sample replays · Read only' : current.local ? 'Local · This browser only' : 'Shared · ' + info.role}</span>
    <h1>${esc(current?.name || 'Team workspaces')}</h1></div>
    <div class="team-tools">
      ${workspaces.length ? `<select id="workspace" aria-label="Switch team">${options([
        ...(!current || current.demo ? [['',current ? 'Sample team' : 'Choose team']] : []),
        ...workspaces.map(t => [t.id, (t.local ? 'Local · ' : 'Shared · ') + t.name])],current?.id || '')}</select>` : ''}
      ${button('refresh',current?.demo ? 'Exit demo' : 'Refresh')}
      ${button('create','+ New team',current ? '' : primary)}
      ${canWrite() ? button('import','Import replays',primary) : ''}
    </div></div>${invites}`;
  if (!current) {
    root.innerHTML = header + `<section class="team-intro"><span class="team-label">Team review</span>
      <h1>Review your scrims and officials.</h1>
      <p>Pick your five from a replay, compare attack and defense by site, and jump straight into the rounds that cost you the map. Your individual history stays separate.</p>
      <div class="team-tools">${button('create','Create team',primary)}${button('demo','Explore sample team')}</div></section>`;
    return;
  }
  const usage = info.usage ? '<p class="team-note">Shared trial · ' + (info.usage.bytes * 0.75 / 1048576).toFixed(1) + ' of 192 MiB used across all teams · 6 MiB per compressed replay · Refresh to update</p>' : '';
  const nav = `<nav class="team-tabs">${tabs.filter(t => t !== 'Members' || !current.demo).map(t =>
    `<button type="button" data-action="tab" data-id="${t}" aria-pressed="${!selected && t === tab}">${t}</button>`).join('')}</nav>`;
  root.innerHTML = header + usage + nav + '<div id="content"></div>';
  const content = $('content');
  if (selected) return review(content);
  if (tab === 'Members') {
    content.innerHTML = members(current,info);
    return;
  }
  if (!info.games.length) {
    content.innerHTML = `<section class="team-intro"><span class="team-label">Replay library</span><h1>No matches yet</h1>
      ${canWrite() ? `<p>Drop a MatchReplay folder here, or choose replay files. Confirm your lineup and tag each map before saving.</p>
        <div class="team-tools">${button('folder','Choose folder',primary)}${button('recs','Choose files')}</div>` :
      '<p>An owner or editor can add replays for review.</p>'}</section>`;
    return;
  }
  const games = selectGames(info.games, filters).sort((a,b) => b.match.timestamp - a.match.timestamp);
  let html = filtersHTML();
  if (!games.length) html += '<p class="team-pad">No replays match these filters.</p>';
  else if (tab === 'Map pool') html += overview(games,'',true);
  else if (tab === 'Replays') html += library(games,canWrite(),false);
  else html += overview(games,filters.side) + library(games,canWrite(),true);
  content.innerHTML = html;
}

function review(content) {
  const { match, team } = selected;
  const getDisplayName = p => match.identities.get(p) || p;
  const rounds = match.rounds;
  content.innerHTML = reviewHeader(selected,mode,state.replay.roundId);
  if (mode === '2D replay') {
    renderReplayView($('review'), { rounds, matches:[match], state, getDisplayName,
      onRoundChange: id => document.querySelectorAll('[data-action="round"]').forEach(b =>
        b.setAttribute('aria-pressed',String(b.dataset.id === id))) });
  } else if (mode === 'Heatmap') {
    state.resolvedPlayerFilter = new Set(rounds.flatMap(r => r.players.filter(p => p.team === team).map(p => p.player)));
    const analytics = computeAnalytics(rounds,{ playerFilter:state.resolvedPlayerFilter });
    renderHeatmapView($('review'), { analytics, rounds, state, getDisplayName });
  } else {
    $('review').innerHTML = overview([selected]) + '<h2 class="team-pad">Opponent</h2>' + overview([{ ...selected, team:1-team }]);
  }
}

function openReview(game, roundId = game.match.rounds[0].id) {
  selected = game;
  mode = '2D replay';
  state = {
    sideFilter:'all',
    replay:{ roundId, t:null, floor:'all', playing:false, speed:1, showTrails:true, showCones:true, showMap:true, mapOpacity:0.78, zoom:1, panX:0, panY:0 },
    heatmap:{ map:null, layer:'deaths', floor:'all', radius:34, intensity:0.95, showMarkers:true, showSightlines:true, showPanels:true, showCameras:true, showBlueprint:true, blueprintOpacity:0.65 },
  };
  render();
}

function modal(title, action, html, submit) {
  dialog.innerHTML = `<form id="${action}"><h2>${title}</h2>${html}
    <div class="team-final team-stack"><div class="team-danger" role="alert"></div>
    <div class="team-row">${button('close','Cancel')}${submit ? `<button class="btn btn-primary">${submit}</button>` : ''}</div></div></form>`;
  if (!dialog.open) dialog.showModal();
}

function showImport(games, editing = false, warning = '') {
  pending = games;
  modal(editing ? 'Edit replay' : 'Review import', editing ? 'edit-game' : 'save-games',
    `<p class="team-note">${current.local ? 'Save locally in ' : 'Share decoded replays and player identities with all members of '}${esc(current.name)}.</p>
      <div class="team-danger">${esc(warning)}</div>` + games.map((g,i) => details(g,i,editing)).join('') +
    (editing ? button('delete','Delete replay','team-danger') : ''), editing ? 'Save changes' : 'Save selected');
}

async function ingest(files) {
  dialog.close();
  let errors = 0;
  const dataset = await ingestFiles(files, { wasmBridge, includeRecNames:true,
    onLog: line => { if (/SKIPPED|^Error|^Warning/.test(line)) errors++; },
    onProgress: ({current,total}) => message('Decoding ' + current + ' / ' + total,0),
  });
  message('');
  if (!dataset.matches.length) throw Error('No usable rounds found. Choose .rec files or a recexport folder.');
  const games = [];
  for (const match of dataset.matches) {
    const id = await replayKey(match);
    const existing = info.games.find(g => g.id === id);
    if (existing) {
      const merged = mergeDatasets(structuredClone(existing.match), match);
      if (!merged.addedRounds) continue;
      if (merged.dataset.matches.length !== 1) throw Error('Cannot stitch these matches.');
      games.push({ ...existing, match:merged.dataset.matches[0] });
    } else {
      games.push({ id, match, kind:'Scrim', opponent:'' });
    }
  }
  if (!games.length) throw Error('These rounds are already in this team.');
  showImport(games,false,errors ? errors + ' files had decoding issues. Check the round counts.' : '');
}

async function saveGames(data, editing) {
  const chosen = [];
  pending.forEach((g,i) => {
    if (!editing && !data.has('include'+i)) return;
    const opponent = data.get('opponent'+i).trim();
    if (!opponent || !data.has('side'+i)) throw Error('Enter the opponent and choose your lineup for each selected replay.');
    chosen.push({ ...g, opponent, kind:data.get('kind'+i), team:Number(data.get('side'+i)) });
  });
  if (!chosen.length) throw Error('Select at least one match.');
  let saved = 0;
  try {
    for (const game of chosen) {
      game.version = await store().write(current.id, game);
      info.games = [...info.games.filter(g => g.id !== game.id),game];
      pending.find(g => g.id === game.id).version = game.version;
      saved++;
    }
  } catch (error) {
    if (saved) {
      reset();
      error.message = 'Saved ' + saved + ' of ' + chosen.length + ' replays. ' + error.message;
    }
    throw error;
  }
  dialog.close();
  reset();
  message('Saved ' + chosen.length + ' replay(s) to ' + current.name);
}

async function click(action,id) {
  const game = info?.games.find(g => g.id === id);
  switch (action) {
    case 'signin': return beginDiscord(teamConfig);
    case 'signout':
      shared = account = null;
      current = selected = info = null;
      root.replaceChildren();
      return refresh();
    case 'refresh': return reload();
    case 'demo': return preview();
    case 'create':
      return modal('Create team','new-team',`<label>Team name<input name="name" maxlength="60" required></label>
        <label>Storage<select name="mode">${shared && account.canCreate ? '<option value="shared">Shared · invite teammates</option>' : ''}
        <option value="local">Local · this browser only</option></select></label>
        <p class="team-note">${shared && !account.canCreate ? 'Only the trial owner can create shared teams. Accept an invitation to join one.' : shared ? 'Local and shared team libraries are independent.' : configured ? 'Sign in first to create a shared team.' : 'Shared teams require backend configuration.'}</p>`,'Create team');
    case 'join': await shared.join(id); return refresh(id);
    case 'remove':
    case 'cancel-invite':
      if (confirm(action === 'remove' ? 'Remove this member from the team?' : 'Revoke this invitation?')) {
        await shared.revoke(current.id,action === 'remove' ? 'members' : 'invites',id);
        await reload();
      }
      return;
    case 'tab': selected = null; tab = id; return render();
    case 'clear': filters = {}; return render();
    case 'review': return openReview(game);
    case 'round': return openReview(selected,id);
    case 'view': mode = id; state.replay.playing = false; return render();
    case 'back': selected = null; return render();
    case 'close': return dialog.close();
    case 'import':
      return modal('Import into ' + esc(current.name),'import-files',`<p class="team-note">Drop a match folder or select .rec files or recexport folders. You can review each match before saving.</p>
        <div class="team-tools">${button('folder','Choose folder',primary)}${button('recs','Choose files')}</div>`);
    case 'folder':
    case 'recs':
      dialog.close();
      $(action).value = '';
      return $(action).click();
    case 'edit': return showImport([game],true);
    case 'delete':
      if (confirm('Delete this replay from ' + current.name + ' for everyone with access?')) {
        await store().write(current.id,pending[0],true);
        info.games = info.games.filter(g => g.id !== pending[0].id);
        dialog.close();
        reset();
      }
  }
}

async function submit(form,data) {
  switch (form) {
    case 'new-team': {
      const name = data.get('name').trim();
      if (!name) throw Error('Enter a team name.');
      const id = await (data.get('mode') === 'local' ? localStore : shared).create(name);
      dialog.close();
      return refresh(id);
    }
    case 'invite':
      await shared.invite(current.id,data.get('discordId').trim(),data.get('role'));
      await reload();
      return message('Invite created. Ask your teammate to sign in with Discord.');
    case 'edit-game': return saveGames(data,true);
    case 'save-games': return saveGames(data,false);
  }
}

document.addEventListener('click', e => {
  const btn = e.target.closest('button[data-action]');
  if (btn) run(() => click(btn.dataset.action,btn.dataset.id));
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const data = new FormData(e.target);
  run(() => submit(e.target.id,data));
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.filter) { filters[el.dataset.filter] = el.value; render(); }
  if (el.id === 'workspace') run(() => switchTeam(workspaces.find(t => t.id === el.value)));
  if (el.id === 'folder' || el.id === 'recs') run(() => ingest(el.files));
  if (el.name?.startsWith('include')) dialog.querySelector('[data-fields="' + el.name.slice(7) + '"]').hidden = !el.checked;
});
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => {
  e.preventDefault();
  if (!canWrite() || (dialog.open && !$('import-files'))) return;
  run(async () => ingest(await collectDroppedFiles(e.dataTransfer)));
});
dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
dialog.addEventListener('close', () => { if (!dialog.open) { pending = []; dialog.replaceChildren(); } });
bindRatingPopoverDelegation();
run(async () => {
  try {
    const token = configured && await finishDiscord(teamConfig);
    if (token) shared = sharedStore(token);
    await refresh();
  } catch (error) {
    shared = account = null;
    await refresh();
    throw error;
  }
});
