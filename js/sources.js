// Live scores + standings from public, key-less endpoints, fetched in the browser.
// Fallback chain (first that works wins; the panel says which one was used):
//   scoreboard: NBA CDN -> ESPN -> ./data/live.json (pipeline snapshot) -> last games in local team game logs
//   standings : ESPN    -> ./data/live.json                              -> local team_stats table
// No API keys are used or needed. Both endpoints are unofficial and may change or block CORS;
// every failure is caught and the next source is tried.
import { S, loadTeamStats, loadTeamGamelogs } from './data.js';
import { h, favTeamAbbrs, favFirst, withSeason } from './util.js';

export const ENDPOINTS = {
  nbaScoreboard: 'https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json',
  espnScoreboard: 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard',
  espnStandings: 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings',
};
export const ESPN_SUMMARY = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=';
export const SOURCE_CREDITS = [
  { name: 'NBA.com live data (cdn.nba.com, unofficial)', url: 'https://www.nba.com/games' },
  { name: 'ESPN public site API (unofficial)', url: 'https://www.espn.com/nba/' },
];

async function getJSON(url, ms = 7000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(timer); }
}
const num = v => { const n = Number(v); return v == null || v === '' || Number.isNaN(n) ? null : n; };

// ESPN tricodes differ from NBA.com's for a few teams; the site keys on NBA tricodes (mirrors pipeline/sources.py).
const ESPN_TO_NBA = { GS: 'GSW', NY: 'NYK', NO: 'NOP', SA: 'SAS', UTAH: 'UTA', WSH: 'WAS', PHO: 'PHX' };
// Map an ESPN team object to an NBA tricode: alias map, then known abbr, then match by name/location in teams.json.
export function espnAbbr(team) {
  const raw = String(team?.abbreviation || '').toUpperCase();
  const a = ESPN_TO_NBA[raw] || raw;
  if (!S.teams.length || S.teamByAbbr[a]) return a;
  const nm = String(team?.displayName || '').toLowerCase(), loc = String(team?.location || '').toLowerCase();
  const t = S.teams.find(t => t.name.toLowerCase() === nm) || (loc && S.teams.find(t => t.city.toLowerCase() === loc && nm.endsWith(t.name.toLowerCase().slice(t.city.length).trim())));
  return t ? t.abbr : a;
}

// ---- normalisers: every source becomes {id,status:'pre'|'live'|'final',detail,away:{abbr,name,score,record},home:{...}} ----
function fromNbaCdn(j) {
  const sb = j?.scoreboard;
  if (!sb || !Array.isArray(sb.games)) throw new Error('NBA CDN: unexpected shape');
  const side = t => ({ abbr: t.teamTricode, name: t.teamName ? `${t.teamCity || ''} ${t.teamName}`.trim() : t.teamTricode,
    score: num(t.score), record: t.wins != null ? `${t.wins}-${t.losses}` : null });
  return { source: 'NBA.com live data', date: sb.gameDate || null, games: sb.games.map(g => ({
    id: g.gameId, src: 'nba', status: g.gameStatus === 3 ? 'final' : g.gameStatus === 2 ? 'live' : 'pre',
    detail: String(g.gameStatusText || '').trim(), start: g.gameTimeUTC || null,
    away: side(g.awayTeam), home: side(g.homeTeam) })) };
}
function fromEspnScoreboard(j) {
  if (!j || !Array.isArray(j.events)) throw new Error('ESPN scoreboard: unexpected shape');
  const games = j.events.map(ev => {
    const c = ev.competitions?.[0]; if (!c) return null;
    const side = ha => {
      const x = c.competitors.find(k => k.homeAway === ha);
      return { abbr: espnAbbr(x.team), name: x.team.displayName, score: num(x.score), record: x.records?.[0]?.summary ?? null };
    };
    const st = ev.status?.type?.state;
    return { id: ev.id, src: 'espn', status: st === 'post' ? 'final' : st === 'in' ? 'live' : 'pre',
      detail: ev.status?.type?.shortDetail || '', start: ev.date || null, away: side('away'), home: side('home') };
  }).filter(Boolean);
  return { source: 'ESPN', date: j.day?.date || null, games };
}
function fromEspnStandings(j) {
  if (!j || !Array.isArray(j.children)) throw new Error('ESPN standings: unexpected shape');
  const out = { source: 'ESPN', East: [], West: [] };
  for (const ch of j.children) {
    const conf = /east/i.test(ch.name || ch.abbreviation || '') ? 'East' : 'West';
    for (const e of ch.standings?.entries || []) {
      const st = Object.fromEntries((e.stats || []).map(s => [s.name, s]));
      const w = num(st.wins?.value), l = num(st.losses?.value);
      out[conf].push({ abbr: espnAbbr(e.team), name: e.team.displayName, w, l,
        pct: num(st.winPercent?.value) ?? (w != null && l != null && w + l ? w / (w + l) : null),
        gb: st.gamesBehind?.displayValue ?? null, streak: st.streak?.displayValue ?? null,
        seed: num(st.playoffSeed?.value), logo: e.team.logos?.[0]?.href || null });
    }
  }
  for (const k of ['East', 'West']) out[k].sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  if (!out.East.length && !out.West.length) throw new Error('ESPN standings: no entries');
  return out;
}

