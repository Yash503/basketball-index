// node tests/compare-add.mjs : add-to-compare list logic in js/compare.js
import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url'; import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { JSDOM } = createRequire(path.join(ROOT, 'package.json'))('jsdom');
const dom = new JSDOM('<!doctype html><body></body>'); globalThis.document = dom.window.document; globalThis.window = dom.window;
const mem = {}; globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
const C = await import(pathToFileURL(path.join(ROOT, 'js/compare.js')));
let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
ok(C.getCmp().length === 0, 'starts empty');
ok(C.addToIds([1, 2], 3).join() === '1,2,3', 'appends');
ok(C.addToIds([1, 2], '2').join() === '1,2', 'dedupes (string id)');
ok(C.addToIds([1, 2, 3, 4], 5).length === 4, 'caps at 4');
ok(C.compareHref(7).includes('#/compare/7'), 'new compare href: ' + C.compareHref(7));
let r = C.addToCompare(10, 'A'); ok(r.added && r.ids.join() === '10', 'add first');
r = C.addToCompare(11, 'B'); ok(r.ids.join() === '10,11', 'add second');
ok(C.compareHref(12).includes('#/compare/10,11,12'), 'href appends: ' + C.compareHref(12));
r = C.addToCompare(10, 'A'); ok(!r.added && !r.full, 'duplicate not re-added');
C.addToCompare(12); C.addToCompare(13); r = C.addToCompare(14, 'E');
ok(r.full && C.getCmp().join() === '10,11,12,13', 'full list refuses 5th');
// player-page action: the hero button adds to the remembered list and no longer starts a fresh compare
mem['bi-cmp'] = '[]';
const src = (await import('node:fs')).readFileSync(path.join(ROOT, 'js/player.js'), 'utf8');
ok(src.includes('compareAction(id, p.name)') && !src.includes('`#/compare/${id}`'), 'player.js hero uses compareAction, not a fresh #/compare/<id> link');
ok(src.includes('addToCompare(id, name)'), 'player.js compareAction calls addToCompare');
C.addToCompare(201, 'P1'); ok(C.compareHref(202).includes('#/compare/201,202'), 'player page link extends list: ' + C.compareHref(202));
mem['bi-cmp'] = 'garbage'; ok(C.getCmp().length === 0, 'corrupt storage -> []');
globalThis.localStorage = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
ok(C.getCmp().length === 0 && (C.setCmp([1]), true), 'throwing storage safe');
console.log(fail ? `${fail} FAILED` : 'all passed'); process.exit(fail ? 1 : 0);
