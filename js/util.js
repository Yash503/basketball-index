// Small helpers shared by all views.
export const $ = (sel, root = document) => root.querySelector(sel);

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) { // nested arrays (e.g. rows.map(r => [dt, dd])) must flatten fully
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export const COLORS = ['#4cc9f0', '#f72585', '#ffd166', '#06d6a0', '#b5179e', '#ff9f1c'];

// Convert {cols, rows} into an array of objects.
export function tableToObjs(t) {
  if (!t) return [];
  if (Array.isArray(t)) return t;
  const { cols, rows } = t;
  if (!Array.isArray(cols) || !Array.isArray(rows)) return [];
  return rows.map(r => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
}

// Built-in stat labels; meta.stat_defs from the data overrides these.
export const DEFAULT_DEFS = {
  GP: ['GP', 'Games played'], MIN: ['MIN', 'Minutes per game'], PTS: ['PTS', 'Points'],
  REB: ['REB', 'Rebounds'], AST: ['AST', 'Assists'], STL: ['STL', 'Steals'], BLK: ['BLK', 'Blocks'],
  TOV: ['TOV', 'Turnovers (lower is better)'], FG_PCT: ['FG%', 'Field goal %'],
  FG3_PCT: ['3P%', 'Three-point %'], FT_PCT: ['FT%', 'Free throw %'],
  PLUS_MINUS: ['+/-', 'Plus/minus'], AGE: ['Age', 'Age'], W: ['W', 'Wins'], L: ['L', 'Losses'],
  W_PCT: ['W%', 'Win %'], OREB: ['OREB', 'Offensive rebounds'], DREB: ['DREB', 'Defensive rebounds'],
  TS_PCT: ['TS%', 'True shooting %: points per shooting possession'],
  EFG_PCT: ['eFG%', 'Effective field goal %'], USG_PCT: ['USG%', 'Usage rate'],
  AST_PCT: ['AST%', 'Assist %'], REB_PCT: ['REB%', 'Rebound %'], TM_TOV_PCT: ['TOV%', 'Turnover %'],
  OFF_RATING: ['ORtg', 'Offensive rating (pts per 100 poss.)'],
  DEF_RATING: ['DRtg', 'Defensive rating (lower is better)'],
  NET_RATING: ['NetRtg', 'Net rating'], PACE: ['PACE', 'Possessions per 48 min'],
  PIE: ['PIE', 'Player impact estimate'], PER: ['PER', 'Player efficiency rating'],
  WS: ['WS', 'Win shares'], BPM: ['BPM', 'Box plus/minus'], VORP: ['VORP', 'Value over replacement'],
};
export const LOWER_IS_BETTER = new Set(['TOV', 'DEF_RATING', 'L', 'TM_TOV_PCT']);
let metaDefs = {};
export const setMetaDefs = d => { metaDefs = d || {}; };

export const statLabel = k => metaDefs[k]?.label || DEFAULT_DEFS[k]?.[0] || k;
export const statDesc = k => metaDefs[k]?.desc || DEFAULT_DEFS[k]?.[1] || k;
// meta.stat_defs[k].fmt (num1 | int | pct) wins; otherwise fall back to name heuristics.
const fmtOf = k => {
  const f = metaDefs[k]?.fmt;
  if (f) return f;
  if (INTS.has(k)) return 'int';
  if (/_PCT$/.test(k) || k === 'PIE') return 'pct'; // PIE is a fraction (0.178 -> 17.8)
  return 'num1';
};
export const isPct = k => fmtOf(k) === 'pct';
const INTS = new Set(['GP', 'W', 'L', 'AGE', 'FGM', 'FGA', 'FG3M', 'FG3A', 'FTM', 'FTA']);

// Value used for charts/sorting display: percentages become 0-100.
export const scaleVal = (k, v) => (v == null || Number.isNaN(v) ? null : isPct(k) ? v * 100 : v);
export function fmtStat(k, v) {
  if (v == null || Number.isNaN(v)) return '–';
  const f = fmtOf(k);
  if (f === 'int') return String(Math.round(v));
  if (f === 'pct') return (v * 100).toFixed(1);
  return Number(v).toFixed(1);
}
export function fmtMoney(v) {
  if (v == null) return '–';
  return v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : '$' + Math.round(v).toLocaleString();
}
export function fmtHeight(inches) {
  return inches ? `${Math.floor(inches / 12)}'${Math.round(inches % 12)}"` : '–';
}
export const norm = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function mean(a) {
  const v = a.filter(x => x != null && !Number.isNaN(x));
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
}
export function rolling(vals, w) {
  return vals.map((_, i) => mean(vals.slice(Math.max(0, i - w + 1), i + 1)));
}
export function percentileRank(sorted, v) {
  if (v == null || !sorted.length) return null;
  let lo = 0;
  while (lo < sorted.length && sorted[lo] < v) lo++;
  let hi = lo;
  while (hi < sorted.length && sorted[hi] === v) hi++;
  return ((lo + hi) / 2 / sorted.length) * 100;
}

// Player headshot: <span class="pphoto"> with an initials avatar underneath and an <img> on top.
// Uses player.photo / headshot when it is an https URL, else the NBA CDN by id. If the image
// fails to load it is removed and the initials remain.
export const initialsOf = n => (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
export function playerPhoto(player, size = 48, id = player?.id) {
  const name = player?.name || 'Player';
  const custom = player?.photo || player?.headshot;
  let src = null;
  if (typeof custom === 'string' && /^https:\/\//i.test(custom)) src = custom;
  else if (id != null && Number.isFinite(+id)) src = `https://cdn.nba.com/headshots/nba/latest/260x190/${+id}.png`;
  const wrap = h('span', { class: 'pphoto', style: `--sz:${size}px`, role: 'img', 'aria-label': name }, initialsOf(name));
  if (src) {
    const img = h('img', { src, alt: name, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.addEventListener('load', () => wrap.classList.add('loaded'));
    img.addEventListener('error', () => img.remove());
    wrap.append(img);
  }
  return wrap;
}

// ---- hash routing helpers: "#/name/arg?key=value&..." ----
export function parseHash(hash) {
  const raw = String(hash || '').replace(/^#\/?/, '');
  const i = raw.indexOf('?');
  const path = i < 0 ? raw : raw.slice(0, i);
  const query = new URLSearchParams(i < 0 ? '' : raw.slice(i + 1));
  const [name = '', ...rest] = path.split('/');
  return { name: name || 'home', arg: rest.join('/'), query };
}
// Build "a=1&b=2" from an object, dropping null/undefined/'' values.
export function buildQuery(obj) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(obj || {})) if (v != null && v !== '' && v !== false) q.set(k, String(v));
  return q.toString();
}
// Rewrite the address bar in place (no hashchange, no history entry) so the current view is shareable.
export function replaceHash(path, obj) {
  const qs = buildQuery(obj);
  try { history.replaceState(null, '', `${location.pathname}${location.search}#/${path}${qs ? '?' + qs : ''}`); } catch { /* file:// etc. */ }
}
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
// Shared "Copy link" button; getText (optional) returns the text to copy, default = current URL.
export function copyButton(label = 'Copy link', getText = () => location.href, title = null) {
  return h('button', { class: 'btn', title, onclick: async e => { const b = e.currentTarget; b.textContent = (await copyText(getText())) ? 'Copied!' : 'Copy failed'; setTimeout(() => { b.textContent = label; }, 1500); } }, label);
}
// Append the season currently in the address bar (?season=) to an internal "#/..." href, so cross-page links keep it.
export function withSeason(href) {
  let s = null;
  try { s = new URLSearchParams((location.hash.split('?')[1]) || '').get('season'); } catch { /* no location */ }
  if (!s || !String(href).startsWith('#/') || /[?&]season=/.test(href)) return href;
  return href + (href.includes('?') ? '&' : '?') + 'season=' + encodeURIComponent(s);
}

// Sortable table. cols: [{key,label,get(row),show?(row)->node|string,text?:bool,title?}]
// opts: {sort,dir,limit,onRow?}. Returns a .table-wrap element; click a header to sort.
export function sortableTable(cols, rows, opts = {}) {
  const st = { sort: opts.sort ?? cols[0].key, dir: opts.dir ?? -1 };
  const wrap = h('div', { class: 'table-wrap' });
  const draw = () => {
    const col = cols.find(c => c.key === st.sort) || cols[0];
    const sorted = [...rows].sort((a, b) => {
      const x = col.get(a), y = col.get(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (col.text ? String(x).localeCompare(String(y)) : x - y) * st.dir;
    });
    wrap.replaceChildren(h('table', { class: 'stats' },
      h('thead', {}, h('tr', {}, cols.map(c => {
        const flip = () => { if (st.sort === c.key) st.dir = -st.dir; else { st.sort = c.key; st.dir = c.text ? 1 : -1; } draw(); };
        return h('th', { class: (c.text ? '' : 'num ') + (c.key === col.key ? 'sorted' : ''), title: c.title || c.label, tabindex: 0, scope: 'col',
          'aria-sort': c.key === col.key ? (st.dir < 0 ? 'descending' : 'ascending') : null,
          onclick: flip, onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } } },
          c.label);
      }))),
      h('tbody', {}, sorted.slice(0, opts.limit ?? Infinity).map(r => h('tr', {}, cols.map(c => h('td', { class: c.text ? (c.cls || '') : 'num' }, c.show ? c.show(r) : c.get(r) ?? '–')))))));
  };
  draw();
  return wrap;
}
// Friendly empty / error panel (uses the .empty / .error-state classes).
export const emptyState = (title, text, kind = 'empty') =>
  h('div', { class: kind }, h('h3', {}, title), text ? h('p', {}, text) : null, h('a', { class: 'btn', href: '#/' }, 'Back to home'));

// ---------- global UX helpers (theme, toast, skeletons, recently viewed) ----------
export const getTheme = () => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
export function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('bi-theme', t); } catch { /* storage unavailable */ }
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'light' ? '#f6f7fb' : '#0b0e14');
  window.dispatchEvent(new CustomEvent('themechange', { detail: t }));
}
export function toast(msg, ms = 2200) {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts', 'aria-live': 'polite' }); document.body.append(box); }
  const t = h('div', { class: 'toast' }, msg);
  box.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 250); }, ms);
}
export function skeletonBlocks(n = 3, height = 120) {
  return h('div', { class: 'stack' }, Array.from({ length: n }, () => h('div', { class: 'skeleton', style: `height:${height}px` })));
}
export function getRecent() {
  try { return JSON.parse(localStorage.getItem('bi-recent') || '[]'); } catch { return []; }
}
export function addRecent(item) { // {kind, label, sub, href}
  try { localStorage.setItem('bi-recent', JSON.stringify([item, ...getRecent().filter(x => x.href !== item.href)].slice(0, 8))); } catch { /* ignore */ }
}

