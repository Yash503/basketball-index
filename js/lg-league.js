// League hub: power rankings, auto-generated storylines and a live-games strip. Embedded on #/teams (see team.js)
// and exported as renderLeague() in case a #/league route is added to main.js. Everything is derived from data that exists
// in data/ (team_stats, team_gamelogs, stats); nothing is invented (no salary, lineup or injury data in this dataset).
import { S, loadStats, loadTeamStats, loadTeamGamelogs, hasGamelogs, formOf, expectedWinPct } from './data.js';
import { h, fmtStat, sortableTable, favTeamAbbrs, favFirst, withSeason } from './util.js';
import { loadLive } from './sources.js';

const sgn = (v, d = 1) => (v == null ? '–' : (v > 0 ? '+' : '') + v.toFixed(d));
const tname = id => S.teamById[id]?.name || String(id);
const tlink = id => { const t = S.teamById[id]; return t ? h('a', { href: withSeason(`#/team/${t.abbr}`) }, t.name) : String(id); };

// Small W/L form dots (oldest -> newest).
export function formDots(games) {
  return h('span', { class: 'lg-form', title: games.map(g => g.WL).join(' ') },
    games.map(g => h('i', { class: g.WL === 'W' ? 'w' : 'l' })));
}

export async function leagueData(season = S.season) {
  const [teams, logs, players] = await Promise.all([loadTeamStats(season), hasGamelogs() ? loadTeamGamelogs(season) : new Map(), loadStats(season)]);
  const rows = teams.map(r => {
    const f = formOf(logs.get(r.TEAM_ID) || [], 10);
    const exp = r.NET_RATING != null ? expectedWinPct(r.NET_RATING) : null;
    return { ...r, form: f, exp, luck: exp != null && r.W_PCT != null ? r.W_PCT - exp : null };
  });
  return { rows, players, logs };
}

