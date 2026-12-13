import { init, S, defaultSeason, loadStats } from './data.js';
import { $, h, parseHash, emptyState, norm, getTheme, setTheme, toast, skeletonBlocks, getRecent, addRecent, getFavs } from './util.js';
import { destroyCharts } from './charts.js';
import { renderPlayers } from './players.js';
import { renderPlayer } from './player.js';
import { renderCompare } from './compare.js';
import { renderGraph } from './graph.js';
import { renderScatter } from './scatter.js';
import { renderHome } from './home.js';
import { renderTeam, renderTeams } from './team.js';
import { renderLeague } from './lg-league.js';
import { renderGame } from './game.js';
import { renderLive, SOURCE_CREDITS } from './sources.js';

const view = $('#view');
const sel = $('#season');
const TITLES = { home: 'Home', players: 'Players', player: 'Player', compare: 'Compare', graph: 'Graphs', scatter: 'Scatter', live: 'Live', game: 'Game', league: 'League', team: 'Team', teams: 'Teams' };

let routeToken = 0;
let lastPath = null;
async function route() {
  destroyCharts();
  // Each navigation renders into its own container, so a slow earlier render can't append into a newer page.
  const mine = ++routeToken;
  const root = h('div', { class: 'page' });
  const ph = skeletonBlocks(2, 160);
  view.replaceChildren(root, ph);
  const { name, arg, query } = parseHash(location.hash);
  // ?season=YYYY-YY in the URL selects the season (shareable links).
  const qs = query.get('season');
  if (qs && S.meta.seasons.includes(qs) && qs !== S.season) { S.season = qs; sel.value = qs; }
  const path = name + '/' + arg;
  if (path !== lastPath) window.scrollTo?.(0, 0); // new page, not just a season change
  lastPath = path;
  document.body.classList.toggle('home', name === 'home');
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('active',
    a.dataset.route === name || (name === 'player' && a.dataset.route === 'players') || (name === 'team' && a.dataset.route === 'teams') || (name === 'game' && a.dataset.route === 'live')));
  document.title = `${TITLES[name] || 'Not found'} · NBA Index`;
  try {
    if (!TITLES[name]) root.append(emptyState('Page not found', `There is no page called "${name}".`, 'error-state'));
    else if (name === 'player') await renderPlayer(root, arg === '' ? NaN : Number(arg));
    else if (name === 'compare') await renderCompare(root, arg.split(',').filter(Boolean).map(Number));
    else if (name === 'graph') await renderGraph(root, arg, query);
    else if (name === 'scatter') await renderScatter(root, arg, query);
    else if (name === 'league') await renderLeague(root);
    else if (name === 'live') await renderLive(root);
    else if (name === 'game') await renderGame(root, arg, query);
    else if (name === 'players') await renderPlayers(root, query);
    else if (name === 'teams') await renderTeams(root);
    else if (name === 'team') { const t = await renderTeam(root, arg); if (t && mine === routeToken) document.title = `${t.name} · NBA Index`; }
    else await renderHome(root);
  } catch (e) {
    console.error(e);
    if (mine === routeToken) root.replaceChildren(emptyState('Something went wrong', e.message, 'error-state'));
  }
  ph.remove();
  if (mine === routeToken) trackRecent(name, arg);
}

function trackRecent(name, arg) {
  if (name === 'player') { const p = S.playerById[arg]; if (p) addRecent({ kind: 'Recent', label: p.name, sub: p.team || '', href: `#/player/${p.id}` }); }
  else if (name === 'team') { const t = S.teamByAbbr[arg] || S.teamByAbbr[String(arg).toUpperCase()]; if (t) addRecent({ kind: 'Recent', label: t.name, sub: t.abbr, href: `#/team/${t.abbr}` }); }
}

// ---------- theme ----------
const SUN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
function paintThemeBtn() { $('#theme-btn').innerHTML = getTheme() === 'light' ? MOON : SUN; }
function toggleTheme() { setTheme(getTheme() === 'light' ? 'dark' : 'light'); paintThemeBtn(); route(); /* re-render so charts pick up the new colours */ }

