// Game detail page: #/game/<id>?a=AWY&h=HOM[&d=YYYY-MM-DD]
// Data: ESPN's public summary endpoint (box score, plays, win probability) + local season data for context.
// Falls back to a clear message and a local-data matchup when the fetch fails. See game-stats.js for the maths.
import { S, loadStats, loadTeamStats, loadGamelogs } from './data.js';
import { h, norm, fmtStat, withSeason, playerPhoto, emptyState } from './util.js';
import { makeChart } from './charts.js';
import { resolveEspnId, loadEspnSummary, etDay } from './sources.js';
import { parseSummary, playerOfGame, outstandingPerformances, topPerformers, gameScore, seasonDeltas, hotAndCold, scoringRuns, leadStats, momentumSeries, downsample,
  teamMatchup, previewRows, fmtVal, WIN_BONUS, normAbbr, projectGame, vsProjection, outlierPerformances, HOME_EDGE, GAME_SD } from './game-stats.js';

const sgn = (v, d = 1) => (v == null ? '–' : (v > 0 ? '+' : '') + v.toFixed(d));
const localTeam = t => S.teamByAbbr[t.abbr] || S.teamByAbbr[normAbbr(t.abbr)] || null;
const section = (title, note) => h('div', { class: 'section-head' }, h('h3', {}, title), note ? h('span', { class: 'muted small' }, note) : null);

// Local player lookup by (normalised) name, then season row.
function playerIndex() {
  const m = new Map();
  for (const p of S.players || []) m.set(norm(p.name), p);
  return name => m.get(norm(name)) || null;
}
function nameCell(p, byName) {
  const lp = byName(p.name);
  const label = lp ? h('a', { href: withSeason(`#/player/${lp.id}`) }, p.name) : h('span', {}, p.name);
  return h('span', { class: 'row' }, label, p.pos ? h('small', { class: 'muted' }, ' ' + p.pos) : null);
}

// ---------- header ----------
function header(g, info) {
  const side = t => h('div', { class: 'gm-team' + (t.winner ? ' win' : '') },
    t.logo && /^https:\/\//.test(t.logo) ? h('img', { src: t.logo, alt: '', class: 'gm-logo' }) : null,
    h('div', {}, h('div', { class: 'gm-abbr' }, localTeam(t) ? h('a', { href: withSeason(`#/team/${localTeam(t).abbr}`) }, t.abbr) : t.abbr),
      h('div', { class: 'muted small' }, t.record || t.name)),
    h('div', { class: 'gm-score' }, g.status.state === 'pre' ? '–' : t.score ?? '–'));
  const [a, hm] = g.teams;
  const clock = g.status.state === 'live' ? [g.status.period ? `Q${g.status.period}` : '', g.status.clock].filter(Boolean).join(' ') : '';
  return h('div', { class: 'card gm-head ' + g.status.state },
    h('div', { class: 'gm-status' }, g.status.state === 'live' ? h('span', { class: 'livedot' }, '● ') : null,
      g.status.state === 'live' ? 'Live' : g.status.state === 'final' ? 'Final' : 'Scheduled', g.status.detail && g.status.detail !== 'Final' ? ' · ' + g.status.detail : '', clock && !g.status.detail.includes(clock) ? ` · ${clock}` : ''),
    h('div', { class: 'gm-scoreline' }, side(a), h('div', { class: 'gm-at muted' }, '@'), side(hm)),
    lineScore(g),
    info ? h('div', { class: 'muted small' }, info) : null);
}
// Score by quarter (only when ESPN supplied linescores).
function lineScore(g) {
  const n = Math.max(0, ...g.teams.map(t => (t.periods || []).length));
  if (!n || g.status.state === 'pre') return null;
  const lbl = i => (i < 4 ? `Q${i + 1}` : i === 4 ? 'OT' : `${i - 3}OT`);
  return h('div', { class: 'table-wrap' }, h('table', { class: 'stats gm-line' },
    h('thead', {}, h('tr', {}, h('th', {}, ''), Array.from({ length: n }, (_, i) => h('th', { class: 'num' }, lbl(i))), h('th', { class: 'num' }, 'T'))),
    h('tbody', {}, g.teams.map(t => h('tr', {}, h('td', { class: 'name' }, t.abbr), Array.from({ length: n }, (_, i) => h('td', { class: 'num' }, t.periods?.[i] ?? '–')), h('td', { class: 'num' }, h('b', {}, t.score ?? '–')))))));
}

