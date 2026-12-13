// Compare 2-4 players: side-by-side table plus radar / bar chart of league percentiles.
import { S, loadStats, salaryFor, hasSalaries, MIN_GP_DEFAULT } from './data.js';
import { h, statLabel, statDesc, fmtStat, fmtMoney, fmtHeight, percentileRank, LOWER_IS_BETTER, COLORS, playerPhoto, copyButton, withSeason, toast } from './util.js';
import { makeChart, destroyCharts } from './charts.js';
import { renderCompareTools } from './compare-tools.js';

const TABLE = ['GP', 'MIN', 'PTS', 'REB', 'AST', 'STL', 'BLK', 'TOV', 'FG_PCT', 'FG3_PCT', 'FT_PCT', 'TS_PCT', 'EFG_PCT', 'USG_PCT', 'AST_PCT', 'REB_PCT', 'OFF_RATING', 'DEF_RATING', 'NET_RATING', 'PIE', 'PER', 'WS', 'BPM', 'VORP'];
const RADAR = ['PTS', 'REB', 'AST', 'STL', 'BLK', 'TOV', 'FG3_PCT', 'TS_PCT', 'USG_PCT', 'NET_RATING'];
let chartType = 'radar';

// ---- "Add to compare" helpers: the working list lives in localStorage (bi-cmp), max 4 ----
export const CMP_KEY = 'bi-cmp', CMP_MAX = 4;
export function addToIds(ids, id, max = CMP_MAX) { id = Number(id); const l = (ids || []).map(Number).filter(Number.isFinite); return l.includes(id) || l.length >= max ? l : [...l, id]; }
export function getCmp() { try { const l = JSON.parse(localStorage.getItem(CMP_KEY) || '[]'); return Array.isArray(l) ? [...new Set(l.map(Number).filter(Number.isFinite))].slice(0, CMP_MAX) : []; } catch { return []; } }
export function setCmp(ids) { try { localStorage.setItem(CMP_KEY, JSON.stringify(ids.slice(0, CMP_MAX))); } catch { /* storage unavailable */ } }
export function compareHref(id, cur = getCmp()) { return withSeason('#/compare/' + addToIds(cur, id).join(',')); }
/** Add a player to the remembered compare list; returns {ids, added, full}. */
export function addToCompare(id, name = 'Player') {
  const cur = getCmp(), ids = addToIds(cur, id), added = ids.length > cur.length;
  setCmp(ids);
  const full = !added && !cur.includes(Number(id));
  toast(full ? 'Compare is full (4). Remove one first.' : added ? `${name} added to compare (${ids.length}/${CMP_MAX})` : `${name} is already in compare`);
  return { ids, added, full };
}

