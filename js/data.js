// Data loading. All paths are relative; ./data/ is preferred, ./data-sample/ is the fallback.
// File layout (see README.md):
//   meta.json, teams.json, players.json,
//   stats/<season>.json, team_stats/<season>.json,
//   gamelogs/<season>.json, team_gamelogs/<season>.json
import { tableToObjs, setMetaDefs } from './util.js';

export const PATHS = {
  stats: s => `stats/${s}.json`,
  teamStats: s => `team_stats/${s}.json`,
  gamelogs: s => `gamelogs/${s}.json`,
  teamGamelogs: s => `team_gamelogs/${s}.json`,
};

export const S = {
  base: '', sample: false, meta: null, teams: [], teamById: {}, teamByAbbr: {},
  players: [], playerById: {}, season: null, failed: new Set(),
};
// Pipeline flags; absent flags are treated as "available".
export const hasSalaries = () => S.meta?.has_salaries !== false;
export const hasGamelogs = () => S.meta?.has_gamelogs !== false;
export const defaultSeason = () => (S.meta?.current_season && S.meta.seasons.includes(S.meta.current_season) ? S.meta.current_season : S.meta?.seasons.at(-1));
// Season value to put in shareable URLs (omitted when it is the default).
export const seasonQ = () => (S.season !== defaultSeason() ? S.season : null);
export const MIN_GP_DEFAULT = 10;
const cache = new Map();

async function fetchJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.json();
}
function getData(path) {
  const key = S.base + path;
  if (!cache.has(key)) cache.set(key, fetchJSON(key).then(v => { S.failed.delete(key); return v; }).catch(e => {
    console.warn('data load failed:', e.message); S.failed.add(key);
    cache.delete(key); // don't cache failures: the next navigation retries
    return null;
  }));
  return cache.get(key);
}

function normPlayer(p) {
  const d = p.draft || (p.draft_year != null
    ? { year: p.draft_year, round: p.draft_round, pick: p.draft_pick } : null);
  p.draft = d && d.year ? d : null;
  p.height_in = p.height_in ?? p.height ?? null;
  const g = p.pos_group || ({ G: 'G', F: 'F', C: 'C' }[(p.pos || '')[0]] ?? null);
  p.pos_group = g;
  p.salaries = p.salaries || {};
  return p;
}

export async function init() {
  let meta = null;
  for (const base of ['./data/', './data-sample/']) {
    try {
      meta = await fetchJSON(base + 'meta.json');
      S.base = base;
      S.sample = base !== './data/' || !!meta.sample;
      break;
    } catch { /* try next */ }
  }
  if (!meta) throw new Error('Could not load meta.json from ./data/ or ./data-sample/. Serve this folder over HTTP.');
  S.meta = meta;
  setMetaDefs(meta.stat_defs);
  const [teams, players] = await Promise.all([getData('teams.json'), getData('players.json')]);
  S.teams = tableToObjs(teams) || [];
  S.players = (tableToObjs(players) || []).map(normPlayer);
  for (const t of S.teams) { S.teamById[t.id] = t; S.teamByAbbr[t.abbr] = t; }
  for (const p of S.players) S.playerById[p.id] = p;
  S.meta.seasons = [...(meta.seasons || [])].sort();
  if (!S.meta.seasons.length) throw new Error(`${S.base}meta.json lists no seasons.`);
  S.season = meta.current_season && S.meta.seasons.includes(meta.current_season)
    ? meta.current_season : S.meta.seasons.at(-1);
}

// Per-season player stat rows as objects (PLAYER_ID, TEAM?, GP, PTS, ...).
const statsCache = new Map();
export const loadFailed = path => S.failed.has(S.base + path);
export function loadStats(season) {
  const key = S.base + season;
  if (!statsCache.has(key)) {
    statsCache.set(key, loadStatsRaw(season).then(rows => { if (!rows.length) statsCache.delete(key); return rows; }, e => { statsCache.delete(key); throw e; }));
  }
  return statsCache.get(key);
}
async function loadStatsRaw(season) {
  const rows = tableToObjs(await getData(PATHS.stats(season)));
  for (const r of rows) {
    r.p = S.playerById[r.PLAYER_ID] || { id: r.PLAYER_ID, name: 'Player ' + r.PLAYER_ID, pos_group: null, salaries: {}, draft: null, stub: true };
    r.team = r.TEAM || r.TEAM_ABBR || r.p.team || '';
  }
  return rows;
}
export async function loadTeamStats(season) {
  return tableToObjs(await getData(PATHS.teamStats(season)));
}