// ---------- team comparison ----------
function teamSection(g, teamRowOf) {
  const [a, hm] = g.teams;
  const rows = teamMatchup(a, hm, teamRowOf);
  if (!rows.length) return null;
  const cell = (r, side) => {
    const v = r[side], sv = r[side + 'Season'];
    return h('span', { class: 'gm-val' + (r.better === side ? ' best' : '') }, fmtVal(v, r.fmt), sv != null ? h('small', { class: 'muted', title: 'Season average' }, ` (avg ${sv.toFixed(1)})`) : null);
  };
  return h('div', { class: 'card' }, h('div', { class: 'gm-cmp' },
    h('div', { class: 'gm-cmp-head' }, h('b', {}, a.abbr), h('span', { class: 'muted small' }, 'Team stats · highlighted = better'), h('b', {}, hm.abbr)),
    rows.map(r => h('div', { class: 'gm-cmp-row' }, cell(r, 'away'), h('span', { class: 'gm-lbl' }, r.label), cell(r, 'home')))));
}

// ---------- Player of the Game + top performers ----------
function potgSection(g, byName, seasonOfPlayer) {
  const pg = playerOfGame(g.teams);
  const final = g.status.state === 'final';
  const out = [];
  if (pg) {
    const p = pg.player, lp = byName(p.name);
    const line = [`${p.PTS} PTS`, p.REB != null ? `${p.REB} REB` : null, p.AST != null ? `${p.AST} AST` : null, p.STL ? `${p.STL} STL` : null, p.BLK ? `${p.BLK} BLK` : null].filter(Boolean).join(' · ');
    out.push(h('div', { class: 'card potg' },
      h('span', { class: 'eyebrow' }, final ? 'Player of the Game' : 'Player of the Game so far'),
      h('div', { class: 'potg-main' }, lp ? playerPhoto(lp, 56, lp.id) : null,
        h('div', {}, h('h3', { class: 'potg-name' }, lp ? h('a', { href: withSeason(`#/player/${lp.id}`) }, p.name) : p.name), h('div', { class: 'muted' }, `${pg.team.name}${p.pos ? ' · ' + p.pos : ''}`), h('div', { class: 'potg-line' }, line)),
        h('div', { class: 'potg-score', title: 'Game Score + winner bonus' }, pg.score.toFixed(1), h('small', { class: 'muted' }, 'POTG score'))),
      h('p', { class: 'muted small' }, `How it is picked: Game Score = PTS + 0.4·FG − 0.7·FGA − 0.4·(FTA−FT) + 0.7·OREB + 0.3·DREB + STL + 0.7·AST + 0.7·BLK − 0.4·PF − TOV, `,
        `plus ${WIN_BONUS} points if the player's team ${final ? 'won' : 'is winning or has won'}. This is this site's own formula, not an official award. Base Game Score: ${pg.base.toFixed(1)}.`)));
  }
  const outs = outstandingPerformances(g.teams);
  if (outs.length) out.push(h('div', { class: 'card' }, h('h4', { class: 'card-title' }, 'Outstanding performances'),
    h('ul', { class: 'gm-list' }, outs.slice(0, 8).map(({ player: p, team: t, tags }) => h('li', {}, nameCell(p, byName), h('span', { class: 'muted small' }, ` ${t.abbr} · ${p.PTS ?? 0} pts, ${p.REB ?? 0} reb, ${p.AST ?? 0} ast · `), tags.map(x => h('span', { class: 'gm-tag' }, x)))))));
  const tops = g.teams.map(t => ({ t, list: topPerformers(t, 3) })).filter(x => x.list.length);
  if (tops.length) out.push(h('div', { class: 'two-col gm-tops' }, tops.map(({ t, list }) => h('div', { class: 'card' }, h('h4', { class: 'card-title' }, `${t.abbr} top performers`),
    h('ol', { class: 'gm-top' }, list.map(({ player: p, gs }) => h('li', {}, nameCell(p, byName), h('span', { class: 'muted small' }, ` ${p.PTS ?? 0} pts, ${p.REB ?? 0} reb, ${p.AST ?? 0} ast`), h('b', { class: 'gm-gs', title: 'Game Score' }, gs.toFixed(1)))))))));
  return out;
}

