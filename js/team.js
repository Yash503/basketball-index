// Team pages: #/teams (index by conference/division) and #/team/<ABBR or id> (record, ratings, roster, recent games).
import { S, loadStats, loadTeamStats, loadTeamGamelogs, hasGamelogs } from './data.js';
import { h, statLabel, statDesc, fmtStat, sortableTable, emptyState, LOWER_IS_BETTER, playerPhoto, favButton, withSeason } from './util.js';
import { formOf, expectedWinPct } from './data.js';
import { renderLeagueHub, formDots } from './lg-league.js';
import { loadLive, gameHref } from './sources.js';

// Stats shown as league-rank bars on a team page (label, key).
const RANK_BARS = ['OFF_RATING', 'DEF_RATING', 'NET_RATING', 'PACE', 'EFG_PCT', 'TS_PCT', 'FG3_PCT', 'FT_PCT', 'REB_PCT', 'TM_TOV_PCT', 'AST_PCT', 'PTS', 'STL', 'BLK'];

function rankBars(stats, row) {
  const items = RANK_BARS.filter(k => row[k] != null).map(k => {
    const vals = stats.map(r => r[k]).filter(x => x != null);
    const low = LOWER_IS_BETTER.has(k);
    const better = vals.filter(v => (low ? v < row[k] : v > row[k])).length;
    const rank = better + 1, pct = vals.length > 1 ? 100 * (vals.length - rank) / (vals.length - 1) : 50;
    return { k, rank, n: vals.length, pct };
  });
  return h('div', { class: 'card lg-rankbars' }, items.map(i => h('div', { class: 'lg-rank', title: `${statDesc(i.k)}. Bar length = league rank (full bar = best).` },
    h('span', { class: 'lg-rank-l' }, statLabel(i.k)), h('span', { class: 'lg-rank-bar' }, h('i', { class: i.pct >= 66 ? 'good' : i.pct <= 33 ? 'bad' : '', style: `width:${Math.max(3, i.pct)}%` })),
    h('span', { class: 'lg-rank-v' }, fmtStat(i.k, row[i.k])), h('small', { class: 'muted' }, ordinal(i.rank)))));
}

// Margin-of-victory bars for every game (SVG): green = win, red = loss, height = margin.
function marginChart(games) {
  const g = games.filter(r => r.PLUS_MINUS != null);
  if (g.length < 2) return null;
  const NS = 'http://www.w3.org/2000/svg', W = 720, H = 140, mid = H / 2;
  const max = Math.max(10, ...g.map(r => Math.abs(r.PLUS_MINUS))), bw = W / g.length;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'lg-margin'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Point margin by game');
  const line = document.createElementNS(NS, 'line');
  for (const [k, v] of Object.entries({ x1: 0, x2: W, y1: mid, y2: mid, class: 'lg-margin-axis' })) line.setAttribute(k, v);
  svg.append(line);
  g.forEach((r, i) => {
    const hgt = Math.max(1, Math.abs(r.PLUS_MINUS) / max * (mid - 4)), rect = document.createElementNS(NS, 'rect');
    for (const [k, v] of Object.entries({ x: i * bw + 1, width: Math.max(1, bw - 2), y: r.PLUS_MINUS >= 0 ? mid - hgt : mid, height: hgt, class: r.PLUS_MINUS >= 0 ? 'w' : 'l' })) rect.setAttribute(k, v);
    const t = document.createElementNS(NS, 'title'); t.textContent = `${r.GAME_DATE} ${r.MATCHUP || ''} ${r.WL || ''} (${r.PLUS_MINUS > 0 ? '+' : ''}${r.PLUS_MINUS})`;
    rect.append(t); svg.append(rect);
  });
  return svg;
}

// Roster value: each player's share of the team's minutes-weighted impact (PIE x minutes). No salary data, so "value" = production per minute.
function impactSection(roster) {
  const rows = roster.filter(r => r.PIE != null && r.MIN != null && (r.GP ?? 0) > 0);
  if (rows.length < 3) return null;
  const w = r => r.PIE * r.MIN * r.GP, tot = rows.reduce((s, r) => s + w(r), 0) || 1;
  const top = [...rows].sort((a, b) => w(b) - w(a)).slice(0, 8);
  const mTot = rows.reduce((s, r) => s + r.MIN * r.GP, 0) || 1;
  return h('div', { class: 'card lg-impact' }, top.map(r => h('a', { class: 'lg-imp-row', href: withSeason(`#/player/${r.PLAYER_ID}`), title: `PIE ${fmtStat('PIE', r.PIE)} · ${fmtStat('MIN', r.MIN)} MPG · ${r.GP} GP` },
    h('span', { class: 'lg-imp-n' }, r.p.name),
    h('span', { class: 'lg-imp-bars' }, h('i', { class: 'min', style: `width:${Math.min(100, 100 * r.MIN * r.GP / mTot * 4)}%` }), h('i', { class: 'imp', style: `width:${Math.min(100, 100 * w(r) / tot * 4)}%` })),
    h('small', { class: 'muted' }, `${(100 * w(r) / tot).toFixed(0)}% of impact · ${(100 * r.MIN * r.GP / mTot).toFixed(0)}% of min`))),
    h('p', { class: 'muted small' }, 'Impact share = PIE × minutes played, as a share of the team total (grey = share of minutes, orange = share of impact). Lineup and salary data are not in this dataset.'));
}