function groupLogs(rows, idCol) {
  const m = new Map();
  for (const r of rows) {
    r.GAME_DATE = String(r.GAME_DATE).slice(0, 10);
    if (!m.has(r[idCol])) m.set(r[idCol], []);
    m.get(r[idCol]).push(r);
  }
  for (const a of m.values()) a.sort((x, y) => x.GAME_DATE.localeCompare(y.GAME_DATE));
  return m;
}
const logCache = new Map();
function loadLogs(path, idCol) {
  const key = S.base + path;
  if (!logCache.has(key)) {
    logCache.set(key, getData(path).then(t => {
      const m = groupLogs(tableToObjs(t), idCol);
      if (!m.size) logCache.delete(key); // empty/failed: retry next time
      return m;
    }));
  }
  return logCache.get(key);
}
export const loadGamelogs = s => loadLogs(PATHS.gamelogs(s), 'PLAYER_ID');
export const loadTeamGamelogs = s => loadLogs(PATHS.teamGamelogs(s), 'TEAM_ID');

export function salaryFor(p, season) {
  if (p.salaries && p.salaries[season] != null) return p.salaries[season];
  return season === S.meta.current_season ? (p.salary ?? null) : null;
}

// ---- team form helpers (added by the league/team builder; additive only) ----
// games: a team's game-log rows sorted by date. Returns last-n results, current streak, last-n record and margin.
export function formOf(games, n = 10) {
  const g = (games || []).filter(r => r.WL);
  const last = g.slice(-n);
  let streak = 0, kind = null;
  for (let i = g.length - 1; i >= 0; i--) {
    if (kind == null) kind = g[i].WL;
    if (g[i].WL === kind) streak++; else break;
  }
  const w = last.filter(r => r.WL === 'W').length;
  const margins = last.map(r => r.PLUS_MINUS).filter(x => x != null);
  return { last, w, l: last.length - w, streak: kind ? `${kind}${streak}` : null, streakN: kind === 'W' ? streak : kind === 'L' ? -streak : 0,
    margin: margins.length ? margins.reduce((a, b) => a + b, 0) / margins.length : null };
}
// Expected win% from net rating (rule of thumb: ~3.3 points of win% per point of margin). An estimate, not a forecast.
export const expectedWinPct = net => Math.max(0.02, Math.min(0.98, 0.5 + 0.033 * net));

// ---- similarity (client-side; z-scored Euclidean distance on key stats) ----
const SIM_STATS = ['MIN', 'PTS', 'REB', 'AST', 'STL', 'BLK', 'TOV', 'FG3_PCT', 'TS_PCT', 'USG_PCT', 'AST_PCT', 'REB_PCT'];
export function similarity(rows, targetId, n = 8) {
  const feats = SIM_STATS.filter(k => rows.some(r => r[k] != null));
  const stat = feats.map(k => {
    const v = rows.map(r => r[k]).filter(x => x != null);
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) || 1;
    return { k, m, sd };
  });
  const vec = r => stat.map(({ k, m, sd }) => (r[k] == null ? 0 : (r[k] - m) / sd));
  const t = rows.find(r => r.PLAYER_ID === targetId);
  if (!t) return [];
  const tv = vec(t);
  // Ignore tiny samples (a few games) unless that would leave too few candidates.
  const enough = rows.filter(r => r.PLAYER_ID !== targetId && (r.GP == null || r.GP >= 10));
  const pool = enough.length >= n ? enough : rows.filter(r => r.PLAYER_ID !== targetId);
  return pool.map(r => {
    const d = Math.sqrt(vec(r).reduce((s, x, i) => s + (x - tv[i]) ** 2, 0));
    return { row: r, dist: d, score: 100 / (1 + d / 2) };
  }).sort((a, b) => a.dist - b.dist).slice(0, n);
}