// ---------- distinguishing features ----------
function hotHand(g, seasonOfPlayer) {
  const all = g.teams.flatMap(t => seasonDeltas(t.players, p => seasonOfPlayer(p)).map(d => ({ ...d, abbr: t.abbr })));
  if (!all.length) return null;
  const { hot, cold } = hotAndCold(all);
  const li = d => h('li', {}, h('b', {}, d.player.name), h('span', { class: 'muted small' }, ` ${d.abbr} · `),
    ['PTS', 'REB', 'AST'].filter(k => d.cats[k]).map(k => h('span', { class: 'gm-delta ' + (d.cats[k].delta >= 0 ? 'up' : 'down'), title: `Tonight ${d.cats[k].tonight}, season avg ${d.cats[k].avg.toFixed(1)}` }, `${sgn(d.cats[k].delta)} ${k}`)));
  if (!hot.length && !cold.length) return h('p', { class: 'muted' }, 'Nobody is far from their season averages yet (threshold: 5 combined PTS+REB+AST).');
  return h('div', { class: 'two-col' },
    h('div', { class: 'card' }, h('h4', { class: 'card-title' }, '🔥 Hot hand'), hot.length ? h('ul', { class: 'gm-list' }, hot.map(li)) : h('p', { class: 'muted small' }, 'No one is well above their average.')),
    h('div', { class: 'card' }, h('h4', { class: 'card-title' }, '🧊 Cold night'), cold.length ? h('ul', { class: 'gm-list' }, cold.map(li)) : h('p', { class: 'muted small' }, 'No one is well below their average.')));
}
function momentum(g) {
  const ms = momentumSeries(g);
  if (!ms) return null;
  const [a, hm] = g.teams;
  const vals = downsample(ms.values, 120);
  const canvas = h('canvas', {});
  const box = h('div', { class: 'chart-box small' }, canvas);
  const isProb = ms.kind === 'winprob';
  queueMicrotask(() => makeChart(canvas, { type: 'line', data: { labels: vals.map((_, i) => i), datasets: [{
    label: isProb ? `${hm.abbr} win probability (%)` : `${hm.abbr} margin`, data: vals.map(v => (isProb ? Math.round(v * 1000) / 10 : v)),
    borderColor: '#ff7a1a', backgroundColor: '#ff7a1a22', fill: true, pointRadius: 0, borderWidth: 2, tension: 0.2 }] },
  options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: true } },
    scales: { x: { display: false }, y: isProb ? { min: 0, max: 100, title: { display: true, text: `← ${a.abbr}   |   ${hm.abbr} →` } } : { title: { display: true, text: `← ${a.abbr} ahead | ${hm.abbr} ahead →` } } } } }));
  return h('div', {}, box, h('p', { class: 'muted small' }, isProb ? `ESPN's win probability for ${hm.name} across the game (start → latest).` : `ESPN did not supply win probability, so this shows the ${hm.abbr} score margin play by play.`));
}
function runsSection(g) {
  const runs = scoringRuns(g.plays, 7, 3);
  const ls = leadStats(g.plays);
  if (!runs.length && !g.plays.length) return null;
  const nm = s => (s === 'away' ? g.teams[0] : g.teams[1]).abbr;
  const when = r => `${r.start.period ? 'Q' + r.start.period + ' ' : ''}${r.start.clock || ''} → ${r.end.period ? 'Q' + r.end.period + ' ' : ''}${r.end.clock || ''}`;
  return h('div', { class: 'card' },
    runs.length ? h('ul', { class: 'gm-list' }, runs.map(r => h('li', {}, h('b', {}, `${nm(r.side)} ${r.pts}-0 run`), h('span', { class: 'muted small' }, ` ${when(r)} · score ${r.from[0]}-${r.from[1]} → ${r.to[0]}-${r.to[1]}`))))
      : h('p', { class: 'muted' }, 'No unanswered run of 7+ points yet.'),
    h('p', { class: 'muted small' }, `Lead changes: ${ls.changes} · ties: ${ls.ties} · biggest lead ${g.teams[0].abbr} ${ls.maxAway}, ${g.teams[1].abbr} ${ls.maxHome}.`));
}

