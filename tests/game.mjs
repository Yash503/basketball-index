// node tests/game.mjs : tests js/game-stats.js (pure parsing/maths) and the game page (js/game.js, js/sources.js) in jsdom
// against a hand-built ESPN summary payload in tests/fixtures/espn-summary.json. No network: fetch is stubbed.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url'; import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { JSDOM } = createRequire(path.join(ROOT, 'package.json'))('jsdom');
const dom = new JSDOM('<!doctype html><body></body>'); globalThis.document = dom.window.document; globalThis.window = dom.window;
const FIX = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/espn-summary.json'), 'utf8'));
let espnMode = 'ok'; // 'ok' serves the fixture, 'fail' returns HTTP 500
globalThis.fetch = async u => {
  u = String(u);
  if (/espn\.com/.test(u)) return espnMode === 'ok' && /summary\?event=/.test(u) ? { ok: true, json: async () => FIX } : { ok: false, status: 500 };
  const f = path.join(ROOT, 'data-sample', u.replace(/^\.?\/?(data-sample\/)?/, ''));
  return fs.existsSync(f) ? { ok: true, json: async () => JSON.parse(fs.readFileSync(f, 'utf8')) } : { ok: false, status: 404 };
};
const G = await import(pathToFileURL(path.join(ROOT, 'js/game-stats.js')));
let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const near = (a, b, e = 0.01) => a != null && Math.abs(a - b) < e;

// ---- parsing ----
ok(JSON.stringify(G.parseMadeAtt('8-17')) === '[8,17]' && G.parseMadeAtt('--')[0] === null && G.parseMadeAtt(undefined)[1] === null, 'parseMadeAtt');
const g = G.parseSummary(FIX);
ok(g.status.state === 'final' && g.teams.length === 2, 'status + two teams');
ok(g.teams[0].side === 'away' && g.teams[0].abbr === 'GSW' && g.teams[1].abbr === 'NYK', 'away first, ESPN tricodes mapped to NBA (GS->GSW, NY->NYK)');
ok(g.teams[0].score === 98 && g.teams[1].score === 104 && g.teams[1].winner === true && g.teams[0].winner === false, 'scores and winner');
ok(g.teams[0].players.length === 3 && g.teams[1].players.length === 2, 'players per team');
const steph = g.teams[0].players[0];
ok(steph.PTS === 33 && steph.FGM === 12 && steph.FGA === 26 && steph.FG3M === 6 && steph.FTA === 3 && steph.TOV === 4 && steph.PM === -6, 'player row parsed from labels');
ok(g.teams[0].players[2].dnp === true && g.teams[0].players[2].reason === "COACH'S DECISION", 'DNP flagged');
ok(near(g.teams[0].totals.FG_PCT, 0.429, 0.001) && g.teams[0].totals.FGM === 36 && g.teams[0].totals.REB === 40 && g.teams[0].totals.PAINT === 40, 'team totals (GS)');
ok(near(g.teams[1].totals.FG3_PCT, 0.4, 0.001) && g.teams[1].totals.FG3M === 4, 'team totals fall back to player sums when ESPN omits a line');
ok(g.winProb.length === 5 && g.plays.length === 13 && g.venue === 'Madison Square Garden' && g.attendance === 19812 && g.leaders[0].team === 'NYK', 'winprob, plays, venue, leaders');

// ---- Player of the Game ----
ok(near(G.gameScore(g.teams[1].players[0]), 27.3), 'Game Score formula (Jalen Test = 27.3)');
ok(near(G.gameScore(steph), 21.5), 'Game Score (Steph Sample = 21.5)');
ok(G.gameScore(g.teams[0].players[2]) === null, 'Game Score null for DNP');
const pg = G.playerOfGame(g.teams);
ok(pg.player.name === 'Jalen Test' && near(pg.score, 27.3 + G.WIN_BONUS) && near(pg.base, 27.3), 'POTG = Jalen Test with winner bonus');
const loser = g.teams.map(t => ({ ...t, winner: false }));
ok(G.playerOfGame(loser).player.name === 'Jalen Test' && G.playerOfGame([]) === null, 'POTG without bonus, and empty -> null');
const tp = G.topPerformers(g.teams[0], 5);
ok(tp.length === 2 && tp[0].player.name === 'Steph Sample' && tp[1].gs < 0, 'top performers sorted, DNP excluded');