// ---------- command palette ----------
const PAGES = [['Home', '#/'], ['League hub', '#/league'], ['Live scores', '#/live'], ['Players', '#/players'], ['Teams', '#/teams'], ['Compare players', '#/compare'], ['Graphs', '#/graph'], ['Scatter explorer', '#/scatter'], ['Random player', '#/random', 'Command']];
let pal = null;
function paletteItems(q) {
  const nq = norm(q.trim());
  const all = [];
  if (!nq) {
    const favs = getFavs();
    for (const r of favs) all.push(r);
    for (const r of getRecent()) if (!favs.some(f => f.href === r.href)) all.push(r);
    for (const [label, href, kind] of PAGES) all.push({ label, href, kind: kind || 'Page' });
    return all.slice(0, 12);
  }
  const score = text => { const t = norm(text || ''); const i = t.indexOf(nq); return i < 0 ? 99 : (i === 0 ? 0 : t[i - 1] === ' ' ? 1 : 3) + t.length / 100; };
  for (const [label, href, kind] of PAGES) { const s = score(label); if (s < 99) all.push({ label, href, kind: kind || 'Page', s: s - 1 }); }
  for (const t of S.teams) { const s = Math.min(score(t.name), score(t.abbr), score(t.city)); if (s < 99) all.push({ label: t.name, sub: t.abbr, href: `#/team/${t.abbr}`, kind: 'Team', s }); }
  for (const p of S.players) { const s = score(p.name); if (s < 99) all.push({ label: p.name, sub: p.team || '', href: `#/player/${p.id}`, kind: 'Player', s }); }
  return all.sort((a, b) => a.s - b.s).slice(0, 12);
}
async function randomPlayer() {
  let rows = [];
  try { rows = (await loadStats(S.season)) || []; } catch (e) { rows = []; }
  const pool = rows.filter(r => Number(r.GP) >= 10 && r.PLAYER_ID != null);
  if (pool.length) {
    const r = pool[Math.floor(Math.random() * pool.length)];
    toast(`Random player: ${(r.p && r.p.name) || r.PLAYER_ID}`);
    location.hash = `#/player/${r.PLAYER_ID}`;
    return;
  }
  const ps = S.players || [];
  if (!ps.length) { toast('No players loaded'); return; }
  const p = ps[Math.floor(Math.random() * ps.length)];
  toast(`Random player: ${p.name}`);
  location.hash = `#/player/${p.id}`;
}
function closePalette() { if (!pal) return; pal.el.remove(); pal = null; document.body.classList.remove('modal-open'); }
function openPalette() {
  if (pal) return;
  const input = h('input', { type: 'search', placeholder: 'Search players, teams, pages…', 'aria-label': 'Search', autocomplete: 'off', spellcheck: 'false' });
  const list = h('ul', { class: 'pal-list', role: 'listbox' });
  const el = h('div', { class: 'pal-overlay', onmousedown: e => { if (e.target === el) closePalette(); } },
    h('div', { class: 'pal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Search' }, input, list,
      h('div', { class: 'pal-foot' }, h('span', {}, h('kbd', {}, '↑↓'), ' move'), h('span', {}, h('kbd', {}, '↵'), ' open'), h('span', {}, h('kbd', {}, 'esc'), ' close'))));
  pal = { el, items: [], i: 0 };
  const go = it => { closePalette(); if (it.href === '#/random') randomPlayer(); else location.hash = it.href; };
  const paint = () => {
    pal.items = paletteItems(input.value);
    pal.i = Math.min(pal.i, Math.max(0, pal.items.length - 1));
    list.replaceChildren(...(pal.items.length ? pal.items.map((it, n) => h('li', { role: 'option', class: n === pal.i ? 'sel' : '', 'aria-selected': n === pal.i ? 'true' : 'false',
      onmousemove: () => { pal.i = n; list.querySelectorAll('li').forEach((x, k) => x.classList.toggle('sel', k === n)); }, onclick: () => go(it) },
      h('span', { class: 'pal-kind' }, it.kind), h('span', { class: 'pal-label' }, it.label), it.sub ? h('span', { class: 'muted small' }, it.sub) : null))
      : [h('li', { class: 'pal-none' }, 'No matches')]));
    list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { pal.i = 0; paint(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); pal.i = Math.min(pal.i + 1, pal.items.length - 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); pal.i = Math.max(pal.i - 1, 0); paint(); }
    else if (e.key === 'Enter' && pal.items[pal.i]) { e.preventDefault(); go(pal.items[pal.i]); }
    else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
  });
  document.body.append(el); document.body.classList.add('modal-open');
  paint(); input.focus();
}