// ---------- pre-game projection ----------
const pctTxt = x => `${Math.round(x * 100)}%`;
function projectionCard(a, hm, proj, actual) {
  if (!proj) return null;
  const bar = h('div', { class: 'gm-prob', role: 'img', 'aria-label': `${a} ${pctTxt(proj.awayWin)}, ${hm} ${pctTxt(proj.homeWin)}` },
    h('span', { class: 'gm-prob-away', style: `width:${(proj.awayWin * 100).toFixed(1)}%` }, `${a} ${pctTxt(proj.awayWin)}`),
    h('span', { class: 'gm-prob-home', style: `width:${(proj.homeWin * 100).toFixed(1)}%` }, `${hm} ${pctTxt(proj.homeWin)}`));
  const favAbbr = proj.homeWin >= 0.5 ? hm : a;
  const lines = [h('div', { class: 'gm-proj' },
    h('div', {}, h('span', { class: 'muted small' }, 'Expected score'), h('div', { class: 'gm-proj-score' }, `${a} ${Math.round(proj.away)} – ${Math.round(proj.home)} ${hm}`)),
    h('div', {}, h('span', { class: 'muted small' }, 'Expected margin'), h('div', { class: 'gm-proj-score' }, `${favAbbr} by ${Math.abs(proj.margin).toFixed(1)}`)),
    h('div', {}, h('span', { class: 'muted small' }, 'Expected total'), h('div', { class: 'gm-proj-score' }, Math.round(proj.total)))), bar];
  const vs = actual && vsProjection(proj, actual.away, actual.home);
  if (vs) {
    const won = vs.winner === 'home' ? hm : vs.winner === 'away' ? a : null;
    const beat = vs.marginDiff > 0 ? hm : a;
    const verdict = !won ? 'Tied so far.'
      : vs.upset ? `${actual.final ? 'Upset' : 'Upset alert'}: ${won} ${actual.final ? 'won' : 'leads'} with only a ${pctTxt(vs.winnerChance)} pre-game chance.`
      : `${won} ${actual.final ? 'won' : 'leads'} as the ${pctTxt(vs.winnerChance)} favourite.`;
    lines.push(h('p', { class: 'gm-verdict' }, h('b', {}, verdict), ' ',
      h('span', { class: 'muted' }, actual.final
        ? `${beat} beat the expected margin by ${Math.abs(vs.marginDiff).toFixed(1)} pts; the total was ${Math.abs(vs.totalDiff).toFixed(0)} pts ${vs.totalDiff >= 0 ? 'above' : 'below'} expectation.`
        : `Game in progress: the margin is ${Math.abs(vs.marginDiff).toFixed(1)} pts better for ${beat} than expected so far. The live chart below tracks ESPN's in-game win probability.`)));
  }
  lines.push(h('p', { class: 'muted small' }, `How it works: this site's own simple model, not betting odds. Each team scores (its offensive rating + the opponent's defensive rating) ÷ 2 per 100 possessions, `,
    `at the two teams' average pace (${proj.poss.toFixed(1)} possessions), plus ${HOME_EDGE} points of home-court edge. `,
    `Win chance assumes real margins vary by about ${GAME_SD} points around the expectation. Ratings: ${S.season} season to date (local data).`));
  return h('div', { class: 'card' }, lines);
}
async function projectionFor(a, hm) {
  const rows = await loadTeamStats(S.season).catch(() => []);
  const row = x => { const t = S.teamByAbbr[x] || S.teamByAbbr[normAbbr(x)]; return t ? rows.find(r => r.TEAM_ID === t.id) : null; };
  return projectGame(row(a), row(hm));
}

// ---------- outliers vs each player's own game log ----------
function outliersSection(list, byName, live) {
  if (!list.length) return h('p', { class: 'muted' }, 'No one is far outside their usual range in this game (2+ standard deviations from their own game log).');
  const li = o => h('li', {}, nameCell(o.player, byName), h('span', { class: 'muted small' }, ` ${o.abbr} · `),
    h('span', { class: 'gm-delta ' + (o.z >= 0 ? 'up' : 'down') }, `${o.tonight} ${o.label}`),
    h('span', { class: 'muted small' }, ` vs ${o.mean.toFixed(1)} avg over ${o.games} games (${o.z >= 0 ? '+' : ''}${o.z.toFixed(1)} SD)`),
    o.best ? h('span', { class: 'gm-tag' }, 'Season high') : o.worst ? h('span', { class: 'gm-tag' }, 'Season low') : null);
  const up = list.filter(o => o.z > 0).slice(0, 6), down = list.filter(o => o.z < 0).slice(0, 4);
  // Mid-game, low numbers are expected (the game isn't over), so only the big nights are shown.
  if (live) return h('div', { class: 'card' }, h('h4', { class: 'card-title' }, '📈 Unusually big so far'), up.length ? h('ul', { class: 'gm-list' }, up.map(li)) : h('p', { class: 'muted small' }, 'None yet.'),
    h('p', { class: 'muted small' }, 'Unusually quiet nights are listed once the game is final.'));
  return h('div', { class: 'two-col' },
    h('div', { class: 'card' }, h('h4', { class: 'card-title' }, '📈 Unusually big'), up.length ? h('ul', { class: 'gm-list' }, up.map(li)) : h('p', { class: 'muted small' }, 'None.')),
    h('div', { class: 'card' }, h('h4', { class: 'card-title' }, '📉 Unusually quiet'), down.length ? h('ul', { class: 'gm-list' }, down.map(li)) : h('p', { class: 'muted small' }, 'None.')));
}

