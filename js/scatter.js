// Season scatter: every player in the selected season plotted on user-chosen X/Y axes (SVG), with presets.
import { S, loadStats, salaryFor, hasSalaries, seasonQ } from './data.js';
import { addDerived, DERIVED, COUNTING, per36, linreg, residuals, quadrants, passesFilters, toolsQuery, readToolsQuery, describeFit, minutesFloor, per36FloorApplied, PER36_MIN_FLOOR, residualPanel, quadSummary } from './scatter-tools.js';
import { h, replaceHash, copyButton, statLabel, statDesc, scaleVal, isPct, fmtStat, fmtMoney, norm } from './util.js';

const NS = 'http://www.w3.org/2000/svg';
const ID_COLS = new Set(['PLAYER_ID', 'TEAM_ID', 'GAME_ID', 'SEASON_ID', 'TEAM', 'TEAM_ABBR', 'p', 'team', 'SALARY', 'salary', 'sim']);
const POS_COLORS = { G: '#4cc9f0', F: '#ffd166', C: '#f72585', '?': '#8a94a9' };
const PRESETS = [
  ['Usage vs TS%', 'USG_PCT', 'TS_PCT', 'Volume vs efficiency'],
  ['PTS vs AST', 'PTS', 'AST', 'Scorers vs creators'],
  ['REB vs BLK', 'REB', 'BLK', 'Bigs: rebounding vs rim protection'],
  ['3P% vs FT%', 'FG3_PCT', 'FT_PCT', 'Shooting touch'],
  ['Minutes vs PTS', 'MIN', 'PTS', 'Playing time vs scoring'],
  ['Off vs Def rating', 'OFF_RATING', 'DEF_RATING', 'Two-way impact (lower DRtg is better)'],
  ['Salary vs PTS', 'SALARY', 'PTS', 'Pay vs production'],
  ['Salary vs PIE', 'SALARY', 'PIE', 'Value for money'],
  ['Fantasy value', 'MIN', 'FPTS', 'Fantasy points vs minutes: who produces beyond their playing time'],
  ['Fantasy vs usage', 'USG_PCT', 'FPTS', 'Fantasy output vs how much the offence runs through a player'],
  ['PRA vs minutes', 'MIN', 'PRA', 'Points+rebounds+assists props: workload vs output'],
  ['Stocks vs REB', 'REB', 'STOCKS', 'Defensive event production'],
];
const st = { x: 'USG_PCT', y: 'TS_PCT', minGP: 10, minMIN: 0, size: 'none', color: 'pos', quad: 'median', labels: true, hl: '', pin: null, per36: false, trend: true, pos: '', team: '', ageMin: 0, ageMax: 0, cmp: [] };
// Quadrant names for known axis pairs: [top-left, top-right, bottom-left, bottom-right] (x low/high, y high/low).
const QUADS = {
  'USG_PCT,TS_PCT': ['Efficient role players', 'Efficient stars', 'Low-usage, low-efficiency', 'Volume scorers'],
  'PTS,AST': ['Playmakers', 'Stars', 'Bench', 'Scorers'],
  'REB,BLK': ['Rim protectors', 'Dominant bigs', 'Perimeter players', 'Glass cleaners'],
  'FG3_PCT,FT_PCT': ['Free-throw touch', 'Pure shooters', 'Struggling shooters', 'Three-point snipers'],
  'MIN,PTS': ['Efficient bench scorers', 'Heavy-minute stars', 'End of bench', 'Low-output starters'],
  'OFF_RATING,DEF_RATING': ['Poor both ends', 'Offence-first', 'Defence-first', 'Two-way impact'], // DRtg: lower is better, so the bottom edge is good defence
};
const median = a => { const s = [...a].sort((p, q) => p - q), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
const meanOf = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

const sv = (k, r) => (k === 'SALARY' ? r.SALARY : DERIVED[k] ? (st.per36 ? per36(k, r[k], r.MIN) : r[k]) : st.per36 && COUNTING.has(k) ? per36(k, r[k], r.MIN) : scaleVal(k, r[k]));
const per = k => (st.per36 && COUNTING.has(k) ? ' /36' : '');
const nameOf = k => (k === 'SALARY' ? 'Salary' : (DERIVED[k] || statLabel(k)) + per(k));
const lab = k => (k === 'SALARY' ? 'Salary ($)' : (DERIVED[k] || statLabel(k)) + per(k) + (isPct(k) ? ' (%)' : ''));
const fmtV = (k, v) => (v == null ? '–' : k === 'SALARY' ? fmtMoney(v) : isPct(k) ? v.toFixed(1) : DERIVED[k] || (st.per36 && COUNTING.has(k)) ? v.toFixed(1) : fmtStat(k, v));

function niceTicks(lo, hi, n = 6) {
  if (!(hi > lo)) { lo -= 1; hi += 1; }
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  const ticks = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + step * 1e-9; t += step) ticks.push(+t.toPrecision(12));
  return ticks;
}
const tickFmt = (v, k) => (k === 'SALARY' ? fmtMoney(v) : Math.abs(v) >= 1000 ? v.toFixed(0) : String(+v.toFixed(2)));
const el = (tag, a = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(a)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};

