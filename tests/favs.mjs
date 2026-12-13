// node tests/favs.mjs : favourites + favFirst in js/util.js (minimal fake DOM, in-memory localStorage)
import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url'; import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { JSDOM } = createRequire(path.join(ROOT, 'package.json'))('jsdom');
const dom = new JSDOM('<!doctype html><body></body>'); globalThis.document = dom.window.document; globalThis.window = dom.window;
const mem = {}; const store = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
globalThis.localStorage = store;
const U = await import(pathToFileURL(path.join(ROOT, 'js/util.js')));
let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };

ok(U.getFavs().length === 0, 'starts empty');
ok(U.toggleFav({ label: 'Boston Celtics', sub: 'BOS', href: '#/team/BOS' }) === true, 'star team');
ok(U.toggleFav({ label: 'A Player', sub: 'BOS', href: '#/player/7' }) === true, 'star player');
ok(U.getFavs()[0].href === '#/player/7' && U.getFavs()[0].kind === 'Player' && U.getFavs()[1].kind === 'Team', 'newest first, kind Player/Team');
ok(U.isFav('#/team/BOS') && !U.isFav('#/team/LAL'), 'isFav');
ok(JSON.stringify(U.favTeamAbbrs()) === '["BOS"]', 'favTeamAbbrs only teams');
ok(U.toggleFav({ href: '#/player/7' }) === false && U.getFavs().length === 1, 'unstar removes');

const G = [{ home: { abbr: 'LAL' }, away: { abbr: 'NYK' } }, { home: { abbr: 'MIA' }, away: { abbr: 'BOS' } }, { home: { abbr: 'DEN' }, away: { abbr: 'PHX' } }];
ok(U.favFirst(G, ['BOS'])[0] === G[1] && U.favFirst(G, ['BOS']).length === 3, 'favFirst moves BOS game to 0');
ok(U.favFirst(G, []) === G, 'no favourites: unchanged');
ok(U.favFirst(G, ['XXX']).every((g, i) => g === G[i]), 'no match: order preserved');

// button toggles and reflects state
const b = U.favButton({ label: 'LA', sub: 'LAL', href: '#/team/LAL' });
ok(b.getAttribute('aria-pressed') === 'false' && /Follow/.test(b.textContent), 'button initial');
b.click(); ok(b.getAttribute('aria-pressed') === 'true' && U.isFav('#/team/LAL'), 'button click stars');
b.click(); ok(b.getAttribute('aria-pressed') === 'false' && !U.isFav('#/team/LAL'), 'button click unstars');

// withSeason / copyButton
globalThis.location = { hash: '#/players?season=2022-23' };
ok(U.withSeason('#/player/5') === '#/player/5?season=2022-23' && U.withSeason('#/players?team=BOS') === '#/players?team=BOS&season=2022-23', 'withSeason appends');
ok(U.withSeason('#/x?season=2020-21') === '#/x?season=2020-21' && U.withSeason('https://a.b/') === 'https://a.b/', 'withSeason leaves existing/external');
globalThis.location = { hash: '#/players' }; ok(U.withSeason('#/player/5') === '#/player/5', 'withSeason no season: unchanged');
ok(U.copyButton().textContent === 'Copy link' && U.copyButton('X').textContent === 'X', 'copyButton label');

// throwing storage must not crash
globalThis.localStorage = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
let threw = false; try { U.getFavs(); U.toggleFav({ href: '#/x' }); U.favTeamAbbrs(); U.favButton({ href: '#/x' }); } catch { threw = true; }
ok(!threw, 'throwing storage is safe');

console.log(fail ? `${fail} FAILED` : 'ALL PASSED'); process.exit(fail ? 1 : 0);
