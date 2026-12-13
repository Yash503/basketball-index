// Run from project root: node tests/scatter-tools.mjs
// Exercises js/scatter-tools.js against data-sample/ with a fake DOM and a file-backed fetch.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const close = (a, b, e = 1e-9) => Math.abs(a - b) < e;

class El {
  constructor(t) { this.tag = t; this.attrs = {}; this.kids = []; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener() {}
  append(...k) { this.kids.push(...k); }
  get nodeType() { return 1; }
}
globalThis.document = { createElement: t => new El(t), createTextNode: s => ({ nodeType: 3, text: s }) };
const root = process.cwd();
globalThis.fetch = async url => {
  const f = path.join(root, String(url).replace(/^\.?\//, '').split('?')[0]);
  if (!fs.existsSync(f)) return { ok: false, status: 404, json: async () => null };
  return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(f, 'utf8')) };
};
const T = await import(pathToFileURL(path.join(root, 'js/scatter-tools.js')).href);

// regression
const line = [1, 2, 3, 4, 5].map(x => ({ x, y: 2 * x + 1 }));
const f = T.linreg(line);
ok(close(f.slope, 2) && close(f.intercept, 1) && close(f.r2, 1), 'linreg exact line: slope 2, intercept 1, R²=1');
ok(close(T.linreg([1, 2, 3, 4].map(x => ({ x, y: -x }))).r, -1), 'negative correlation r=-1');
ok(T.linreg([{ x: 1, y: 1 }, { x: 2, y: 2 }]) === null, 'linreg null with <3 points');
ok(T.linreg([1, 1, 1].map((x, i) => ({ x, y: i }))) === null, 'linreg null with zero x-variance');
ok(close(T.linreg([...line, { x: 6, y: null }]).n, 5), 'linreg ignores null y');
const noisy = T.linreg([{ x: 1, y: 1 }, { x: 2, y: 3 }, { x: 3, y: 2 }, { x: 4, y: 5 }]);
ok(noisy.r2 > 0 && noisy.r2 < 1, 'noisy data gives 0<R²<1');

// residuals
const pts = [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }, { x: 4, y: 4 }, { x: 5, y: 9 }].map((d, i) => ({ ...d, r: { p: { name: 'P' + i } } }));
const res = T.residuals(pts, T.linreg(pts));
ok(res[0].d.r.p.name === 'P4' && res[0].resid > 0, 'largest overperformer sorted first');
ok(res.at(-1).resid < 0, 'last residual is an underperformer');
ok(close(res.reduce((s, o) => s + o.resid, 0), 0, 1e-9), 'residuals sum to ~0');
ok(T.residuals(pts, null).length === 0, 'residuals with no fit -> []');

// quadrants
const q = T.quadrants([{ x: 1, y: 9 }, { x: 9, y: 9 }, { x: 1, y: 1 }, { x: 9, y: 1 }, { x: 5, y: 5 }], 5, 5);
ok(q.map(g => g.length).join() === '1,2,1,1', 'quadrant counts (ties go to high side): ' + q.map(g => g.length));
ok(T.quadrantOf({ x: 1, y: 9 }, 5, 5) === 0 && T.quadrantOf({ x: 9, y: 1 }, 5, 5) === 3, 'quadrant indices TL=0, BR=3');
ok(close(T.median([3, 1, 2]), 2) && close(T.median([1, 2, 3, 4]), 2.5), 'median odd/even');

// per-36, fantasy
ok(close(T.per36('PTS', 20, 30), 24), 'per36 scales PTS 20 in 30min -> 24');
ok(T.per36('TS_PCT', 0.6, 30) === 0.6, 'per36 leaves rate stats alone');
ok(T.per36('PTS', 20, 0) === null && T.per36('PTS', 20, null) === null, 'per36 null when minutes missing');
ok(T.fantasyPoints({ PTS: 10, REB: 8, AST: 4, STL: 1, BLK: 1, TOV: 2 }) === 10 + 10 + 6 + 2 + 2 - 1, 'fantasy points formula');
ok(T.fantasyPoints({ PTS: 10 }) === null, 'fantasy null when core stats missing');

