#!/usr/bin/env python3
"""NBA data pipeline: nba_api (stats.nba.com) + optional Basketball-Reference salaries
+ live scoreboard/standings snapshot from NBA.com CDN and ESPN (see sources.py).

Writes the JSON files described in README.md into ../data. Nothing is invented:
anything a source does not return is null.  Raw responses are cached in ./cache.

    python fetch_data.py --past 4                      # current + 4 past seasons
    python fetch_data.py --seasons 2024-25 --skip-salaries --skip-gamelogs   # smoke test
"""
import argparse
import datetime as dt
import io
import json
import os
import re
import sys
import time
import unicodedata

import pandas as pd

from similarity import build_similar

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_OUT = os.path.join(HERE, "..", "data")
CACHE = os.path.join(HERE, "cache")
SEASON_TYPE = "Regular Season"

PLAYER_BASE = ["GP", "MIN", "PTS", "REB", "OREB", "DREB", "AST", "STL", "BLK", "TOV", "PF", "FGM", "FGA",
               "FG_PCT", "FG3M", "FG3A", "FG3_PCT", "FTM", "FTA", "FT_PCT", "PLUS_MINUS"]
PLAYER_ADV = ["OFF_RATING", "DEF_RATING", "NET_RATING", "AST_PCT", "AST_TO", "AST_RATIO", "OREB_PCT",
              "DREB_PCT", "REB_PCT", "TM_TOV_PCT", "EFG_PCT", "TS_PCT", "USG_PCT", "PACE", "PIE"]
P100 = ["PTS", "REB", "AST", "STL", "BLK", "TOV"]
TEAM_BASE = ["GP", "W", "L", "W_PCT", "MIN", "PTS", "REB", "AST", "STL", "BLK", "TOV", "FG_PCT", "FG3_PCT",
             "FT_PCT", "PLUS_MINUS"]
TEAM_ADV = ["OFF_RATING", "DEF_RATING", "NET_RATING", "AST_PCT", "AST_TO", "OREB_PCT", "DREB_PCT", "REB_PCT",
            "TM_TOV_PCT", "EFG_PCT", "TS_PCT", "PACE", "PIE"]
PLAYER_LOG = ["PLAYER_ID", "TEAM_ABBREVIATION", "GAME_ID", "GAME_DATE", "MATCHUP", "WL", "MIN", "PTS", "REB",
              "AST", "STL", "BLK", "TOV", "FGM", "FGA", "FG3M", "FG3A", "FTM", "FTA", "PLUS_MINUS"]
TEAM_LOG = ["TEAM_ID", "TEAM_ABBREVIATION", "GAME_ID", "GAME_DATE", "MATCHUP", "WL", "PTS", "REB", "AST", "STL",
            "BLK", "TOV", "FGM", "FGA", "FG3M", "FG3A", "FTM", "FTA", "PLUS_MINUS"]

# abbr -> (conference, division, primary colour)
TEAM_INFO = {
    "ATL": ("East", "Southeast", "#E03A3E"), "BOS": ("East", "Atlantic", "#007A33"),
    "BKN": ("East", "Atlantic", "#000000"), "CHA": ("East", "Southeast", "#1D1160"),
    "CHI": ("East", "Central", "#CE1141"), "CLE": ("East", "Central", "#860038"),
    "DAL": ("West", "Southwest", "#00538C"), "DEN": ("West", "Northwest", "#0E2240"),
    "DET": ("East", "Central", "#C8102E"), "GSW": ("West", "Pacific", "#1D428A"),
    "HOU": ("West", "Southwest", "#CE1141"), "IND": ("East", "Central", "#002D62"),
    "LAC": ("West", "Pacific", "#C8102E"), "LAL": ("West", "Pacific", "#552583"),
    "MEM": ("West", "Southwest", "#5D76A9"), "MIA": ("East", "Southeast", "#98002E"),
    "MIL": ("East", "Central", "#00471B"), "MIN": ("West", "Northwest", "#0C2340"),
    "NOP": ("West", "Southwest", "#0C2340"), "NYK": ("East", "Atlantic", "#F58426"),
    "OKC": ("West", "Northwest", "#007AC1"), "ORL": ("East", "Southeast", "#0077C0"),
    "PHI": ("East", "Atlantic", "#006BB6"), "PHX": ("West", "Pacific", "#1D1160"),
    "POR": ("West", "Northwest", "#E03A3E"), "SAC": ("West", "Pacific", "#5A2D81"),
    "SAS": ("West", "Southwest", "#C4CED4"), "TOR": ("East", "Atlantic", "#CE1141"),
    "UTA": ("West", "Northwest", "#002B5C"), "WAS": ("East", "Southeast", "#002B5C"),
}

