// Scatter extras: derived stats (fantasy points, PRA), per-36 normalisation, regression/R², quadrant counts,
// extra filters and the residual (over/under-performer) list. Pure maths up top; small DOM helpers at the bottom.
import { h } from './util.js';

// Fantasy scoring (DraftKings-style without bonuses): PTS 1, REB 1.25, AST 1.5, STL 2, BLK 2, TOV -0.5.
export const FANTASY_W = { PTS: 1, REB: 1.25, AST: 1.5, STL: 2, BLK: 2, TOV: -0.5 };
export const DERIVED = {
  FPTS: 'Fantasy pts (DK-style)',
  PRA: 'Pts + Reb + Ast',
  STOCKS: 'Steals + Blocks',
};
// Counting stats that make sense to rescale to a per-36-minute basis.
export const COUNTING = new Set(['PTS', 'REB', 'AST', 'STL', 'BLK', 'TOV', 'FPTS', 'PRA', 'STOCKS']);

const fin = v => typeof v === 'number' && Number.isFinite(v);
export const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
export const median = a => { const s = [...a].sort((p, q) => p - q), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
export const sd = a => { const mu = mean(a); return Math.sqrt(mean(a.map(v => (v - mu) ** 2))); };

/** Fantasy points per game from a season row; null when a core stat is missing. */
export function fantasyPoints(r) {
  if (!r || !fin(r.PTS) || !fin(r.REB) || !fin(r.AST)) return null;
  let t = 0;
  for (const [k, w] of Object.entries(FANTASY_W)) t += w * (fin(r[k]) ? r[k] : 0); // STL/BLK/TOV default to 0 if absent
  return t;
}
/** Adds FPTS / PRA / STOCKS to each row (null when not computable). Returns the derived keys that have data. */
export function addDerived(rows) {
  for (const r of rows) {
    r.FPTS = fantasyPoints(r);
    r.PRA = fin(r.PTS) && fin(r.REB) && fin(r.AST) ? r.PTS + r.REB + r.AST : null;
    r.STOCKS = fin(r.STL) || fin(r.BLK) ? (r.STL || 0) + (r.BLK || 0) : null;
  }
  return Object.keys(DERIVED).filter(k => rows.some(r => fin(r[k])));
}
/** Rescale a per-game counting stat to per 36 minutes; other stats pass through. Null if minutes unknown. */
export function per36(k, v, min) {
  if (!COUNTING.has(k) || !fin(v)) return v;
  return fin(min) && min > 0 ? v * 36 / min : null;
}

/** Per-36 inflates tiny-minute players, so per-36 views drop anyone under this many minutes per game. */
export const PER36_MIN_FLOOR = 10;
/** Effective minutes-per-game floor: the user's minMIN, raised to PER36_MIN_FLOOR when per-36 is on. */
export const minutesFloor = (per36On, minMIN = 0) => (per36On ? Math.max(PER36_MIN_FLOOR, minMIN || 0) : (minMIN || 0));
/** True when the per-36 floor is stricter than what the user asked for (so a note should be shown). */
export const per36FloorApplied = (per36On, minMIN = 0) => !!per36On && (minMIN || 0) < PER36_MIN_FLOOR;

/** Ordinary least squares y = intercept + slope·x. Returns null with fewer than 3 points or zero x-variance. */
export function linreg(pts) {
  const p = pts.filter(d => fin(d.x) && fin(d.y)), n = p.length;
  if (n < 3) return null;
  const mx = mean(p.map(d => d.x)), my = mean(p.map(d => d.y));
  let sxx = 0, sxy = 0, syy = 0;
  for (const d of p) { sxx += (d.x - mx) ** 2; sxy += (d.x - mx) * (d.y - my); syy += (d.y - my) ** 2; }
  if (sxx === 0) return null;
  const slope = sxy / sxx, intercept = my - slope * mx;
  const r = syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy);
  return { slope, intercept, r, r2: r * r, n, predict: x => intercept + slope * x };
}

/** Residuals vs a fit, largest overperformers (above the line) first. z = residual / residual sd. */
export function residuals(pts, fit) {
  if (!fit) return [];
  const res = pts.map(d => ({ d, resid: d.y - fit.predict(d.x) }));
  const s = sd(res.map(o => o.resid)) || 1;
  for (const o of res) o.z = o.resid / s;
  return res.sort((a, b) => b.resid - a.resid);
}

