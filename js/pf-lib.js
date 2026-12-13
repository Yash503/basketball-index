// Player-feature helpers (pf-*): percentiles, form/streak detection, sparklines, share cards, precomputed similarity.
import { S, MIN_GP_DEFAULT } from './data.js';
import { h, percentileRank, LOWER_IS_BETTER, statLabel, fmtStat } from './util.js';

// Percentile of a value among qualified players (GP >= min). 100 = best (inverted for lower-is-better stats).
export function percentiler(rows, minGP = MIN_GP_DEFAULT) {
  const q = rows.filter(r => (r.GP ?? minGP) >= minGP);
  const pool = q.length >= 30 ? q : rows;
  const cache = {};
  return (k, v) => {
    if (v == null) return null;
    cache[k] ??= pool.map(r => r[k]).filter(x => x != null).sort((a, b) => a - b);
    const r = percentileRank(cache[k], v);
    return r == null ? null : LOWER_IS_BETTER.has(k) ? 100 - r : r;
  };
}
export const pctColor = p => (p == null ? 'var(--muted)' : p >= 80 ? 'var(--good)' : p >= 50 ? 'var(--accent-2)' : p >= 25 ? 'var(--warn)' : 'var(--bad)');
export const ordinal = n => { const r = Math.round(n), s = ['th', 'st', 'nd', 'rd'], v = r % 100; return r + (s[(v - 20) % 10] || s[v] || s[0]); };

// Horizontal percentile bars (Cleaning-the-Glass style).
export function percentileBars(pct, row, keys) {
  return h('div', { class: 'pf-pbars' }, keys.filter(k => row[k] != null).map(k => {
    const p = pct(k, row[k]);
    return h('div', { class: 'pf-pbar', title: p == null ? '' : `${ordinal(p)} percentile` },
      h('span', { class: 'pf-pbar-l' }, statLabel(k)),
      h('span', { class: 'pf-pbar-t' }, h('i', { style: `width:${p ?? 0}%;background:${pctColor(p)}` })),
      h('b', { class: 'pf-pbar-v' }, fmtStat(k, row[k])),
      h('span', { class: 'pf-pbar-p', style: `color:${pctColor(p)}` }, p == null ? '–' : Math.round(p)));
  }));
}

const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
// Recent form vs season average, plus streaks and highs, from a player's game list (date-ascending).
export function formSummary(games) {
  const pts = games.map(g => g.PTS).filter(x => x != null);
  if (pts.length < 6) return { badges: [], highs: {} };
  const last5 = mean(pts.slice(-5)), season = mean(pts), badges = [];
  const diff = last5 - season;
  if (diff >= 3 && last5 >= season * 1.2) badges.push({ cls: 'hot', text: `🔥 Hot: ${last5.toFixed(1)} PPG last 5 (${season.toFixed(1)} season)` });
  else if (diff <= -3 && last5 <= season * 0.8) badges.push({ cls: 'cold', text: `🧊 Cold: ${last5.toFixed(1)} PPG last 5 (${season.toFixed(1)} season)` });
  let run = 0;
  for (let i = games.length - 1; i >= 0; i--) { if ((games[i].PTS ?? 0) >= 20) run++; else break; }
  if (run >= 3) badges.push({ cls: 'streak', text: `${run} straight 20+ point games` });
  const highs = {};
  for (const k of ['PTS', 'REB', 'AST', 'STL', 'BLK', 'FG3M']) {
    let best = null;
    for (const g of games) if (g[k] != null && (!best || g[k] > best[k])) best = g;
    if (best) highs[k] = best;
  }
  return { badges, highs, last5, season };
}
export const badgeEls = badges => badges.map(b => h('span', { class: `pf-badge ${b.cls}` }, b.text));