STAT_DEFS = {
    "PTS": ("Points", "num1", "Points per game"), "REB": ("Rebounds", "num1", "Rebounds per game"),
    "AST": ("Assists", "num1", "Assists per game"), "STL": ("Steals", "num1", "Steals per game"),
    "BLK": ("Blocks", "num1", "Blocks per game"), "TOV": ("Turnovers", "num1", "Turnovers per game"),
    "MIN": ("Minutes", "num1", "Minutes per game"), "GP": ("Games", "int", "Games played"),
    "FG_PCT": ("FG%", "pct", "Field goal percentage"), "FG3_PCT": ("3P%", "pct", "Three-point percentage"),
    "FT_PCT": ("FT%", "pct", "Free throw percentage"),
    "TS_PCT": ("TS%", "pct", "True shooting: PTS / (2 * (FGA + 0.44 * FTA))"),
    "EFG_PCT": ("eFG%", "pct", "Effective FG%: (FGM + 0.5 * FG3M) / FGA"),
    "USG_PCT": ("USG%", "pct", "Share of team possessions used while on court"),
    "AST_PCT": ("AST%", "pct", "Share of teammate field goals assisted while on court"),
    "REB_PCT": ("REB%", "pct", "Share of available rebounds grabbed while on court"),
    "TM_TOV_PCT": ("TOV%", "pct", "Turnovers per 100 plays"),
    "OFF_RATING": ("ORtg", "num1", "Team points scored per 100 possessions while on court"),
    "DEF_RATING": ("DRtg", "num1", "Team points allowed per 100 possessions while on court"),
    "NET_RATING": ("NetRtg", "num1", "ORtg minus DRtg"),
    "PACE": ("Pace", "num1", "Possessions per 48 minutes"), "PIE": ("PIE", "pct", "Player Impact Estimate"),
    "PLUS_MINUS": ("+/-", "num1", "Average point differential while on court"),
    "W_PCT": ("Win%", "pct", "Win percentage"),
}

# ----------------------------------------------------------------------------- helpers
_last_call = [0.0]
log = lambda *a: print(*a, file=sys.stderr, flush=True)


def season_str(start):
    return f"{start}-{str(start + 1)[-2:]}"


def current_season(today=None):
    today = today or dt.date.today()
    return season_str(today.year if today.month >= 10 else today.year - 1)


def seasons_back(cur, n):
    s = int(cur[:4])
    return [season_str(s - i) for i in range(n, -1, -1)]


def parse_seasons(spec):
    out = []
    for part in spec.split(","):
        if ":" in part:
            a, b = part.split(":")
            out += [season_str(y) for y in range(int(a[:4]), int(b[:4]) + 1)]
        else:
            out.append(part.strip())
    return out


def clean(df):
    """DataFrame -> object frame with NaN -> None and floats rounded."""
    df = df.copy()
    for c in df.columns:
        if pd.api.types.is_float_dtype(df[c]):
            df[c] = df[c].round(4)
    return df.astype(object).where(df.notna(), None)


def table(df, cols):
    missing = [c for c in cols if c not in df.columns]
    if missing:
        log(f"  warn: columns missing from source, filled with null: {missing}")
    sub = pd.DataFrame({c: (df[c] if c in df.columns else None) for c in cols})
    return {"cols": cols, "rows": clean(sub).values.tolist()}


def write_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(obj, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, path)


