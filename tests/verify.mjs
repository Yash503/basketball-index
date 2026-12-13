// Run from project root: node tests/verify.mjs
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };

// Minimal DOM stub so util.js's h() works.
class El {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.kids = []; this.listeners = {}; this.removed = false; const s = new Set(); this.classList = { add: c => s.add(c), has: c => s.has(c) }; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { this.listeners[t] = f; }
  append(...k) { this.kids.push(...k); }
  replaceChildren(...k) { this.kids = [...k]; }
  remove() { this.removed = true; }
  get nodeType() { return 1; }
}
globalThis.document = { createElement: t => new El(t), createTextNode: s => ({ nodeType: 3, text: s }) };

const root = process.cwd();
const util = await import(pathToFileURL(path.join(root, 'js/util.js')).href);
const { initialsOf, playerPhoto } = util;

ok(initialsOf('LeBron James') === 'LJ', 'initialsOf two words');
ok(initialsOf('Nikola Jokic Jr') === 'NJ', 'initialsOf caps at 2 letters');
ok(initialsOf('  madonna ') === 'M', 'initialsOf single, uppercased, trimmed');
ok(initialsOf('') === '?' && initialsOf(null) === '?', 'initialsOf empty -> ?');

const img = p => p.kids.find(k => k.tag === 'img');
let p = playerPhoto({ id: 203999, name: 'Test Player' }, 40);
ok(img(p)?.attrs.src === 'https://cdn.nba.com/headshots/nba/latest/260x190/203999.png', 'CDN URL from numeric id');
ok(p.attrs.style === '--sz:40px', 'size style');
p = playerPhoto({ id: '203999', name: 'A B' });
ok(img(p)?.attrs.src.endsWith('/203999.png'), 'numeric-string id accepted');
p = playerPhoto({ id: 5, name: 'A B', photo: 'https://example.com/x.jpg' });
ok(img(p)?.attrs.src === 'https://example.com/x.jpg', 'https custom photo used');
p = playerPhoto({ id: 5, name: 'A B', headshot: 'https://example.com/h.jpg' });
ok(img(p)?.attrs.src === 'https://example.com/h.jpg', 'https headshot used');
p = playerPhoto({ id: 5, name: 'A B', photo: 'http://example.com/x.jpg' });
ok(img(p)?.attrs.src.startsWith('https://cdn.nba.com/'), 'http custom photo rejected -> CDN fallback');
p = playerPhoto({ id: 5, name: 'A B', photo: 'javascript:alert(1)' });
ok(img(p)?.attrs.src.startsWith('https://cdn.nba.com/'), 'javascript: photo rejected');
p = playerPhoto({ id: 'abc', name: 'A B', photo: 'http://x/y.png' });
ok(!img(p), 'non-numeric id + non-https -> no img, initials only');
ok(p.kids[0]?.text === 'AB', 'initials rendered as fallback text');
p = playerPhoto({ id: 7, name: 'A B' });
img(p).listeners.error();
ok(img(p).removed === true, 'img removed on error');
img(p).listeners.load();
ok(p.classList.has('loaded'), 'loaded class on load');

