// Homepage: hero + big selection tiles + a small leaders strip.
import { S, loadStats, loadGamelogs, hasGamelogs } from './data.js';
import { h, playerPhoto, norm, withSeason } from './util.js';
import { sparkline } from './pf-lib.js';
import { heroBackdrop, formList, storylines, storylineStrip, spotlight, statOfDay, similarTeaser } from './pf-extras.js';


// Instant player search on the home hero: type, pick with arrows or click, Enter opens the player.
function searchBox() {
  const list = h('div', { class: 'pf-suggest', role: 'listbox', hidden: true });
  let cache = null, sel = -1, hits = [];
  const input = h('input', { type: 'search', class: 'pf-search', placeholder: 'Search any player…', 'aria-label': 'Search players', autocomplete: 'off' });
  const paint = () => { list.replaceChildren(...hits.map((r, i) => h('a', { href: withSeason(`#/player/${r.PLAYER_ID}`), role: 'option', class: i === sel ? 'active' : '' }, playerPhoto(r.p, 28, r.PLAYER_ID), h('span', {}, r.p.name), h('span', { class: 'muted small' }, [r.team, r.p.pos].filter(Boolean).join(' · '))))); list.hidden = !hits.length; };
  input.addEventListener('input', async () => {
    cache ??= await loadStats(S.season);
    const q = norm(input.value.trim()); sel = -1;
    hits = q.length < 2 ? [] : cache.filter(r => norm(r.p.name).includes(q)).sort((a, b) => (b.MIN ?? 0) - (a.MIN ?? 0)).slice(0, 6);
    paint();
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % (hits.length || 1); paint(); }
    else if (e.key === 'Enter' && hits.length) { location.hash = `#/player/${hits[Math.max(sel, 0)].PLAYER_ID}`; }
    else if (e.key === 'Escape') { hits = []; paint(); }
  });
  return h('div', { class: 'pf-searchbox' }, input, list);
}

async function leaders() {
  const rows = (await loadStats(S.season)).filter(r => !r.p.stub && r.GP >= 10);
  const cats = [['PTS', 'Points'], ['REB', 'Rebounds'], ['AST', 'Assists']];
  return cats.map(([k, label]) => {
    const top = [...rows].filter(r => r[k] != null).sort((a, b) => b[k] - a[k]).slice(0, 5);
    if (!top.length) return null;
    const [first, ...rest] = top;
    return h('a', { class: 'card hover leader', href: withSeason(`#/player/${first.PLAYER_ID}`) },
      h('div', { class: 'eyebrow' }, `${label} leader`),
      h('div', { class: 'big' }, first[k].toFixed(1)),
      h('div', { class: 'row leader-who' }, playerPhoto(first.p, 44, first.PLAYER_ID),
        h('div', {}, h('b', {}, first.p.name), h('span', { class: 'muted' }, ` · ${first.team}`))),
      h('ol', {}, rest.map(r => h('li', {}, h('span', { class: 'row' }, playerPhoto(r.p, 24, r.PLAYER_ID), r.p.name), h('b', {}, r[k].toFixed(1))))));
  }).filter(Boolean);
}