class Fetcher:
    def __init__(self, delay, retries, timeout, refresh_current, cur):
        self.delay, self.retries, self.timeout = delay, retries, timeout
        self.refresh_current, self.cur = refresh_current, cur

    def _fresh(self, path, season):
        if not os.path.exists(path):
            return False
        if season != self.cur:
            return True  # finished seasons never change
        if self.refresh_current:
            return False
        return time.time() - os.path.getmtime(path) < 6 * 3600

    def df(self, key, season, factory, frame=0):
        """Cached, rate-limited, retried nba_api call. Returns a DataFrame or None on failure."""
        path = os.path.join(CACHE, re.sub(r"[^A-Za-z0-9_.-]", "_", key) + ".json")
        if self._fresh(path, season):
            return pd.read_json(path, orient="split", dtype=False)
        for attempt in range(self.retries):
            wait = self.delay - (time.time() - _last_call[0])
            if wait > 0:
                time.sleep(wait)
            _last_call[0] = time.time()
            try:
                frame_df = factory(self.timeout).get_data_frames()[frame]
                os.makedirs(CACHE, exist_ok=True)
                frame_df.to_json(path, orient="split", date_format="iso")
                return frame_df
            except Exception as e:  # network, JSON decode, schema change...
                back = 3 * 2 ** attempt
                log(f"  {key}: attempt {attempt + 1}/{self.retries} failed ({type(e).__name__}: {str(e)[:120]}); retry in {back}s")
                time.sleep(back)
        log(f"  {key}: giving up")
        return None