// ---- game detail support ----
// NBA.com game ids look like 0022600123; ESPN event ids are plain numbers. Match by date + team pair on ESPN's scoreboard.
export const isNbaId = id => /^00\d{8}$/.test(String(id));
// Synthetic local ids look like 2026-12-13_BOS-NYK (no '|' or other characters needing URL-encoding, since parseHash does not decode).
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// ESPN event ids: 9+ digits, never starting '00' (NBA.com ids are 10 digits starting '00').
export const isEspnId = id => /^[1-9]\d{8,}$/.test(String(id)) && !isNbaId(id);
// ESPN's ?dates= is the US/Eastern calendar day, so convert UTC tip-off times before taking the date.
const ET_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
export function etDay(iso) {
  const t = new Date(iso);
  return iso && !isNaN(t) ? ET_FMT.format(t) : '';
}
const shiftDay = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export function gameHref(g) {
  const day = [etDay(g.start), String(g.date || '').slice(0, 10)].find(x => DAY_RE.test(x)) || '';
  return withSeason(`#/game/${encodeURIComponent(g.id)}?a=${g.away.abbr}&h=${g.home.abbr}${day ? '&d=' + day : ''}`);
}
export function matchEspnEvent(sb, a, hm) {
  const g = (sb?.games || []).find(x => x.away.abbr === a && x.home.abbr === hm) || (sb?.games || []).find(x => x.away.abbr === hm && x.home.abbr === a);
  return g ? g.id : null;
}
// Resolve the ESPN event id for a game (ESPN ids pass straight through). Tries today's board, then the game's date.
// Handles ESPN ids, NBA ids (0022600123) and synthetic local ids (2026-12-13_AWY-HOM); date comes from `day`, else from the id.
export async function resolveEspnId(id, a, hm, day) {
  if (isEspnId(id)) return String(id);
  let dec = String(id || ''); try { dec = decodeURIComponent(dec); } catch { /* keep raw */ }
  const m = /^(\d{4}-\d{2}-\d{2})[_|]([A-Z]{2,4})-([A-Z]{2,4})$/.exec(dec);
  if (m) { day = day || m[1]; a = a || m[2]; hm = hm || m[3]; }
  const tries = [];
  if (DAY_RE.test(day || '')) for (const d of [day, shiftDay(day, -1)]) tries.push(`${ENDPOINTS.espnScoreboard}?dates=${d.replace(/-/g, '')}`);
  tries.push(ENDPOINTS.espnScoreboard);
  for (const u of tries) {
    try { const e = matchEspnEvent(fromEspnScoreboard(await getJSON(u)), a, hm); if (e) return e; } catch { /* try the next */ }
  }
  return null;
}
export const loadEspnSummary = id => getJSON(ESPN_SUMMARY + encodeURIComponent(id), 9000);

