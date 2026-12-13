# Developer notes

Static site, no build step: `index.html`, `css/styles.css`, ES modules in `js/`. Chart.js 4 is loaded from the jsDelivr CDN, so you need internet access for charts.

## Run

ES modules and `fetch` need HTTP, so `file://` will not work.

```bash
cd "the basketball index"
python3 -m http.server 8000
# open http://localhost:8000
```

## Data

The app loads `./data/` first (written by `pipeline/fetch_data.py`, real NBA data). Only if `./data/meta.json` is missing, or it has `"sample": true`, does it fall back to `./data-sample/` and show the yellow SAMPLE banner. The sample data has fictional players and invented numbers and exists only to demo the UI. The footer lists the sources from `meta.json` (`sources`) and the `generated_at` timestamp.

Tolerated gaps: players missing from `players.json` (shown with a stats-only profile), no draft (shown as "Undrafted", or "–" if the player is not in `players.json`), no salary ("–"), null stats ("–"). The players table shows the first 150 rows with a "Show all" button; similar-player lists ignore players with fewer than 10 games.

**Current status (front end, last checked 2026-12-12):** the app falls back to the fictional `data-sample/` (SAMPLE banner) whenever `data/meta.json` is missing or has `"sample": true`; populate `data/` with `pipeline/fetch_data.py` (see `pipeline/README.md`) to show real data. Live ESPN scoreboard/standings abbreviations (SA, NY, WSH, GS, NO, UTAH, PHO) are normalised to NBA tricodes in `js/sources.js` (verified against live ESPN: all 30 teams match `data/teams.json`).

What was verified, using Node only (no browser): `node --check` passes on every file in `js/`; all imports/exports resolve; a Node script with a minimal fake DOM and a file-backed `fetch` loaded `data-sample/` through `js/data.js` and exercised `similarity`, the formatters, percentile/rolling helpers, game-log grouping, and `renderLive` (all passed). `curl` of the live endpoints on 2026-12-12: ESPN scoreboard and standings returned 200 with `access-control-allow-origin: *`, and their real payloads parse correctly through `js/sources.js` (scoreboard, and 15 East + 15 West standings rows). `cdn.nba.com` returned HTTP 403 to `curl` (with and without a browser User-Agent), so the NBA CDN could not be checked here; it may work from a browser, and if not the chain falls through to ESPN. Bugs fixed in this pass: `h()` only flattened nested child arrays one level (the player-page bio list would have shown `[object HTMLElement]`); a slow route render could append into a newer page (each navigation now renders into its own container); the standings `#` column used ESPN's BPI-projected seed, which disagreed with the win-% sort; PIE displayed as `0.2` instead of `17.8` when `stat_defs` did not set `fmt`; the 30/60-day graph cut-off mixed local and UTC date math.

**Not verified:** none of this has been run in a real browser (layout, CSS, Chart.js rendering, CORS behaviour of the NBA CDN, and click interactions are untested), and it has not been run against real pipeline output in `data/`.

Behaviour tied to `meta.json`: `stat_defs[KEY].fmt` (`num1|int|pct`) controls number formatting (e.g. PIE is a fraction shown as a percent); `has_salaries: false` hides the salary filters, column and bio rows; `has_gamelogs: false` disables the game-based Graph timescales. The Players table defaults to a minimum of 10 GP (adjustable) so one-game shooters don't top the percentage sorts, and Compare percentiles use players with 10+ GP. "All stats" shows every numeric column present in the stats file. The Graph player picker lists only players with a stats row in the selected season, and game-based charts overlay by game number (not date).

Layout expected under `data/` (the sample copy mirrors it). Tables are `{"cols": [...], "rows": [[...]]}`, percentages are fractions (0.585), missing values are `null`.

