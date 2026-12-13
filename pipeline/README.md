# NBA data pipeline

Pulls real data from free sources and writes static JSON into `../data/` for the front end.

> Status (run 2026-12-12, Python 3.14, nba_api/pandas from requirements.txt in `pipeline/.venv`): **executed against live data and working.**
>
> - Smoke test (`--seasons 2024-25 --skip-gamelogs --skip-salaries`) failed first with `ValueError: columns overlap but no suffix specified: ['AGE']` (the base table already has `AGE`); fixed. Then passed: 569 players, 30 teams.
> - Full run `python fetch_data.py --past 4` (seasons 2022-23 … 2026-27, with game logs): exit 0. `data/` now has `meta.json` (`sample:false`), `teams.json` (30), `players.json` (942), `salaries.json`, `similar.json` (k=10; 409/411/422/420/301 players per season), `live.json`.
> - Rows per season (player stats / team stats / player game logs / team game logs): 2022-23 539/30/25894/2460; 2023-24 572/30/26401/2460; 2024-25 569/30/26306/2460; 2025-26 582/30/26651/2460; 2026-27 (in progress, ~25 games in) 492/30/7844/710. No null cells in stats or team files; the only nulls are `TS_PCT` in game logs for players with 0 FGA/FTA.
> - **Salaries: unavailable.** Basketball-Reference returned HTTP 403 (Cloudflare); fallback worked: `salaries.json` has `available:false`, `meta.has_salaries:false`, all `salary`/`salaries` are null/empty.
> - **NBA CDN scoreboard: blocked** (HTTP 403 Akamai "Access Denied", also with browser headers) from this network, so the scoreboard comes from ESPN. ESPN scoreboard and standings shapes were verified against real responses and the parsers match. Fixes: ESPN tricodes (`SA, GS, NY, NO, UTAH, WSH`) are mapped to NBA tricodes, missing scoreboard records are filled from standings, and 4xx responses are not retried.
> - Other fixes: standalone `similarity.py` read an obsolete layout (now reads `stats/<s>.json`, atomic write); `players.json` slugs are ASCII-only; removed deprecated pandas `convert_dates`.
> - Real data is a superset of `data-sample/`: extra stat columns, and `players.json` uses flat `draft_year/draft_round/draft_pick` + `last_team`/`seasons` (the sample has a nested `draft` object; `js/data.js` accepts both). `pos` is the raw nba.com code (`G`, `F-C`), not "Guard".
> - Current-season caches expire after 6 h; use `--refresh-current` to update during the season.

## Run

```bash
cd "the basketball index/pipeline"
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

# smoke test: one season, no game logs, no salaries (~8 API calls)
python fetch_data.py --seasons 2024-25 --skip-gamelogs --skip-salaries

# full: current season + 4 past seasons (~9 calls per season, ~1 s apart)
python fetch_data.py --past 4

python fetch_data.py --refresh-current   # ignore the 6 h cache for the current season
python similarity.py --data ../data      # recompute similar.json only
```

Run locally: stats.nba.com often blocks cloud/CI IPs. Past seasons are cached forever in `pipeline/cache/`, so reruns and interrupted runs are cheap. Each call is rate-limited (`--delay`, default 1 s) and retried with backoff (`--retries`, default 3). If the network is blocked the script exits with an error and writes no stats; nothing is fabricated. Missing values are `null`.

Options: `--past N`, `--seasons 2022-23:2024-25`, `--out DIR`, `--skip-salaries`, `--skip-gamelogs`, `--skip-live`, `--k 10`.

Refresh only the live scoreboard/standings snapshot (no stats.nba.com calls): `python sources.py`.

## Sources

- **nba_api / stats.nba.com** (unofficial, personal/educational use; credit it and say the site is not affiliated with the NBA): `LeagueDashPlayerStats` (Base/Advanced per game, Base per 100), `LeagueDashPlayerBioStats` (age, height), `PlayerIndex` (position, draft year/round/pick, college, country), `LeagueDashTeamStats`, `PlayerGameLogs`, `TeamGameLogs`.
- **Basketball-Reference** `/contracts/players.html` for salaries (one request, 4 s wait). Players are matched to NBA ids by normalised name (plus team when ambiguous); unmatched names go to `pipeline/unmatched_salaries.txt`. **Fallback:** on HTTP error/block (Cloudflare 403 is common) or parse failure, salaries are skipped: `salaries.json` has `"available": false`, every `salary`/`contract` is `null`, and `meta.has_salaries` is false. The front end should hide or grey out salary sorting in that case.

