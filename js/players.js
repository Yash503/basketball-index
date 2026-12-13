// Players table: search, filters (team/position/draft class/contract), grouping, sorting, similar-to.
import { S, loadStats, salaryFor, similarity, hasSalaries, MIN_GP_DEFAULT, loadFailed, PATHS, seasonQ } from './data.js';
import { h, norm, replaceHash, copyButton, withSeason, emptyState, statLabel, statDesc, fmtStat, fmtMoney, fmtHeight, LOWER_IS_BETTER, playerPhoto } from './util.js';
import { addToCompare } from './compare.js';

const BASIC = ['AGE', 'GP', 'MIN', 'PTS', 'REB', 'AST', 'STL', 'BLK', 'TOV', 'FG_PCT', 'FG3_PCT', 'FT_PCT', 'PLUS_MINUS'];
const ADV = ['TS_PCT', 'EFG_PCT', 'USG_PCT', 'AST_PCT', 'REB_PCT', 'OFF_RATING', 'DEF_RATING', 'NET_RATING', 'PACE', 'PIE', 'PER', 'WS', 'BPM', 'VORP'];

// Column presets (table view) and one-click filter rules ("20+ PPG at 50%+ TS" etc.).
const PRESETS = [['basic', 'Basic stats', null], ['scoring', 'Scoring', ['GP', 'MIN', 'PTS', 'FG_PCT', 'FG3_PCT', 'FT_PCT', 'TS_PCT', 'EFG_PCT', 'USG_PCT', 'OFF_RATING']],
  ['passing', 'Playmaking', ['GP', 'MIN', 'AST', 'AST_PCT', 'AST_TO', 'TOV', 'TM_TOV_PCT', 'USG_PCT']], ['defense', 'Defence & rebounding', ['GP', 'MIN', 'REB', 'OREB', 'DREB', 'REB_PCT', 'STL', 'BLK', 'DEF_RATING']],
  ['adv', 'Advanced stats', null], ['all', 'All stats', null]];
const RULES = [['pts20', '20+ PPG', r => r.PTS >= 20], ['scorer', '20+ PPG & 55%+ TS', r => r.PTS >= 20 && r.TS_PCT >= 0.55], ['dime', '7+ APG', r => r.AST >= 7],
  ['glass', '10+ RPG', r => r.REB >= 10], ['stocks', '2+ stocks (STL+BLK)', r => (r.STL ?? 0) + (r.BLK ?? 0) >= 2], ['sniper', '38%+ 3P (5+ 3PA)', r => r.FG3_PCT >= 0.38 && r.FG3A >= 5],
  ['dd', 'Double-double avg', r => [r.PTS, r.REB, r.AST].filter(v => v >= 10).length >= 2], ['impact', 'Net rating +5', r => r.NET_RATING >= 5]];
// Rate stats need shot volume so a 1-for-1 shooter can't top a leaderboard.
const volume = (r, k) => (k === 'FG3_PCT' ? (r.FG3A ?? 0) >= 2 : k === 'TS_PCT' ? (r.FGA ?? 0) >= 8 : true);
const BOARDS = [['PTS', 1], ['REB', 1], ['AST', 1], ['STL', 1], ['BLK', 1], ['FG3_PCT', 1], ['TS_PCT', 1], ['NET_RATING', 1]];

// Filter state survives navigation within the session.
const NON_STAT = new Set(['PLAYER_ID', 'TEAM', 'TEAM_ABBR', 'TEAM_ID', 'SEASON_ID', 'p', 'team', 'salary', 'SALARY', 'sim', 'NICKNAME', 'PLAYER_NAME']);
const F = { q: '', team: '', pos: '', draft: '', minSal: '', maxSal: '', minGP: MIN_GP_DEFAULT, group: '', set: 'basic',
  sort: 'PTS', dir: -1, similar: '', limit: 150, view: 'cards', rule: '' };