// ---- outstanding performances ----
const op = G.outstandingPerformances(g.teams);
ok(Array.isArray(op) && op.every(x => x.tags.length && x.player && x.team) && op.every((x, i) => i === 0 || op[i - 1].tags.length >= x.tags.length), 'outstanding performances tagged and sorted');
const fake = [{ abbr: 'X', players: [{ name: 'Big', PTS: 31, REB: 12, AST: 11, STL: 5, BLK: 0, FGM: 12, FGA: 18, FG3M: 5, FTM: 2, FTA: 2, MIN: 38 }, { name: 'Out', dnp: true }, { name: 'Quiet', PTS: 4 }] }];
const fo = G.outstandingPerformances(fake);
ok(fo.length === 1 && ['30+ points', 'Triple-double', '5 steals', '5 threes'].every(t => fo[0].tags.includes(t)), 'fake line gets 30+, triple-double, steals, threes tags');
ok(G.outstandingPerformances([]).length === 0 && G.outstandingPerformances(null).length === 0, 'outstanding: empty/null safe');
ok(Array.isArray(g.teams[0].periods), 'linescore periods parsed (array, maybe empty)');

// ---- tonight vs season ----
const AVG = { 'Jalen Test': { PTS: 20, REB: 5, AST: 4 }, 'Steph Sample': { PTS: 33, REB: 4, AST: 7 }, 'Cold Guy': { PTS: 18, REB: 6, AST: 4 } };
const dl = G.seasonDeltas(g.teams.flatMap(t => t.players), p => AVG[p.name] || null);
ok(dl.length === 3 && dl[0].player.name === 'Jalen Test' && near(dl[0].total, 15) && near(dl[0].cats.PTS.delta, 10), 'deltas sorted, no season row -> skipped');
ok(near(dl.at(-1).total, -23), 'cold player has negative delta');
const hc = G.hotAndCold(dl);
ok(hc.hot.length === 1 && hc.hot[0].player.name === 'Jalen Test' && hc.cold.length === 1 && hc.cold[0].player.name === 'Cold Guy', 'hot and cold picks');
ok(G.seasonDeltas(g.teams[0].players, () => null).length === 0, 'no season data -> empty');

// ---- runs ----
const runs = G.scoringRuns(g.plays);
ok(runs.length === 3 && runs[0].side === 'away' && runs[0].pts === 10 && runs[1].side === 'home' && runs[1].pts === 8 && runs[2].pts === 7, 'scoring runs 10-0 away, 8-0 home, 7-0 home');
ok(runs[0].from.join('-') === '5-9' && runs[0].to.join('-') === '15-9' && runs[0].start.clock === '9:00', 'run start/end scores and clock');
ok(G.scoringRuns(g.plays, 11).length === 0 && G.scoringRuns([]).length === 0 && G.scoringRuns(null).length === 0, 'min size filter, empty and null plays');
const ls = G.leadStats(g.plays);
ok(ls.changes === 2 && ls.ties === 1 && ls.maxHome === 7 && ls.maxAway === 6, 'lead changes, ties, biggest leads');