const TILE_STATS = ['PTS', 'REB', 'AST', 'OFF_RATING', 'DEF_RATING', 'NET_RATING'];
const ROSTER_STATS = ['GP', 'MIN', 'PTS', 'REB', 'AST', 'STL', 'BLK', 'FG_PCT', 'FG3_PCT', 'TS_PCT', 'USG_PCT'];
const rec = r => (r ? `${r.W}-${r.L}` : '–');
export const ordinal = n => { const v = n % 100; return n + (['th', 'st', 'nd', 'rd'][(v - 20) % 10] || ['th', 'st', 'nd', 'rd'][v] || 'th'); };

export function findTeam(arg) {
  let a = String(arg || '');
  try { a = decodeURIComponent(a); } catch { /* keep raw */ }
  return S.teamByAbbr[a.toUpperCase()] || S.teamById[Number(a)] || null;
}

export async function renderTeams(root) {
  root.append(h('div', { class: 'skeleton' }));
  const stats = await loadTeamStats(S.season);
  root.replaceChildren();
  const byId = new Map(stats.map(r => [r.TEAM_ID, r]));
  root.append(h('div', { class: 'page-head' }, h('div', {}, h('span', { class: 'eyebrow' }, `Season ${S.season}`), h('h2', {}, 'Teams'))));
  if (!S.teams.length) { root.append(emptyState('No teams found', `${S.base}teams.json is empty or failed to load.`, 'error-state')); return; }
  if (!stats.length) root.append(h('p', { class: 'muted small' }, `No team stats found for ${S.season}; records unavailable.`));
  else { try { await renderLeagueHub(root); } catch (e) { console.warn('league hub failed', e); } }
  for (const conf of ['East', 'West']) {
    root.append(h('div', { class: 'section-head' }, h('h3', {}, `${conf}ern Conference`)));
    const teams = S.teams.filter(t => t.conf === conf).sort((a, b) => (byId.get(b.id)?.W_PCT ?? -1) - (byId.get(a.id)?.W_PCT ?? -1));
    root.append(h('div', { class: 'grid grid-auto teams-grid' }, teams.map(t => h('a', { class: 'card hover team-card', href: withSeason(`#/team/${t.abbr}`), style: t.color ? `--team:${t.color}` : null },
      h('div', { class: 'pcard-name' }, t.name),
      h('div', { class: 'muted small' }, `${t.div} · ${rec(byId.get(t.id))}`)))));
  }
}