// ---- favourites (★): persisted in localStorage under bi-favs; never throws ----
export function getFavs() {
  try { const v = JSON.parse(localStorage.getItem('bi-favs') || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function isFav(href) { return getFavs().some(x => x.href === href); }
export function toggleFav(item) { // {label, sub, href}; returns true if now starred
  const cur = getFavs();
  const on = !cur.some(x => x.href === item.href);
  try { localStorage.setItem('bi-favs', JSON.stringify(on ? [{ ...item, kind: /^#\/team\//.test(item.href) ? 'Team' : 'Player' }, ...cur].slice(0, 30) : cur.filter(x => x.href !== item.href))); } catch { /* storage unavailable */ }
  return on;
}
export function favTeamAbbrs() { return getFavs().map(x => /^#\/team\/(.+)$/.exec(x.href)?.[1]).filter(Boolean); }
// Games involving a starred team first (stable); unchanged when nothing is starred.
export function favFirst(games, abbrs) {
  if (!abbrs || !abbrs.length) return games;
  const set = new Set(abbrs), has = g => set.has(g.home?.abbr) || set.has(g.away?.abbr);
  return [...games.filter(has), ...games.filter(g => !has(g))];
}
export function favButton(item) {
  const b = h('button', { class: 'btn fav-btn', onclick: () => paint(toggleFav(item)) });
  const paint = on => { b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.textContent = on ? '★ Following' : '☆ Follow'; b.title = on ? 'Remove from favourites' : 'Add to favourites (shown first in search and on Live)'; };
  paint(isFav(item.href));
  return b;
}
