// Pure helpers for the game detail page: parse an ESPN "summary" payload
// (https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=<id>) and derive extra stats.
// No DOM, no fetch, no imports: every function tolerates missing fields and returns null / [] instead of throwing.

const num = v => { if (v == null || v === '' || v === '--') return null; const n = Number(v); return Number.isNaN(n) ? null : n; };
const arr = v => (Array.isArray(v) ? v : []);
const nz = v => v ?? 0;

// "8-17" -> [8, 17]; anything else -> [null, null]
export function parseMadeAtt(s) {
  const m = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(String(s ?? ''));
  return m ? [Number(m[1]), Number(m[2])] : [null, null];
}

// ESPN tricodes differ from NBA.com's for a few teams (same map as sources.js).
const ALIAS = { GS: 'GSW', NY: 'NYK', NO: 'NOP', SA: 'SAS', UTAH: 'UTA', WSH: 'WAS', PHO: 'PHX' };
export const normAbbr = a => { const u = String(a || '').toUpperCase(); return ALIAS[u] || u; };

// One athlete row from boxscore.players[].statistics[].athletes[]. labels = the sibling "labels" (or "names") array.
export function parsePlayerRow(labels, a) {
  const L = arr(labels).map(x => String(x).toUpperCase());
  const vals = arr(a?.stats);
  const get = k => { const i = L.indexOf(k); return i < 0 ? undefined : vals[i]; };
  const [fgm, fga] = parseMadeAtt(get('FG'));
  const [tpm, tpa] = parseMadeAtt(get('3PT'));
  const [ftm, fta] = parseMadeAtt(get('FT'));
  const ath = a?.athlete || {};
  const dnp = !!a?.didNotPlay || !vals.length;
  const row = {
    id: ath.id != null ? String(ath.id) : null,
    name: ath.displayName || ath.shortName || 'Unknown',
    short: ath.shortName || ath.displayName || '',
    pos: ath.position?.abbreviation || '',
    jersey: ath.jersey || '',
    starter: !!a?.starter,
    dnp, reason: a?.reason || (dnp ? 'DNP' : ''),
    MIN: num(get('MIN')), PTS: num(get('PTS')), FGM: fgm, FGA: fga, FG3M: tpm, FG3A: tpa, FTM: ftm, FTA: fta,
    REB: num(get('REB')), OREB: num(get('OREB')), DREB: num(get('DREB')), AST: num(get('AST')),
    TOV: num(get('TO') ?? get('TOV')), STL: num(get('STL')), BLK: num(get('BLK')), PF: num(get('PF')), PM: num(get('+/-')),
  };
  // Older payloads omit OREB/DREB columns: split REB so Game Score still has something sensible.
  if (row.OREB == null && row.DREB == null && row.REB != null) { row.OREB = 0; row.DREB = row.REB; }
  return row;
}

// Game Score (Hollinger) per player-game.
export function gameScore(p) {
  if (!p || p.dnp || p.PTS == null) return null;
  return nz(p.PTS) + 0.4 * nz(p.FGM) - 0.7 * nz(p.FGA) - 0.4 * (nz(p.FTA) - nz(p.FTM)) + 0.7 * nz(p.OREB) + 0.3 * nz(p.DREB)
    + nz(p.STL) + 0.7 * nz(p.AST) + 0.7 * nz(p.BLK) - 0.4 * nz(p.PF) - nz(p.TOV);
}
export const WIN_BONUS = 2; // points added to a winning-team player's Game Score when picking Player of the Game

// Team stat lines: ESPN gives [{name,displayValue,label}]. Return a flat map keyed by ESPN name.
function teamStatMap(list) {
  const m = {};
  for (const s of arr(list)) if (s?.name) m[s.name] = s.displayValue ?? s.value;
  return m;
}
const pct = (m, a) => (a ? m / a : null);
function sumPlayers(players, k) {
  const v = players.filter(p => !p.dnp && p[k] != null);
  return v.length ? v.reduce((s, p) => s + p[k], 0) : null;
}