// Returns the team (so the router can set the page title) or null when not found.
export async function renderTeam(root, arg) {
  const t = findTeam(arg);
  if (!t) {
    root.append(emptyState('Team not found', `No team matches "${arg}".`, 'error-state'), h('p', {}, h('a', { href: '#/teams' }, 'Browse all teams →')));
    return null;
  }
  root.append(h('div', { class: 'skeleton' }));
  const season = S.season;
  const [stats, players, logs] = await Promise.all([loadTeamStats(season), loadStats(season), hasGamelogs() ? loadTeamGamelogs(season) : Promise.resolve(new Map())]);
  root.replaceChildren();
  const row = stats.find(r => r.TEAM_ID === t.id || r.TEAM === t.abbr);
  const rank = k => {
    const v = stats.map(r => r[k]).filter(x => x != null).sort((a, b) => (LOWER_IS_BETTER.has(k) ? a - b : b - a));
    const i = row?.[k] == null ? -1 : v.indexOf(row[k]);
    return i < 0 ? null : i + 1;
  };
  const tiles = TILE_STATS.filter(k => row?.[k] != null);
  root.append(
    h('section', { class: 'player-hero card team-hero', style: t.color ? `--team:${t.color}` : null },
      h('div', { class: 'player-hero-top' },
        h('div', { class: 'player-hero-id' },
          h('span', { class: 'eyebrow' }, `${t.conf}ern Conference · ${t.div} Division · ${season}`),
          h('h2', {}, t.name),
          h('div', { class: 'pills' }, h('span', { class: 'pill' }, row ? `${rec(row)} (${row.GP} GP)` : 'No record for this season'))),
        h('div', { class: 'actions row' },
          h('a', { class: 'btn btn-primary', href: `#/players?team=${t.abbr}` }, 'All players'),
          favButton({ label: t.name, sub: t.abbr, href: withSeason(`#/team/${t.abbr}`) }),
          h('a', { class: 'btn', href: `#/graph/t:${t.id}` }, 'Graph team'))),
      tiles.length ? h('div', { class: 'stat-tiles' }, tiles.map(k => h('div', { class: 'stat-tile', title: statDesc(k) },
        h('b', {}, fmtStat(k, row[k])), h('span', {}, statLabel(k)), rank(k) ? h('small', { class: 'muted' }, `${ordinal(rank(k))} of ${stats.length}`) : null))) : null));

  const roster = players.filter(r => r.team === t.abbr);
  const allGames = logs.get(t.id) || [];
  const form = formOf(allGames, 10);
  const liveBox = h('div', { class: 'lg-teamlive card', hidden: true });
  if (form.last.length) {
    const exp = row?.NET_RATING != null ? expectedWinPct(row.NET_RATING) : null;
    root.append(h('div', { class: 'card lg-formcard' },
      h('div', {}, h('span', { class: 'eyebrow' }, 'Form'), h('div', { class: 'row' }, formDots(form.last), h('b', {}, `${form.w}-${form.l} last ${form.last.length}`), form.streak ? h('span', { class: 'pill' }, `Streak ${form.streak}`) : null)),
      form.margin != null ? h('div', {}, h('span', { class: 'eyebrow' }, 'Avg margin'), h('b', {}, `${form.margin > 0 ? '+' : ''}${form.margin.toFixed(1)}`)) : null,
      exp != null && row.W_PCT != null ? h('div', { title: 'Win% implied by net rating (rule-of-thumb estimate)' }, h('span', { class: 'eyebrow' }, 'Expected record'),
        h('b', {}, `${Math.round(exp * row.GP)}-${row.GP - Math.round(exp * row.GP)}`), h('small', { class: 'muted' }, ` vs actual ${row.W}-${row.L}`)) : null), liveBox);
  } else root.append(liveBox);
  // Today's game for this team from the live sources (async, never blocks the page).
  loadLive().then(({ sb }) => {
    const g = (sb.value?.games || []).find(x => x.home.abbr === t.abbr || x.away.abbr === t.abbr);
    if (!g || !liveBox.isConnected) return;
    liveBox.hidden = false;
    liveBox.replaceChildren(h('span', { class: 'eyebrow' }, g.status === 'live' ? '● Live now' : g.status === 'final' ? 'Latest result' : 'Next game'),
      h('a', { href: gameHref(g), title: 'Open game details' }, h('b', {}, `${g.away.abbr} ${g.status === 'pre' ? '' : g.away.score ?? ''} @ ${g.home.abbr} ${g.status === 'pre' ? '' : g.home.score ?? ''}`)), h('span', { class: 'muted small' }, ` ${g.detail || ''}`));
  }).catch(() => {});
  if (row && stats.length > 1) root.append(h('div', { class: 'section-head' }, h('h3', {}, 'League rank by category'), h('span', { class: 'muted small' }, 'Longer bar = better (defence and turnovers are inverted)')), rankBars(stats, row));
  const mc = marginChart(allGames);
  if (mc) root.append(h('div', { class: 'section-head' }, h('h3', {}, 'Game-by-game margin'), h('span', { class: 'muted small' }, 'Hover a bar for the game')), h('div', { class: 'card' }, mc));
  const imp = impactSection(roster);
  if (imp) root.append(h('div', { class: 'section-head' }, h('h3', {}, 'Who drives the team')), imp);
  const have = ROSTER_STATS.filter(k => roster.some(r => r[k] != null));
  const cols = [
    { key: 'name', label: 'Player', text: true, cls: 'name', get: r => r.p.name,
      show: r => h('span', { class: 'row' }, playerPhoto(r.p, 24, r.PLAYER_ID), h('a', { href: withSeason(`#/player/${r.PLAYER_ID}`) }, r.p.name)) },
    { key: 'pos', label: 'Pos', text: true, get: r => r.p.pos || '' },
    ...have.map(k => ({ key: k, label: statLabel(k), title: statDesc(k), get: r => r[k], show: r => fmtStat(k, r[k]) })),
  ];
  root.append(h('div', { class: 'section-head' }, h('h3', {}, `Roster (${roster.length})`)),
    roster.length ? sortableTable(cols, roster, { sort: have.includes('MIN') ? 'MIN' : 'name', dir: -1 })
      : h('p', { class: 'muted' }, `No player stats for ${t.abbr} in ${season}.`));

  const games = logs.get(t.id) || [];
  root.append(h('div', { class: 'section-head' }, h('h3', {}, 'Recent games')));
  if (!games.length) { root.append(h('p', { class: 'muted' }, hasGamelogs() ? `No game log for ${t.abbr} in ${season}.` : 'No game logs in this dataset.')); return t; }
  root.append(sortableTable([
    { key: 'date', label: 'Date', text: true, get: r => r.GAME_DATE },
    { key: 'matchup', label: 'Matchup', text: true, get: r => r.MATCHUP || '' },
    { key: 'wl', label: 'W/L', text: true, get: r => r.WL || '' },
    { key: 'score', label: 'Score', get: r => r.PTS, show: r => (r.PLUS_MINUS != null ? `${r.PTS}–${r.PTS - r.PLUS_MINUS}` : r.PTS) },
    { key: 'REB', label: 'REB', get: r => r.REB }, { key: 'AST', label: 'AST', get: r => r.AST }, { key: 'PLUS_MINUS', label: '+/-', get: r => r.PLUS_MINUS },
  ], games.slice(-10).reverse(), { sort: 'date', dir: -1 }));
  return t;
}