// Hot list + best recent performances, from the game logs.
async function trending() {
  if (!hasGamelogs()) return null;
  const [logs, rows] = await Promise.all([loadGamelogs(S.season), loadStats(S.season)]);
  const byId = new Map(rows.map(r => [r.PLAYER_ID, r]));
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  const form = [], all = [];
  for (const [id, games] of logs) {
    const row = byId.get(id); if (!row) continue;
    const pts = games.map(g => g.PTS ?? 0);
    for (const g of games) all.push({ g, row });
    if (pts.length < 8) continue;
    const l5 = avg(pts.slice(-5)), sea = avg(pts);
    form.push({ row, l5, sea, d: l5 - sea, pts: pts.slice(-10) });
  }
  if (!form.length) return null;
  const last = all.reduce((m, x) => (x.g.GAME_DATE > m ? x.g.GAME_DATE : m), '');
  const cutoff = new Date(new Date(last).getTime() - 6 * 864e5).toISOString().slice(0, 10);
  const best = all.filter(x => x.g.GAME_DATE >= cutoff && x.g.PTS != null).sort((a, b) => (b.g.PTS + 1.2 * (b.g.REB ?? 0) + 1.5 * (b.g.AST ?? 0)) - (a.g.PTS + 1.2 * (a.g.REB ?? 0) + 1.5 * (a.g.AST ?? 0))).slice(0, 6);
  const who = r => h('a', { class: 'row', href: withSeason(`#/player/${r.PLAYER_ID}`) }, playerPhoto(r.p, 32, r.PLAYER_ID), h('span', {}, h('b', {}, r.p.name), h('span', { class: 'muted small' }, ` · ${r.team}`)));
  const hot = [...form].filter(x => x.l5 >= 12).sort((a, b) => b.d - a.d).slice(0, 5);
  const cold = [...form].filter(x => x.sea >= 15).sort((a, b) => a.d - b.d).slice(0, 5);
  const list = (title, items, tone) => h('div', { class: 'card pf-trend' }, h('h3', {}, title),
    h('ul', {}, items.map(x => h('li', {}, who(x.row), sparkline(x.pts, { w: 70, hgt: 24, color: tone === 'hot' ? 'var(--good)' : 'var(--bad)' }),
      h('b', { class: tone === 'hot' ? 'pf-up' : 'pf-down' }, `${x.l5.toFixed(1)} `, h('span', { class: 'muted small' }, `(${x.d >= 0 ? '+' : ''}${x.d.toFixed(1)})`))))));
  return h('div', { class: 'grid grid-3' }, list('🔥 Heating up · PPG last 5', hot, 'hot'), list('🧊 Cooling off · PPG last 5', cold, 'cold'),
    h('div', { class: 'card pf-trend' }, h('h3', {}, `Top games · week to ${last.slice(5)}`),
      h('ul', {}, best.map(({ g, row }) => h('li', {}, who(row), h('span', { class: 'muted small' }, g.MATCHUP), h('b', {}, `${g.PTS}/${g.REB}/${g.AST}`))))));
}

// Editorial blocks: storylines strip, player spotlight, stat of the day, similarity teaser. Each part is guarded on its own.
async function editorial() {
  const rows = await loadStats(S.season);
  let logs = null;
  if (hasGamelogs()) { try { logs = await loadGamelogs(S.season); } catch { logs = null; } }
  const forms = formList(rows, logs);
  const part = fn => { try { return fn(); } catch (e) { console.warn('home block skipped:', e.message); return null; } };
  return {
    stories: part(() => storylineStrip(storylines(rows, forms))),
    spot: part(() => spotlight(rows, forms)),
    sotd: part(() => statOfDay(rows)),
    sim: part(() => similarTeaser(rows)),
  };
}

export async function renderHome(root) {
  root.append(
    h('section', { class: 'hero pf-hero' }, heroBackdrop(), h('div', { class: 'container pf-hero-in' },
      h('div', { class: 'eyebrow' }, `Season ${S.season}`),
      h('h1', {}, 'The ', h('em', {}, 'Basketball'), ' Index'),
      h('p', {}, 'Form, percentiles and look-alikes for every NBA player. Not just box scores.'),
      searchBox())),
    h('div', { class: 'container' },
      h('section', { class: 'section', id: 'home-stories' }),
      h('section', { class: 'section', id: 'home-feature' }),
      h('section', { class: 'section', id: 'home-trending' }),
      h('section', { class: 'section', id: 'home-leaders' })));
  editorial().then(({ stories, spot, sotd, sim }) => {
    const a = root.querySelector('#home-stories'), b = root.querySelector('#home-feature');
    if (stories && a) a.append(h('div', { class: 'section-head' }, h('h2', {}, "Today's storylines")), stories);
    if (b && (spot || sotd || sim)) b.append(h('div', { class: 'pf-feature' }, spot, h('div', { class: 'pf-feature-side' }, sotd, sim)));
  }).catch(e => console.warn('home editorial skipped:', e.message));
  trending().then(el => { const box = root.querySelector('#home-trending'); if (el && box) box.append(h('div', { class: 'section-head' }, h('h2', {}, 'Form guide'), h('a', { href: withSeason('#/graph') }, 'Graph a player →')), el); }).catch(e => console.warn('home trending skipped:', e.message));
  try {
    const cards = await leaders();
    const box = root.querySelector('#home-leaders');
    if (!cards.length && box) box.append(h('p', { class: 'muted' }, `No league leaders available for ${S.season}.`));
    if (cards.length && box) box.append(h('div', { class: 'section-head' }, h('h2', {}, 'League leaders'), h('a', { href: withSeason('#/players') }, 'All players →')), h('div', { class: 'grid grid-3' }, cards));
  } catch (e) { console.warn('home leaders skipped:', e.message); }
}