// Normalised team totals, falling back to sums of player rows when ESPN's team block is missing.
export function teamTotals(rawStats, players) {
  const m = teamStatMap(rawStats);
  const [fgm, fga] = parseMadeAtt(m['fieldGoalsMade-fieldGoalsAttempted']);
  const [tpm, tpa] = parseMadeAtt(m['threePointFieldGoalsMade-threePointFieldGoalsAttempted']);
  const [ftm, fta] = parseMadeAtt(m['freeThrowsMade-freeThrowsAttempted']);
  const t = {
    FGM: fgm ?? sumPlayers(players, 'FGM'), FGA: fga ?? sumPlayers(players, 'FGA'),
    FG3M: tpm ?? sumPlayers(players, 'FG3M'), FG3A: tpa ?? sumPlayers(players, 'FG3A'),
    FTM: ftm ?? sumPlayers(players, 'FTM'), FTA: fta ?? sumPlayers(players, 'FTA'),
    REB: num(m.totalRebounds) ?? sumPlayers(players, 'REB'), OREB: num(m.offensiveRebounds) ?? sumPlayers(players, 'OREB'),
    AST: num(m.assists) ?? sumPlayers(players, 'AST'), TOV: num(m.turnovers ?? m.totalTurnovers) ?? sumPlayers(players, 'TOV'),
    STL: num(m.steals) ?? sumPlayers(players, 'STL'), BLK: num(m.blocks) ?? sumPlayers(players, 'BLK'),
    PAINT: num(m.pointsInPaint), FASTBREAK: num(m.fastBreakPoints), TOV_PTS: num(m.turnoverPoints), LEAD: num(m.largestLead),
  };
  // Prefer made/attempted (ESPN's own % fields are rounded to whole numbers); fall back to ESPN's % when counts are missing.
  const espnPct = k => (num(m[k]) != null ? num(m[k]) / 100 : null);
  t.FG_PCT = pct(t.FGM, t.FGA) ?? espnPct('fieldGoalPct');
  t.FG3_PCT = pct(t.FG3M, t.FG3A) ?? espnPct('threePointFieldGoalPct');
  t.FT_PCT = pct(t.FTM, t.FTA) ?? espnPct('freeThrowPct');
  return t;
}

function lastNum(...xs) { for (const x of xs) { const n = num(x); if (n != null) return n; } return null; }