// ---- local fallbacks built from the loaded data (works offline / with sample data) ----
async function snapshot() {
  const j = await getJSON(S.base.replace(/data-sample\/$/, 'data/') + 'live.json').catch(() => null);
  return j && (j.scoreboard || j.standings) ? j : null;
}
async function localScoreboard() {
  const logs = await loadTeamGamelogs(S.season);
  // Rows may lack GAME_ID/TEAM_ABBREVIATION: key by GAME_ID if present, else date + sorted team pair from MATCHUP.
  const abbrOf = r => r.TEAM_ABBREVIATION || S.teamById[r.TEAM_ID]?.abbr || String(r.MATCHUP || '').split(/\s+(?:vs\.|@)\s+/)[0];
  const oppOf = r => String(r.MATCHUP || '').split(/\s+(?:vs\.|@)\s+/)[1];
  const byGame = new Map();
  for (const rows of logs.values()) for (const r of rows) {
    const key = r.GAME_ID ?? `${r.GAME_DATE}_${[abbrOf(r), oppOf(r)].sort().join('-')}`;
    if (!byGame.has(key)) byGame.set(key, []);
    byGame.get(key).push(r);
  }
  const all = [...byGame.entries()].filter(([, a]) => a.length && a[0].GAME_DATE);
  if (!all.length) return null;
  const last = all.map(([, a]) => a[0].GAME_DATE).sort().at(-1);
  const games = all.filter(([, a]) => a[0].GAME_DATE === last).map(([key, a]) => {
    const homeRow = a.find(r => /vs\./.test(r.MATCHUP)), awayRow = a.find(r => /@/.test(r.MATCHUP));
    const side = (r, abbr, score) => ({ abbr, name: S.teamByAbbr[abbr]?.name || abbr, score, record: null });
    // Only one team's row logged (e.g. opponent not in the sample): opponent score = PTS - PLUS_MINUS.
    const oppScore = r => r.PLUS_MINUS != null ? r.PTS - r.PLUS_MINUS : null;
    const home = homeRow ? side(homeRow, abbrOf(homeRow), homeRow.PTS) : side(awayRow, oppOf(awayRow), oppScore(awayRow));
    const away = awayRow ? side(awayRow, abbrOf(awayRow), awayRow.PTS) : side(homeRow, oppOf(homeRow), oppScore(homeRow));
    return { id: String(key), src: 'local', date: last, status: 'final', detail: 'Final', away, home };
  });
  return { source: `Local game logs (${S.sample ? 'sample data' : 'data/'})`, date: last, games };
}
async function localStandings() {
  const rows = await loadTeamStats(S.season);
  if (!rows.length) return null;
  const out = { source: `Local team stats (${S.sample ? 'sample data' : 'data/'})`, East: [], West: [] };
  for (const r of rows) {
    const t = S.teamById[r.TEAM_ID] || S.teamByAbbr[r.TEAM] || {};
    const conf = t.conf === 'West' ? 'West' : 'East';
    out[conf].push({ abbr: t.abbr || r.TEAM, name: t.name || r.TEAM, w: r.W, l: r.L, pct: r.W_PCT, gb: null, streak: null, seed: null, logo: null });
  }
  for (const k of ['East', 'West']) {
    out[k].sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
    const top = out[k][0];
    out[k].forEach(t => { t.gb = top && t.w != null ? (((top.w - t.w) + (t.l - top.l)) / 2).toFixed(1).replace(/\.0$/, '') || '0' : null; });
  }
  return out;
}

// Try each loader in order, return first success with a note of what failed.
async function firstOf(loaders) {
  const failed = [];
  for (const [label, fn] of loaders) {
    try {
      const v = await fn();
      if (v && (v.games?.length || v.East?.length || v.West?.length)) return { value: v, label, failed };
      failed.push(`${label}: empty`);
    } catch (e) { failed.push(`${label}: ${e.message}`); }
  }
  return { value: null, label: null, failed };
}

export async function loadLive() {
  const snap = await snapshot();
  const [sb, st] = await Promise.all([
    firstOf([
      ['NBA CDN', async () => fromNbaCdn(await getJSON(ENDPOINTS.nbaScoreboard))],
      ['ESPN', async () => fromEspnScoreboard(await getJSON(ENDPOINTS.espnScoreboard))],
      ['Pipeline snapshot', async () => snap?.scoreboard && { ...snap.scoreboard, source: `${snap.scoreboard.source} (snapshot ${snap.generated_at || ''})` }],
      ['Local game logs', localScoreboard],
    ]),
    firstOf([
      ['ESPN', async () => fromEspnStandings(await getJSON(ENDPOINTS.espnStandings))],
      ['Pipeline snapshot', async () => snap?.standings && { ...snap.standings, source: `${snap.standings.source} (snapshot ${snap.generated_at || ''})` }],
      ['Local team stats', localStandings],
    ]),
  ]);
  return { sb, st };
}

