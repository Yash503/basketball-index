// Graph view: line charts of player/team stats over a settable timescale, with rolling average and overlays.
import { S, loadStats, loadTeamStats, loadGamelogs, loadTeamGamelogs, hasGamelogs, seasonQ } from './data.js';
import { h, replaceHash, copyButton, statLabel, statDesc, scaleVal, rolling, COLORS, isPct } from './util.js';
import { makeChart } from './charts.js';

const SCALES = [['l5', 'Last 5 games'], ['l10', 'Last 10 games'], ['l20', 'Last 20 games'], ['d30', 'Last 30 days'],
  ['d60', 'Last 60 days'], ['season', 'Full season'], ['multi', 'Multi-season (last 5, per-season avg)'], ['career', 'All loaded seasons (per-season avg)']];
const GAME_SCALES = new Set(['l5', 'l10', 'l20', 'd30', 'd60', 'season']);
const ID_COLS = new Set(['PLAYER_ID', 'TEAM_ID', 'GAME_ID', 'GAME_DATE', 'MATCHUP', 'WL', 'TEAM', 'TEAM_ABBR', 'SEASON_ID', 'p', 'team']);

const G = { kind: 'players', ents: [], stat: 'PTS', scale: 'l10', smooth: true, win: 5, season: null };

export async function renderGraph(root, arg, query = new URLSearchParams()) {
  G.season = query.get('gs') && S.meta.seasons.includes(query.get('gs')) ? query.get('gs') : S.season; // header season unless the link pins one
  const gl = hasGamelogs();
  if (!gl && GAME_SCALES.has(G.scale)) G.scale = 'multi';
  let activeIds = null; // players with a stats row in G.season
  const loadActive = async () => { activeIds = G.kind === 'players' ? new Set((await loadStats(G.season)).map(r => r.PLAYER_ID)) : null; };
  if (arg) { // e.g. "p:201939", "p:1,2,3" or "t:1610612738" -- set kind BEFORE loadActive()
    const [k, ids = ''] = arg.split(':');
    G.kind = k === 't' ? 'teams' : 'players';
    G.ents = [...new Set(ids.split(',').filter(Boolean).map(Number).filter(Number.isFinite))].slice(0, 6);
  }
  if (query.get('stat')) G.stat = query.get('stat');
  if (SCALES.some(([v]) => v === query.get('scale')) && (gl || !GAME_SCALES.has(query.get('scale')))) G.scale = query.get('scale');
  if (query.has('smooth')) G.smooth = query.get('smooth') !== '0';
  if (query.get('win')) G.win = Math.min(30, Math.max(2, Number(query.get('win')) || 5));
  await loadActive();
  const entName = id => G.kind === 'players' ? S.playerById[id]?.name : S.teamById[id]?.name;
  const pool = () => G.kind === 'players' ? S.players.filter(p => !activeIds || !activeIds.size || activeIds.has(p.id)).map(p => [p.name + (p.team ? ` (${p.team})` : ''), p.id]) : S.teams.map(t => [t.name, t.id]);

  const canvas = h('canvas');
  const msg = h('p', { class: 'muted small' });
  const chips = h('div', { class: 'chips' });
  const statSel = h('select', { onchange: e => { G.stat = e.target.value; draw(); } });
  const list = h('datalist', { id: 'graph-list' });
  const picker = h('input', { list: 'graph-list', placeholder: 'Add player/team…', onchange: e => {
    const hit = pool().find(([n]) => n.toLowerCase() === e.target.value.toLowerCase());
    if (hit && !G.ents.includes(hit[1]) && G.ents.length < 6) { G.ents.push(hit[1]); }
    e.target.value = ''; draw();
  } });
  const fill = () => list.replaceChildren(...pool().map(([n]) => h('option', { value: n })));
  fill();

  const controls = h('div', { class: 'controls toolbar card' },
    h('select', { onchange: async e => { G.kind = e.target.value; G.ents = []; await loadActive(); fill(); draw(); } },
      [['players', 'Players'], ['teams', 'Teams']].map(([v, l]) => h('option', { value: v, selected: G.kind === v }, l))),
    picker, list, statSel,
    h('select', { title: 'Timescale', onchange: e => { G.scale = e.target.value; draw(); } },
      SCALES.map(([v, l]) => h('option', { value: v, selected: G.scale === v, disabled: !gl && GAME_SCALES.has(v), title: !gl && GAME_SCALES.has(v) ? 'No game logs in this dataset' : null }, l))),
    h('select', { title: 'Season for game-based scales', onchange: async e => { G.season = e.target.value; await loadActive(); fill(); draw(); } },
      [...S.meta.seasons].reverse().map(s => h('option', { value: s, selected: G.season === s }, s))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: G.smooth, onchange: e => { G.smooth = e.target.checked; draw(); } }), ' Rolling average'),
    h('label', { class: 'check' }, 'Window ', h('input', { type: 'number', min: 2, max: 30, value: G.win, class: 'narrow', oninput: e => { G.win = Math.max(2, +e.target.value || 5); draw(); } })),
    h('button', { type: 'button', class: 'btn', title: 'Add the five league leaders in the selected stat', onclick: addLeaders }, '★ Add leaders'),
    copyButton('Copy link', () => location.href, 'Copy a link to this exact graph'),
    h('button', { type: 'button', class: 'btn', title: 'Download the chart as a PNG', onclick: () => {
      if (!canvas.width) return;
      const out = document.createElement('canvas'); out.width = canvas.width; out.height = canvas.height;
      const ctx = out.getContext('2d'); ctx.fillStyle = getComputedStyle(document.body).backgroundColor || '#0b1020'; ctx.fillRect(0, 0, out.width, out.height); ctx.drawImage(canvas, 0, 0);
      const a = h('a', { href: out.toDataURL('image/png'), download: `graph-${G.stat}.png` }); document.body.append(a); a.click(); a.remove();
    } }, '⬇ PNG'));
  root.append(h('div', { class: 'page-head' }, h('div', {}, h('span', { class: 'eyebrow' }, 'Trends'), h('h2', {}, 'Graph view'))), controls, chips,
    h('div', { class: 'card chart-card' }, msg, h('div', { class: 'chart-box tall' }, canvas)));

  let chart = null;
  // Quick start: the 5 league leaders in the current stat (players, from season stats) or top-5 net-rating teams.
  async function addLeaders() {
    const k = G.stat;
    if (G.kind === 'players') {
      const rows = (await loadStats(G.season)).filter(r => r[k] != null && (r.GP ?? 0) >= 10);
      const lowBetter = k === 'TOV' || k === 'DEF_RATING';
      G.ents = rows.sort((a, b) => (lowBetter ? a[k] - b[k] : b[k] - a[k])).slice(0, 5).map(r => r.PLAYER_ID);
    } else {
      const rows = (await loadTeamStats(G.season)).filter(r => r[k] != null);
      G.ents = rows.sort((a, b) => (k === 'DEF_RATING' ? a[k] - b[k] : b[k] - a[k])).slice(0, 5).map(r => r.TEAM_ID);
    }
    draw();
  }
  const seasonBased = () => G.scale === 'multi' || G.scale === 'career';

  async function series() {
    const out = [];
    if (seasonBased()) {
      let ss = S.meta.seasons;
      if (G.scale === 'multi') ss = ss.slice(-5);
      const tabs = await Promise.all(ss.map(s => (G.kind === 'players' ? loadStats(s) : loadTeamStats(s))));
      const idCol = G.kind === 'players' ? 'PLAYER_ID' : 'TEAM_ID';
      for (const id of G.ents) out.push({ id, labels: ss, rows: tabs.map(t => t.find(r => r[idCol] === id) || null), meta: ss });
      return out;
    }
    const logs = await (G.kind === 'players' ? loadGamelogs(G.season) : loadTeamGamelogs(G.season));
    const all = G.ents.map(id => logs.get(id) || []);
    // cut-offs are relative to the league's latest game date, not just the selected entities'
    let latest = '';
    for (const a of logs.values()) { const d = a.at(-1)?.GAME_DATE; if (d && d > latest) latest = d; }
    if (!latest) latest = all.flat().map(r => r.GAME_DATE).sort().at(-1);
    for (let i = 0; i < G.ents.length; i++) {
      let rows = all[i];
      const n = { l5: 5, l10: 10, l20: 20 }[G.scale];
      if (n) rows = rows.slice(-n);
      else if (G.scale === 'd30' || G.scale === 'd60') {
        const cutoff = new Date(latest); cutoff.setUTCDate(cutoff.getUTCDate() - (G.scale === 'd30' ? 30 : 60)); // UTC both ways: 'YYYY-MM-DD' parses as UTC
        const c = cutoff.toISOString().slice(0, 10);
        rows = rows.filter(r => r.GAME_DATE >= c);
      }
      out.push({ id: G.ents[i], labels: rows.map((_, j) => j + 1), rows, meta: rows.map(r => `${r.GAME_DATE} ${r.MATCHUP || ''} ${r.WL || ''}`.trim()) });
    }
    return out;
  }

  let token = 0;
  async function draw() {
    const mine = ++token;
    if (canvas.isConnected) replaceHash(G.ents.length ? `graph/${G.kind === 'teams' ? 't' : 'p'}:${G.ents.join(',')}` : 'graph',
      { stat: G.stat, scale: G.scale, smooth: G.smooth ? null : 0, win: G.win !== 5 ? G.win : null, gs: G.season !== S.season ? G.season : null, season: seasonQ() });
    try { await drawInner(() => mine === token); }
    catch (e) { console.error(e); if (mine === token) { msg.textContent = 'Could not draw chart: ' + e.message; chart?.destroy(); chart = null; } }
  }
  async function drawInner(fresh) {
    // chips
    chips.replaceChildren(...G.ents.map((id, i) => h('span', { class: 'chip', style: `border-color:${COLORS[i]}` }, entName(id) || id,
      h('button', { onclick: () => { G.ents.splice(i, 1); draw(); } }, '×'))));
    if (!G.ents.length) { msg.textContent = `Add one or more ${G.kind} above to plot them.`; chart?.destroy(); chart = null; return; }
    const ser = await series();
    if (!fresh()) return;
    // stat options from available columns
    const cols = new Set();
    for (const s of ser) for (const r of s.rows) if (r) for (const [k, v] of Object.entries(r)) if (!ID_COLS.has(k) && typeof v === 'number') cols.add(k);
    const opts = [...cols];
    if (!opts.includes(G.stat) && opts.length) G.stat = opts.includes('PTS') ? 'PTS' : opts[0];
    statSel.replaceChildren(...opts.map(k => h('option', { value: k, selected: k === G.stat, title: statDesc(k) }, statLabel(k))));
    const maxLen = Math.max(0, ...ser.map(s => s.labels.length));
    if (!opts.length || !maxLen) {
      msg.textContent = `No ${seasonBased() ? 'season' : 'game-log'} data found for the selection (${seasonBased() ? 'stats/' : 'gamelogs/'} files in ${S.base}). Try another season or timescale.`;
      chart?.destroy(); chart = null; return;
    }
    msg.textContent = seasonBased() ? 'One point per season (season averages).' : `Game-by-game, ${G.season}. X axis = game number within the window (each line's own games in order, NOT aligned by calendar date); hover for date and opponent.`;
    const labels = seasonBased() ? [...new Set(ser.flatMap(s => s.labels))].sort() : Array.from({ length: maxLen }, (_, i) => i + 1);
    const datasets = [];
    ser.forEach((s, i) => {
      const colr = COLORS[i % COLORS.length];
      const vals = labels.map(l => {
        const idx = seasonBased() ? s.labels.indexOf(l) : l - 1;
        const r = s.rows[idx];
        return r ? scaleVal(G.stat, r[G.stat]) : null;
      });
      const meta = labels.map(l => s.meta[seasonBased() ? s.labels.indexOf(l) : l - 1] || '');
      const nm = entName(s.id) || s.id;
      const smooth = G.smooth ? rolling(vals, G.win) : null;
      const peak = vals.reduce((bi, v, j) => (v != null && (bi < 0 || v > vals[bi]) ? j : bi), -1); // season/window high gets a bigger dot
      const radii = vals.map((_, j) => (j === peak && vals.filter(v => v != null).length > 2 ? 7 : G.smooth ? 2 : 3));
      datasets.push({ label: G.smooth ? `${nm} (raw)` : nm, data: vals, meta, borderColor: G.smooth ? colr + '66' : colr, backgroundColor: colr,
        borderDash: G.smooth ? [4, 3] : [], pointRadius: radii, tension: 0.2, spanGaps: true, borderWidth: G.smooth ? 1.5 : 2.5 });
      if (smooth) datasets.push({ label: `${nm} (${G.win}-pt avg)`, data: smooth, meta, borderColor: colr, backgroundColor: colr, pointRadius: 0, tension: 0.3, spanGaps: true, borderWidth: 3 });
    });
    const cfg = {
      type: 'line', data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { tooltip: { callbacks: {
          title: items => (items[0] ? `${seasonBased() ? '' : 'Game '}${items[0].label}` : ''),
          label: c => `${c.dataset.label}: ${c.parsed.y == null ? '–' : c.parsed.y.toFixed(1)}${c.dataset.meta?.[c.dataIndex] ? '  · ' + c.dataset.meta[c.dataIndex] : ''}`,
        } } },
        scales: { x: { title: { display: true, text: seasonBased() ? 'Season' : 'Game number in window (not date-aligned)' } },
          y: { title: { display: true, text: statLabel(G.stat) + (isPct(G.stat) ? ' (%)' : '') } } },
      },
    };
    if (!fresh()) return; // a newer draw started; don't clobber it
    chart?.destroy();
    chart = null;
    const live = makeChart(canvas, cfg); // null if Chart.js is unavailable (makeChart shows an error)
    if (!fresh()) { live?.destroy(); return; }
    chart = live;
  }
  draw();
}
