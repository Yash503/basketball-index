// Runtime smoke test: `node tests/smoke.mjs`
// Serves the project folder in-process, checks every referenced asset returns 200, then loads the site in jsdom
// (ES modules are executed by Node itself with jsdom's window/document exposed as globals) and visits each route.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

let JSDOM;
try { ({ JSDOM } = require('jsdom')); } catch (e) {
  console.error('jsdom not found. Run `npm install --no-save jsdom` in the project folder.\n' + e.message);
  process.exit(2);
}

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;
const realFetch = globalThis.fetch;

let failures = 0;
const results = [];
const record = (name, ok, detail = '') => { results.push([name, ok, detail]); if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

// ---- (b) asset checks ----
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const assets = new Set(['index.html']);
for (const m of html.matchAll(/(?:href|src)="([^"#]+)"/g)) if (!/^(https?:|data:|\/\/)/.test(m[1]) && /\.(css|js)$/.test(m[1])) assets.add(m[1]);
// follow ES-module imports
const queue = [...assets].filter(a => a.endsWith('.js'));
while (queue.length) {
  const f = queue.pop();
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const m of src.matchAll(/(?:import|export)[^'"`;]*?from\s*['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
    const rel = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1] || m[2]));
    if (!assets.has(rel)) { assets.add(rel); queue.push(rel); }
  }
}
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/meta.json'), 'utf8'));
for (const f of ['meta.json', 'teams.json', 'players.json']) assets.add('data/' + f);
for (const s of meta.seasons) {
  assets.add(`data/stats/${s}.json`); assets.add(`data/team_stats/${s}.json`);
  if (meta.has_gamelogs !== false) { assets.add(`data/gamelogs/${s}.json`); assets.add(`data/team_gamelogs/${s}.json`); }
}
console.log(`== Assets (${assets.size}) ==`);
for (const a of assets) {
  try { const r = await realFetch(BASE + a); await r.arrayBuffer(); record('asset ' + a, r.status === 200, r.status === 200 ? '' : 'HTTP ' + r.status); }
  catch (e) { record('asset ' + a, false, e.message); }
}

// ---- (c) DOM ----
const players = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/players.json'), 'utf8'));
const teams = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/teams.json'), 'utf8'));
const pRows = Array.isArray(players) ? players : null;
const firstId = pRows?.[0]?.id;
const bos = teams.find?.(t => t.abbr === 'BOS');
let activeId = firstId;
try {
  const st = JSON.parse(fs.readFileSync(path.join(ROOT, `data/stats/${meta.current_season}.json`), 'utf8'));
  const gp = st.cols.indexOf('GP'), pid = st.cols.indexOf('PLAYER_ID');
  const best = st.rows.filter(r => r[gp] >= 20)[0] || st.rows[0]; // a player with a real sample this season
  if (best) activeId = best[pid];
} catch { /* ignore */ }

const errors = [];
const origErr = console.error, origWarn = console.warn;
console.error = (...a) => { errors.push('console.error: ' + a.map(x => x?.stack || String(x)).join(' ')); };
console.warn = (...a) => { const s = a.map(String).join(' '); if (/load failed/.test(s)) errors.push('console.warn: ' + s); };
process.on('uncaughtException', e => errors.push('uncaughtException: ' + (e?.stack || e)));
process.on('unhandledRejection', e => errors.push('unhandledRejection: ' + (e?.stack || e)));

const dom = new JSDOM(html.replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''), { url: BASE + '#/', pretendToBeVisual: true });
const w = dom.window;
w.addEventListener('error', e => errors.push('window error: ' + (e.error?.stack || e.message)));
w.scrollTo = () => {};
w.Chart = class { constructor(c, cfg) { this.config = cfg; } destroy() {} update() {} };
w.Chart.defaults = { font: {}, plugins: { legend: { labels: {} }, tooltip: {} }, elements: { line: {}, point: {} } };
const fetchPoly = (u, o) => realFetch(new URL(typeof u === 'string' ? u : u.url ?? String(u), w.location.href).href, o);
w.fetch = fetchPoly;
const defs = { window: w, document: w.document, location: w.location, history: w.history, fetch: fetchPoly, navigator: w.navigator,
  HTMLElement: w.HTMLElement, Node: w.Node, Element: w.Element, CustomEvent: w.CustomEvent, URLSearchParams: w.URLSearchParams,
  getComputedStyle: w.getComputedStyle.bind(w), localStorage: w.localStorage };