| File | Contents |
|---|---|
| `meta.json` | `generated_at`, `current_season`, `seasons[]`, `sample`, `sources[{name,url}]`, `stat_defs{KEY:{label,fmt,desc}}` |
| `teams.json` | `[{id, abbr, name, city, conf, div, color}]` |
| `players.json` | `[{id, name, slug, team, active, pos, pos_group (G/F/C), height_in, weight, college, country, draft:{year,round,pick}\|null, salary, salaries:{season:amt}}]` |
| `stats/<season>.json` | one row per player: `PLAYER_ID, TEAM, AGE, GP, MIN, PTS, REB, AST, STL, BLK, TOV, FG_PCT, FG3_PCT, FT_PCT, PLUS_MINUS, TS_PCT, EFG_PCT, USG_PCT, AST_PCT, REB_PCT, OFF/DEF/NET_RATING, PIE, …` (extra numeric columns such as PER, WS, BPM, VORP are shown automatically) |
| `team_stats/<season>.json` | `TEAM_ID, GP, W, L, W_PCT, PTS, REB, AST, PLUS_MINUS, OFF/DEF/NET_RATING, PACE, …` |
| `gamelogs/<season>.json` | `PLAYER_ID, GAME_DATE, MATCHUP, WL, MIN, PTS, REB, AST, …` (any numeric columns become graphable stats) |
| `team_gamelogs/<season>.json` | `TEAM_ID, GAME_DATE, MATCHUP, WL, PTS, …` |

Paths are defined in one place (`PATHS` in `js/data.js`) if the pipeline layout differs. Similar players come from the precomputed `data/similar.json` when present; otherwise they are computed in the browser (z-scored distance), so the file is optional.

## Data sources

| Source | Used for | Where |
|---|---|---|
| NBA.com stats via `nba_api` (unofficial) | player/team season stats, game logs, bios | `pipeline/fetch_data.py` → `data/` |
| NBA.com live data (`cdn.nba.com`, unofficial, no key) | today's scoreboard | browser (`js/sources.js`) and `pipeline/sources.py` → `data/live.json` |
| ESPN public site API (unofficial, no key) | standings, team logos, scoreboard fallback | same |
| Basketball-Reference contracts (optional) | salaries | `pipeline/fetch_data.py` |

The live endpoints may block cross-origin requests or change shape. `js/sources.js` therefore falls back in order: live endpoint → `data/live.json` snapshot (from the pipeline) → numbers derived from the loaded local data (last games in the team game logs, team W/L). The Live page states which one it used. No API keys are used anywhere. All sources are unofficial; the site is not affiliated with the NBA or ESPN.

## Views