// Plain-English storylines. Each: {tag, head, text, href?}
export function storylines({ rows, players }) {
  const out = [];
  const best = (arr, k, dir = -1) => [...arr].filter(r => r[k] != null).sort((a, b) => (a[k] - b[k]) * dir)[0];
  if (!rows.length) return out;
  const top = best(rows, 'NET_RATING');
  if (top) out.push({ tag: 'Best team', head: `${tname(top.TEAM_ID)} lead the league`, text: `Net rating ${sgn(top.NET_RATING)} at ${top.W}-${top.L}.`, href: `#/team/${S.teamById[top.TEAM_ID]?.abbr}` });
  const off = best(rows, 'OFF_RATING'), def = best(rows, 'DEF_RATING', 1);
  if (off) out.push({ tag: 'Offence', head: `${tname(off.TEAM_ID)} have the top offence`, text: `${off.OFF_RATING.toFixed(1)} points per 100 possessions.`, href: `#/team/${S.teamById[off.TEAM_ID]?.abbr}` });
  if (def) out.push({ tag: 'Defence', head: `${tname(def.TEAM_ID)} have the stingiest defence`, text: `${def.DEF_RATING.toFixed(1)} allowed per 100 possessions.`, href: `#/team/${S.teamById[def.TEAM_ID]?.abbr}` });
  const lucky = best(rows.filter(r => r.GP >= 10), 'luck'), unlucky = best(rows.filter(r => r.GP >= 10), 'luck', 1);
  if (lucky && lucky.luck > 0.05) out.push({ tag: 'Overachiever', head: `${tname(lucky.TEAM_ID)} are winning more than their numbers say`, text: `${lucky.W}-${lucky.L} against an expected ${(lucky.exp * 100).toFixed(0)}% win rate from net rating (estimate).`, href: `#/team/${S.teamById[lucky.TEAM_ID]?.abbr}` });
  if (unlucky && unlucky.luck < -0.05) out.push({ tag: 'Underachiever', head: `${tname(unlucky.TEAM_ID)} deserve better`, text: `${unlucky.W}-${unlucky.L}, but net rating ${sgn(unlucky.NET_RATING)} points to about ${(unlucky.exp * 100).toFixed(0)}% (estimate).`, href: `#/team/${S.teamById[unlucky.TEAM_ID]?.abbr}` });
  const hot = [...rows].filter(r => r.form.last.length >= 5).sort((a, b) => b.form.w - a.form.w || (b.form.margin ?? 0) - (a.form.margin ?? 0))[0];
  const cold = [...rows].filter(r => r.form.last.length >= 5).sort((a, b) => a.form.w - b.form.w || (a.form.margin ?? 0) - (b.form.margin ?? 0))[0];
  if (hot) out.push({ tag: 'Hot', head: `${tname(hot.TEAM_ID)} are ${hot.form.w}-${hot.form.l} in their last ${hot.form.last.length}`, text: `Average margin ${sgn(hot.form.margin)}; streak ${hot.form.streak || '–'}.`, href: `#/team/${S.teamById[hot.TEAM_ID]?.abbr}` });
  if (cold && cold !== hot) out.push({ tag: 'Cold', head: `${tname(cold.TEAM_ID)} are ${cold.form.w}-${cold.form.l} in their last ${cold.form.last.length}`, text: `Average margin ${sgn(cold.form.margin)}; streak ${cold.form.streak || '–'}.`, href: `#/team/${S.teamById[cold.TEAM_ID]?.abbr}` });
  const pace = best(rows, 'PACE');
  if (pace) out.push({ tag: 'Pace', head: `${tname(pace.TEAM_ID)} play fastest`, text: `${pace.PACE.toFixed(1)} possessions per 48 (league avg ${(rows.reduce((s, r) => s + (r.PACE || 0), 0) / rows.length).toFixed(1)}).`, href: '#/scatter/PACE,NET_RATING' });
  // players
  const qual = players.filter(r => (r.GP ?? 0) >= 10 && (r.MIN ?? 0) >= 20);
  const scorer = best(qual, 'PTS'); if (scorer) out.push({ tag: 'Scoring', head: `${scorer.p.name} leads at ${fmtStat('PTS', scorer.PTS)} PPG`, text: `${scorer.team} · ${fmtStat('TS_PCT', scorer.TS_PCT)} TS%.`, href: `#/player/${scorer.PLAYER_ID}` });
  const eff = best(qual.filter(r => (r.USG_PCT ?? 0) >= 0.2), 'TS_PCT');
  if (eff) out.push({ tag: 'Efficiency', head: `${eff.p.name}: most efficient high-usage scorer`, text: `${fmtStat('TS_PCT', eff.TS_PCT)} TS% on ${fmtStat('USG_PCT', eff.USG_PCT)} usage (min 20 MPG, 20% usage).`, href: `#/player/${eff.PLAYER_ID}` });
  const pie = best(qual, 'PIE'); if (pie) out.push({ tag: 'Impact', head: `${pie.p.name} has the highest PIE`, text: `PIE ${fmtStat('PIE', pie.PIE)} for ${pie.team}.`, href: `#/player/${pie.PLAYER_ID}` });
  return out;
}

export function storyGrid(items) {
  return h('div', { class: 'lg-stories' }, items.map(s => h('a', { class: 'card hover lg-story', href: withSeason(s.href || '#/teams') },
    h('span', { class: 'lg-tag' }, s.tag), h('b', {}, s.head), h('span', { class: 'muted small' }, s.text))));
}