// ---------- box score ----------
function boxTable(t, byName) {
  const cols = [['MIN', p => p.MIN], ['PTS', p => p.PTS], ['REB', p => p.REB], ['AST', p => p.AST], ['STL', p => p.STL], ['BLK', p => p.BLK], ['TOV', p => p.TOV],
    ['FG', p => (p.FGA != null ? `${p.FGM}-${p.FGA}` : null)], ['3P', p => (p.FG3A != null ? `${p.FG3M}-${p.FG3A}` : null)], ['FT', p => (p.FTA != null ? `${p.FTM}-${p.FTA}` : null)], ['PF', p => p.PF], ['+/-', p => p.PM], ['GmSc', p => gameScore(p)]];
  const fmt = (l, v) => (v == null ? '–' : l === 'GmSc' ? v.toFixed(1) : l === '+/-' && v > 0 ? '+' + v : v);
  const ps = [...t.players].sort((x, y) => (y.starter - x.starter) || ((y.MIN ?? -1) - (x.MIN ?? -1)));
  return h('div', { class: 'card' }, h('h4', { class: 'card-title' }, `${t.name} box score`), h('div', { class: 'table-wrap' }, h('table', { class: 'stats gm-box' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Player'), cols.map(([l]) => h('th', { class: 'num' }, l)))),
    h('tbody', {}, ps.map(p => p.dnp
      ? h('tr', { class: 'dnp' }, h('td', { class: 'name' }, nameCell(p, byName)), h('td', { colspan: cols.length, class: 'muted small' }, p.reason || 'Did not play'))
      : h('tr', {}, h('td', { class: 'name' }, nameCell(p, byName), p.starter ? h('small', { class: 'muted' }, ' ★') : null), cols.map(([l, f]) => h('td', { class: 'num' }, fmt(l, f(p))))))))));
}

// ---------- previews / local fallback ----------
async function localMatchup(a, hm) {
  const rows = await loadTeamStats(S.season);
  const byAbbr = x => { const t = S.teamByAbbr[x]; return t ? rows.find(r => r.TEAM_ID === t.id) : null; };
  const ra = byAbbr(a), rh = byAbbr(hm);
  const pr = previewRows(ra, rh);
  if (!pr.length) return h('p', { class: 'muted' }, `No local season data for ${a} / ${hm} in ${S.season}.`);
  const f = (r, v) => (v == null ? '–' : r.key === 'W_PCT' ? v.toFixed(3).replace(/^0/, '') : v.toFixed(r.d));
  return h('div', { class: 'card' }, h('div', { class: 'gm-cmp' },
    h('div', { class: 'gm-cmp-head' }, h('b', {}, a), h('span', { class: 'muted small' }, `${S.season} season averages (local data)`), h('b', {}, hm)),
    pr.map(r => h('div', { class: 'gm-cmp-row' }, h('span', { class: 'gm-val' + (r.better === 'away' ? ' best' : '') }, f(r, r.away)), h('span', { class: 'gm-lbl' }, r.label), h('span', { class: 'gm-val' + (r.better === 'home' ? ' best' : '') }, f(r, r.home))))));
}
async function fallback(root, why, a, hm) {
  root.append(h('div', { class: 'card gm-warn' }, h('b', {}, 'Live game details are unavailable right now.'),
    h('p', { class: 'muted small' }, `${why}. ESPN's public endpoint may be blocked, offline or have no data for this game. Showing local season data instead.`),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => location.reload() }, '↻ Retry'), h('a', { class: 'btn btn-ghost', href: withSeason('#/live') }, '← Back to Live'))));
  if (a && hm) root.append(section(`${a} @ ${hm}`, 'Season matchup from local data'), await localMatchup(a, hm));
}