- **Live** `#/live`: today's scoreboard and conference standings, with a refresh button and source attribution. Games involving a followed team sort first and carry a ★ (same ordering in the League hub's live strip).
- **Game** `#/game/<id>?a=AWY&h=HOM[&d=YYYY-MM-DD]`: opened by clicking a game card on Live, the League hub strip, or the team page's today's-game line (`gameHref` in `js/sources.js`). The nav "Live" tab stays active. Data comes from ESPN's summary endpoint (`site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=<id>`); NBA-CDN ids (`00########`) are resolved to an ESPN event by matching the team pair on ESPN's scoreboard (today, then `?dates=` from `d`). Shows header (score/status/clock) with a **quarter-by-quarter line score** (Q1–Q4, OT, total; ESPN `linescores`, hidden when absent), side-by-side team stats with season averages from local `team_stats`, a **Player of the Game** card (Game Score + a 2-point winning-team bonus, formula printed in the UI; this is the site's own metric, not an official award), top performers per team, **tonight vs season average** hot/cold lists (players matched to local data by normalised name, since ESPN and NBA.com ids differ), a win-probability (or score-margin) Chart.js chart, the biggest unanswered **scoring runs** from play-by-play, and both box scores (names link to `#/player/<id>` when the player exists locally). Scheduled games show the projection and a local-data matchup preview; a failed fetch shows a clear message plus the local matchup.
  - **Player of the Game** = Hollinger Game Score (`PTS + 0.4·FGM − 0.7·FGA − 0.4·(FTA−FTM) + 0.7·OREB + 0.3·DREB + STL + 0.7·AST + 0.7·BLK − 0.4·PF − TOV`) plus `WIN_BONUS` (2) for players on the winning team; the highest total wins (`playerOfGame`, `gameScore`, `WIN_BONUS` in `js/game-stats.js`). Players who did not play are skipped.
  - **Outstanding performances** (`outstandingPerformances`): badges for 30+/40+/50+ points, double-double, triple-double, 5+ steals, 5+ blocks, 5+ threes, efficient scoring (20+ pts on 60%+ FG with 8+ FGA) and Game Score ≥ 25. The card is sorted by badge count, then Game Score.
  - **Projection** (`projectGame`, `vsProjection`, `HOME_EDGE` = 2.5, `GAME_SD` = 12): possessions = mean of the two teams' `PACE`; each side scores poss × (own `OFF_RATING` + opponent `DEF_RATING`) / 200, ± `HOME_EDGE`/2; home win chance = Φ(margin / `GAME_SD`). Ratings are the selected season's local `team_stats` (season to date, so a past game is judged with ratings that include it). Live/final games show expected vs actual and flag upsets; mid-game the total comparison is skipped. Not betting odds: ESPN's `pickcenter`/odds data is deliberately not used.
  - **Outlier performances** (`outlierPerformances`): for players with 10+ minutes and 5+ earlier games in the local game log (`GAME_DATE` before the game's ET date), PTS/REB/AST/3PM/STL/BLK are flagged when |z| ≥ 2 and the move is at least 8/4/4/3/2/2; the SD is floored at half that gap so very consistent players are not flagged for small moves. Season high/low is marked. Live games list only the big side. Falls back to the season-average hot/cold lists when there are no game logs.
  - Team shooting % is computed from made/attempted (ESPN's own % fields are rounded to whole numbers).
  - Code: `js/game-stats.js` (pure parsing and maths, no DOM), `js/game.js` (rendering). Tests: `node tests/game.mjs` against `tests/fixtures/espn-summary.json` (hand-built, not a real capture; `tests/run.mjs` picks it up automatically). The fixture has no quarter scores, so line-score parsing is only checked for shape. Checked in a browser on 2026-12-13 against real ESPN games (final BOS @ BKN, live TOR @ OKC, scheduled HOU @ CHI): every section renders, and the summary payload's labels and stat names match the parser.
- **Follow (★)**: the Player and Team pages have a "☆ Follow" button. Follows are stored in the browser (`localStorage` key `bi-favs`, max 30) and listed first in the ⌘K palette's empty state. No new page or nav item. Verified by `node tests/favs.mjs` (toggle, persistence, throwing-storage safety, `favFirst`); the button's look in a real browser is not verified.
- **Players** `#/players`: season selector, search, filters (team, position, draft class, contract $M min/max), grouping, basic/advanced/all columns, click-to-sort headers, "Similar to…" column.
- **Player** `#/player/<id>`: bio, season-by-season table, trend chart, similar players.
- **Compare** `#/compare/<id,id,…>`: 2–4 players, side-by-side table, radar or bar chart of league percentiles. The working list is remembered (`localStorage` key `bi-cmp`, max 4). The Players table has a small `+` per row that adds to it (toast shows n/4, duplicates and a 5th player are refused). The "Add a player" box now accepts partial names (exact, then starts-with, then contains) and keeps `?season=` in the link. Verified by `node tests/compare-add.mjs` (12 checks). Not verified in a browser.
  - **Round 3 (wired):** the player page hero now has **Add to compare** (`compareAction` in `js/player.js`, uses `addToCompare`, keeps the 4-player limit and toasts); an "Open compare (n)" link appears once the list has players. Similar-player cards use a `+ Compare` button instead of starting a new compare.
- **Round 3 removed:** home `pf-quick` chips and the six `TILES` that repeated the nav (home is now hero search, storylines, form guide, leaders); the hand-rolled "🔗 Share" buttons in `js/graph.js` and `js/scatter.js` (now the shared `copyButton`, labelled "Copy link"); the player page Compare link and similar-card "Compare →" links. Kept: the player "Graph game log" button, because it is the only player→graph entry point (flagged, not a duplicate).
- **Round 3 added:** `withSeason` on the main internal links in `js/home.js`, `js/lg-league.js` and `js/sources.js` so a chosen season carries across pages.
- **Round 3 verified:** `node --check` clean on the six touched JS files; `node tests/run.mjs` all 6 files pass (compare-add incl. 3 new player-page checks, smoke 59/59). Not browser-tested by hand.
- **Mobile header (≤640px)**: one non-wrapping header row (logo only, search, theme, season); the bottom tab bar now scrolls sideways with no-wrap links so all 7 stay reachable, with iOS safe-area padding. Removed duplicate CSS rules. Not verified on a real 375px screen.
- **Graphs** `#/graph`: players or teams, any stat, timescales (last 5/10/20 games, 30/60 days, season, multi-season, all loaded seasons — i.e. only what `--past N` fetched), optional rolling average with a custom window, and up to six overlaid lines.