const DEFAULTS = { ...F };
const QUERY_KEYS = ['q', 'team', 'pos', 'draft', 'minSal', 'maxSal', 'minGP', 'group', 'set', 'sort', 'dir', 'similar', 'view', 'rule'];
// Apply "#/players?team=BOS&sort=AST" to the filter state. A link with filters starts from the defaults.
export function applyQuery(query) {
  if (!QUERY_KEYS.some(k => query.has(k))) return;
  Object.assign(F, DEFAULTS);
  for (const k of QUERY_KEYS) {
    if (!query.has(k)) continue;
    const v = query.get(k);
    if (k === 'minGP') F.minGP = Math.max(0, Number(v) || 0);
    else if (k === 'dir') F.dir = v === 'asc' || v === '1' ? 1 : -1;
    else if (k === 'view') F.view = ['table', 'leaders'].includes(v) ? v : 'cards';
    else F[k] = v;
  }
  if (query.has('similar') && !query.has('sort')) { F.sort = 'SIM'; F.dir = -1; }
}
// Only non-default state goes in the URL.
export function stateToQuery() {
  const q = {};
  for (const k of QUERY_KEYS) {
    if (k === 'dir' || k === 'sort') continue;
    if (F[k] !== DEFAULTS[k] && F[k] !== '') q[k] = F[k];
  }
  if (F.sort !== DEFAULTS.sort || F.dir !== DEFAULTS.dir) { q.sort = F.sort; q.dir = F.dir > 0 ? 'asc' : 'desc'; }
  return q;
}

const draftLabel = p => (p.draft ? `${p.draft.year} R${p.draft.round ?? '?'} #${p.draft.pick ?? '?'}` : p.stub ? '–' : 'Undrafted');