export async function renderGame(root, rawId, query) {
  let id = String(rawId ?? ''); try { id = decodeURIComponent(id); } catch { /* keep raw */ }
  const q = query || new URLSearchParams();
  const a = (q.get('a') || '').toUpperCase(), hm = (q.get('h') || '').toUpperCase(), day = q.get('d') || '';
  root.append(h('div', { class: 'page-head' }, h('div', {}, h('span', { class: 'eyebrow' }, 'Game'), h('h2', {}, a && hm ? `${a} @ ${hm}` : 'Game details')),
    h('a', { class: 'btn btn-ghost', href: withSeason('#/live') }, '← Live')));
  let g;
  try {
    const eid = await resolveEspnId(id, a, hm, day);
    if (!eid) throw new Error('Could not find this game on ESPN');
    g = parseSummary(await loadEspnSummary(eid));
  } catch (e) { await fallback(root, e.message || 'Request failed', a, hm); return; }

  const [rowsP, teamRows] = await Promise.all([loadStats(S.season).catch(() => []), loadTeamStats(S.season).catch(() => [])]);
  const byName = playerIndex();
  const statByPid = new Map((rowsP || []).map(r => [r.PLAYER_ID, r]));
  const seasonOfPlayer = p => { const lp = byName(p.name); return lp ? statByPid.get(lp.id) || null : null; };
  const teamRowOf = t => { const lt = localTeam(t); return lt ? teamRows.find(r => r.TEAM_ID === lt.id) || null : null; };
  const [away, home] = g.teams;
  const info = [g.venue, g.attendance ? `${g.attendance.toLocaleString()} attendance` : null].filter(Boolean).join(' · ');
  root.append(header(g, info));

  const proj = await projectionFor(away?.abbr || a, home?.abbr || hm);
  if (g.status.state === 'pre' && !away?.players.length) {
    const pc = projectionCard(away?.abbr || a, home?.abbr || hm, proj, null);
    if (pc) root.append(section('Projection', 'Expected score and win chance'), pc);
    const pr = await localMatchup(away?.abbr || a, home?.abbr || hm);
    root.append(section('Preview', `${S.season} season matchup from local data; the box score appears at tip-off`), pr);
    return;
  }
  const potg = potgSection(g, byName, seasonOfPlayer);
  const pc = projectionCard(away.abbr, home.abbr, proj, { away: away.score, home: home.score, final: g.status.state === 'final' });
  if (pc) root.append(section('Projection vs result', 'Expected score and win chance before tip-off'), pc);
  if (potg.length) root.append(section('Standouts'), ...potg);
  const cmp = teamSection(g, teamRowOf);
  if (cmp) root.append(section('Team stats', 'Side by side; (avg) is the local season average where available'), cmp);
  const mom = momentum(g);
  if (mom) root.append(section('Win probability'), mom);
  // Outliers against each player's own game log when local game logs exist; otherwise the simpler season-average comparison.
  const logs = S.meta.has_gamelogs === false ? null : await loadGamelogs(S.season).catch(() => null);
  const gameDay = etDay(g.date) || day;
  if (logs && logs.size) {
    const logsOf = p => { const lp = byName(p.name); return lp ? (logs.get(lp.id) || []).filter(r => !gameDay || r.GAME_DATE < gameDay) : []; };
    const outs = g.teams.flatMap(t => outlierPerformances(t.players, logsOf).map(o => ({ ...o, abbr: t.abbr })));
    root.append(section('Outlier performances', `Tonight against each player’s own ${S.season} game log (10+ min, 5+ earlier games)`), outliersSection(outs, byName, g.status.state === 'live'));
  } else {
    const hot = hotHand(g, seasonOfPlayer);
    if (hot) root.append(section('Tonight vs season average', 'Points + rebounds + assists against each player’s season averages (players with 10+ min)'), hot);
  }
  const runs = runsSection(g);
  if (runs) root.append(section('Biggest scoring runs', 'Unanswered points, from play-by-play'), runs);
  root.append(section('Box score'), h('div', { class: 'gm-boxes' }, g.teams.map(t => boxTable(t, byName))));
  if (g.status.state === 'live') root.append(h('p', { class: 'muted small' }, 'Live games do not auto-refresh. ', h('a', { href: '', onclick: e => { e.preventDefault(); location.reload(); } }, 'Reload')));
  root.append(h('p', { class: 'muted small' }, 'Game data courtesy of ESPN’s unofficial public API. Not affiliated with the NBA or ESPN.'));
}