// Parse the whole summary. Never throws on a missing section; throws only if the payload is not an object with any usable content.
export function parseSummary(j) {
  if (!j || typeof j !== 'object') throw new Error('Game summary: empty response');
  const comp = j.header?.competitions?.[0] || {};
  const comps = arr(comp.competitors);
  const bx = arr(j.boxscore?.teams), bp = arr(j.boxscore?.players);
  if (!comps.length && !bx.length && !bp.length) throw new Error('Game summary: no teams in response');
  const st = comp.status?.type || j.header?.competitions?.[0]?.status?.type || {};
  const state = st.state === 'post' || st.completed ? 'final' : st.state === 'in' ? 'live' : 'pre';
  const status = { state, detail: st.detail || st.shortDetail || '', clock: comp.status?.displayClock || null, period: num(comp.status?.period) };

  const sideOf = (c, i) => c?.homeAway || (i === 0 ? 'away' : 'home');
  const idsFrom = arr(comps).length ? comps : bx.map((b, i) => ({ team: b.team, homeAway: b.homeAway }));
  const teams = idsFrom.map((c, i) => {
    const tid = String(c.team?.id ?? c.id ?? '');
    const bt = bx.find(b => String(b.team?.id) === tid) || bx[i] || {};
    const pb = bp.find(b => String(b.team?.id) === tid) || bp[i] || {};
    const players = [];
    for (const grp of arr(pb.statistics)) for (const a of arr(grp.athletes)) players.push(parsePlayerRow(grp.labels || grp.names || grp.keys, a));
    const team = c.team || bt.team || {};
    const score = num(c.score) ?? sumPlayers(players, 'PTS');
    return {
      side: sideOf(c, i), id: tid, abbr: normAbbr(team.abbreviation), name: team.displayName || team.name || team.abbreviation || 'Team',
      color: team.color ? '#' + String(team.color).replace(/^#/, '') : null, logo: team.logos?.[0]?.href || team.logo || null,
      score, winner: c.winner === true, record: c.record?.[0]?.displayValue ?? null,
      periods: arr(c.linescores).map(l => num(l.displayValue ?? l.value)),
      totals: teamTotals(bt.statistics, players), players,
    };
  }).sort((a, b) => (a.side === 'away' ? -1 : 1) - (b.side === 'away' ? -1 : 1));
  if (teams.length === 2 && state === 'final' && !teams.some(t => t.winner) && teams[0].score != null && teams[1].score != null && teams[0].score !== teams[1].score) {
    (teams[0].score > teams[1].score ? teams[0] : teams[1]).winner = true;
  }
  return {
    status, teams, date: comp.date ? String(comp.date) : null,
    winProb: arr(j.winprobability).map(w => ({ home: num(w.homeWinPercentage), playId: w.playId ?? null })).filter(w => w.home != null),
    plays: arr(j.plays).map(p => ({
      id: p.id ?? null, text: p.text || '', period: lastNum(p.period?.number), clock: p.clock?.displayValue || '',
      away: num(p.awayScore), home: num(p.homeScore), scoring: !!p.scoringPlay,
    })),
    leaders: arr(j.leaders).map(l => ({ team: normAbbr(l.team?.abbreviation), cats: arr(l.leaders).map(c => ({ name: c.displayName || c.name, top: c.leaders?.[0]?.displayValue || '', who: c.leaders?.[0]?.athlete?.displayName || '' })) })),
    venue: j.gameInfo?.venue?.fullName || null, attendance: num(j.gameInfo?.attendance),
  };
}

// ---- Player of the Game ----
// Game Score + a small bonus for the winning side. Returns { player, team, base, score } or null.
export function playerOfGame(teams) {
  let best = null;
  for (const t of arr(teams)) for (const p of t.players) {
    const base = gameScore(p);
    if (base == null) continue;
    const score = base + (t.winner ? WIN_BONUS : 0);
    if (!best || score > best.score) best = { player: p, team: t, base, score };
  }
  return best;
}
// Top performers for one team by Game Score.
export function topPerformers(team, n = 3) {
  return arr(team?.players).map(p => ({ player: p, gs: gameScore(p) })).filter(x => x.gs != null)
    .sort((a, b) => b.gs - a.gs).slice(0, n);
}

// ---- outstanding performances ----
// Badges for notable lines: 30+/40+/50+ PTS, double/triple-double, 5+ STL, 5+ BLK, 5+ 3PM, efficient scoring (20+ PTS on >=60% FG, 8+ FGA), Game Score 25+.
// Returns [{ player, team, tags: [string], gs }] sorted by number of tags then Game Score. Missing stats are skipped.
export function outstandingPerformances(teams) {
  const out = [];
  for (const t of arr(teams)) for (const p of arr(t.players)) {
    if (p.dnp) continue;
    const tags = [];
    const pts = p.PTS ?? 0;
    if (pts >= 50) tags.push('50+ points'); else if (pts >= 40) tags.push('40+ points'); else if (pts >= 30) tags.push('30+ points');
    const dd = ['PTS', 'REB', 'AST', 'STL', 'BLK'].filter(k => (p[k] ?? 0) >= 10).length;
    if (dd >= 3) tags.push('Triple-double'); else if (dd === 2) tags.push('Double-double');
    if ((p.STL ?? 0) >= 5) tags.push(`${p.STL} steals`);
    if ((p.BLK ?? 0) >= 5) tags.push(`${p.BLK} blocks`);
    if ((p.FG3M ?? 0) >= 5) tags.push(`${p.FG3M} threes`);
    if (pts >= 20 && (p.FGA ?? 0) >= 8 && p.FGM / p.FGA >= 0.6) tags.push(`Efficient: ${p.FGM}-${p.FGA} FG`);
    const gs = gameScore(p);
    if (gs != null && gs >= 25) tags.push(`Game Score ${gs.toFixed(1)}`);
    if (tags.length) out.push({ player: p, team: t, tags, gs: gs ?? 0 });
  }
  return out.sort((a, b) => b.tags.length - a.tags.length || b.gs - a.gs);
}

// ---- tonight vs season average ("hot hand") ----
// seasonOf(player) -> local season row {PTS,REB,AST,MIN,...} or null. Compares PTS/REB/AST.
// Only players with >= minMin minutes are considered. Sorted by the sum of positive-weighted deltas.
export function seasonDeltas(players, seasonOf, minMin = 10) {
  const out = [];
  for (const p of arr(players)) {
    if (p.dnp || (p.MIN ?? 0) < minMin) continue;
    const s = seasonOf?.(p);
    if (!s) continue;
    const cats = {};
    let total = 0, n = 0;
    // data/stats/<season>.json holds per-game averages (checked: MIN ~34, PTS ~17, GP 20). If a row looks like totals (MIN > 48), divide by GP.
    const gp = num(s.GP), isTotal = num(s.MIN) != null && num(s.MIN) > 48;
    if (isTotal && !(gp > 0)) continue;
    for (const k of ['PTS', 'REB', 'AST']) {
      const raw = num(s[k]), avg = raw != null && isTotal ? raw / gp : raw;
      if (avg == null || p[k] == null) continue;
      cats[k] = { tonight: p[k], avg, delta: p[k] - avg };
      total += p[k] - avg; n++;
    }
    if (n) out.push({ player: p, cats, total });
  }
  return out.sort((a, b) => b.total - a.total);
}
// hot = largest positive, cold = largest negative (min 10 min played, only those that moved >= threshold).
export function hotAndCold(deltas, threshold = 5) {
  return { hot: deltas.filter(d => d.total >= threshold).slice(0, 3), cold: [...deltas].reverse().filter(d => d.total <= -threshold).slice(0, 3) };
}

// ---- scoring runs ----
// A run = consecutive points by one side with the other scoring none. Needs plays with running away/home scores.
export function scoringRuns(plays, minPts = 7, top = 3) {
  const ps = arr(plays).filter(p => p.away != null && p.home != null);
  const runs = [];
  let cur = null, pa = 0, ph = 0;
  const close = () => { if (cur && cur.pts >= minPts) runs.push(cur); cur = null; };
  for (const p of ps) {
    const da = p.away - pa, dh = p.home - ph;
    pa = p.away; ph = p.home;
    if (da < 0 || dh < 0 || (da > 0 && dh > 0)) { close(); continue; } // score reset / both teams scored in one entry
    if (!da && !dh) continue;
    const side = da > 0 ? 'away' : 'home', pts = da || dh;
    if (cur && cur.side !== side) close();
    if (!cur) cur = { side, pts: 0, start: { period: p.period, clock: p.clock }, from: [p.away - da, p.home - dh] };
    cur.pts += pts; cur.end = { period: p.period, clock: p.clock }; cur.to = [p.away, p.home];
  }
  close();
  return runs.sort((a, b) => b.pts - a.pts).slice(0, top);
}

// Lead-change / tie counts and the biggest lead for each side, from the same plays.
export function leadStats(plays) {
  const ps = arr(plays).filter(p => p.away != null && p.home != null);
  let changes = 0, ties = 0, prev = 0, maxAway = 0, maxHome = 0;
  for (const p of ps) {
    const d = p.home - p.away;
    if (d > maxHome) maxHome = d;
    if (-d > maxAway) maxAway = -d;
    const sgn = Math.sign(d);
    if (sgn === 0 && p.away > 0) ties++;
    if (sgn !== 0 && prev !== 0 && sgn !== prev) changes++;
    if (sgn !== 0) prev = sgn;
  }
  return { changes, ties, maxAway, maxHome };
}

// Home win probability (0..1) series; falls back to a score-margin series scaled to 0..1 if ESPN has none.
export function momentumSeries(parsed) {
  if (parsed.winProb.length > 1) return { kind: 'winprob', values: parsed.winProb.map(w => w.home) };
  const ps = parsed.plays.filter(p => p.away != null && p.home != null);
  if (ps.length > 1) return { kind: 'margin', values: ps.map(p => p.home - p.away) };
  return null;
}
// Reduce a long series to at most n points (keeps first and last).
export function downsample(values, n = 120) {
  if (values.length <= n) return values.slice();
  const out = [];
  for (let i = 0; i < n; i++) out.push(values[Math.round(i * (values.length - 1) / (n - 1))]);
  return out;
}

// ---- team matchup comparison ----
// away/home: teams from parseSummary (or any {totals}); seasonOf(team) -> local team_stats row or null.
const ROWS = [
  ['FG_PCT', 'FG%', 'pct'], ['FG3_PCT', '3P%', 'pct'], ['FT_PCT', 'FT%', 'pct'], ['REB', 'Rebounds', 'int'], ['OREB', 'Off. rebounds', 'int'],
  ['AST', 'Assists', 'int'], ['TOV', 'Turnovers', 'int', true], ['STL', 'Steals', 'int'], ['BLK', 'Blocks', 'int'],
  ['PAINT', 'Points in paint', 'int'], ['FASTBREAK', 'Fast-break pts', 'int'], ['TOV_PTS', 'Pts off turnovers', 'int'], ['LEAD', 'Largest lead', 'int'],
];
// Season-average column for the rows where the local team_stats table has the same stat.
const SEASON_KEY = { REB: 'REB', AST: 'AST' };
export function teamMatchup(away, home, seasonOf) {
  const sa = seasonOf?.(away) || null, sh = seasonOf?.(home) || null;
  const rows = [];
  for (const [k, label, fmt, lower] of ROWS) {
    const a = away?.totals?.[k] ?? null, hv = home?.totals?.[k] ?? null;
    if (a == null && hv == null) continue;
    let better = null;
    if (a != null && hv != null && a !== hv) better = (a > hv) !== !!lower ? 'away' : 'home';
    const sk = SEASON_KEY[k];
    rows.push({ key: k, label, fmt, away: a, home: hv, better, awaySeason: sk && sa ? num(sa[sk]) : null, homeSeason: sk && sh ? num(sh[sk]) : null });
  }
  return rows;
}
export function fmtVal(v, fmt) {
  if (v == null) return '–';
  return fmt === 'pct' ? (v * 100).toFixed(1) + '%' : String(Math.round(v));
}

// Preview for a scheduled game, from local team_stats rows only: [{label, away, home, better}] (higher is better unless lower).
export function previewRows(a, b) {
  const defs = [['W_PCT', 'Win %', 3, false], ['PTS', 'Points / game', 1, false], ['REB', 'Rebounds / game', 1, false], ['AST', 'Assists / game', 1, false],
    ['OFF_RATING', 'Offensive rating', 1, false], ['DEF_RATING', 'Defensive rating', 1, true], ['NET_RATING', 'Net rating', 1, false], ['PACE', 'Pace', 1, false]];
  const rows = [];
  for (const [k, label, d, lower] of defs) {
    const x = num(a?.[k]), y = num(b?.[k]);
    if (x == null && y == null) continue;
    let better = null;
    if (x != null && y != null && x !== y && k !== 'PACE') better = (x > y) !== lower ? 'away' : 'home';
    rows.push({ key: k, label, away: x, home: y, d, better });
  }
  return rows;
}

// ---- pre-game projection (the site's own simple model) ----
// Inputs are local team_stats rows (OFF_RATING, DEF_RATING, PACE per 100 possessions). Possessions = mean pace;
// each side scores poss × (own offence + opponent's defence) / 200, and the home side gets HOME_EDGE points split across both scores.
// Win chance = normal CDF of the projected home margin / GAME_SD. Returns null without ratings for both teams.
export const HOME_EDGE = 2.5; // points: typical NBA home-court advantage
export const GAME_SD = 12;    // points: typical spread of actual NBA margins around a projection
// Normal CDF via the Abramowitz–Stegun erf approximation (error < 1.5e-7).
export function normCdf(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}
export function projectGame(away, home, homeEdge = HOME_EDGE) {
  const v = r => ({ o: num(r?.OFF_RATING), d: num(r?.DEF_RATING), pace: num(r?.PACE) });
  const a = v(away), hm = v(home);
  if ([a.o, a.d, hm.o, hm.d].some(x => x == null)) return null;
  const paces = [a.pace, hm.pace].filter(x => x != null);
  const poss = paces.length ? paces.reduce((s, x) => s + x, 0) / paces.length : 100;
  const homePts = poss * (hm.o + a.d) / 200 + homeEdge / 2, awayPts = poss * (a.o + hm.d) / 200 - homeEdge / 2;
  const margin = homePts - awayPts, homeWin = normCdf(margin / GAME_SD);
  return { away: awayPts, home: homePts, margin, total: homePts + awayPts, homeWin, awayWin: 1 - homeWin, poss };
}
// Compare a projection with an actual (or in-progress) score. Returns null without both.
export function vsProjection(proj, awayScore, homeScore) {
  if (!proj || awayScore == null || homeScore == null) return null;
  const margin = homeScore - awayScore;
  const fav = proj.homeWin >= 0.5 ? 'home' : 'away';
  const winner = margin > 0 ? 'home' : margin < 0 ? 'away' : null;
  return { marginDiff: margin - proj.margin, totalDiff: awayScore + homeScore - proj.total, fav,
    winner, upset: !!winner && winner !== fav, winnerChance: winner === 'home' ? proj.homeWin : winner === 'away' ? proj.awayWin : null };
}

// ---- outlier performances: tonight against each player's own game-by-game history ----
// logsOf(player) -> that player's earlier game-log rows (PTS, REB, AST, FG3M, STL, BLK). A stat is an outlier when it sits
// at least `zMin` standard deviations from the player's mean AND moves by at least the stat's MIN_GAP (so tiny SDs don't flag noise).
const OUT_STATS = [['PTS', 'points', 8], ['REB', 'rebounds', 4], ['AST', 'assists', 4], ['FG3M', 'threes', 3], ['STL', 'steals', 2], ['BLK', 'blocks', 2]];
export function outlierPerformances(players, logsOf, { minGames = 5, minMin = 10, zMin = 2 } = {}) {
  const out = [];
  for (const p of arr(players)) {
    if (p.dnp || (p.MIN ?? 0) < minMin) continue;
    const logs = arr(logsOf?.(p));
    if (logs.length < minGames) continue;
    for (const [k, label, gap] of OUT_STATS) {
      const tonight = p[k];
      const vals = logs.map(r => num(r[k])).filter(x => x != null);
      if (tonight == null || vals.length < minGames) continue;
      const mean = vals.reduce((s, x) => s + x, 0) / vals.length;
      const sd = Math.sqrt(vals.reduce((s, x) => s + (x - mean) ** 2, 0) / vals.length);
      const diff = tonight - mean;
      if (Math.abs(diff) < gap) continue;
      const z = diff / Math.max(sd, gap / 2); // floor the SD so a very consistent player isn't flagged for a small move
      if (Math.abs(z) < zMin) continue;
      const max = Math.max(...vals), min = Math.min(...vals);
      out.push({ player: p, stat: k, label, tonight, mean, sd, z, games: vals.length,
        best: diff > 0 && tonight > max, worst: diff < 0 && tonight < min });
    }
  }
  return out.sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
}