- **NBA.com live data** (`cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json`, unofficial, no key) and **ESPN public site API** (`site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard`, `.../apis/v2/sports/basketball/nba/standings`, unofficial, no key), in `sources.py`. Scoreboard: NBA CDN first, ESPN if that fails. Standings: ESPN. Result goes to `data/live.json`; on failure the previous `live.json` values are kept, and if nothing was ever fetched the file is not written. `meta.sources` lists only sources that contributed. ESPN shapes are verified against real responses; the NBA CDN shape is unverified (403 from this network), its parser follows the documented `scoreboard.games[]` format and falls through to ESPN on any failure.

## Output schema (`../data/`)

Tables are `{"cols":[...], "rows":[[...]]}`. Seasons are keyed `"2026-27"`. Percentages are fractions (0.585). `null` = unknown.

| File | Content |
|---|---|
| `meta.json` | `generated_at, current_season, seasons[] (fetched), sample (false), has_salaries, has_gamelogs, season_type, sources[{name,url}], stat_defs{COL:{label,fmt(num1\|int\|pct),desc}}` |
| `teams.json` | `[{id, abbr, name, city, conf, div, color}]` |
| `players.json` | `[{id, name, slug, team (current abbr or null), last_team, active, pos (raw nba.com position, e.g. "G", "F-C"), pos_group ("G"\|"F"\|"C"), height_in, weight, college, country, draft_year, draft_round, draft_pick (overall), seasons[], salary (current season $), salaries {season: $}}]` |
| `stats/<s>.json` | table; one row per player-season (per-game values). cols: `PLAYER_ID, TEAM, AGE, GP, MIN, PTS, REB, OREB, DREB, AST, STL, BLK, TOV, PF, FGM, FGA, FG_PCT, FG3M, FG3A, FG3_PCT, FTM, FTA, FT_PCT, PLUS_MINUS, OFF_RATING, DEF_RATING, NET_RATING, AST_PCT, AST_TO, AST_RATIO, OREB_PCT, DREB_PCT, REB_PCT, TM_TOV_PCT, EFG_PCT, TS_PCT, USG_PCT, PACE, PIE, PTS_P100, REB_P100, AST_P100, STL_P100, BLK_P100, TOV_P100` |
| `team_stats/<s>.json` | table, one row per team (per game). cols: `TEAM_ID, TEAM, GP, W, L, W_PCT, MIN, PTS, REB, AST, STL, BLK, TOV, FG_PCT, FG3_PCT, FT_PCT, PLUS_MINUS, OFF_RATING, DEF_RATING, NET_RATING, AST_PCT, AST_TO, OREB_PCT, DREB_PCT, REB_PCT, TM_TOV_PCT, EFG_PCT, TS_PCT, PACE, PIE` |
| `gamelogs/<s>.json` | table sorted by date. cols: `PLAYER_ID, TEAM_ABBREVIATION, GAME_ID, GAME_DATE (YYYY-MM-DD), MATCHUP, WL, MIN, PTS, REB, AST, STL, BLK, TOV, FGM, FGA, FG3M, FG3A, FTM, FTA, PLUS_MINUS, TS_PCT` (TS_PCT derived per game from the box score; the only computed box-score stat) |
| `team_gamelogs/<s>.json` | table. cols: `TEAM_ID, TEAM_ABBREVIATION, GAME_ID, GAME_DATE, MATCHUP, WL, PTS, REB, AST, STL, BLK, TOV, FGM, FGA, FG3M, FG3A, FTM, FTA, PLUS_MINUS` |
| `salaries.json` | `{available, source, as_of, players:{id:{season:$}}, unmatched_count}` |
| `live.json` | `{generated_at, scoreboard:{source,date,games:[{id,status(pre\|live\|final),detail,start,away,home:{abbr,name,score,record}}]}\|null, standings:{source,East[],West[]}\|null}`; standings rows `{abbr,name,w,l,pct,gb,streak,seed,logo}`. Read by `js/sources.js` as a fallback. |
| `similar.json` | `{k, features[], seasons:{<s>:{ "<player id>": [[other_id, similarity 0-1], ...]}}}` best first |

Game-log files are large (about 25k player rows per season); load per season on demand. Files are written atomically. Serve the front end over HTTP (`python3 -m http.server`), not `file://`.

## Similarity

`similarity.py`: for each season, players with GP ≥ 15 and ≥ 10 MPG; features = per-36 PTS/REB/AST/STL/BLK/TOV/3PA/FTA, TS%, USG%, AST%, REB%, height; missing values → column median; z-score; Euclidean nearest neighbours; `similarity = 1 / (1 + d / sqrt(n_features))`.