export async function renderCompare(root, ids) {
  const season = S.season;
  const rows = await loadStats(season);
  // keep ids that have either a bio or a stats row for this season
  ids = [...new Set(ids)].filter(i => S.playerById[i] || rows.some(r => r.PLAYER_ID === i)).slice(0, 4);
  const bioOf = id => S.playerById[id] || rows.find(r => r.PLAYER_ID === id).p;
  const sorted = {};
  const qualified = rows.filter(r => (r.GP ?? MIN_GP_DEFAULT) >= MIN_GP_DEFAULT);
  const pct = (k, v) => {
    if (!sorted[k]) sorted[k] = (qualified.length >= 30 ? qualified : rows).map(r => r[k]).filter(x => x != null).sort((a, b) => a - b);
    const r = percentileRank(sorted[k], v);
    return r == null ? null : LOWER_IS_BETTER.has(k) ? 100 - r : r;
  };
  setCmp(ids);
  const go = list => { setCmp(list); location.hash = withSeason('#/compare/' + list.join(',')); };

  const names = new Map(rows.map(r => [`${r.p.name} (${r.team})`, r.PLAYER_ID]));
  const input = h('input', { list: 'cmp-list', placeholder: ids.length >= 4 ? 'Max 4 players' : 'Add a player…', disabled: ids.length >= 4,
    onchange: e => { const q = e.target.value.trim().toLowerCase(); if (!q) return;
      const id = names.get(e.target.value) ?? (rows.find(r => r.p.name.toLowerCase() === q) || rows.find(r => r.p.name.toLowerCase().startsWith(q)) || rows.find(r => r.p.name.toLowerCase().includes(q)))?.PLAYER_ID;
      if (id != null) go([...ids, id]); else toast('No player matches “' + e.target.value + '”'); } });
  root.append(h('div', { class: 'page-head' }, h('div', {}, h('span', { class: 'eyebrow' }, season), h('h2', {}, 'Compare players'))),
    h('div', { class: 'controls toolbar card' }, input,
      h('datalist', { id: 'cmp-list' }, [...names.keys()].map(n => h('option', { value: n }))),
      ids.map(id => h('span', { class: 'chip' }, bioOf(id).name, h('button', { title: 'Remove', onclick: () => go(ids.filter(x => x !== id)) }, '×')))));
  if (ids.length < 2) { root.append(h('p', { class: 'muted' }, 'Pick at least two players (up to four) to compare.')); if (!ids.length) return; }

  const sel = ids.map(id => rows.find(r => r.PLAYER_ID === id) || { PLAYER_ID: id, p: bioOf(id), team: bioOf(id).team });
  const keys = TABLE.filter(k => sel.some(r => r[k] != null));

  const bio = [
    ['Team', r => r.team || '–'], ['Position', r => r.p.pos || '–'], ['Height', r => fmtHeight(r.p.height_in)],
    ['Draft', r => (r.p.draft ? `${r.p.draft.year} #${r.p.draft.pick ?? '?'}` : r.p.stub ? '–' : 'Undrafted')],
    ...(hasSalaries() ? [['Salary', r => fmtMoney(salaryFor(r.p, season))]] : []),
  ];
  const initials = n => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  const cols = `grid-template-columns: 140px repeat(${sel.length}, minmax(0, 1fr))`;
  const heads = h('div', { class: 'cmp-heads', style: `--n:${sel.length}` }, sel.map((r, i) =>
    h('div', { class: 'card cmp-head', style: `--c:${COLORS[i]}` },
      h('span', { class: 'pphoto-ring', style: `--c:${COLORS[i]}` }, playerPhoto(r.p, 64, r.PLAYER_ID)),
      h('a', { class: 'pcard-name', href: withSeason(`#/player/${r.PLAYER_ID}`) }, r.p.name),
      h('div', { class: 'pills' }, bio.map(([l, f]) => h('span', { class: 'pill', title: l }, f(r)))))));
  const statRows = keys.map(k => {
    const vals = sel.map(r => r[k]);
    const valid = vals.filter(v => v != null);
    const best = valid.length > 1 ? (LOWER_IS_BETTER.has(k) ? Math.min(...valid) : Math.max(...valid)) : null;
    const max = Math.max(...valid.map(Math.abs), 1e-9);
    return h('div', { class: 'cmp-row', style: cols },
      h('div', { class: 'cmp-label', title: statDesc(k) }, statLabel(k)),
      vals.map((v, i) => h('div', { class: 'cmp-cell' + (best != null && v === best ? ' best' : '') },
        h('b', {}, fmtStat(k, v)), v != null && pct(k, v) != null ? h('span', { class: 'pf-cmp-pct muted small', title: 'League percentile' }, `${Math.round(pct(k, v))}th pct`) : null,
        h('div', { class: 'bar', style: `--c:${COLORS[i]}` }, h('i', { style: `width:${v == null ? 0 : Math.max(2, Math.abs(v) / max * 100)}%; background:${COLORS[i]}` })))));
  });
  // category wins tally (ties count for nobody)
  const wins = sel.map(() => 0);
  for (const k of keys.filter(k => k !== 'GP' && k !== 'MIN')) {
    const v = sel.map(r => r[k]); const ok = v.filter(x => x != null); if (ok.length < 2) continue;
    const b = LOWER_IS_BETTER.has(k) ? Math.min(...ok) : Math.max(...ok);
    if (v.filter(x => x === b).length === 1) wins[v.indexOf(b)]++;
  }
  const tally = sel.length > 1 ? h('div', { class: 'card pf-tally' }, h('span', { class: 'eyebrow' }, 'Category wins'),
    sel.map((r, i) => h('span', { class: 'pf-tally-i', style: `--c:${COLORS[i]}` }, h('b', {}, wins[i]), ` ${r.p.name}`)),
    copyButton()) : null;
  root.append(heads, tally, h('div', { class: 'card cmp-table' }, statRows),
    h('p', { class: 'muted small' }, `Highlighted = best value in the row (lowest for turnovers and defensive rating). Percentiles are vs. players with ${MIN_GP_DEFAULT}+ GP.`));

  // fantasy / consistency / prop-line tools (game-log based; tolerates missing logs)
  const toolsRoot = h('div');
  root.append(toolsRoot);
  renderCompareTools(toolsRoot, sel, season, { keys }).catch(e => console.warn('compare tools failed:', e));

  // chart
  const axes = RADAR.filter(k => sel.some(r => r[k] != null));
  const canvas = h('canvas');
  const box = h('div', { class: 'chart-box' }, canvas);
  const toggle = h('div', { class: 'row spread' }, h('span', { class: 'muted' }, 'Chart (league percentile, 100 = best):'),
    h('div', { class: 'segmented' }, ['radar', 'bar'].map(t => h('button', { class: chartType === t ? 'active' : '', onclick: () => { chartType = t; destroyCharts(); root.replaceChildren(); renderCompare(root, ids); } }, t === 'radar' ? 'Radar' : 'Bars'))));
  root.append(h('div', { class: 'card chart-card' }, h('h3', {}, 'Percentile profile'), toggle, box));
  const datasets = sel.map((r, i) => ({
    label: r.p.name, data: axes.map(k => pct(k, r[k])),
    borderColor: COLORS[i], backgroundColor: chartType === 'radar' ? COLORS[i] + '33' : COLORS[i], pointBackgroundColor: COLORS[i],
  }));
  const labels = axes.map(statLabel);
  makeChart(canvas, chartType === 'radar'
    ? { type: 'radar', data: { labels, datasets }, options: { responsive: true, maintainAspectRatio: false, scales: { r: { min: 0, max: 100, ticks: { backdropColor: 'transparent' } } } } }
    : { type: 'bar', data: { labels, datasets }, options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100 } } } });
}