# ----------------------------------------------------------------------------- salaries
def norm_name(s):
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[.'’,]", "", s)
    s = re.sub(r"\b(jr|sr|ii|iii|iv|v)\b", "", s)
    return re.sub(r"\s+", " ", s).strip()


def money(v):
    if v is None or (isinstance(v, float) and pd.isna(v)):
        return None
    m = re.sub(r"[^\d]", "", str(v))
    return int(m) if m else None


def fetch_salary_table():
    """Basketball-Reference contracts page -> DataFrame[name, team, {season: amount}] or None."""
    import requests
    url = "https://www.basketball-reference.com/contracts/players.html"
    headers = {"User-Agent": "Mozilla/5.0 (personal NBA stats project; low-volume, cached)"}
    time.sleep(4)  # B-Ref allows ~20 requests/minute
    r = requests.get(url, headers=headers, timeout=60)
    if r.status_code != 200:
        log(f"  salaries: {url} returned HTTP {r.status_code}")
        return None
    html = r.text.replace("<!--", "").replace("-->", "")
    tables = pd.read_html(io.StringIO(html))
    for t in tables:
        if isinstance(t.columns, pd.MultiIndex):
            t.columns = [c[-1] for c in t.columns]
        if "Player" in t.columns and any(re.fullmatch(r"\d{4}-\d{2}", str(c)) for c in t.columns):
            t = t[t["Player"].notna() & (t["Player"] != "Player")]
            return t
    log("  salaries: contracts table not found in page")
    return None


def build_salaries(players, args):
    """Returns (salaries_json, {player_id: {season: amount}}). Falls back to empty on any failure."""
    empty = {"available": False, "source": None, "as_of": None, "unmatched": [], "players": {}}
    if args.skip_salaries:
        return empty
    try:
        t = fetch_salary_table()
    except Exception as e:
        log(f"  salaries unavailable ({type(e).__name__}: {str(e)[:120]}); salary fields stay null")
        return empty
    if t is None:
        log("  salaries unavailable; salary fields stay null")
        return empty
    by_name = {}
    for p in players:
        by_name.setdefault(norm_name(p["name"]), []).append(p)
    scols = [c for c in t.columns if re.fullmatch(r"\d{4}-\d{2}", str(c))]
    out, unmatched = {}, []
    for _, row in t.iterrows():
        cands = by_name.get(norm_name(row["Player"]), [])
        if len(cands) > 1:
            tm = str(row.get("Tm", ""))
            narrowed = [p for p in cands if p.get("team") == tm]
            cands = narrowed or [p for p in cands if p.get("active")] or cands
        if not cands:
            unmatched.append(str(row["Player"]))
            continue
        amts = {s: money(row[s]) for s in scols if money(row[s]) is not None}
        if amts:
            out[str(cands[0]["id"])] = amts
    with open(os.path.join(HERE, "unmatched_salaries.txt"), "w") as f:
        f.write("\n".join(unmatched))
    log(f"  salaries: matched {len(out)}, unmatched {len(unmatched)} (see pipeline/unmatched_salaries.txt)")
    return {"available": bool(out), "source": "Basketball-Reference contracts",
            "as_of": dt.date.today().isoformat(), "unmatched": unmatched, "players": out}


# ----------------------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--past", type=int, default=4, help="past seasons in addition to the current one (default 4)")
    ap.add_argument("--seasons", help="explicit list/range, e.g. 2022-23:2024-25 or 2024-25 (overrides --past)")
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--delay", type=float, default=1.0, help="seconds between API calls")
    ap.add_argument("--retries", type=int, default=3)
    ap.add_argument("--timeout", type=int, default=60)
    ap.add_argument("--refresh-current", action="store_true", help="ignore cache for the current season")
    ap.add_argument("--skip-salaries", action="store_true")
    ap.add_argument("--skip-gamelogs", action="store_true")
    ap.add_argument("--skip-live", action="store_true", help="skip the live.json snapshot (NBA CDN + ESPN)")
    ap.add_argument("--k", type=int, default=10, help="similar players per player")
    args = ap.parse_args()

    try:
        from nba_api.stats import endpoints as ep
        from nba_api.stats.static import teams as static_teams
    except ImportError:
        sys.exit("nba_api is not installed: pip install -r requirements.txt")

    out = os.path.abspath(args.out)
    cur = current_season()
    seasons = parse_seasons(args.seasons) if args.seasons else seasons_back(cur, args.past)
    log(f"seasons: {seasons} (current: {cur}) -> {out}")
    F = Fetcher(args.delay, args.retries, args.timeout, args.refresh_current, cur)

    def stats_call(cls, season, **kw):
        return lambda to: cls(season=season, season_type_all_star=SEASON_TYPE, timeout=to, **kw)

    # teams.json -------------------------------------------------------------
    teams = []
    for t in static_teams.get_teams():
        conf, div, color = TEAM_INFO.get(t["abbreviation"], (None, None, None))
        teams.append({"id": t["id"], "abbr": t["abbreviation"], "name": t["full_name"], "city": t["city"],
                      "conf": conf, "div": div, "color": color})
    write_json(os.path.join(out, "teams.json"), teams)
    abbr_by_id = {t["id"]: t["abbr"] for t in teams}

    # per-season stats -------------------------------------------------------
    done, heights, age_by_season = [], {}, {}
    player_seen = {}  # id -> {"name", "team", "seasons": [...]}
    for s in seasons:
        log(f"== {s}")
        L = ep.LeagueDashPlayerStats
        base = F.df(f"pbase_{s}", s, stats_call(L, s, per_mode_detailed="PerGame", measure_type_detailed_defense="Base"))
        if base is None or base.empty:
            log(f"  no base player stats for {s}; skipping season")
            continue
        if "PTS" not in base.columns or "PLAYER_ID" not in base.columns:
            sys.exit(f"stats.nba.com response for {s} changed shape (columns: {list(base.columns)[:12]})")
        adv = F.df(f"padv_{s}", s, stats_call(L, s, per_mode_detailed="PerGame", measure_type_detailed_defense="Advanced"))
        p100 = F.df(f"p100_{s}", s, stats_call(L, s, per_mode_detailed="Per100Possessions", measure_type_detailed_defense="Base"))
        bio = F.df(f"pbio_{s}", s, lambda to, s=s: ep.LeagueDashPlayerBioStats(season=s, season_type_all_star=SEASON_TYPE, timeout=to))

        df = base.set_index("PLAYER_ID")
        if adv is not None:
            df = df.join(adv.set_index("PLAYER_ID")[[c for c in PLAYER_ADV if c in adv.columns]], how="left")
        if p100 is not None:
            q = p100.set_index("PLAYER_ID")[[c for c in P100 if c in p100.columns]]
            q.columns = [c + "_P100" for c in q.columns]
            df = df.join(q, how="left")
        if bio is not None:
            b = bio.set_index("PLAYER_ID")
            if "AGE" not in df.columns and "AGE" in b.columns:  # base table already carries AGE
                df = df.join(b[["AGE"]], how="left")
            if "PLAYER_HEIGHT_INCHES" in b.columns:
                for pid, h in b["PLAYER_HEIGHT_INCHES"].items():
                    if pd.notna(h):
                        heights[int(pid)] = float(h)
        df = df.reset_index()
        cols = ["PLAYER_ID", "TEAM", "AGE"] + PLAYER_BASE + PLAYER_ADV + [c + "_P100" for c in P100]
        df["PLAYER_ID"] = df["PLAYER_ID"].astype(int)
        df["TEAM"] = df["TEAM_ABBREVIATION"]
        if "AGE" not in df.columns:
            df["AGE"] = None
        write_json(os.path.join(out, "stats", f"{s}.json"), table(df, cols))
        for _, r in df.iterrows():
            e = player_seen.setdefault(int(r["PLAYER_ID"]), {"name": r["PLAYER_NAME"], "team": None, "seasons": []})
            e["seasons"].append(s)
            e["team"] = r["TEAM"]
            e["name"] = r["PLAYER_NAME"]

        # team stats
        T = ep.LeagueDashTeamStats
        tb = F.df(f"tbase_{s}", s, stats_call(T, s, per_mode_detailed="PerGame", measure_type_detailed_defense="Base"))
        ta = F.df(f"tadv_{s}", s, stats_call(T, s, per_mode_detailed="PerGame", measure_type_detailed_defense="Advanced"))
        if tb is not None:
            tdf = tb.set_index("TEAM_ID")
            if ta is not None:
                tdf = tdf.join(ta.set_index("TEAM_ID")[[c for c in TEAM_ADV if c in ta.columns]], how="left")
            tdf = tdf.reset_index()
            tdf["TEAM_ID"] = tdf["TEAM_ID"].astype(int)
            tdf["TEAM"] = tdf["TEAM_ID"].map(abbr_by_id)
            write_json(os.path.join(out, "team_stats", f"{s}.json"),
                       table(tdf, ["TEAM_ID", "TEAM"] + TEAM_BASE + TEAM_ADV))

        # game logs
        if not args.skip_gamelogs:
            pl = F.df(f"plog_{s}", s, lambda to, s=s: ep.PlayerGameLogs(season_nullable=s, season_type_nullable=SEASON_TYPE, timeout=to))
            if pl is not None and not pl.empty:
                pl = pl.sort_values(["GAME_DATE", "GAME_ID"])
                pl["GAME_DATE"] = pl["GAME_DATE"].astype(str).str[:10]
                # TS% derived from the box score: PTS / (2 * (FGA + 0.44 * FTA)); null if no attempts
                den = 2 * (pl["FGA"] + 0.44 * pl["FTA"])
                pl["TS_PCT"] = (pl["PTS"] / den).where(den > 0)
                write_json(os.path.join(out, "gamelogs", f"{s}.json"), table(pl, PLAYER_LOG + ["TS_PCT"]))
            tl = F.df(f"tlog_{s}", s, lambda to, s=s: ep.TeamGameLogs(season_nullable=s, season_type_nullable=SEASON_TYPE, timeout=to))
            if tl is not None and not tl.empty:
                tl = tl.sort_values(["GAME_DATE", "GAME_ID"])
                tl["GAME_DATE"] = tl["GAME_DATE"].astype(str).str[:10]
                if "TEAM_ABBREVIATION" not in tl.columns:
                    tl["TEAM_ABBREVIATION"] = tl["TEAM_ID"].map(abbr_by_id)
                write_json(os.path.join(out, "team_gamelogs", f"{s}.json"), table(tl, TEAM_LOG))
        done.append(s)

    if not done:
        sys.exit("No data fetched (network blocked or stats.nba.com unreachable?). Nothing was written except teams.json; "
                 "no data was fabricated. Retry later or from a residential connection.")

    # players.json -----------------------------------------------------------
    log("== players")
    idx = F.df("player_index", cur, lambda to: ep.PlayerIndex(historical_nullable=1, season=cur, timeout=to))
    info = {}
    if idx is not None:
        for _, r in idx.iterrows():
            info[int(r["PERSON_ID"])] = r
    else:
        log("  PlayerIndex unavailable: position/draft fields will be null")

    def to_int(v):
        try:
            return int(float(v))
        except (TypeError, ValueError):
            return None

    def inches(v):
        m = re.fullmatch(r"(\d+)-(\d+)", str(v or ""))
        return int(m.group(1)) * 12 + int(m.group(2)) if m else None

    players = []
    cur_in = cur in done
    for pid, e in sorted(player_seen.items(), key=lambda kv: kv[1]["name"]):
        r = info.get(pid)
        g = (lambda k: (None if r is None or pd.isna(r.get(k)) or r.get(k) == "" else r.get(k)))
        pos = g("POSITION")
        grp = {"G": "G", "F": "F", "C": "C"}.get(str(pos)[:1]) if pos else None
        h = inches(g("HEIGHT")) or (int(heights[pid]) if pid in heights else None)
        slug = re.sub(r"[^a-z0-9]+", "-", norm_name(e["name"])).strip("-")  # ASCII-only, URL-safe
        players.append({
            "id": pid, "name": e["name"], "slug": slug, "team": e["team"] if cur_in and cur in e["seasons"] else None,
            "last_team": e["team"], "active": bool(cur_in and cur in e["seasons"]),
            "pos": pos, "pos_group": grp, "height_in": h, "weight": to_int(g("WEIGHT")),
            "college": g("COLLEGE"), "country": g("COUNTRY"),
            "draft_year": to_int(g("DRAFT_YEAR")), "draft_round": to_int(g("DRAFT_ROUND")),
            "draft_pick": to_int(g("DRAFT_NUMBER")),  # overall pick; null if undrafted/unknown
            "seasons": e["seasons"], "salary": None, "salaries": {},
        })

    # salaries ---------------------------------------------------------------
    log("== salaries")
    sal = build_salaries(players, args)
    for p in players:
        c = sal["players"].get(str(p["id"]))
        if c:
            p["salaries"] = c  # {"2026-27": 55761217, ...}
            p["salary"] = c.get(cur)
    write_json(os.path.join(out, "salaries.json"),
               {k: v for k, v in sal.items() if k != "unmatched"} | {"unmatched_count": len(sal["unmatched"])})
    write_json(os.path.join(out, "players.json"), players)

    # similarity -------------------------------------------------------------
    log("== similarity")
    hmap = {p["id"]: p["height_in"] for p in players}
    sim = {"k": args.k, "seasons": {}}
    from similarity import FEATURES
    sim["features"] = FEATURES
    for s in done:
        t = json.load(open(os.path.join(out, "stats", f"{s}.json")))
        tcols = ["ID" if c == "PLAYER_ID" else c for c in t["cols"]]  # similarity.py keys on ID
        sim["seasons"][s] = build_similar(tcols, t["rows"], hmap, args.k)
    write_json(os.path.join(out, "similar.json"), sim)

    # meta.json --------------------------------------------------------------
    sources = [{"name": "NBA.com stats via nba_api (unofficial)", "url": "https://github.com/swar/nba_api"}]
    if sal["available"]:
        sources.append({"name": "Basketball-Reference contracts", "url": "https://www.basketball-reference.com/contracts/players.html"})
    # live scoreboard + standings snapshot (NBA CDN, ESPN); failures never abort the run
    if not args.skip_live:
        log("== live (scoreboard, standings)")
        try:
            from sources import write_live
            sources += write_live(out)
        except Exception as e:
            log(f"  live snapshot skipped ({type(e).__name__}: {str(e)[:120]})")
    write_json(os.path.join(out, "meta.json"), {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "current_season": cur, "seasons": done, "sample": False,
        "has_salaries": sal["available"], "has_gamelogs": not args.skip_gamelogs,
        "season_type": SEASON_TYPE, "sources": sources,
        "stat_defs": {k: {"label": v[0], "fmt": v[1], "desc": v[2]} for k, v in STAT_DEFS.items()},
    })
    log(f"done: {len(players)} players, seasons {done}")


if __name__ == "__main__":
    main()
