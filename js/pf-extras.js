// Home page v2 building blocks (pf-*): storylines, player of the moment, stat of the day, similarity teaser, hero backdrop.
// Every function tolerates missing data and returns null (or an empty result) rather than throwing.
import { h, playerPhoto, fmtStat, statLabel } from './util.js';
import { similarity } from './data.js';
import { percentiler, pctColor, sparkline } from './pf-lib.js';

const num = x => typeof x === 'number' && Number.isFinite(x);
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const pHref = r => `#/player/${r.PLAYER_ID}`;
const qualified = rows => (rows || []).filter(r => r && r.p && !r.p.stub && num(r.GP) && r.GP >= 10);
// Days since epoch (UTC) so the daily rotation is identical for everyone on a given date.
export const dayNumber = (d = new Date()) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);

// CSS-only animated backdrop: drifting gradient blobs, a bouncing ball and court lines. Purely decorative.
export function heroBackdrop() {
  return h('div', { class: 'pf-hero-bg', 'aria-hidden': 'true' },
    h('i', { class: 'pf-blob b1' }), h('i', { class: 'pf-blob b2' }), h('i', { class: 'pf-blob b3' }),
    h('span', { class: 'pf-court' }), h('span', { class: 'pf-ball' }));
}

// Per-player recent-form summaries from the game logs (logs: Map id -> games sorted by date).
export function formList(rows, logs) {
  const byId = new Map((rows || []).map(r => [r.PLAYER_ID, r]));
  const out = [];
  if (!logs || typeof logs[Symbol.iterator] !== 'function') return out;
  for (const [id, games] of logs) {
    const row = byId.get(id);
    if (!row || !row.p || row.p.stub || !Array.isArray(games) || games.length < 8) continue;
    const pts = games.map(g => g.PTS).filter(num);
    if (pts.length < 8) continue;
    const last5 = games.slice(-5);
    const l5 = mean(last5.map(g => g.PTS).filter(num));
    const sea = mean(pts);
    if (l5 == null || sea == null) continue;
    let run = 0;
    for (let i = games.length - 1; i >= 0; i--) { if (num(games[i].PTS) && games[i].PTS >= 20) run++; else break; }
    const comp = g => (g.PTS ?? 0) + 1.2 * (g.REB ?? 0) + 1.5 * (g.AST ?? 0);
    out.push({ row, games, pts: pts.slice(-10), l5, sea, d: l5 - sea, run,
      l5r: mean(last5.map(g => g.REB).filter(num)), l5a: mean(last5.map(g => g.AST).filter(num)),
      comp5: mean(last5.map(comp)), compS: mean(games.map(comp)) });
  }
  return out;
}

// "Today's storylines": 3-5 short headlines derived from real numbers. Falls back to season leaders when no logs.
export function storylines(rows, forms) {
  const q = qualified(rows), items = [];
  const f = forms || [];
  const hot = f.filter(x => x.sea >= 10 && x.l5 >= 15).sort((a, b) => b.d - a.d)[0];
  if (hot) items.push({ tag: 'Heating up', text: `${hot.row.p.name} is averaging ${hot.l5.toFixed(1)} over their last 5, up ${hot.d.toFixed(1)} on the season.`, href: pHref(hot.row), spark: hot.pts });
  const streak = f.filter(x => x.run >= 3).sort((a, b) => b.run - a.run)[0];
  if (streak) items.push({ tag: 'Streak', text: `${streak.row.p.name} has scored 20+ in ${streak.run} straight games.`, href: pHref(streak.row), spark: streak.pts });
  const cold = f.filter(x => x.sea >= 18).sort((a, b) => a.d - b.d)[0];
  if (cold && cold.d <= -3) items.push({ tag: 'Cold spell', text: `${cold.row.p.name} is down to ${cold.l5.toFixed(1)} over 5 games vs ${cold.sea.toFixed(1)} on the season.`, href: pHref(cold.row), spark: cold.pts });
  // Biggest single game among the recent logs.
  let best = null, last = '';
  for (const x of f) for (const g of x.games.slice(-3)) if (g && g.GAME_DATE > last) last = g.GAME_DATE;
  for (const x of f) for (const g of x.games.slice(-3)) {
    if (!g || !num(g.PTS) || !last || g.GAME_DATE < last) continue;
    if (!best || g.PTS > best.g.PTS) best = { g, row: x.row };
  }
  if (best) items.push({ tag: `Latest night (${best.g.GAME_DATE.slice(5)})`, text: `${best.row.p.name} led the way with ${best.g.PTS} pts${num(best.g.REB) ? `, ${best.g.REB} reb` : ''}${num(best.g.AST) ? `, ${best.g.AST} ast` : ''} ${best.g.MATCHUP ? `(${best.g.MATCHUP})` : ''}.`, href: pHref(best.row) });
  const top = q.filter(r => num(r.PTS)).sort((a, b) => b.PTS - a.PTS)[0];
  if (top && items.length < 5) items.push({ tag: 'Scoring race', text: `${top.p.name} leads the league at ${top.PTS.toFixed(1)} points per game.`, href: pHref(top) });
  const ast = q.filter(r => num(r.AST)).sort((a, b) => b.AST - a.AST)[0];
  if (ast && items.length < 5) items.push({ tag: 'Playmaking', text: `${ast.p.name} tops the assist chart with ${ast.AST.toFixed(1)} per game.`, href: pHref(ast) });
  return items.slice(0, 5);
}