// real sample data
const stats = JSON.parse(fs.readFileSync(path.join(root, 'data-sample/stats/2025-26.json'), 'utf8'));
const rows = stats.rows.map(r => Object.fromEntries(stats.cols.map((c, i) => [c, r[i]])));
const players = JSON.parse(fs.readFileSync(path.join(root, 'data-sample/players.json'), 'utf8'));
const pById = {};
for (const o of players) pById[o.id] = o;
for (const r of rows) r.team = r.TEAM; // loadStats() adds r.team
for (const r of rows) r.p =pById[r.PLAYER_ID] || { name: '?', pos_group: '?' };
const keys = T.addDerived(rows);
ok(keys.includes('FPTS') && keys.includes('PRA') && keys.includes('STOCKS'), 'addDerived keys: ' + keys);
ok(rows.every(r => r.FPTS > 0), 'FPTS computed for all sample rows');
const fit = T.linreg(rows.map(r => ({ x: r.MIN, y: r.FPTS })));
ok(fit && fit.r2 > 0.3 && fit.slope > 0, `MIN→FPTS on sample: R²=${fit.r2.toFixed(2)}, slope=${fit.slope.toFixed(2)}`);
console.log('  top overperformer:', T.residuals(rows.map(r => ({ x: r.MIN, y: r.FPTS, r })), fit)[0].d.r.p.name);

// filters
const teams = [...new Set(rows.map(r => r.TEAM))];
ok(rows.filter(r => T.passesFilters(r, { team: teams[0] })).length === rows.filter(r => r.TEAM === teams[0]).length, 'team filter');
ok(rows.filter(r => T.passesFilters(r, { pos: 'G' })).every(r => r.p.pos_group === 'G'), 'position filter');
ok(rows.filter(r => T.passesFilters(r, { ageMin: 25, ageMax: 28 })).every(r => r.AGE >= 25 && r.AGE <= 28), 'age range filter');
ok(T.passesFilters({ AGE: null, p: {} }, { ageMin: 20 }) === false && T.passesFilters({ AGE: null, p: {} }, {}) === true, 'null age excluded only when age filter set');
ok(T.passesFilters({ team: 'sam', p: {} }, { team: 'SAM' }), 'team filter case-insensitive');

// URL state round-trip
const st = { per36: true, trend: false, pos: 'F', team: 'SAM', ageMin: 22, ageMax: 30 };
const qs = new URLSearchParams(Object.entries(T.toolsQuery(st)).filter(([, v]) => v != null).map(([k, v]) => [k, v]));
const back = { per36: false, trend: true, pos: '', team: '', ageMin: 0, ageMax: 0 };
T.readToolsQuery(qs, back, ['SAM', 'TST']);
ok(JSON.stringify(back) === JSON.stringify(st), 'share-link round trip ' + qs);
const bad = { team: 'x', pos: 'x' }; T.readToolsQuery(new URLSearchParams('team=ZZZ&pos=Q'), bad, ['SAM']);
ok(bad.team === '' && bad.pos === '', 'invalid team/pos in URL ignored');

// per-36 minutes floor
ok(T.PER36_MIN_FLOOR === 10, 'per-36 floor constant is 10 MPG');
ok(T.minutesFloor(true, 0) === 10 && T.minutesFloor(true, 5) === 10 && T.minutesFloor(true, 20) === 20, 'per-36 floor = max(10, minMIN)');
ok(T.minutesFloor(false, 0) === 0 && T.minutesFloor(false, 7) === 7, 'floor off when per-36 off');
ok(T.per36FloorApplied(true, 0) && !T.per36FloorApplied(true, 12) && !T.per36FloorApplied(false, 0), 'floor note only when floor is stricter than minMIN');
{
  const fl = T.minutesFloor(true, 0), kept = rows.filter(r => (r.MIN ?? 0) >= fl);
  ok(kept.every(r => r.MIN >= 10), 'rows kept under per-36 all have >=10 MPG');
  const small = rows.filter(r => r.MIN > 0 && r.MIN < 10);
  ok(small.every(r => !kept.includes(r)), `low-minute rows excluded (${small.length} in sample)`);
}
const fq = new URLSearchParams(Object.entries(T.toolsQuery({ per36: true })).filter(([, v]) => v != null));
const fb = { per36: false }; T.readToolsQuery(fq, fb, []);
ok(fb.per36 === true, 'per36 flag survives share-link (floor derives from it)');

// DOM helpers don't throw
ok(T.residualPanel(fit, T.residuals(rows.map(r => ({ x: r.MIN, y: r.FPTS, r })), fit), { fmt: (k, v) => v.toFixed(1), x: 'MIN', y: 'FPTS', xName: 'MIN', yName: 'FPTS', onPick() {} }).tag === 'div', 'residualPanel renders');
ok(T.quadSummary(T.quadrants([], 0, 0), ['a', 'b', 'c', 'd'], () => {}).tag === 'div', 'quadSummary renders (empty)');
ok(T.describeFit(null, 'a', 'b').includes('Not enough'), 'describeFit handles null');

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