for (const [k, v] of Object.entries(defs)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });

console.log('== Boot ==');
await import(pathToFileURL(path.join(ROOT, 'js/main.js')).href);
await sleep(600);

const routes = [
  ['#/', {}], ['#/players', {}], [`#/player/${firstId}`, {}], [`#/player/${activeId}`, {}], ['#/compare', {}],
  [`#/compare/${firstId},${activeId}`, {}], ['#/graph', {}], [`#/graph/p:${activeId}`, {}],
  [`#/graph/t:${bos?.id ?? teams[0].id}`, {}], [`#/graph/t:${bos?.id ?? teams[0].id}?scale=multi&stat=PTS`, {}],
  ['#/scatter', {}], ['#/teams', {}], ['#/team/BOS', {}], ['#/live', {}], ['#/nope', { expectError: true }],
];
console.log('== Routes ==');
for (const [hash, opt] of routes) {
  errors.length = 0;
  const problems = [];
  try {
    w.location.hash = hash;
    await sleep(100);
    const view = w.document.querySelector('#view');
    let last = '', stable = 0;
    for (let i = 0; i < 100 && stable < 4; i++) { // wait until the DOM stops changing
      await sleep(100);
      const cur = view.innerHTML;
      stable = cur === last && !view.querySelector('.skeleton') ? stable + 1 : 0;
      last = cur;
    }
    const root = view.firstElementChild;
    if (!root || !root.children.length) problems.push('main container is empty');
    if (view.querySelector('.skeleton')) problems.push('still showing skeleton');
    const errEl = view.querySelector('.error-state');
    if (opt.expectError && !errEl) problems.push('expected .error-state but none shown');
    if (!opt.expectError && errEl) problems.push('.error-state: ' + errEl.textContent.trim().slice(0, 200));
    if (/^#\/(player|team)\/[^?]+$/.test(hash)) { // Follow button exists and toggles aria-pressed
      const fb = view.querySelector('.fav-btn');
      if (!fb) problems.push('no Follow button');
      else { const p0 = fb.getAttribute('aria-pressed'); fb.click(); const p1 = fb.getAttribute('aria-pressed'); fb.click();
        if (p0 !== 'false' || p1 !== 'true' || fb.getAttribute('aria-pressed') !== 'false') problems.push(`Follow toggle aria-pressed ${p0}->${p1}->${fb.getAttribute('aria-pressed')}`); }
    }
    const inl = view.querySelector('p.error, .error');
    if (!opt.expectError && inl && inl !== errEl) problems.push('.error element: ' + inl.textContent.trim().slice(0, 200));
  } catch (e) { problems.push('harness: ' + (e.stack || e)); }
  problems.push(...errors.map(e => e.slice(0, 500)));
  const v = w.document.querySelector('#view');
  const info = `[${v.querySelectorAll('*').length} els, ${v.querySelectorAll('tr').length} rows, ${v.querySelectorAll('canvas').length} canvas, h=${(v.querySelector('h1,h2')?.textContent || '').trim().slice(0, 30)}]`;
  record(`route ${hash}`, problems.length === 0, problems.length ? problems.join(' | ') : info);
}

// ---- (d) report ----
console.error = origErr; console.warn = origWarn;
console.log(`\n${results.length - failures}/${results.length} passed, ${failures} failed`);
server.closeAllConnections?.();
await new Promise(r => server.close(r));
w.close();
process.exit(failures ? 1 : 0);
