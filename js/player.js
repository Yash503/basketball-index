// Player detail page with career table, trend chart and similar players.
import { S, loadStats, loadGamelogs, salaryFor, similarity, hasSalaries, hasGamelogs, MIN_GP_DEFAULT } from './data.js';
import { h, emptyState, sortableTable, statLabel, statDesc, fmtStat, fmtMoney, fmtHeight, scaleVal, COLORS, playerPhoto, rolling, copyButton, withSeason, favButton } from './util.js';
import { makeChart } from './charts.js';
import { addToCompare, getCmp, compareHref } from './compare.js';
import { percentiler, percentileBars, formSummary, badgeEls, sparkline, drawShareCard, downloadCanvas, loadSimilarFile, pctColor } from './pf-lib.js';


const TABLE_STATS = ['GP', 'MIN', 'PTS', 'REB', 'AST', 'STL', 'BLK', 'TOV', 'FG_PCT', 'FG3_PCT', 'FT_PCT', 'TS_PCT', 'USG_PCT', 'OFF_RATING', 'DEF_RATING', 'NET_RATING', 'PIE', 'PER', 'WS', 'BPM', 'VORP'];

const PROFILE = ['PTS', 'REB', 'AST', 'STL', 'BLK', 'TOV', 'FG_PCT', 'FG3_PCT', 'FT_PCT', 'TS_PCT', 'EFG_PCT', 'USG_PCT', 'AST_PCT', 'REB_PCT', 'NET_RATING', 'PIE'];
const RADAR_KEYS = ['PTS', 'REB', 'AST', 'STL', 'BLK', 'TS_PCT', 'USG_PCT', 'FG3_PCT'];

// Primary hero action: adds to the remembered compare list (max 4); an "Open" link appears once 2+ players are queued.
function compareAction(id, name) {
  const wrap = h('span', { class: 'row' });
  const paint = () => {
    const n = getCmp().length;
    wrap.replaceChildren(h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { addToCompare(id, name); paint(); } }, 'Add to compare'),
      n >= 2 || (n === 1 && !getCmp().includes(id)) ? h('a', { class: 'btn', href: compareHref(id) }, `Open compare (${n})`) : null);
  };
  paint();
  return wrap;
}