// ---- momentum + matchup ----
ok(G.momentumSeries(g).kind === 'winprob' && G.momentumSeries({ winProb: [], plays: g.plays }).kind === 'margin' && G.momentumSeries({ winProb: [], plays: [] }) === null, 'momentum series and fallbacks');
ok(G.downsample([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4).join() === '1,4,7,10' && G.downsample([1, 2], 5).length === 2, 'downsample keeps endpoints');
const m = G.teamMatchup(g.teams[0], g.teams[1], t => (t.abbr === 'NYK' ? { REB: 44.1, AST: 25.3 } : null));
const row = k => m.find(r => r.key === k);
ok(row('FG_PCT').better === 'home' && row('TOV').better === 'home' && row('REB').better === 'home', 'matchup winners (turnovers: lower is better)');
ok(row('REB').homeSeason === 44.1 && row('REB').awaySeason === null && !row('LEAD'), 'season context only where known; empty stats omitted');
ok(G.fmtVal(0.4286, 'pct') === '42.9%' && G.fmtVal(null, 'int') === '–', 'fmtVal');
const pv = G.previewRows({ W_PCT: 0.6, DEF_RATING: 110, PTS: 115 }, { W_PCT: 0.5, DEF_RATING: 112, PTS: 118 });
ok(pv.find(r => r.key === 'W_PCT').better === 'away' && pv.find(r => r.key === 'DEF_RATING').better === 'away' && pv.find(r => r.key === 'PTS').better === 'home', 'previewRows (lower defensive rating is better)');
ok(G.previewRows(null, null).length === 0, 'previewRows with no data');

// ---- defensive parsing / failure ----
let threw = 0; for (const bad of [null, undefined, 'x', {}, { boxscore: {} }]) { try { G.parseSummary(bad); } catch (e) { threw++; } }
ok(threw === 5, 'parseSummary throws a clear error on empty/garbage payloads');
const thin = G.parseSummary({ header: { competitions: [{ competitors: [{ homeAway: 'away', team: { abbreviation: 'GS' } }, { homeAway: 'home', team: { abbreviation: 'NY' } }] }] } });
ok(thin.status.state === 'pre' && thin.teams.length === 2 && thin.teams[0].players.length === 0 && G.playerOfGame(thin.teams) === null && thin.plays.length === 0, 'thin (scheduled) payload parses without players');

// ---- projection model ----
ok(near(G.normCdf(0), 0.5, 1e-6) && near(G.normCdf(1.96), 0.975, 1e-3) && near(G.normCdf(-1), 0.1587, 1e-3), 'normCdf');
const even = G.projectGame({ OFF_RATING: 112, DEF_RATING: 112, PACE: 100 }, { OFF_RATING: 112, DEF_RATING: 112, PACE: 100 });
ok(near(even.margin, G.HOME_EDGE) && near(even.total, 224) && even.homeWin > 0.5 && near(even.homeWin + even.awayWin, 1), 'equal teams: home edge only, total = pace × rating');
const strong = G.projectGame({ OFF_RATING: 120, DEF_RATING: 105, PACE: 98 }, { OFF_RATING: 108, DEF_RATING: 116, PACE: 102 });
ok(strong.margin < -8 && strong.awayWin > 0.75 && near(strong.poss, 100), 'much better away team is a big favourite; pace averaged');
ok(G.projectGame({ OFF_RATING: 110 }, { OFF_RATING: 110, DEF_RATING: 110 }) === null, 'projection needs both ratings for both teams');
const vs = G.vsProjection(even, 110, 100); // away wins against an (even) home favourite
ok(vs.upset && vs.winner === 'away' && near(vs.marginDiff, -10 - G.HOME_EDGE) && near(vs.winnerChance, even.awayWin), 'vsProjection: upset and margin difference');
ok(G.vsProjection(null, 1, 2) === null && G.vsProjection(even, null, 2) === null, 'vsProjection needs a projection and both scores');

// ---- outliers vs own game log ----
const hist = Array.from({ length: 10 }, (_, i) => ({ PTS: 18 + (i % 3) - 1, REB: 5, AST: 4, FG3M: 2, STL: 1, BLK: 0 }));
const outs = G.outlierPerformances([
  { name: 'Big', MIN: 34, PTS: 38, REB: 5, AST: 4, FG3M: 2, STL: 1, BLK: 0 },  // +20 pts: flagged, season high
  { name: 'Same', MIN: 30, PTS: 19, REB: 6, AST: 5, FG3M: 3, STL: 1, BLK: 1 }, // small moves: not flagged
  { name: 'Quiet', MIN: 30, PTS: 4, REB: 5, AST: 4, FG3M: 0, STL: 1, BLK: 0 }, // -14 pts: flagged low
  { name: 'Bench', MIN: 6, PTS: 40 },                                          // under 10 min: skipped
  { name: 'New', MIN: 30, PTS: 40 },                                           // too few games: skipped
], p => (p.name === 'New' ? hist.slice(0, 3) : hist));
ok(outs.length === 2 && outs[0].player.name === 'Big' && outs[0].stat === 'PTS' && outs[0].z > 2 && outs[0].best, 'outlier: big night flagged as season high');
ok(outs[1].player.name === 'Quiet' && outs[1].z < -2 && outs[1].worst, 'outlier: quiet night flagged low');

// ---- page + sources (jsdom, stubbed fetch) ----
const D = await import(pathToFileURL(path.join(ROOT, 'js/data.js')));
const Src = await import(pathToFileURL(path.join(ROOT, 'js/sources.js')));
const Page = await import(pathToFileURL(path.join(ROOT, 'js/game.js')));
await D.init(); D.S.season = '2026-27';
ok(Src.isNbaId('0022600123') && !Src.isNbaId('401810000'), 'NBA vs ESPN id detection');
ok(/^#\/game\/0022600123\?a=GSW&h=NYK&d=2026-12-12$/.test(Src.gameHref({ id: '0022600123', start: '2026-12-13T00:30:00Z', away: { abbr: 'GSW' }, home: { abbr: 'NYK' } })), 'gameHref format');
const board = { games: [{ id: '401', away: { abbr: 'GSW' }, home: { abbr: 'NYK' } }, { id: '402', away: { abbr: 'LAL' }, home: { abbr: 'BOS' } }] };
ok(Src.matchEspnEvent(board, 'GSW', 'NYK') === '401' && Src.matchEspnEvent(board, 'BOS', 'LAL') === '402' && Src.matchEspnEvent(board, 'MIA', 'DEN') === null, 'matchEspnEvent by team pair');
ok(await Src.resolveEspnId('401810000', 'A', 'B', '') === '401810000', 'ESPN ids pass through');
const synth = Src.gameHref({ id: '2026-12-13_NYK-GSW', date: '2026-12-13', away: { abbr: 'GSW' }, home: { abbr: 'NYK' } });
ok(synth.includes('#/game/2026-12-13_NYK-GSW?') && synth.includes('d=2026-12-13') && !synth.includes('%7C'), 'gameHref: synthetic local id has no pipe and carries d from g.date');
espnMode = 'fail';
ok(await Src.resolveEspnId('2026-12-13_NYK-GSW', '', '', '') === null, 'synthetic id is not treated as an ESPN id (resolves via scoreboard, null when ESPN fails)');
ok(await Src.resolveEspnId('0022600123', 'GSW', 'NYK', '2026-12-13') === null, 'unresolvable NBA id -> null (no throw)');
espnMode = 'ok';
const { parseHash } = await import(pathToFileURL(path.join(ROOT, 'js/util.js')));
const render = async (id, qs) => { const root = document.createElement('div'); document.body.append(root); await Page.renderGame(root, id, parseHash('#/game/' + id + '?' + qs).query); await new Promise(r => setTimeout(r, 10)); return root; };
let root = await render('401810000', 'a=GSW&h=NYK');
let txt = root.textContent;
ok(/Final/.test(txt) && /98/.test(txt) && /104/.test(txt), 'page: header shows status and score');
ok(/Player of the Game/.test(txt) && /Jalen Test/.test(txt) && /Game Score/.test(txt), 'page: Player of the Game card with explanation');
ok(/Steph Sample/.test(txt) && /Cold Guy/.test(txt) && /Bench Warmer/.test(txt) && /COACH'S DECISION/.test(txt), 'page: box score rows for both teams incl. DNP');
ok(/FG%/.test(txt) && /Turnovers/.test(txt), 'page: team stat comparison');
ok(root.querySelectorAll('.gm-box').length === 2, 'page: two box-score tables');
ok(/10-0 run/.test(txt) && /Win probability/.test(txt), 'page: scoring runs and win-probability sections');
ok(!/NaN|undefined|null/.test(txt), 'page: no NaN/undefined/null in text');
espnMode = 'fail';
root = await render('401810000', 'a=GSW&h=NYK');
ok(/unavailable/.test(root.textContent) && /Retry/.test(root.textContent) && !/Player of the Game/.test(root.textContent), 'page: failed fetch shows a clear fallback message');
root = await render('401810000', 'a=SAM&h=TST');
ok(/Win %/.test(root.textContent) && /local data/.test(root.textContent) && /\.667/.test(root.textContent), 'page: fallback shows local matchup for known teams');
root = await render('401810000', '');
ok(/unavailable/.test(root.textContent), 'page: fallback with no team params still renders');
console.log(fail ? `${fail} FAILED` : 'ALL PASSED'); process.exit(fail ? 1 : 0);
