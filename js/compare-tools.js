// Compare page extras: fantasy / per-36 view, consistency (floor/ceiling), prop-line hit rates and a verdict.
// Pure maths is exported for testing; renderCompareTools() builds the DOM. All inputs tolerate nulls.
import { S, loadGamelogs, hasGamelogs } from './data.js';
import { h, COLORS, LOWER_IS_BETTER, statLabel } from './util.js';

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// ---- maths ----
export const mean = a => { const v = a.filter(x => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
export function quantile(a, q) {
  const v = a.filter(x => x != null).sort((x, y) => x - y);
  if (!v.length) return null;
  const p = (v.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p);
  return v[lo] + (v[hi] - v[lo]) * (p - lo);
}
export const median = a => quantile(a, 0.5);
export function stdev(a) {
  const v = a.filter(x => x != null); if (v.length < 2) return null;
  const m = mean(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
}

// ---- stat definitions (work on a season row OR a single game row) ----
export const FANTASY = {
  DK: { label: 'DraftKings', w: { PTS: 1, REB: 1.25, AST: 1.5, STL: 2, BLK: 2, TOV: -0.5 } },
  FD: { label: 'FanDuel', w: { PTS: 1, REB: 1.2, AST: 1.5, STL: 3, BLK: 3, TOV: -1 } },
};
export function fantasyPoints(r, fmt = 'DK') {
  if (!r) return null;
  const w = FANTASY[fmt].w; let t = 0, seen = 0;
  for (const k in w) { const v = num(r[k]); if (v != null) { t += v * w[k]; seen++; } }
  return seen >= 3 ? t : null; // need at least pts/reb/ast-ish coverage
}
export const PROP_STATS = [
  ['PTS', 'Points'], ['REB', 'Rebounds'], ['AST', 'Assists'], ['PRA', 'Pts+Reb+Ast'], ['PR', 'Pts+Reb'], ['PA', 'Pts+Ast'], ['RA', 'Reb+Ast'],
  ['STL', 'Steals'], ['BLK', 'Blocks'], ['TOV', 'Turnovers'], ['FG3M', '3-pointers made'], ['FPTS', 'Fantasy'],
];
export const propLabel = (k, fmt = 'DK') => (k === 'FPTS' ? `Fantasy (${fmt})` : (PROP_STATS.find(p => p[0] === k)?.[1] || k));
export const MIN_BEST_N = 5, SMALL_N = 10;
const COMBOS = { PRA: ['PTS', 'REB', 'AST'], PR: ['PTS', 'REB'], PA: ['PTS', 'AST'], RA: ['REB', 'AST'] };
export function statOf(r, k, fmt = 'DK') {
  if (!r) return null;
  if (k === 'FPTS') return fantasyPoints(r, fmt);
  if (COMBOS[k]) { const p = COMBOS[k].map(x => num(r[x])); return p.some(x => x == null) ? null : p.reduce((a, b) => a + b, 0); }
  return num(r[k]);
}
export const isHome = g => /vs\.?/i.test(g?.MATCHUP || '') && !/@/.test(g?.MATCHUP || '');
export const isAway = g => /@/.test(g?.MATCHUP || '');
export const roundHalf = x => (x == null ? null : Math.round(x * 2) / 2);

// Games that count: played (MIN null is kept; MIN === 0 is a DNP).
export const played = games => (games || []).filter(g => g && !(g.MIN != null && g.MIN === 0));

// Per-36 value of a season-average stat; null when minutes missing.
export const per36 = (r, k) => { const v = statOf(r, k), m = num(r?.MIN); return v == null || !m ? null : v / m * 36; };

// Floor (p10) / median / ceiling (p90) / volatility of one stat across games.
export function profile(games, k, fmt = 'DK') {
  const vals = played(games).map(g => statOf(g, k, fmt)).filter(x => x != null);
  if (!vals.length) return null;
  const m = mean(vals), sd = stdev(vals);
  return { n: vals.length, mean: m, median: median(vals), floor: quantile(vals, 0.1), ceiling: quantile(vals, 0.9), sd, cv: sd != null && m ? sd / Math.abs(m) : null, last5: mean(vals.slice(-5)) };
}

// Over/under hit rate against a line over the last n games (n = null → all), optionally home/away only.
export function hitRate(games, k, line, n = null, venue = null, fmt = 'DK') {
  if (line == null || Number.isNaN(line)) return null;
  let g = played(games).filter(x => statOf(x, k, fmt) != null);
  if (venue === 'home') g = g.filter(isHome); else if (venue === 'away') g = g.filter(isAway);
  if (n) g = g.slice(-n);
  if (!g.length) return null;
  const over = g.filter(x => statOf(x, k, fmt) > line).length, push = g.filter(x => statOf(x, k, fmt) === line).length;
  return { n: g.length, over, under: g.length - over - push, push, rate: over / g.length };
}

// Per-category head-to-head over season rows. Returns [{k, winner (index|null), margin}] and win counts.
export function headToHead(sel, keys) {
  const cats = [], wins = sel.map(() => 0);
  for (const k of keys) {
    if (k === 'GP' || k === 'MIN') continue;
    const v = sel.map(r => num(r[k])), ok = v.filter(x => x != null); if (ok.length < 2) continue;
    const low = LOWER_IS_BETTER.has(k), b = low ? Math.min(...ok) : Math.max(...ok);
    const w = v.filter(x => x === b).length === 1 ? v.indexOf(b) : null;
    const rest = ok.filter(x => x !== b || w == null);
    const second = w == null ? null : (low ? Math.min(...rest) : Math.max(...rest));
    if (w != null) wins[w]++;
    cats.push({ k, winner: w, margin: w == null || !second ? null : Math.abs(b - second) / Math.abs(second) });
  }
  return { cats, wins };
}

// Short plain-English verdict from category wins, fantasy and consistency.
export function verdict(sel, h2h, fantasy, cons) {
  if (sel.length < 2) return null;
  const nm = i => sel[i].p?.name || 'Player ' + (i + 1);
  const topIdx = a => { let b = null; a.forEach((v, i) => { if (v != null && (b == null || v > a[b])) b = i; }); return b; };
  const out = [];
  const lead = topIdx(h2h.wins), total = h2h.cats.length;
  if (lead != null && total) {
    const sorted = [...h2h.wins].sort((a, b) => b - a);
    out.push(sorted[0] === sorted[1] ? `Overall it is a dead heat on category wins (${sorted[0]} each across ${total} categories).`
      : `${nm(lead)} takes the most categories (${h2h.wins[lead]} of ${total}).`);
  }
  const fl = topIdx(fantasy);
  if (fl != null) {
    const o = fantasy.filter((v, i) => i !== fl && v != null).sort((a, b) => b - a)[0];
    out.push(`For fantasy, ${nm(fl)} projects best at ${fantasy[fl].toFixed(1)} per game${o != null ? ` (+${(fantasy[fl] - o).toFixed(1)} on the next best)` : ''}.`);
  }
  const cv = cons.map(c => c?.cv ?? null);
  let safe = null; cv.forEach((v, i) => { if (v != null && (safe == null || v < cv[safe])) safe = i; });
  let wild = null; cv.forEach((v, i) => { if (v != null && (wild == null || v > cv[wild])) wild = i; });
  if (safe != null && wild != null && safe !== wild) out.push(`${nm(safe)} is the steadier fantasy option (lowest game-to-game swing); ${nm(wild)} has the higher variance and boom-or-bust upside.`);
  return out.length ? out : null;
}

// ---- DOM ----
const f1 = v => (v == null ? '–' : v.toFixed(1));
const pctTxt = v => (v == null ? '–' : Math.round(v * 100) + '%');

export async function renderCompareTools(root, sel, season, opts = {}) {
  const wrap = h('div', { class: 'cmp-tools' });
  root.append(wrap);
  const state = { mode: 'game', fmt: 'DK', stat: 'PTS', lines: {} };
  let logs = null;
  if (hasGamelogs()) { try { logs = await loadGamelogs(season); } catch { logs = null; } }
  const gamesOf = r => (logs && logs.get(r.PLAYER_ID)) || [];
  const name = r => r.p?.name || String(r.PLAYER_ID);
  const draw = () => {
    wrap.replaceChildren();
    const cols = `grid-template-columns: 150px repeat(${sel.length}, minmax(0, 1fr))`;
    const seg = (opts2, cur, fn) => h('div', { class: 'segmented' }, opts2.map(([v, l]) => h('button', { class: cur === v ? 'active' : '', onclick: () => { fn(v); draw(); } }, l)));
    const head = () => h('div', { class: 'cmp-row cmp-hrow', style: cols }, h('div', { class: 'cmp-label' }, ''),
      sel.map((r, i) => h('div', { class: 'cmp-cell', style: `--c:${COLORS[i]}` }, h('b', { class: 'cmp-ph', style: `color:${COLORS[i]}` }, name(r)))));
    const row = (label, cells, title) => h('div', { class: 'cmp-row', style: cols }, h('div', { class: 'cmp-label', title }, label), cells.map((c, i) =>
      h('div', { class: 'cmp-cell' + (c.best ? ' best' : '') }, h('b', {}, c.t), c.sub ? h('span', { class: 'muted small' }, c.sub) : null,
      c.small ? h('span', { class: 'small-sample', title: 'Fewer than 10 games: treat this rate with caution' }, 'small sample') : null)));
    const bestOf = (vals, low = false) => { const ok = vals.filter(v => v != null); if (ok.length < 2) return vals.map(() => false); const b = low ? Math.min(...ok) : Math.max(...ok); return vals.map(v => v === b); };
    const cells = (vals, fmt = f1, low = false, subs = []) => { const bs = bestOf(vals, low); return vals.map((v, i) => ({ t: fmt(v), best: bs[i], sub: subs[i] })); };

    // 1) fantasy + per-36
    const fan = sel.map(r => fantasyPoints(r, state.fmt));
    const fan36 = sel.map(r => { const m = num(r.MIN); return fan[sel.indexOf(r)] != null && m ? fan[sel.indexOf(r)] / m * 36 : null; });
    const perMode = state.mode === 'p36';
    const statKeys = ['PTS', 'REB', 'AST', 'STL', 'BLK', 'TOV'].filter(k => sel.some(r => num(r[k]) != null));
    const fanRows = [
      row(`Fantasy pts (${FANTASY[state.fmt].label})`, cells(perMode ? fan36 : fan, f1, false, sel.map((r, i) => !perMode && fan[i] != null && num(r.MIN) ? f1(fan36[i]) + ' /36' : null)),
        'Season-average box score converted to fantasy points'),
      row('Fantasy pts per minute', cells(sel.map((r, i) => (fan[i] != null && num(r.MIN) ? fan[i] / r.MIN : null)), v => (v == null ? '–' : v.toFixed(2)))),
      statKeys.map(k => row(statLabel(k) + (perMode ? ' /36' : ''), cells(sel.map(r => (perMode ? per36(r, k) : num(r[k]))), f1, LOWER_IS_BETTER.has(k)))),
    ];
    wrap.append(h('div', { class: 'card cmp-tool' },
      h('div', { class: 'row spread' }, h('h3', {}, 'Fantasy & per-36'),
        h('div', { class: 'row' }, seg([['game', 'Per game'], ['p36', 'Per 36 min']], state.mode, v => { state.mode = v; }), seg(Object.entries(FANTASY).map(([k, d]) => [k, d.label]), state.fmt, v => { state.fmt = v; }))),
      h('p', { class: 'muted small' }, 'Per-36 scales each average to a full-starter workload, so bench and starter roles compare fairly. Fantasy scoring ignores bonuses (double-doubles).'),
      head(), fanRows));

    const addVerdict = cons => {
      const h2h = headToHead(sel, opts.keys || []);
      const v = verdict(sel, h2h, fan, cons);
      if (v) wrap.append(h('div', { class: 'card cmp-tool cmp-verdict' }, h('h3', {}, 'Verdict'), v.map(t => h('p', {}, t)),
        h('p', { class: 'muted small' }, 'Auto-generated from season averages and game logs; a revision aid, not betting advice.')));
    };
    if (!logs) { addVerdict([]); wrap.append(h('p', { class: 'muted small' }, 'Game logs are not available for this dataset, so consistency and prop-line tools are hidden.')); return; }

    // 2) consistency
    const cons = sel.map(r => profile(gamesOf(r), 'FPTS', state.fmt));
    const prof = sel.map(r => profile(gamesOf(r), state.stat, state.fmt));
    const optList = PROP_STATS.map(([k]) => [k, propLabel(k, state.fmt)]);
    wrap.append(h('div', { class: 'card cmp-tool' },
      h('div', { class: 'row spread' }, h('h3', {}, 'Consistency: floor, median, ceiling'),
        h('select', { onchange: e => { state.stat = e.target.value; draw(); } }, optList.map(([k, l]) => h('option', { value: k, selected: k === state.stat }, l)))),
      h('p', { class: 'muted small' }, 'Floor and ceiling are the 10th and 90th percentile game this season. Swing = standard deviation relative to the mean (lower = steadier).'),
      head(),
      row('Games', prof.map(p => ({ t: p ? p.n : '–' }))),
      row('Floor (p10)', cells(prof.map(p => p?.floor ?? null))),
      row('Median', cells(prof.map(p => p?.median ?? null))),
      row('Ceiling (p90)', cells(prof.map(p => p?.ceiling ?? null))),
      row('Last 5 avg', cells(prof.map(p => p?.last5 ?? null), f1, false, prof.map(p => (p && p.mean != null && p.last5 != null ? `${p.last5 - p.mean >= 0 ? '+' : ''}${(p.last5 - p.mean).toFixed(1)} vs season` : null)))),
      row('Swing (CV)', cells(prof.map(p => p?.cv ?? null), v => (v == null ? '–' : Math.round(v * 100) + '%'), true), 'Lower is steadier')));

    // 3) prop line tool
    const lineOf = (r, i) => {
      if (state.lines[state.stat + ':' + r.PLAYER_ID] !== undefined) return state.lines[state.stat + ':' + r.PLAYER_ID];
      return roundHalf(prof[i]?.median ?? prof[i]?.mean);
    };
    const WINS = [[5, 'Last 5'], [10, 'Last 10'], [null, 'Season']];
    const hr = (r, i, n, v) => hitRate(gamesOf(r), state.stat, lineOf(r, i), n, v, state.fmt);
    const rateCell = x => ({ t: x ? pctTxt(x.rate) : '–', sub: x ? `${x.over}-${x.under}${x.push ? '-' + x.push : ''} (${x.n}g)` : null, small: !!x && x.n < SMALL_N });
    const hrRows = WINS.map(([n, l]) => {
      const rs = sel.map((r, i) => hr(r, i, n, null)); const bs = bestOf(rs.map(x => (x && x.n >= MIN_BEST_N ? x.rate : null)));
      return row(`Over · ${l}`, rs.map((x, i) => ({ ...rateCell(x), best: bs[i] })));
    });
    const venueRows = [['home', 'Home'], ['away', 'Away']].map(([v, l]) => row(`Over · ${l}`, sel.map((r, i) => rateCell(hr(r, i, null, v)))));
    const lineRow = h('div', { class: 'cmp-row', style: cols }, h('div', { class: 'cmp-label' }, 'Line'),
      sel.map((r, i) => h('div', { class: 'cmp-cell' }, h('input', { class: 'cmp-line', type: 'number', step: '0.5', value: lineOf(r, i) ?? '', 'aria-label': `Line for ${name(r)}`,
        onchange: e => { const v = e.target.value === '' ? null : parseFloat(e.target.value); state.lines[state.stat + ':' + r.PLAYER_ID] = Number.isNaN(v) ? null : v; draw(); } }))));
    wrap.append(h('div', { class: 'card cmp-tool' },
      h('div', { class: 'row spread' }, h('h3', {}, 'Prop-line lab: ' + propLabel(state.stat, state.fmt)),
        h('select', { onchange: e => { state.stat = e.target.value; draw(); } }, optList.map(([k, l]) => h('option', { value: k, selected: k === state.stat }, l)))),
      h('p', { class: 'muted small' }, 'Enter a bookmaker line per player (defaults to the season median). Shows how often each player went over it. Historical hit rates are not predictions; small samples mislead.'),
      head(), lineRow, hrRows, venueRows));
    addVerdict(cons);

  };
  draw();
}