export async function renderScatter(root, arg, query = new URLSearchParams()) {
  const season = S.season; // follows the header season selector (main.js re-renders on change)
  const rows = await loadStats(season);
  addDerived(rows);
  for (const r of rows) r.SALARY = hasSalaries() ? salaryFor(r.p, season) : null;
  const colSet = new Set();
  for (const r of rows) for (const [k, v] of Object.entries(r)) if (!ID_COLS.has(k) && typeof v === 'number') colSet.add(k);
  if (rows.some(r => r.SALARY != null)) colSet.add('SALARY');
  const cols = [...colSet];
  const teamsInData = [...new Set(rows.map(r => r.team).filter(Boolean))].sort();
  const presets = PRESETS.filter(([, x, y]) => colSet.has(x) && colSet.has(y));
  if (arg && arg.includes(',')) { const [x, y] = arg.split(','); if (colSet.has(x) && colSet.has(y)) { st.x = x; st.y = y; } }
  if (!colSet.has(st.x) || !colSet.has(st.y)) {
    const p = presets[0];
    st.x = p ? p[1] : cols[0]; st.y = p ? p[2] : (cols[1] || cols[0]);
  }
  if (query.has('size')) st.size = query.get('size');
  if (query.has('color')) st.color = query.get('color') === 'none' ? 'none' : 'pos';
  if (query.has('minGP')) st.minGP = Math.max(0, Number(query.get('minGP')) || 0);
  if (query.has('minMIN')) st.minMIN = Math.max(0, Number(query.get('minMIN')) || 0);
  if (query.has('color')) st.color = ['none', 'team'].includes(query.get('color')) ? query.get('color') : 'pos';
  if (query.has('quad')) st.quad = ['median', 'mean', 'none'].includes(query.get('quad')) ? query.get('quad') : 'median';
  if (query.has('labels')) st.labels = query.get('labels') !== '0';
  if (query.has('hl')) st.hl = query.get('hl') || '';
  readToolsQuery(query, st, teamsInData);
  if (query.has('cmp')) st.cmp = query.get('cmp').split(',').map(Number).filter(Number.isFinite).slice(0, 4);
  st.pin = null;
  if (st.size !== 'none' && !colSet.has(st.size)) st.size = 'none';
  const hasGP = colSet.has('GP'), hasMIN = colSet.has('MIN');
  const opt = (k, cur) => h('option', { value: k, selected: k === cur, title: k === 'SALARY' ? 'Salary' : DERIVED[k] || statDesc(k) }, nameOf(k));

  const info = h('p', { class: 'muted small scatter-info' });
  const box = h('div', { class: 'scatter-box' });
  const tip = h('div', { class: 'scatter-tip', hidden: true });
  const presetBar = h('div', { class: 'scatter-presets' });
  const xSel = h('select', { 'aria-label': 'X axis', onchange: e => { st.x = e.target.value; draw(); } }, cols.map(k => opt(k, st.x)));
  const ySel = h('select', { 'aria-label': 'Y axis', onchange: e => { st.y = e.target.value; draw(); } }, cols.map(k => opt(k, st.y)));
  const syncSel = () => { xSel.value = st.x; ySel.value = st.y; };
  const num = (key, label, max) => h('label', { class: 'check' }, label, ' ', h('input', { type: 'number', class: 'narrow', min: 0, max, value: st[key],
    oninput: e => { st[key] = Math.max(0, +e.target.value || 0); draw(); } }));
  const sizeSel = h('select', { 'aria-label': 'Point size', onchange: e => { st.size = e.target.value; draw(); } },
    h('option', { value: 'none', selected: st.size === 'none' }, 'Size: uniform'),
    cols.map(k => h('option', { value: k, selected: st.size === k }, 'Size: ' + nameOf(k))));
  const colorSel = h('select', { 'aria-label': 'Color by', onchange: e => { st.color = e.target.value; draw(); } },
    h('option', { value: 'pos', selected: st.color === 'pos' }, 'Color: position'),
    h('option', { value: 'team', selected: st.color === 'team' }, 'Color: team'),
    h('option', { value: 'none', selected: st.color === 'none' }, 'Color: none'));
  const quadSel = h('select', { 'aria-label': 'Quadrant guides', title: 'Reference lines that split the plot into quadrants', onchange: e => { st.quad = e.target.value; draw(); } },
    [['median', 'Guides: median'], ['mean', 'Guides: average'], ['none', 'Guides: off']].map(([v, l]) => h('option', { value: v, selected: st.quad === v }, l)));
  const hlList = h('datalist', { id: 'scatter-hl-list' }, [...S.teams.map(t => t.abbr), ...rows.map(r => r.p.name)].map(v => h('option', { value: v })));
  const hlInput = h('input', { list: 'scatter-hl-list', class: 'lg-hl', placeholder: 'Highlight player or team…', value: st.hl, 'aria-label': 'Highlight a player or team',
    oninput: e => { st.hl = e.target.value.trim(); draw(); } });
  const trayBox = h('div', { class: 'st-tray', hidden: true });
  const fitInfo = h('p', { class: 'muted small' });
  const quadBox = h('div', {});
  const residBox = h('div', {});
  const pinBox = h('div', { class: 'lg-pin card', hidden: true, 'aria-live': 'polite' });
  const exportSvg = () => {
    const svg = box.querySelector('svg'); if (!svg) return;
    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', NS);
    const css = 'text{font-family:Inter,sans-serif}.scatter-grid,.scatter-frame{stroke:#8884;fill:none}.scatter-tick{fill:#888;font-size:11px}.scatter-axis{font-size:12px;font-weight:600;fill:#ccc}.lg-quad{stroke:#ff7a1a;stroke-dasharray:5 4}.lg-qlabel{fill:#ff7a1a;font-size:11px;font-weight:700;opacity:.8}.lg-plabel{fill:#ddd;font-size:11px}';
    const style = el('style', {}, css); clone.insertBefore(style, clone.firstChild);
    const a = h('a', { href: URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' })), download: `scatter-${st.x}-${st.y}.svg` });
    document.body.append(a); a.click(); a.remove();
  };

  function addCmp(id) {
    if (!st.cmp.includes(id) && st.cmp.length < 4) st.cmp.push(id);
    draw();
  }
  function drawTray() {
    trayBox.hidden = !st.cmp.length;
    const byId = new Map(rows.map(r => [r.PLAYER_ID, r]));
    trayBox.replaceChildren(h('b', {}, 'Compare list '), ...st.cmp.map(id => h('span', { class: 'st-chip' }, byId.get(id)?.p.name || id,
      h('button', { type: 'button', 'aria-label': 'Remove', onclick: () => { st.cmp = st.cmp.filter(x => x !== id); draw(); } }, '×'))),
      st.cmp.length >= 2 ? h('a', { class: 'btn btn-primary', href: `#/compare/${st.cmp.join(',')}` }, `Compare ${st.cmp.length} players`)
        : h('span', { class: 'muted small' }, 'Add one more player (up to 4) from the pin card.'));
  }

  function drawPresets() {
    presetBar.replaceChildren(...presets.map(([name, x, y, d]) => h('button', { type: 'button', title: d,
      class: 'scatter-preset' + (st.x === x && st.y === y ? ' active' : ''),
      onclick: () => { st.x = x; st.y = y; syncSel(); draw(); } }, name)));
  }

  root.append(
    h('div', { class: 'page-head' }, h('div', {}, h('span', { class: 'eyebrow' }, `Season ${season}`), h('h2', {}, 'Season scatter'))),
    h('div', { class: 'card scatter-controls' },
      presets.length ? presetBar : null,
      h('div', { class: 'controls toolbar' },
        h('label', { class: 'check' }, 'X ', xSel), h('label', { class: 'check' }, 'Y ', ySel),
        h('button', { type: 'button', class: 'scatter-preset', title: 'Swap axes', onclick: () => { [st.x, st.y] = [st.y, st.x]; syncSel(); draw(); } }, '⇄ Swap'),
        hasGP ? num('minGP', 'Min games', 100) : null, hasMIN ? num('minMIN', 'Min MPG', 48) : null, sizeSel, colorSel, quadSel,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.labels, onchange: e => { st.labels = e.target.checked; draw(); } }), ' Label outliers'),
        hlInput, hlList,
        h('label', { class: 'check', title: 'Rescale counting stats (PTS, REB, AST, fantasy…) to 36 minutes so bench and starters compare fairly' },
          h('input', { type: 'checkbox', checked: st.per36, onchange: e => { st.per36 = e.target.checked; draw(); } }), ' Per 36 min'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.trend, onchange: e => { st.trend = e.target.checked; draw(); } }), ' Trend line'),
        h('label', { class: 'check' }, 'Pos ', h('select', { 'aria-label': 'Position filter', onchange: e => { st.pos = e.target.value; draw(); } },
          [['', 'All'], ['G', 'Guards'], ['F', 'Forwards'], ['C', 'Centers']].map(([v, l]) => h('option', { value: v, selected: st.pos === v }, l)))),
        h('label', { class: 'check' }, 'Team ', h('select', { 'aria-label': 'Team filter', onchange: e => { st.team = e.target.value; draw(); } },
          h('option', { value: '' }, 'All'), teamsInData.map(t => h('option', { value: t, selected: st.team === t }, t)))),
        colSet.has('AGE') ? h('label', { class: 'check' }, 'Age ', h('input', { type: 'number', class: 'narrow', min: 0, max: 60, value: st.ageMin || '', placeholder: 'min', 'aria-label': 'Minimum age',
          oninput: e => { st.ageMin = Math.max(0, +e.target.value || 0); draw(); } }), '–', h('input', { type: 'number', class: 'narrow', min: 0, max: 60, value: st.ageMax || '', placeholder: 'max', 'aria-label': 'Maximum age',
          oninput: e => { st.ageMax = Math.max(0, +e.target.value || 0); draw(); } })) : null,
        h('button', { type: 'button', class: 'scatter-preset', title: 'Download the chart as an SVG image', onclick: exportSvg }, '⬇ SVG'),
        Object.assign(copyButton('Copy link', () => location.href, 'Copy a link to this exact view'), { className: 'scatter-preset' }))),
    h('div', { class: 'card chart-card' }, info, box, pinBox, trayBox),
    h('div', { class: 'card st-panels' }, fitInfo, quadBox, residBox));

  function draw() {
    drawPresets();
    if (box.isConnected) replaceHash(`scatter/${st.x},${st.y}`, { size: st.size !== 'none' ? st.size : null, color: st.color !== 'pos' ? st.color : null,
      quad: st.quad !== 'median' ? st.quad : null, labels: st.labels ? null : 0, hl: st.hl || null, ...toolsQuery(st), cmp: st.cmp.length ? st.cmp.join(',') : null, minGP: st.minGP !== 10 ? st.minGP : null, minMIN: st.minMIN || null, season: seasonQ() });
    const minFloor = minutesFloor(st.per36, st.minMIN);
    const pts = rows.map(r => ({ r, x: sv(st.x, r), y: sv(st.y, r), s: st.size === 'none' ? null : sv(st.size, r) }))
      .filter(d => Number.isFinite(d.x) && Number.isFinite(d.y)
        && (!hasGP || (d.r.GP ?? 0) >= st.minGP) && (!hasMIN || (d.r.MIN ?? 0) >= minFloor) && passesFilters(d.r, st));
    tip.hidden = true;
    drawTray();
    info.textContent = `${pts.length} of ${rows.length} players · ${lab(st.x)} vs ${lab(st.y)} · hover for details, click or tap a point to pin it.`;
    if (per36FloorApplied(st.per36, st.minMIN)) info.append(h('span', { class: 'st-floor-note' }, ` Per-36 view: players under ${PER36_MIN_FLOOR} MPG are excluded because tiny minutes inflate per-36 numbers (raise "Min MPG" to tighten).`));
    if (!pts.length) {
      fitInfo.textContent = ''; quadBox.replaceChildren(); residBox.replaceChildren();
      box.replaceChildren(h('p', { class: 'muted scatter-empty' }, rows.length
        ? 'No players match these filters. Lower the minimum games/minutes or pick other stats.' : `No stats found for ${season}.`));
      return;
    }

    const W = Math.max(320, box.clientWidth || 900), H = Math.max(300, Math.min(560, Math.round(W * 0.6)));
    const m = { l: 66, r: 18, t: 14, b: 48 }, pw = W - m.l - m.r, ph = H - m.t - m.b;
    const ext = k => {
      let lo = Infinity, hi = -Infinity;
      for (const d of pts) { if (d[k] < lo) lo = d[k]; if (d[k] > hi) hi = d[k]; }
      const pad = (hi - lo) * 0.05 || 1;
      return [lo - pad, hi + pad];
    };
    const [x0, x1] = ext('x'), [y0, y1] = ext('y');
    const X = v => m.l + (v - x0) / (x1 - x0) * pw, Y = v => m.t + ph - (v - y0) / (y1 - y0) * ph;
    let s0 = 0, s1 = 1;
    if (st.size !== 'none') {
      const v = pts.map(d => d.s).filter(Number.isFinite);
      if (v.length) { s0 = Math.min(...v); s1 = Math.max(...v); }
    }
    const rad = d => (st.size === 'none' ? 4.5 : !Number.isFinite(d.s) ? 3 : 3 + 7 * Math.sqrt((d.s - s0) / ((s1 - s0) || 1)));

    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, class: 'scatter-svg', role: 'img', 'aria-label': `${lab(st.x)} vs ${lab(st.y)}` });
    for (const t of niceTicks(x0, x1, Math.max(3, Math.round(pw / 90)))) {
      svg.append(el('line', { x1: X(t), x2: X(t), y1: m.t, y2: m.t + ph, class: 'scatter-grid' }),
        el('text', { x: X(t), y: m.t + ph + 16, 'text-anchor': 'middle', class: 'scatter-tick' }, tickFmt(t, st.x)));
    }
    for (const t of niceTicks(y0, y1, Math.max(3, Math.round(ph / 55)))) {
      svg.append(el('line', { x1: m.l, x2: m.l + pw, y1: Y(t), y2: Y(t), class: 'scatter-grid' }),
        el('text', { x: m.l - 8, y: Y(t) + 4, 'text-anchor': 'end', class: 'scatter-tick' }, tickFmt(t, st.y)));
    }
    svg.append(el('rect', { x: m.l, y: m.t, width: pw, height: ph, class: 'scatter-frame' }),
      el('text', { x: m.l + pw / 2, y: H - 8, 'text-anchor': 'middle', class: 'scatter-axis' }, lab(st.x)),
      el('text', { transform: `translate(14 ${m.t + ph / 2}) rotate(-90)`, 'text-anchor': 'middle', class: 'scatter-axis' }, lab(st.y)));
    // quadrant guides (median or mean of the plotted players) with corner labels
    if (st.quad !== 'none') {
      const f = st.quad === 'mean' ? meanOf : median;
      const cx = f(pts.map(d => d.x)), cy = f(pts.map(d => d.y));
      svg.append(el('line', { x1: X(cx), x2: X(cx), y1: m.t, y2: m.t + ph, class: 'lg-quad' }), el('line', { x1: m.l, x2: m.l + pw, y1: Y(cy), y2: Y(cy), class: 'lg-quad' }),
        el('text', { x: X(cx) + 4, y: m.t + 12, class: 'lg-qval' }, `${st.quad === 'mean' ? 'avg' : 'median'} ${tickFmt(cx, st.x)}`),
        el('text', { x: m.l + pw - 4, y: Y(cy) - 4, 'text-anchor': 'end', class: 'lg-qval' }, `${st.quad === 'mean' ? 'avg' : 'median'} ${tickFmt(cy, st.y)}`));
      const q = QUADS[`${st.x},${st.y}`] || [`Low ${nameOf(st.x)}, high ${nameOf(st.y)}`, `High ${nameOf(st.x)}, high ${nameOf(st.y)}`, `Low ${nameOf(st.x)}, low ${nameOf(st.y)}`, `High ${nameOf(st.x)}, low ${nameOf(st.y)}`];
      svg.append(el('text', { x: m.l + 8, y: m.t + 14, class: 'lg-qlabel' }, q[0]), el('text', { x: m.l + pw - 8, y: m.t + 14, 'text-anchor': 'end', class: 'lg-qlabel' }, q[1]),
        el('text', { x: m.l + 8, y: m.t + ph - 8, class: 'lg-qlabel' }, q[2]), el('text', { x: m.l + pw - 8, y: m.t + ph - 8, 'text-anchor': 'end', class: 'lg-qlabel' }, q[3]));
    }
    // regression trend line and quadrant/residual panels
    const fit = linreg(pts);
    if (st.trend && fit) {
      const xa = Math.min(...pts.map(d => d.x)), xb = Math.max(...pts.map(d => d.x));
      svg.append(el('line', { x1: X(xa), y1: Y(fit.predict(xa)), x2: X(xb), y2: Y(fit.predict(xb)), class: 'st-trend' }),
        el('text', { x: m.l + pw - 4, y: m.t + ph - 26, 'text-anchor': 'end', class: 'lg-qval' }, `R² ${fit.r2.toFixed(2)}`));
    }
    fitInfo.textContent = describeFit(fit, nameOf(st.x), nameOf(st.y)) + ' Players above the line outproduce what the trend expects.';
    const qf = st.quad === 'mean' ? meanOf : median;
    const qcx = qf(pts.map(d => d.x)), qcy = qf(pts.map(d => d.y));
    const qnames = QUADS[`${st.x},${st.y}`] || [`Low ${nameOf(st.x)}, high ${nameOf(st.y)}`, `High ${nameOf(st.x)}, high ${nameOf(st.y)}`, `Low ${nameOf(st.x)}, low ${nameOf(st.y)}`, `High ${nameOf(st.x)}, low ${nameOf(st.y)}`];
    quadBox.replaceChildren(quadSummary(quadrants(pts, qcx, qcy), qnames, d => pin(d)));
    residBox.replaceChildren(residualPanel(fit, residuals(pts, fit), { fmt: fmtV, x: st.x, y: st.y, xName: nameOf(st.x), yName: nameOf(st.y), onPick: d => pin(d) }));
    const hq = norm(st.hl);
    const isHl = d => !!hq && (norm(d.r.p.name).includes(hq) || (d.r.team || '').toLowerCase() === hq);
    const teamColor = d => S.teamByAbbr[d.r.team]?.color || '#8a94a9';
    const ptColor = d => (st.color === 'pos' ? (POS_COLORS[d.r.p.pos_group] || POS_COLORS['?']) : st.color === 'team' ? teamColor(d) : POS_COLORS.G);
    const percOf = (key, v) => { const arr = pts.map(p => p[key]).sort((p, q) => p - q); let lo = 0; while (lo < arr.length && arr[lo] < v) lo++; return Math.round(100 * lo / Math.max(1, arr.length - 1)); };
    const pin = d => {
      st.pin = d.r.PLAYER_ID;
      pinBox.hidden = false;
      pinBox.replaceChildren(h('div', { class: 'lg-pin-head' }, h('b', {}, d.r.p.name), h('span', { class: 'muted' }, ` ${d.r.team || ''} · ${d.r.p.pos || ''}`),
        h('button', { type: 'button', class: 'lg-x', 'aria-label': 'Unpin', onclick: () => { st.pin = null; pinBox.hidden = true; draw(); } }, '×')),
        h('div', { class: 'lg-pin-stats' },
          h('span', {}, `${nameOf(st.x)} `, h('b', {}, fmtV(st.x, d.x)), h('small', { class: 'muted' }, ` (${percOf('x', d.x)}th pct of plotted)`)),
          h('span', {}, `${nameOf(st.y)} `, h('b', {}, fmtV(st.y, d.y)), h('small', { class: 'muted' }, ` (${percOf('y', d.y)}th pct of plotted)`))),
        h('div', { class: 'row' }, h('a', { class: 'btn btn-primary', href: `#/player/${d.r.PLAYER_ID}` }, 'Open player'),
          h('button', { type: 'button', class: 'btn', onclick: () => addCmp(d.r.PLAYER_ID) }, '+ Compare list'),
          S.teamByAbbr[d.r.team] ? h('a', { class: 'btn', href: `#/team/${d.r.team}` }, 'Team') : null));
      draw(true);
    };
    const g = el('g');
    const ordered = [...pts].sort((a, b) => (b.s ?? 0) - (a.s ?? 0)); // big points first so small ones stay hoverable
    if (hq || st.pin) ordered.sort((a, b) => (isHl(a) || a.r.PLAYER_ID === st.pin) - (isHl(b) || b.r.PLAYER_ID === st.pin)); // highlighted on top
    for (const d of ordered) {
      const a = el('g');
      const on = isHl(d), pinned = d.r.PLAYER_ID === st.pin;
      const c = el('circle', { cx: X(d.x), cy: Y(d.y), r: rad(d) + (on || pinned ? 2 : 0), class: 'scatter-pt' + (hq && !on ? ' lg-dim' : '') + (on || pinned ? ' lg-on' : ''),
        fill: ptColor(d), tabindex: 0, role: 'button', 'aria-label': `${d.r.p.name}: ${fmtV(st.x, d.x)}, ${fmtV(st.y, d.y)}` });
      c.addEventListener('click', () => pin(d));
      c.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pin(d); } });
      c.addEventListener('focus', () => showTip(d, X(d.x), Y(d.y)));
      c.addEventListener('blur', () => { tip.hidden = true; });
      function showTip(d2, px, py) { // keyboard focus: place the tip next to the point
        fillTip(d2); tip.style.left = Math.min(px + 12, box.clientWidth - tip.offsetWidth) + 'px'; tip.style.top = py + 12 + 'px';
      }
      function fillTip(d2) {
        tip.replaceChildren(h('b', {}, d2.r.p.name), h('div', { class: 'muted' }, d2.r.team || '–'),
          h('div', {}, `${nameOf(st.x)}: ${fmtV(st.x, d2.x)}`), h('div', {}, `${nameOf(st.y)}: ${fmtV(st.y, d2.y)}`),
          st.size !== 'none' ? h('div', {}, `${nameOf(st.size)}: ${fmtV(st.size, d2.s)}`) : null);
        tip.hidden = false;
      }
      c.addEventListener('mouseenter', () => fillTip(d));
      c.addEventListener('mousemove', e => {
        const b = box.getBoundingClientRect();
        let lx = e.clientX - b.left + 14;
        const ly = e.clientY - b.top + 14;
        if (lx + tip.offsetWidth > b.width) lx = e.clientX - b.left - tip.offsetWidth - 14;
        tip.style.left = lx + 'px'; tip.style.top = ly + 'px';
      });
      c.addEventListener('mouseleave', () => { tip.hidden = true; });
      a.append(c); g.append(a);
    }
    svg.append(g);
    // labels for the most extreme players (largest combined z-distance from the centre), or highlighted/pinned ones
    if (st.labels || hq || st.pin) {
      const sd = k => { const mu = meanOf(pts.map(d => d[k])); return Math.sqrt(meanOf(pts.map(d => (d[k] - mu) ** 2))) || 1; };
      const mx = meanOf(pts.map(d => d.x)), my = meanOf(pts.map(d => d.y)), sx = sd('x'), sy = sd('y');
      const far = d => Math.hypot((d.x - mx) / sx, (d.y - my) / sy);
      let pick = [...pts].filter(d => isHl(d) || d.r.PLAYER_ID === st.pin);
      if (hq) pick = pick.slice(0, 15);
      else if (st.labels) pick = [...new Set([...pick, ...[...pts].sort((a, b) => far(b) - far(a)).slice(0, 8)])];
      const placed = [];
      for (const d of pick) {
        const px = X(d.x), py = Y(d.y), nm = d.r.p.name.split(' ').slice(-1)[0] === 'Jr.' ? d.r.p.name.split(' ').slice(-2).join(' ') : d.r.p.name.split(' ').slice(-1)[0];
        if (placed.some(q => Math.abs(q[0] - px) < 56 && Math.abs(q[1] - py) < 12)) continue; // skip overlapping labels
        placed.push([px, py]);
        const right = px < m.l + pw - 80;
        svg.append(el('text', { x: right ? px + 8 : px - 8, y: py - 7, 'text-anchor': right ? 'start' : 'end', class: 'lg-plabel' }, nm));
      }
    }
    if (st.pin && !pts.some(d => d.r.PLAYER_ID === st.pin)) { st.pin = null; pinBox.hidden = true; }
    box.replaceChildren(svg, tip);
    if (st.color === 'pos') {
      box.append(h('div', { class: 'scatter-legend' }, Object.entries({ G: 'Guards', F: 'Forwards', C: 'Centers' }).map(([k, n]) =>
        h('span', {}, h('i', { style: `background:${POS_COLORS[k]}` }), n))));
    } else if (st.color === 'team') box.append(h('div', { class: 'scatter-legend' }, h('span', {}, 'Dots use team colours; type a team (e.g. BOS) in Highlight to isolate one.')));
  }
  draw();
  let rt;
  const onResize = () => {
    clearTimeout(rt);
    rt = setTimeout(() => { if (box.isConnected) draw(); else window.removeEventListener('resize', onResize); }, 120);
  };
  window.addEventListener('resize', onResize);
}