// Presets in scatter.js vs data-sample/stats/*.json
const src = fs.readFileSync(path.join(root, 'js/scatter.js'), 'utf8');
const block = src.match(/const PRESETS = \[([\s\S]*?)\n\];/);
ok(!!block, 'found PRESETS block');
const presets = [...block[1].matchAll(/\[\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'/g)].map(m => ({ name: m[1], x: m[2], y: m[3] }));
ok(presets.length >= 3, `parsed ${presets.length} presets`);
const dir = path.join(root, 'data-sample/stats');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
ok(files.length > 0, `stat files: ${files.join(', ')}`);
for (const f of files) {
  const cols = new Set(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).cols);
  cols.add('SALARY'); // synthesized from salary data at runtime
  for (const k of ['FPTS', 'PRA', 'STOCKS']) cols.add(k); // derived in js/scatter-tools.js addDerived()
  for (const pr of presets) ok(cols.has(pr.x) && cols.has(pr.y), `${f}: preset "${pr.name}" (${pr.x}, ${pr.y})`);
}


// ---- routing / URL state helpers ----
const { parseHash, buildQuery, tableToObjs, sortableTable, fmtStat } = util;
let r = parseHash('#/players?team=BOS&sort=AST');
ok(r.name === 'players' && r.arg === '' && r.query.get('team') === 'BOS' && r.query.get('sort') === 'AST', 'parseHash players + query');
r = parseHash('#/graph/p:1,2?stat=PTS');
ok(r.name === 'graph' && r.arg === 'p:1,2' && r.query.get('stat') === 'PTS', 'parseHash graph arg with colon/comma + query');
r = parseHash('');
ok(r.name === 'home' && r.arg === '', 'parseHash empty -> home');
r = parseHash('#/team/BOS');
ok(r.name === 'team' && r.arg === 'BOS', 'parseHash team route');
ok(buildQuery({ a: 1, b: '', c: null, d: false, e: 0, f: 'x y' }) === 'a=1&e=0&f=x+y', 'buildQuery drops empty values, keeps 0');
ok(tableToObjs({ cols: ['a'] }).length === 0 && tableToObjs({}).length === 0 && tableToObjs(null).length === 0, 'tableToObjs tolerates malformed tables');
ok(tableToObjs({ cols: ['a', 'b'], rows: [[1, 2]] })[0].b === 2, 'tableToObjs converts rows');

// sortableTable ordering (nulls last, text vs numeric, header click toggles)
const txt = n => (n.text ?? (n.kids || []).map(txt).join(''));
const firstCol = wrap => wrap.kids[0].kids[1].kids.map(tr => txt(tr.kids[0]));
const rowsT = [{ n: 'b', v: 2 }, { n: 'a', v: 10 }, { n: 'c', v: null }, { n: 'd', v: 5 }];
const colsT = [{ key: 'n', label: 'N', text: true, get: x => x.n }, { key: 'v', label: 'V', get: x => x.v, show: x => fmtStat('PTS', x.v) }];
let wrapT = sortableTable(colsT, rowsT, { sort: 'v', dir: -1 });
ok(firstCol(wrapT).join('') === 'adbc', 'sortableTable numeric desc, null last');
wrapT.kids[0].kids[0].kids[0].kids[1].listeners.click();
ok(firstCol(wrapT).join('') === 'bdac', 'sortableTable header click flips to asc, null still last');
wrapT = sortableTable(colsT, rowsT, { sort: 'n', dir: 1 });
ok(firstCol(wrapT).join('') === 'abcd', 'sortableTable text asc');
ok(firstCol(sortableTable(colsT, rowsT, { sort: 'n', dir: 1, limit: 2 })).length === 2, 'sortableTable limit');

// players page URL state round trip
const players = await import(pathToFileURL(path.join(root, 'js/players.js')).href);
players.applyQuery(new URLSearchParams('team=BOS&pos=G&sort=AST&dir=asc&minGP=0&view=table&q=jay'));
const q = players.stateToQuery();
ok(q.team === 'BOS' && q.pos === 'G' && q.sort === 'AST' && q.dir === 'asc' && q.minGP === 0 && q.view === 'table' && q.q === 'jay', 'players state -> query round trip');
players.applyQuery(new URLSearchParams('team=NYK'));
const q2 = players.stateToQuery();
ok(q2.team === 'NYK' && !q2.pos && !q2.sort && !q2.view, 'a link with filters starts from defaults (no leaked state)');
players.applyQuery(new URLSearchParams('season=2024-25'));
ok(players.stateToQuery().team === 'NYK', 'season-only query leaves filters alone');
players.applyQuery(new URLSearchParams('q=x&dir=desc'));
ok(Object.keys(players.stateToQuery()).join() === 'q', 'default state yields minimal query');

// Wiring checks on source files
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const mainSrc = read('js/main.js');
ok(/renderTeam\(/.test(mainSrc) && /renderTeams\(/.test(mainSrc), 'main.js routes team and teams');
ok(/Page not found/.test(mainSrc), 'main.js has a 404 for unknown routes');
ok(/document\.title/.test(mainSrc), 'main.js sets the page title');
ok(/#\/team\//.test(read('js/sources.js')), 'standings link to team pages');

// Data integrity for every dataset the site can load
for (const dirName of ['data', 'data-sample']) {
  const base = path.join(root, dirName);
  if (!fs.existsSync(path.join(base, 'meta.json'))) { console.log(`SKIP ${dirName}/ (not present)`); continue; }
  const meta = JSON.parse(fs.readFileSync(path.join(base, 'meta.json'), 'utf8'));
  const teamsArr = JSON.parse(fs.readFileSync(path.join(base, 'teams.json'), 'utf8'));
  const teams = tableToObjs(teamsArr);
  const abbrs = new Set(teams.map(t => t.abbr));
  const ids = new Set(teams.map(t => t.id));
  ok(teams.length >= 2 && teams.every(t => t.abbr && t.name && t.id && ['East', 'West'].includes(t.conf)), `${dirName}: teams have abbr/name/id/conf`);
  ok(new Set(teams.map(t => t.abbr)).size === teams.length, `${dirName}: team abbreviations unique`);
  ok(meta.seasons?.length > 0 && (!meta.current_season || meta.seasons.includes(meta.current_season)), `${dirName}: current_season is one of seasons`);
  const players = tableToObjs(JSON.parse(fs.readFileSync(path.join(base, 'players.json'), 'utf8')));
  const pids = new Set(players.map(p => p.id));
  ok(pids.size === players.length, `${dirName}: player ids unique`);
  for (const sn of meta.seasons) {
    const sp = path.join(base, 'stats', sn + '.json'), tp = path.join(base, 'team_stats', sn + '.json');
    ok(fs.existsSync(sp), `${dirName}: stats/${sn}.json exists`);
    if (fs.existsSync(sp)) {
      const rows = tableToObjs(JSON.parse(fs.readFileSync(sp, 'utf8')));
      const unknown = rows.filter(x => !pids.has(x.PLAYER_ID)).length;
      ok(unknown === 0 || unknown / rows.length < 0.05, `${dirName}: ${sn} stats rows missing from players.json: ${unknown}/${rows.length} (loader falls back to stub)`);
      const badTeam = [...new Set(rows.map(x => x.TEAM).filter(t => t && !abbrs.has(t)))];
      ok(badTeam.length === 0, `${dirName}: ${sn} player TEAM codes all in teams.json${badTeam.length ? ' (unknown: ' + badTeam.join(',') + ')' : ''}`);
    }
    if (fs.existsSync(tp)) {
      const rows = tableToObjs(JSON.parse(fs.readFileSync(tp, 'utf8')));
      ok(rows.every(x => ids.has(x.TEAM_ID)), `${dirName}: ${sn} team_stats TEAM_IDs in teams.json`);
    }
  }
}

console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED');
process.exit(fail ? 1 : 0);