export async function renderPlayer(root, id) {
  if (!Number.isFinite(id)) { root.append(emptyState('Invalid player id', 'The link does not contain a numeric player id.', 'error-state'), h('p', {}, h('a', { href: '#/players' }, 'Browse all players →'))); return; }
  root.append(h('div', { class: 'skeleton' }));
  const seasons = S.meta.seasons;
  const tables = await Promise.all(seasons.map(s => loadStats(s)));
  root.innerHTML = '';
  const byS = seasons.map((s, i) => ({ s, rows: tables[i], row: tables[i].find(r => r.PLAYER_ID === id) }));
  const mine = byS.filter(x => x.row);
  // A player can appear in stats without a players.json entry: fall back to the stats row.
  const p = S.playerById[id] || mine.at(-1)?.row.p;
  if (!p) { root.append(emptyState('Player not found', `No player has id ${id}.`, 'error-state'), h('p', {}, h('a', { href: '#/players' }, 'Browse all players →'))); return; }
  const cur = S.season;
  const latestTeam = mine.at(-1)?.row.team || p.team;
  const t = S.teamByAbbr[latestTeam];
  const known = !p.stub;

  const info = [
    ['Team', t ? h('a', { href: withSeason(`#/team/${t.abbr}`) }, t.name) : latestTeam || '–'], ['Position', p.pos || '–'], ['Height', fmtHeight(p.height_in)],
    ['Weight', p.weight ? p.weight + ' lb' : '–'], ['Draft', p.draft ? `${p.draft.year} · R${p.draft.round ?? '?'} #${p.draft.pick ?? '?'}` : known ? 'Undrafted' : '–'],
    ['College', p.college || '–'], ['Country', p.country || '–'],
    ...(hasSalaries() ? [[`Salary ${cur}`, fmtMoney(salaryFor(p, cur))]] : []),
  ];
  const lastRow = mine.at(-1)?.row;
  const initials = p.name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  const tile = (k, row) => h('div', { class: 'stat-tile', title: statDesc(k) }, h('b', {}, row ? fmtStat(k, row[k]) : '–'), h('span', {}, statLabel(k)));
  const curRow = byS.find(x => x.s === cur)?.row || lastRow;
  const heroStats = ['PTS', 'REB', 'AST', 'STL', 'BLK', 'FG_PCT', 'FG3_PCT', 'TS_PCT'].filter(k => curRow && curRow[k] != null);
  root.append(
    h('section', { class: 'player-hero card' },
      h('div', { class: 'player-hero-top' },
        playerPhoto(p, 96, id),
        h('div', { class: 'player-hero-id' },
          h('span', { class: 'eyebrow' }, [t ? t.name : latestTeam, p.pos].filter(Boolean).join(' · ')),
          h('h2', {}, p.name),
          h('div', { class: 'pills' }, [p.height_in ? fmtHeight(p.height_in) : null, p.weight ? p.weight + ' lb' : null, p.country].filter(Boolean).map(x => h('span', { class: 'pill' }, x)))),
        h('div', { class: 'actions row' },
          compareAction(id, p.name),
          favButton({ label: p.name, sub: p.team || '', href: withSeason(`#/player/${id}`) }),
          h('a', { class: 'btn', href: `#/graph/p:${id}` }, hasGamelogs() ? 'Graph game log' : 'Graph seasons'))),
      heroStats.length ? h('div', { class: 'stat-tiles' }, heroStats.map(k => tile(k, curRow))) : null,
      curRow ? h('div', { class: 'muted small' }, `Per-game stats, ${byS.find(x => x.row === curRow)?.s || cur}`) : null),
    h('dl', { class: 'info' }, info.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));

  // ---- pf: percentile profile, radar, form badges, share card ----
  const seasonRowsAll = byS.find(x => x.row === curRow)?.rows || [];
  const profSeason = byS.find(x => x.row === curRow)?.s || cur;
  if (curRow && seasonRowsAll.length) {
    const pct = percentiler(seasonRowsAll);
    const bars = PROFILE.filter(k => curRow[k] != null);
    const radarKeys = RADAR_KEYS.filter(k => curRow[k] != null);
    const gamesP = hasGamelogs() ? ((await loadGamelogs(profSeason)).get(id) || []) : [];
    const form = formSummary(gamesP);
    const radarBox = h('div', { class: 'chart-box pf-radar' });
    const shareBtn = h('button', { class: 'btn', title: 'Download a shareable PNG card', onclick: () =>
      downloadCanvas(drawShareCard({ p, team: t, season: profSeason, row: curRow, pct, keys: bars }), `${p.slug || p.name.replace(/\s+/g, '-').toLowerCase()}-${profSeason}.png`) }, 'Share card (PNG)');
    const linkBtn = copyButton();
    root.append(h('section', { class: 'card pf-profile' },
      h('div', { class: 'row spread' }, h('h3', {}, `Percentile profile · ${profSeason}`), h('div', { class: 'row' }, linkBtn, shareBtn)),
      form.badges.length ? h('div', { class: 'pf-badges' }, badgeEls(form.badges)) : null,
      h('div', { class: 'pf-profile-grid' }, percentileBars(pct, curRow, bars), radarBox),
      h('p', { class: 'muted small' }, `Percentile vs players with ${MIN_GP_DEFAULT}+ GP in ${profSeason} (100 = best; turnovers and defensive rating are inverted).`)));
    if (radarKeys.length >= 3) {
      const canvas = h('canvas'); radarBox.append(canvas);
      makeChart(canvas, { type: 'radar', data: { labels: radarKeys.map(statLabel), datasets: [{ label: p.name, data: radarKeys.map(k => pct(k, curRow[k])),
        borderColor: COLORS[0], backgroundColor: COLORS[0] + '44', pointBackgroundColor: COLORS[0] }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { r: { min: 0, max: 100, ticks: { backdropColor: 'transparent', stepSize: 25 } } } } });
    }
    // Form: game-log chart with rolling average, career highs
    if (gamesP.length >= 3) {
      const gbox = h('div', { class: 'chart-box small' }), gcanvas = h('canvas'); gbox.append(gcanvas);
      const KEYS = ['PTS', 'REB', 'AST'];
      const gdraw = k => {
        gchart?.destroy(); const c2 = h('canvas'); gbox.replaceChildren(c2);
        const v = gamesP.map(g => g[k]);
        gchart = makeChart(c2, { type: 'bar', data: { labels: gamesP.map(g => g.GAME_DATE.slice(5)), datasets: [
          { type: 'bar', label: statLabel(k), data: v, backgroundColor: gamesP.map(g => (g.WL === 'L' ? '#ff5d6c88' : COLORS[0] + 'aa')) },
          { type: 'line', label: 'Rolling 5', data: rolling(v, 5), borderColor: COLORS[2], backgroundColor: COLORS[2], pointRadius: 0, tension: 0.3 }] },
          options: { responsive: true, maintainAspectRatio: false, scales: { x: { ticks: { maxTicksLimit: 12 } } } } });
      };
      let gchart = null;
      const highs = ['PTS', 'REB', 'AST', 'STL', 'BLK', 'FG3M'].filter(k => form.highs[k]);
      root.append(h('section', { class: 'card chart-card pf-form' },
        h('div', { class: 'row spread' }, h('h3', {}, `Game log · ${profSeason}`), h('div', { class: 'row' },
          sparkline(gamesP.slice(-15).map(g => g.PTS)), h('select', { onchange: e => gdraw(e.target.value) }, KEYS.map(k => h('option', { value: k }, statLabel(k)))))),
        gbox,
        h('p', { class: 'muted small' }, 'Bars: each game (red = loss). Line: rolling 5-game average.'),
        highs.length ? h('div', { class: 'pf-highs' }, h('span', { class: 'eyebrow' }, 'Season highs'), highs.map(k => h('span', { class: 'pill', title: `${form.highs[k].MATCHUP} · ${form.highs[k].GAME_DATE}` }, `${form.highs[k][k]} ${statLabel(k)}`))) : null));
      gdraw('PTS');
    }
  }

  // Season-by-season table
  const have = TABLE_STATS.filter(k => mine.some(x => x.row[k] != null));
  const seasonTable = h('details', { class: 'collapsible card', open: mine.length <= 6 }, h('summary', {}, 'Season by season'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'stats' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Season'), h('th', {}, 'Team'), have.map(k => h('th', { class: 'num', title: statDesc(k) }, statLabel(k))))),
      h('tbody', {}, mine.length ? mine.map(x => h('tr', {}, h('td', {}, x.s), h('td', {}, x.row.team), have.map(k => h('td', { class: 'num' }, fmtStat(k, x.row[k]))))) :
        h('tr', {}, h('td', { colspan: 2 + have.length }, 'No stats found for this player in the loaded seasons.'))))));
  root.append(seasonTable);

  // Trend chart
  if (mine.length) {
    let box = h('div', { class: 'chart-box small' });
    let chart = null;
    const draw = choice => {
      chart?.destroy();
      const keys = choice === 'BIG3' ? ['PTS', 'REB', 'AST'] : [choice];
      const canvas = h('canvas');
      box.replaceChildren(canvas);
      chart = makeChart(canvas, {
        type: 'line',
        data: { labels: mine.map(x => x.s), datasets: keys.map((k, i) => ({
          label: statLabel(k), data: mine.map(x => scaleVal(k, x.row[k])), borderColor: COLORS[i], backgroundColor: COLORS[i], tension: 0.25, spanGaps: true })) },
        options: { responsive: true, maintainAspectRatio: false },
      });
    };
    root.append(h('div', { class: 'card chart-card' },
      h('div', { class: 'row spread' }, h('h3', {}, 'Trend (per game)'),
        h('select', { onchange: e => draw(e.target.value) },
          h('option', { value: 'BIG3' }, 'PTS / REB / AST'), have.map(k => h('option', { value: k, title: statDesc(k) }, statLabel(k))))),
      box));
    draw('BIG3');
  }

  // Salary history (only when the dataset has salaries)
  const sal = Object.entries(p.salaries || {}).filter(([, v]) => v != null).sort();
  if (hasSalaries() && sal.length) {
    root.append(h('div', { class: 'card' }, h('h3', {}, 'Salary'),
      h('div', { class: 'stat-tiles' }, sal.map(([s, v]) => h('div', { class: 'stat-tile' }, h('b', {}, fmtMoney(v)), h('span', {}, s))))));
  }

  // Recent games (needs game logs in the dataset)
  if (hasGamelogs()) {
    const games = ((await loadGamelogs(cur)).get(id) || []).slice(-10).reverse();
    if (games.length) {
      const g = k => ({ key: k, label: statLabel(k), title: statDesc(k), get: r => r[k], show: r => (r[k] == null ? '–' : fmtStat(k, r[k])) });
      root.append(h('div', { class: 'section-head' }, h('h3', {}, `Recent games (${cur})`)),
        sortableTable([
          { key: 'date', label: 'Date', text: true, get: r => r.GAME_DATE },
          { key: 'matchup', label: 'Matchup', text: true, get: r => r.MATCHUP || '' },
          { key: 'wl', label: 'W/L', text: true, get: r => r.WL || '' },
          ...['MIN', 'PTS', 'REB', 'AST', 'STL', 'BLK', 'TOV', 'PLUS_MINUS'].filter(k => games.some(r => r[k] != null)).map(g),
        ], games, { sort: 'date', dir: -1 }));
    }
  }

  // Similar players: precomputed neighbours (similar.json) when present, else client-side z-score distance
  const seasonRows = byS.find(x => x.s === cur)?.rows || [];
  let sims = [], fromFile = false;
  if (seasonRows.some(r => r.PLAYER_ID === id)) {
    const file = await loadSimilarFile();
    const list = file?.seasons?.[cur]?.[id];
    if (list?.length) {
      const byId = new Map(seasonRows.map(r => [r.PLAYER_ID, r]));
      sims = list.map(([oid, sc]) => ({ row: byId.get(oid), score: sc * 100 })).filter(x => x.row).slice(0, 8);
      fromFile = sims.length > 0;
    }
    if (!sims.length) sims = similarity(seasonRows, id, 8);
  }
  const me = seasonRows.find(r => r.PLAYER_ID === id);
  const cmpKeys = ['PTS', 'REB', 'AST', 'TS_PCT'];
  root.append(h('div', { class: 'section-head' }, h('h3', {}, `Similar players (${cur})`)),
    sims.length ? h('div', { class: 'grid grid-auto' }, sims.map(x => h('div', { class: 'card sim-card' },
      h('div', { class: 'row' }, playerPhoto(x.row.p, 36, x.row.PLAYER_ID),
        h('a', { class: 'pcard-name', href: withSeason(`#/player/${x.row.PLAYER_ID}`) }, x.row.p.name)),
      h('div', { class: 'muted small' }, x.row.team),
      h('div', { class: 'bar' }, h('i', { style: `width:${Math.max(0, Math.min(100, x.score))}%` })),
      h('div', { class: 'row spread small' }, h('span', {}, `${x.score.toFixed(0)}% match`),
        h('span', { class: 'muted' }, `${fmtStat('PTS', x.row.PTS)} / ${fmtStat('REB', x.row.REB)} / ${fmtStat('AST', x.row.AST)}`)),
      me ? h('div', { class: 'pf-diffs small' }, cmpKeys.filter(k => me[k] != null && x.row[k] != null).map(k => {
        const d = x.row[k] - me[k], pctK = /_PCT$/.test(k);
        return h('span', { class: d >= 0 ? 'up' : 'down', title: `${statLabel(k)} vs ${p.name}` }, `${statLabel(k)} ${d >= 0 ? '+' : '−'}${pctK ? Math.abs(d * 100).toFixed(1) : Math.abs(d).toFixed(1)}`);
      })) : null,
      h('button', { type: 'button', class: 'btn', onclick: () => addToCompare(x.row.PLAYER_ID, x.row.p.name) }, '+ Compare'))))
      : h('p', { class: 'muted' }, `No ${cur} stats for this player, so no similarity list.`),
    h('p', { class: 'muted small' }, fromFile ? 'Similarity from the precomputed nearest-neighbour model (data/similar.json). Green/red chips show the neighbour minus this player.'
      : 'Similarity = z-scored distance across minutes, scoring, rebounding, passing, defence, shooting efficiency and usage.'));
}