export function storylineStrip(items) {
  if (!items || !items.length) return null;
  return h('div', { class: 'pf-stories' }, items.map(s =>
    h('a', { class: 'card hover pf-story', href: s.href },
      h('span', { class: 'pf-story-tag' }, s.tag),
      h('span', { class: 'pf-story-text' }, s.text),
      s.spark ? sparkline(s.spark, { w: 90, hgt: 22 }) : null)));
}

// Small radar chart (inline SVG) from percentile values 0-100 for the given keys.
export function miniRadar(rows, row, keys, size = 190) {
  const pct = percentiler(rows);
  const ks = keys.filter(k => num(row[k]));
  if (ks.length < 3) return null;
  const c = size / 2, R = size / 2 - 26, n = ks.length;
  const pt = (i, f) => { const a = -Math.PI / 2 + (i / n) * Math.PI * 2; return [c + Math.cos(a) * R * f, c + Math.sin(a) * R * f]; };
  const f = (p) => p.map(v => v.toFixed(1)).join(',');
  const rings = [0.33, 0.66, 1].map(k => `<polygon points="${ks.map((_, i) => f(pt(i, k))).join(' ')}" fill="none" stroke="currentColor" stroke-opacity=".18"/>`).join('');
  const axes = ks.map((_, i) => `<line x1="${c}" y1="${c}" x2="${f(pt(i, 1)).split(',')[0]}" y2="${f(pt(i, 1)).split(',')[1]}" stroke="currentColor" stroke-opacity=".15"/>`).join('');
  const shape = ks.map((k, i) => f(pt(i, Math.max(0.04, (pct(k, row[k]) ?? 0) / 100)))).join(' ');
  const labels = ks.map((k, i) => { const [x, y] = pt(i, 1.2); return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-size="10" fill="currentColor" fill-opacity=".7">${statLabel(k).replace(/[<>&]/g, '')}</text>`; }).join('');
  return h('span', { class: 'pf-mini-radar', html: `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Percentile radar">${rings}${axes}<polygon points="${shape}" fill="var(--accent)" fill-opacity=".35" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>${labels}</svg>` });
}

// "Player of the moment": best recent all-round form among regulars.
export function spotlight(rows, forms) {
  const cand = (forms || []).filter(x => x.compS != null && x.compS >= 15 && x.comp5 != null);
  if (!cand.length) return null;
  // Reward high recent output and improvement over the season norm.
  const score = x => x.comp5 + Math.max(0, x.comp5 - x.compS);
  const x = cand.sort((a, b) => score(b) - score(a))[0];
  const row = x.row, pct = percentiler(rows);
  const stat = (v, lab) => h('div', { class: 'pf-spot-stat' }, h('b', {}, num(v) ? v.toFixed(1) : '–'), h('span', {}, lab));
  const radar = miniRadar(rows, row, ['PTS', 'REB', 'AST', 'STL', 'BLK', 'TS_PCT']);
  const ts = pct('TS_PCT', row.TS_PCT);
  return h('a', { class: 'card hover pf-spot', href: pHref(row) },
    h('div', { class: 'pf-spot-main' },
      h('span', { class: 'pf-eyebrow' }, 'Player of the moment'),
      h('div', { class: 'row pf-spot-who' }, playerPhoto(row.p, 72, row.PLAYER_ID),
        h('div', {}, h('h3', {}, row.p.name), h('span', { class: 'muted' }, [row.team, row.p.pos].filter(Boolean).join(' · ')))),
      h('div', { class: 'pf-spot-stats' }, stat(x.l5, 'PTS L5'), stat(x.l5r, 'REB L5'), stat(x.l5a, 'AST L5')),
      h('p', { class: 'muted small' }, `Season average: ${num(row.PTS) ? row.PTS.toFixed(1) : '–'} pts. ${ts != null ? `Efficiency ranks in the ${Math.round(ts)}th percentile (TS%).` : ''}`),
      h('div', { class: 'pf-spot-spark' }, sparkline(x.pts, { w: 180, hgt: 34, color: pctColor(80) }), h('span', { class: 'muted small' }, 'points, last 10 games'))),
    radar ? h('div', { class: 'pf-spot-radar' }, radar, h('span', { class: 'muted small' }, 'Percentile vs league')) : null);
}

// "Stat of the day": rotates by date through a list of generators; skips any that lack data.
export function statOfDay(rows, date = new Date()) {
  const q = qualified(rows);
  if (q.length < 10) return null;
  const maxBy = (arr, k) => arr.filter(r => num(r[k])).sort((a, b) => b[k] - a[k])[0];
  const gens = [
    () => { const r = maxBy(q.filter(r => num(r.PTS) && r.PTS >= 15), 'TS_PCT'); return r && { big: fmtStat('TS_PCT', r.TS_PCT) + '%', label: 'True shooting', text: `The most efficient 15+ PPG scorer is ${r.p.name} (${r.PTS.toFixed(1)} ppg).`, r }; },
    () => { const r = maxBy(q, 'STL'); return r && { big: r.STL.toFixed(1), label: 'Steals per game', text: `${r.p.name} leads the league in thefts.`, r }; },
    () => { const r = maxBy(q, 'BLK'); return r && { big: r.BLK.toFixed(1), label: 'Blocks per game', text: `${r.p.name} is the league's top shot-blocker.`, r }; },
    () => { const r = maxBy(q.filter(r => num(r.AST) && r.AST >= 4), 'AST_TO'); return r && { big: r.AST_TO.toFixed(1), label: 'Assist-to-turnover', text: `${r.p.name} takes care of the ball best among 4+ APG playmakers (${r.AST.toFixed(1)} ast).`, r }; },
    () => { const r = maxBy(q, 'FG3M'); return r && { big: r.FG3M.toFixed(1), label: '3-pointers per game', text: `${r.p.name} makes more threes a night than anyone.`, r }; },
    () => { const r = maxBy(q.filter(r => num(r.MIN) && r.MIN >= 20), 'USG_PCT'); return r && { big: fmtStat('USG_PCT', r.USG_PCT) + '%', label: 'Usage rate', text: `${r.p.name} finishes the highest share of their team's possessions.`, r }; },
    () => { const r = maxBy(q, 'REB'); return r && { big: r.REB.toFixed(1), label: 'Rebounds per game', text: `${r.p.name} owns the glass.`, r }; },
    () => { const r = q.filter(r => num(r.AGE) && num(r.PTS) && r.PTS >= 15).sort((a, b) => a.AGE - b.AGE)[0]; return r && { big: String(Math.round(r.AGE)), label: 'Years old', text: `${r.p.name} is the youngest 15+ PPG scorer (${r.PTS.toFixed(1)} ppg).`, r }; },
  ];
  const start = ((dayNumber(date) % gens.length) + gens.length) % gens.length;
  for (let i = 0; i < gens.length; i++) {
    let g = null;
    try { g = gens[(start + i) % gens.length](); } catch { g = null; }
    if (g && g.r) {
      return h('a', { class: 'card hover pf-sotd', href: pHref(g.r) },
        h('span', { class: 'pf-eyebrow' }, 'Stat of the day'),
        h('div', { class: 'pf-sotd-big' }, g.big),
        h('div', { class: 'pf-sotd-label' }, g.label),
        h('p', {}, g.text),
        h('div', { class: 'row' }, playerPhoto(g.r.p, 36, g.r.PLAYER_ID), h('span', { class: 'muted small' }, g.r.p.name)));
    }
  }
  return null;
}

// "Find your next favourite player": picks a daily star and shows their closest statistical neighbours.
export function similarTeaser(rows, date = new Date()) {
  const stars = qualified(rows).filter(r => num(r.PTS) && num(r.MIN) && r.MIN >= 25).sort((a, b) => b.PTS - a.PTS).slice(0, 25);
  if (!stars.length) return null;
  const target = stars[((dayNumber(date) % stars.length) + stars.length) % stars.length];
  let sims = [];
  try { sims = similarity(rows, target.PLAYER_ID, 4); } catch { sims = []; }
  if (!sims.length) return null;
  const link = `#/players?similar=${encodeURIComponent(target.p.name)}&sort=SIM&dir=desc`;
  return h('div', { class: 'card pf-sim' },
    h('span', { class: 'pf-eyebrow' }, 'Find your next favourite player'),
    h('h3', {}, 'Love ', h('a', { href: pHref(target) }, target.p.name), '? Try these'),
    h('div', { class: 'pf-sim-list' }, sims.map(s => h('a', { class: 'pf-sim-item', href: pHref(s.row) },
      playerPhoto(s.row.p, 40, s.row.PLAYER_ID), h('b', {}, s.row.p.name), h('span', { class: 'muted small' }, `${Math.round(s.score)}% match`)))),
    h('a', { class: 'btn', href: link }, `See everyone similar to ${target.p.name} →`));
}