// ---- rendering ----
const isLive = label => label === 'NBA CDN' || label === 'ESPN';
function note(label, value, failed, what) {
  if (!value) return h('p', { class: 'muted small' }, `No ${what} available (${failed.join('; ')}).`);
  const bits = [`Source: ${value.source}`, isLive(label) ? 'live' : 'offline fallback'];
  return h('p', { class: 'muted small', title: failed.join('\n') || null }, bits.join(' · '),
    failed.length ? ` · skipped: ${failed.map(f => f.split(':')[0]).join(', ')}` : '');
}
function gameCard(g, mine = []) {
  const row = (t, win, lose) => h('div', { class: 'gside' + (win ? ' win' : '') + (lose ? ' lose' : '') },
    h('span', { class: 'gteam' }, h('span', { class: 'gabbr' }, t.abbr), h('span', { class: 'gname muted small' }, t.record || (t.name !== t.abbr ? t.name : ''))),
    h('span', { class: 'gscore' }, g.status === 'pre' ? '–' : t.score ?? '–'));
  const fin = g.status === 'final';
  const aw = fin && g.away.score > g.home.score, hw = fin && g.home.score > g.away.score;
  let detail = g.detail;
  if (g.status === 'pre' && g.start) {
    const d = new Date(g.start);
    if (!Number.isNaN(d.getTime())) detail = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const star = mine.includes(g.home.abbr) || mine.includes(g.away.abbr);
  return h('a', { class: 'game ' + g.status, href: gameHref(g), title: 'Open game details' },
    h('div', { class: 'gstatus' }, star ? h('span', { class: 'fav-star', title: 'Your team' }, '★ ') : null, g.status === 'live' ? h('span', { class: 'livedot' }, '● ') : null, detail),
    row(g.away, aw, hw), row(g.home, hw, aw));
}
function standingsTable(conf, rows) {
  const link = t => S.teamByAbbr[t.abbr] ? h('a', { href: withSeason(`#/team/${t.abbr}`) }, t.name) : t.name;
  return h('div', { class: 'card standings-card' },
    h('h3', {}, conf + 'ern Conference'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'stats' },
      h('thead', {}, h('tr', {}, ['#', 'Team', 'W', 'L', 'W%', 'GB', 'Strk'].map((c, i) => h('th', { class: i > 1 ? 'num' : '' }, c)))),
      h('tbody', {}, rows.map((t, i) => h('tr', {},
        h('td', {}, i + 1), // rank by win % (ESPN's playoffSeed is a BPI projection, which would not match the sort order)
        h('td', { class: 'name' }, t.logo && /^https:\/\//.test(t.logo) ? h('img', { src: t.logo, alt: '', class: 'tlogo', loading: 'lazy' }) : null, link(t)),
        h('td', { class: 'num' }, t.w ?? '–'), h('td', { class: 'num' }, t.l ?? '–'),
        h('td', { class: 'num' }, t.pct != null ? t.pct.toFixed(3).replace(/^0/, '') : '–'),
        h('td', { class: 'num' }, t.gb ?? '–'), h('td', { class: 'num' }, t.streak ?? '–')))))));
}

export async function renderLive(view) {
  view.replaceChildren(h('div', { class: 'skeleton' }));
  const { sb, st } = await loadLive();
  const g = sb.value;
  const dateTxt = g?.date ? ` — ${String(g.date).slice(0, 10)}` : '';
  view.replaceChildren(
    h('div', { class: 'page-head' }, h('div', {}, h('span', { class: 'eyebrow' }, 'Scoreboard'), h('h2', {}, 'Live scores & standings')),
      h('button', { class: 'btn', onclick: () => renderLive(view) }, '↻ Refresh')),
    h('h3', {}, 'Games' + dateTxt),
    note(sb.label, g, sb.failed, 'scoreboard'),
    g && g.games.length ? h('div', { class: 'games' }, (mine => favFirst(g.games, mine).map(x => gameCard(x, mine)))(favTeamAbbrs())) : h('p', { class: 'muted' }, 'No games found for this date.'),
    h('h3', {}, 'Standings'),
    note(st.label, st.value, st.failed, 'standings'),
    st.value ? h('div', { class: 'two-col' }, standingsTable('East', st.value.East), standingsTable('West', st.value.West)) : null,
    h('p', { class: 'muted small' }, 'Live data courtesy of ',
      SOURCE_CREDITS.flatMap((s, i) => [i ? ' and ' : '', h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.name)]),
      '. Unofficial endpoints; may be unavailable or change without notice. Not affiliated with the NBA or ESPN.'));
}