export async function renderPlayers(root, query = new URLSearchParams()) {
  const season = S.season;
  applyQuery(query);
  root.append(h('div', { class: 'skeleton' }));
  const all = await loadStats(season);
  root.replaceChildren();
  if (!all.length) {
    root.append(emptyState(loadFailed(PATHS.stats(season)) ? 'Could not load player stats' : 'No player stats',
      `${S.base}${PATHS.stats(season)} ${loadFailed(PATHS.stats(season)) ? 'failed to load. Check that the site is served over HTTP, then reload.' : 'is empty.'}`, 'error-state'));
    return;
  }
  const have = new Set(Object.keys(all[0]));
  const hasSal = hasSalaries();
  // "All stats" = every numeric column actually present, in known order first.
  const KNOWN = [...BASIC, ...ADV];
  const extra = [...have].filter(k => !NON_STAT.has(k) && !KNOWN.includes(k) && all.some(r => typeof r[k] === 'number'));
  for (const r of all) { r.salary = salaryFor(r.p, season); }

  const sel = (opts, key, first) => h('select', { onchange: e => { F[key] = e.target.value; draw(); } },
    h('option', { value: '' }, first), opts.map(([v, l]) => h('option', { value: v, selected: F[key] === v }, l)));
  const teams = [...new Set(all.map(r => r.team).filter(Boolean))].sort();
  const years = [...new Set(all.map(r => r.p.draft?.year).filter(Boolean))].sort((a, b) => b - a);
  const num = key => h('input', { type: 'number', min: 0, step: 0.5, placeholder: key === 'minSal' ? 'min $M' : 'max $M',
    value: F[key], oninput: e => { F[key] = e.target.value; draw(); } });
  const simList = h('datalist', { id: 'sim-list' }, all.map(r => h('option', { value: r.p.name })));

  const controls = h('div', { class: 'controls toolbar card' },
    h('input', { type: 'search', placeholder: 'Search player…', value: F.q, oninput: e => { F.q = e.target.value; draw(); } }),
    sel(teams.map(t => [t, t]), 'team', 'All teams'),
    sel([['G', 'Guards'], ['F', 'Forwards'], ['C', 'Centers']], 'pos', 'All positions'),
    sel([...years.map(y => [String(y), `Class of ${y}`]), ['und', 'Undrafted']], 'draft', 'All draft classes'),
    hasSal ? [num('minSal'), num('maxSal')] : null,
    h('label', { class: 'check', title: 'Hide players with fewer games (avoids 1-game 100% shooters)' }, 'Min GP ',
      h('input', { type: 'number', min: 0, step: 1, class: 'narrow', value: F.minGP, oninput: e => { F.minGP = Math.max(0, +e.target.value || 0); draw(); } })),
    h('input', { list: 'sim-list', placeholder: 'Similar to…', value: F.similar, onchange: e => { F.similar = e.target.value; if (F.similar) { F.sort = 'SIM'; F.dir = -1; } draw(); } }),
    sel([['team', 'Group by team'], ['pos', 'Group by position'], ['draft', 'Group by draft class']], 'group', 'No grouping'),
    h('select', { onchange: e => { F.set = e.target.value; draw(); } },
      PRESETS.map(([v, l]) => h('option', { value: v, selected: F.set === v }, l))), 
    simList);
  const rules = h('div', { class: 'pf-rules', role: 'group', 'aria-label': 'Quick filters' }, h('span', { class: 'eyebrow' }, 'Quick filters'),
    RULES.map(([id, label]) => h('button', { class: 'chip-btn' + (F.rule === id ? ' active' : ''), onclick: e => { F.rule = F.rule === id ? '' : id; rules.querySelectorAll('.chip-btn').forEach(b => b.classList.toggle('active', b === e.currentTarget && F.rule === id)); draw(); } }, label)));
  // the "set" selector has no blank option semantics: treat '' as basic
  const out = h('div', { class: 'players-out' });
  const count = h('div', { class: 'muted small' });
  const sortSel = h('select', { title: 'Sort cards by', onchange: e => { F.sort = e.target.value; F.dir = e.target.value === 'name' || LOWER_IS_BETTER.has(e.target.value) ? 1 : -1; draw(); } });
  const dirBtn = h('button', { title: 'Reverse sort order', onclick: () => { F.dir = -F.dir; draw(); } }, '⇅');
  const viewToggle = h('div', { class: 'segmented' }, [['cards', 'Cards'], ['table', 'Table'], ['leaders', 'Leaderboards']].map(([v, l]) =>
    h('button', { class: F.view === v ? 'active' : '', onclick: e => { F.view = v; viewToggle.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === e.currentTarget)); draw(); } }, l)));
  const resetBtn = h('button', { class: 'btn', title: 'Clear all filters', onclick: () => { Object.assign(F, DEFAULTS); root.replaceChildren(); renderPlayers(root); } }, 'Reset');
  const copyBtn = copyButton('Copy link', () => location.href, 'Copy a link to this exact view');
  controls.append(resetBtn, copyBtn);
  root.append(h('div', { class: 'page-head' }, h('div', {}, h('span', { class: 'eyebrow' }, season), h('h2', {}, 'Players')), h('div', { class: 'row' }, sortSel, dirBtn, viewToggle)),
    controls, rules, count, out);

  const initials = n => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  const chip = (r, k) => h('div', { class: 'stat-chip', title: statDesc(k) }, h('b', {}, fmtStat(k, r[k])), h('span', {}, statLabel(k)));
  function playerCard(r) {
    return h('a', { class: 'card hover pcard', href: withSeason(`#/player/${r.PLAYER_ID}`) },
      h('div', { class: 'row' }, playerPhoto(r.p, 52, r.PLAYER_ID),
        h('div', { class: 'pcard-id' }, h('div', { class: 'pcard-name' }, r.p.name),
          h('div', { class: 'muted small' }, [r.team, r.p.pos].filter(Boolean).join(' · ') || '–')),
        r.sim != null ? h('span', { class: 'pill active' }, r.sim.toFixed(0) + '%') : null),
      h('div', { class: 'pcard-stats' }, ['PTS', 'REB', 'AST'].filter(k => have.has(k)).map(k => chip(r, k))),
      h('div', { class: 'pcard-foot muted small' }, h('span', {}, `${r.GP ?? '–'} GP`), h('span', {}, F.sort !== 'PTS' && F.sort !== 'name' && have.has(F.sort) ? `${statLabel(F.sort)} ${fmtStat(F.sort, r[F.sort])}` : (hasSal ? fmtMoney(r.salary) : fmtHeight(r.p.height_in)))));
  }

  function columns() {
    const set = F.set || 'basic';
    const preset = PRESETS.find(x => x[0] === set)?.[2];
    const stats = preset ? preset.filter(k => have.has(k)) : [...(set !== 'adv' ? BASIC : []), ...(set !== 'basic' ? ADV : []), ...(set === 'all' ? extra : [])].filter(k => have.has(k));
    const cols = [
      { key: 'name', label: 'Player', get: r => r.p.name, text: true },
      { key: 'team', label: 'Team', get: r => r.team, text: true },
      { key: 'pos', label: 'Pos', get: r => r.p.pos || '', text: true },
      ...stats.map(k => ({ key: k, label: statLabel(k), title: statDesc(k), get: r => r[k] })),
      { key: 'DRAFT', label: 'Draft', get: r => (r.p.draft ? r.p.draft.year * 1000 + (r.p.draft.pick || 0) : null), show: r => draftLabel(r.p) },
      ...(hasSal ? [{ key: 'SALARY', label: 'Salary', get: r => r.salary, show: r => fmtMoney(r.salary) }] : []),
      { key: 'HT', label: 'Ht', get: r => r.p.height_in, show: r => fmtHeight(r.p.height_in) },
    ];
    if (F.similar) cols.splice(3, 0, { key: 'SIM', label: 'Sim %', title: 'Similarity to the chosen player', get: r => r.sim, show: r => (r.sim == null ? '–' : r.sim.toFixed(0)) });
    return cols;
  }

  function draw() {
    replaceHash('players', { ...stateToQuery(), season: seasonQ() });
    const q = norm(F.q);
    let rows = all.filter(r => {
      if (q && !norm(r.p.name).includes(q)) return false;
      if (F.minGP && (r.GP ?? 0) < F.minGP) return false;
      if (F.team && r.team !== F.team) return false;
      if (F.pos && r.p.pos_group !== F.pos) return false;
      if (F.draft === 'und' ? r.p.draft : F.draft && String(r.p.draft?.year) !== F.draft) return false;
      if (F.rule && !RULES.find(x => x[0] === F.rule)?.[2](r)) return false;
      if (F.minSal !== '' && !(r.salary != null && r.salary >= F.minSal * 1e6)) return false;
      if (F.maxSal !== '' && !(r.salary != null && r.salary <= F.maxSal * 1e6)) return false;
      return true;
    });
    // similarity column
    for (const r of all) r.sim = null;
    const target = F.similar && all.find(r => norm(r.p.name) === norm(F.similar));
    if (target) {
      target.sim = 100;
      for (const s of similarity(all, target.PLAYER_ID, all.length)) s.row.sim = s.score;
    } else if (F.similar) { F.sort = F.sort === 'SIM' ? 'PTS' : F.sort; }

    const cols = columns();
    const col = cols.find(c => c.key === F.sort) || cols.find(c => c.key === 'PTS') || cols[3];
    const cmp = (a, b) => {
      const x = col.get(a), y = col.get(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (col.text ? String(x).localeCompare(String(y)) : x - y) * F.dir;
    };
    rows.sort(cmp);
    const gkey = { team: r => r.team || '—', pos: r => r.p.pos_group || '—', draft: r => r.p.draft?.year ? `Class of ${r.p.draft.year}` : 'Undrafted' }[F.group];
    let groups = [['', rows]];
    if (gkey) {
      const m = new Map();
      for (const r of rows) { const k = gkey(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
      groups = [...m].sort((a, b) => a[0].localeCompare(b[0]));
    }
    sortSel.replaceChildren(...cols.map(c => h('option', { value: c.key, selected: c.key === col.key }, c.label)));
    const total = rows.length;
    count.textContent = `${total} player${total === 1 ? '' : 's'}` + (F.similar && !target ? ' · pick a player from the suggestions for "Similar to"' : '');
    let shown = 0;
    if (F.view === 'leaders') {
      const min = Math.max(F.minGP, 1);
      const boards = BOARDS.filter(([k]) => have.has(k)).map(([k]) => {
        const top = rows.filter(r => r[k] != null && volume(r, k)).sort((a, b) => (b[k] - a[k]) * (LOWER_IS_BETTER.has(k) ? -1 : 1)).slice(0, 10);
        return h('div', { class: 'card pf-board' }, h('h3', {}, statLabel(k), ' ', h('span', { class: 'muted small' }, `top 10 · ${min}+ GP`)),
          h('ol', {}, top.map(r => h('li', {}, h('a', { class: 'row', href: withSeason(`#/player/${r.PLAYER_ID}`) }, playerPhoto(r.p, 28, r.PLAYER_ID), h('span', { class: 'pf-board-n' }, r.p.name), h('span', { class: 'muted small' }, r.team)), h('b', {}, fmtStat(k, r[k]))))),
          h('button', { class: 'btn', onclick: () => { F.view = 'table'; F.sort = k; F.dir = -1; root.replaceChildren(); renderPlayers(root); } }, 'Full ranking →'));
      });
      out.replaceChildren(h('div', { class: 'grid grid-auto pf-boards' }, boards), !total ? h('p', { class: 'muted' }, 'No players match these filters.') : null);
      return;
    }
    if (F.view === 'cards') {
      const frag = [];
      for (const [name, list] of groups) {
        const part = [];
        for (const r of list) { if (shown >= F.limit && !gkey) break; shown++; part.push(playerCard(r)); }
        if (name) frag.push(h('h3', { class: 'group-title' }, `${name} `, h('span', { class: 'muted' }, `(${list.length})`)));
        frag.push(h('div', { class: 'grid grid-auto pgrid' }, part));
      }
      out.replaceChildren(...frag, !total ? h('p', { class: 'muted' }, 'No players match these filters.') : null,
        !gkey && total > shown ? h('button', { class: 'btn', onclick: () => { F.limit = 1e9; draw(); } }, `Show all ${total}`) : null);
      return;
    }
    const tbody = h('tbody');
    for (const [name, list] of groups) {
      if (name) tbody.append(h('tr', { class: 'group' }, h('td', { colspan: cols.length }, `${name} (${list.length})`)));
      for (const r of list) {
        if (shown >= F.limit && !gkey) break;
        shown++;
        tbody.append(h('tr', {},
          cols.map(c => {
            if (c.key === 'name') return h('td', { class: 'name' }, h('a', { href: withSeason(`#/player/${r.PLAYER_ID}`) }, r.p.name), h('button', { type: 'button', class: 'add-cmp', title: 'Add to compare', 'aria-label': `Add ${r.p.name} to compare`, onclick: () => addToCompare(r.PLAYER_ID, r.p.name) }, '+'));
            if (c.key === 'team') return h('td', {}, S.teamByAbbr[r.team] ? h('a', { href: withSeason(`#/team/${r.team}`) }, r.team) : r.team);
            if (c.text) return h('td', {}, c.get(r));
            return h('td', { class: 'num' }, c.show ? c.show(r) : fmtStat(c.key, c.get(r)));
          })));
      }
    }
    const flip = c => {
      if (F.sort === c.key) F.dir = -F.dir;
      else { F.sort = c.key; F.dir = c.text || LOWER_IS_BETTER.has(c.key) ? 1 : -1; }
      draw();
    };
    const thead = h('thead', {}, h('tr', {}, cols.map(c => h('th', {
      class: (c.text ? '' : 'num ') + (c.key === col.key ? 'sorted' : ''), title: c.title || c.label, tabindex: 0, scope: 'col',
      'aria-sort': c.key === col.key ? (F.dir < 0 ? 'descending' : 'ascending') : null,
      onclick: () => flip(c),
      onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(c); } },
    }, c.label))));
    out.replaceChildren(h('div', { class: 'table-wrap' }, h('table', { class: 'stats' }, thead, tbody)),
      !gkey && total > shown ? h('button', { onclick: () => { F.limit = 1e9; draw(); } }, `Show all ${total}`) : null);
  }
  draw();
}