// ---------- keyboard shortcuts ----------
const GO = { h: '#/', e: '#/league', l: '#/live', p: '#/players', t: '#/teams', c: '#/compare', g: '#/graph', s: '#/scatter' };
let help = null;
function toggleHelp() {
  if (help) { help.remove(); help = null; return; }
  const rows = [['Ctrl/⌘+K or /', 'Search players & teams'], ['g h', 'Home'], ['g e', 'League hub'], ['g l', 'Live'], ['g r', 'Random player'], ['g p', 'Players'], ['g t', 'Teams'], ['g c', 'Compare'], ['g g', 'Graphs'], ['g s', 'Scatter'], ['t', 'Toggle theme'], ['?', 'This help'], ['Esc', 'Close dialogs']];
  help = h('div', { class: 'pal-overlay', onmousedown: e => { if (e.target === help) toggleHelp(); } },
    h('div', { class: 'pal help', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Keyboard shortcuts' }, h('h3', {}, 'Keyboard shortcuts'),
      h('dl', { class: 'keys' }, rows.flatMap(([k, d]) => [h('dt', {}, k.split(' ').map(x => h('kbd', {}, x))), h('dd', {}, d)]))));
  document.body.append(help);
}
let gPending = 0;
function initShortcuts() {
  $('#search-btn').addEventListener('click', openPalette);
  $('#help-btn').addEventListener('click', toggleHelp);
  $('#theme-btn').addEventListener('click', toggleTheme);
  if (!/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) $('#search-btn kbd').textContent = 'Ctrl K';
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); pal ? closePalette() : openPalette(); return; }
    if (e.key === 'Escape') { if (help) toggleHelp(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable || pal) return;
    if (e.key === '/') { e.preventDefault(); openPalette(); }
    else if (e.key === '?') toggleHelp();
    else if (gPending && Date.now() - gPending < 1200 && e.key === 'r') { gPending = 0; randomPlayer(); }
    else if (gPending && Date.now() - gPending < 1200 && GO[e.key]) { gPending = 0; location.hash = GO[e.key]; }
    else if (e.key === 'g') gPending = Date.now();
    else if (e.key === 't') { toggleTheme(); toast(`${getTheme()} theme`); }
  });
}

async function start() {
  paintThemeBtn();
  initShortcuts();
  try {
    await init();
  } catch (e) {
    view.replaceChildren(emptyState('Could not load data', e.message, 'error-state'));
    return;
  }
  if (S.sample) $('#banner').hidden = false;
  sel.replaceChildren(...[...S.meta.seasons].reverse().map(s => h('option', { value: s, selected: s === S.season }, s)));
  sel.addEventListener('change', () => {
    S.season = sel.value;
    // keep the address bar in sync so the link stays shareable
    const { query } = parseHash(location.hash);
    if (S.season === defaultSeason()) query.delete('season'); else query.set('season', S.season);
    const qstr = query.toString();
    const path = location.hash.replace(/^#\/?/, '').split('?')[0];
    history.replaceState(null, '', `${location.pathname}${location.search}#/${path}${qstr ? '?' + qstr : ''}`);
    route();
  });
  // meta.sources (written by the pipeline) plus the browser-side live sources, de-duplicated by URL.
  const src = [...(S.meta.sources || []), ...SOURCE_CREDITS].filter((s, i, a) => a.findIndex(x => x.url === s.url) === i);
  $('#sources').replaceChildren('Data sources: ', ...src.flatMap((s, i) => [i ? ', ' : '', h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.name)]),
    S.meta.generated_at ? ` · generated ${S.meta.generated_at}` : '');
  window.addEventListener('hashchange', route);
  route();
}
start();