export function powerTable(rows) {
  const ranked = [...rows].sort((a, b) => (b.NET_RATING ?? -99) - (a.NET_RATING ?? -99)).map((r, i) => ({ ...r, rk: i + 1 }));
  const cols = [
    { key: 'rk', label: '#', get: r => r.rk },
    { key: 'team', label: 'Team', text: true, cls: 'name', get: r => tname(r.TEAM_ID), show: r => h('span', { class: 'lg-teamcell', style: S.teamById[r.TEAM_ID]?.color ? `--team:${S.teamById[r.TEAM_ID].color}` : null }, tlink(r.TEAM_ID)) },
    { key: 'W', label: 'W-L', get: r => r.W_PCT, show: r => `${r.W}-${r.L}` },
    { key: 'NET_RATING', label: 'Net', title: 'Net rating (points per 100 possessions)', get: r => r.NET_RATING, show: r => sgn(r.NET_RATING) },
    { key: 'OFF_RATING', label: 'ORtg', get: r => r.OFF_RATING, show: r => r.OFF_RATING?.toFixed(1) },
    { key: 'DEF_RATING', label: 'DRtg', get: r => (r.DEF_RATING == null ? null : -r.DEF_RATING), show: r => r.DEF_RATING?.toFixed(1), title: 'Lower is better; sort puts best defence first' },
    { key: 'l10', label: 'L10', get: r => (r.form.last.length ? r.form.w : null), show: r => (r.form.last.length ? h('span', {}, `${r.form.w}-${r.form.l} `, formDots(r.form.last)) : '–') },
    { key: 'strk', label: 'Strk', get: r => r.form.streakN || null, show: r => r.form.streak || '–' },
    { key: 'luck', label: 'vs exp', title: 'Actual win% minus the win% implied by net rating (estimate). Positive = winning more than the numbers suggest.', get: r => r.luck, show: r => (r.luck == null ? '–' : `${r.luck > 0 ? '+' : ''}${(r.luck * 100).toFixed(0)}%`) },
  ];
  return sortableTable(cols, ranked, { sort: 'rk', dir: 1 });
}

// Live-games strip. Loads asynchronously and never blocks the page; shows nothing if every source fails.
export function liveStrip() {
  const box = h('section', { class: 'lg-live card', hidden: true });
  loadLive().then(({ sb }) => {
    const g = sb.value?.games || [];
    if (!g.length) return;
    const live = g.filter(x => x.status === 'live').length;
    box.hidden = false;
    const mine = favTeamAbbrs();
    box.replaceChildren(
      h('div', { class: 'lg-live-head' }, h('b', {}, live ? `● ${live} live now` : `Games ${String(sb.value.date || '').slice(0, 10)}`), h('a', { href: withSeason('#/live'), class: 'small' }, 'Scoreboard & standings →')),
      h('div', { class: 'lg-live-games' }, favFirst(g, mine).slice(0, 12).map(x => h('a', { class: 'lg-livegame ' + x.status, href: withSeason(`#/team/${x.home.abbr}`) },
        h('span', {}, mine.includes(x.home.abbr) || mine.includes(x.away.abbr) ? h('span', { class: 'fav-star', title: 'Your team' }, '★ ') : null, `${x.away.abbr} ${x.status === 'pre' ? '' : x.away.score ?? ''}`), h('span', {}, `${x.home.abbr} ${x.status === 'pre' ? '' : x.home.score ?? ''}`),
        h('small', { class: 'muted' }, x.status === 'pre' ? 'Upcoming' : x.detail)))));
  }).catch(() => { /* no live data: strip stays hidden */ });
  return box;
}

export async function renderLeagueHub(root, data) {
  const d = data || await leagueData();
  if (!d.rows.length) { root.append(h('p', { class: 'muted' }, 'No team stats for ' + S.season)); return; }
  root.append(
    liveStrip(),
    h('div', { class: 'section-head' }, h('h3', {}, 'Storylines'), h('span', { class: 'muted small' }, 'Auto-generated from this season’s data')),
    storyGrid(storylines(d)),
    h('div', { class: 'section-head' }, h('h3', {}, 'Power rankings'), h('span', { class: 'muted small' }, 'Ranked by net rating. Click a header to re-sort.')),
    h('div', { class: 'card' }, powerTable(d.rows)),
    h('p', { class: 'muted small' }, h('a', { href: withSeason('#/scatter/OFF_RATING,DEF_RATING') }, 'Explore teams and players on the scatter →')));
}

export async function renderLeague(root) {
  root.append(h('div', { class: 'page-head' }, h('div', {}, h('span', { class: 'eyebrow' }, `Season ${S.season}`), h('h2', {}, 'League'))));
  await renderLeagueHub(root);
}