// Inline SVG sparkline for a list of numbers.
export function sparkline(vals, { w = 120, hgt = 32, color = 'var(--accent)' } = {}) {
  const v = vals.filter(x => x != null);
  if (v.length < 2) return h('span');
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const pts = v.map((x, i) => `${(i / (v.length - 1) * (w - 4) + 2).toFixed(1)},${(hgt - 3 - (x - lo) / span * (hgt - 6)).toFixed(1)}`).join(' ');
  return h('span', { class: 'pf-spark', html: `<svg width="${w}" height="${hgt}" viewBox="0 0 ${w} ${hgt}" role="img" aria-label="trend"><polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/></svg>` });
}

// Precomputed neighbours (data/similar.json); null when unavailable.
let simPromise;
export function loadSimilarFile() {
  simPromise ??= fetch(S.base + 'similar.json').then(r => (r.ok ? r.json() : null)).catch(() => null);
  return simPromise;
}

// Draw a shareable 1200x630 player card on a canvas; returns the canvas.
export function drawShareCard({ p, team, season, row, pct, keys }) {
  const c = document.createElement('canvas'); c.width = 1200; c.height = 630;
  const x = c.getContext('2d');
  const col = /^#?[0-9a-f]{6}$/i.test(team?.color || '') ? (team.color.startsWith('#') ? team.color : '#' + team.color) : '#ff7a1a';
  const g = x.createLinearGradient(0, 0, 1200, 630); g.addColorStop(0, '#0b0e14'); g.addColorStop(1, '#1a2132');
  x.fillStyle = g; x.fillRect(0, 0, 1200, 630);
  x.fillStyle = col; x.fillRect(0, 0, 14, 630);
  x.globalAlpha = 0.18; x.beginPath(); x.arc(1080, 90, 260, 0, 7); x.fill(); x.globalAlpha = 1;
  x.fillStyle = '#eef1f7'; x.font = '700 64px "Barlow Condensed", Impact, sans-serif'; x.textBaseline = 'alphabetic';
  x.fillText(p.name.toUpperCase(), 60, 110);
  x.fillStyle = '#8a94a9'; x.font = '500 26px Inter, system-ui, sans-serif';
  x.fillText([team?.name || row.team, p.pos, season].filter(Boolean).join(' · '), 60, 154);
  ['PTS', 'REB', 'AST'].filter(k => row[k] != null).forEach((k, i) => {
    const bx = 60 + i * 190;
    x.fillStyle = '#eef1f7'; x.font = '700 78px "Barlow Condensed", Impact, sans-serif'; x.fillText(fmtStat(k, row[k]), bx, 270);
    x.fillStyle = '#8a94a9'; x.font = '600 22px Inter, sans-serif'; x.fillText(statLabel(k), bx, 304);
  });
  keys.filter(k => row[k] != null).slice(0, 8).forEach((k, i) => {
    const y = 340 + i * 31, pc = pct(k, row[k]) ?? 0;
    x.fillStyle = '#8a94a9'; x.font = '500 19px Inter, sans-serif'; x.fillText(statLabel(k), 60, y + 16);
    x.fillStyle = '#232b3d'; x.fillRect(190, y, 560, 18);
    x.fillStyle = pc >= 80 ? '#2ee6a6' : pc >= 50 ? '#4cc9f0' : pc >= 25 ? '#ffd166' : '#ff5d6c'; x.fillRect(190, y, 560 * pc / 100, 18);
    x.fillStyle = '#eef1f7'; x.font = '600 19px Inter, sans-serif'; x.fillText(`${fmtStat(k, row[k])}  ·  ${Math.round(pc)}th pct`, 770, y + 16);
  });
  x.fillStyle = '#ff7a1a'; x.font = '700 22px "Barlow Condensed", sans-serif'; x.fillText('THE BASKETBALL INDEX', 60, 606);
  x.fillStyle = '#8a94a9'; x.font = '500 18px Inter, sans-serif'; x.textAlign = 'right';
  x.fillText('Percentiles vs players with 10+ GP', 1140, 606); x.textAlign = 'left';
  return c;
}
export function downloadCanvas(canvas, name) {
  canvas.toBlob(b => {
    if (!b) return;
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(b), download: name });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, 'image/png');
}