/** Quadrant index: 0 top-left (low x, high y), 1 top-right, 2 bottom-left, 3 bottom-right. */
export const quadrantOf = (d, cx, cy) => (d.y >= cy ? 0 : 2) + (d.x >= cx ? 1 : 0);
/** Counts of points per quadrant, plus the points themselves. */
export function quadrants(pts, cx, cy) {
  const out = [0, 1, 2, 3].map(() => []);
  for (const d of pts) out[quadrantOf(d, cx, cy)].push(d);
  return out;
}

/** Extra filters: f = {pos:'G'|'F'|'C'|'', team:'' | abbr, ageMin, ageMax}. Players with unknown age pass age filters only when no age filter is set. */
export function passesFilters(r, f = {}) {
  if (f.pos && r.p?.pos_group !== f.pos) return false;
  if (f.team && String(r.team || '').toUpperCase() !== String(f.team).toUpperCase()) return false;
  if (f.ageMin > 0 || f.ageMax > 0) {
    if (!fin(r.AGE)) return false;
    if (f.ageMin > 0 && r.AGE < f.ageMin) return false;
    if (f.ageMax > 0 && r.AGE > f.ageMax) return false;
  }
  return true;
}

/** Share-link settings for the new options (merged into the scatter hash query). */
export function toolsQuery(st) {
  return { per36: st.per36 ? 1 : null, trend: st.trend ? null : 0, pos: st.pos || null, team: st.team || null,
    ageMin: st.ageMin || null, ageMax: st.ageMax || null };
}
export function readToolsQuery(query, st, teams = []) {
  if (query.has('per36')) st.per36 = query.get('per36') === '1';
  if (query.has('trend')) st.trend = query.get('trend') !== '0';
  if (query.has('pos')) st.pos = ['G', 'F', 'C'].includes(query.get('pos')) ? query.get('pos') : '';
  if (query.has('team')) { const t = (query.get('team') || '').toUpperCase(); st.team = teams.includes(t) ? t : ''; }
  if (query.has('ageMin')) st.ageMin = Math.max(0, Number(query.get('ageMin')) || 0);
  if (query.has('ageMax')) st.ageMax = Math.max(0, Number(query.get('ageMax')) || 0);
}

/** One-sentence reading of a fit, for the info line. */
export function describeFit(fit, xName, yName) {
  if (!fit) return 'Not enough points for a trend line.';
  const strength = fit.r2 >= 0.7 ? 'strong' : fit.r2 >= 0.4 ? 'moderate' : fit.r2 >= 0.15 ? 'weak' : 'very weak';
  const dir = fit.slope >= 0 ? 'positive' : 'negative';
  return `Trend: ${strength} ${dir} link (R² = ${fit.r2.toFixed(2)}, r = ${fit.r.toFixed(2)}, n = ${fit.n}) between ${xName} and ${yName}.`;
}

// ---------- DOM helpers ----------
/** Over/under-performer panel. opts: {fmt(k,v), xName, yName, x, y, onPick(d), cmp:Set of ids, onToggleCmp(id)} */
export function residualPanel(fit, list, opts) {
  if (!fit || !list.length) return h('p', { class: 'muted small' }, 'Residuals need at least 3 plotted players.');
  const n = Math.min(5, Math.floor(list.length / 2)) || 1;
  const row = o => h('li', {}, h('button', { type: 'button', class: 'st-link', onclick: () => opts.onPick(o.d) }, o.d.r.p.name),
    h('span', { class: 'muted' }, ` ${o.d.r.team || ''} · ${opts.fmt(opts.y, o.d.y)} vs ${opts.fmt(opts.y, fit.predict(o.d.x))} expected `),
    h('b', { class: o.resid >= 0 ? 'st-pos' : 'st-neg' }, `${o.resid >= 0 ? '+' : ''}${opts.fmt(opts.y, o.resid)}`));
  return h('div', { class: 'st-resid' },
    h('div', {}, h('h4', {}, `Beating the trend (${opts.yName} above expected for their ${opts.xName})`), h('ol', {}, list.slice(0, n).map(row))),
    h('div', {}, h('h4', {}, 'Lagging the trend'), h('ol', {}, list.slice(-n).reverse().map(row))));
}
/** Quadrant count chips. */
export function quadSummary(groups, names, onPick) {
  return h('div', { class: 'st-quads' }, groups.map((g, i) => h('div', { class: 'st-quad' },
    h('b', {}, names[i]), h('span', { class: 'muted' }, ` ${g.length} player${g.length === 1 ? '' : 's'}`),
    h('div', { class: 'st-quad-list' }, g.slice(0, 6).map(d => h('button', { type: 'button', class: 'st-link', onclick: () => onPick(d) }, d.r.p.name.split(' ').slice(-1)[0])),
      g.length > 6 ? h('span', { class: 'muted small' }, ` +${g.length - 6}`) : null))));
}
