"""Extra data sources for the pipeline: NBA.com live data (cdn.nba.com) and ESPN public JSON.

Writes ../data/live.json, a snapshot the browser uses when it cannot call those APIs directly
(CORS, offline, rate limits). Same normalised shape as js/sources.js:

    {"generated_at", "scoreboard": {"source","date","games":[{id,status,detail,start,away,home}]},
     "standings": {"source","East":[{abbr,name,w,l,pct,gb,streak,seed,logo}],"West":[...]}}

No keys needed. Both endpoints are unofficial: every call has a timeout and retries, and any failure
leaves that part out (null) instead of inventing data. If a previous live.json exists it is kept for
the part that failed.

    python sources.py            # writes ../data/live.json
    python sources.py --out DIR
"""
import argparse
import datetime as dt
import json
import os
import sys
import time

import requests

HERE = os.path.dirname(os.path.abspath(__file__))
NBA_SCOREBOARD = "https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json"
ESPN_SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"
ESPN_STANDINGS = "https://site.api.espn.com/apis/v2/sports/basketball/nba/standings"
HEADERS = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) "
                         "Chrome/124.0 Safari/537.36",
           "Referer": "https://www.nba.com/", "Accept": "application/json"}

log = lambda *a: print(*a, file=sys.stderr, flush=True)


def get_json(url, retries=3, timeout=20):
    for attempt in range(retries):
        try:
            r = requests.get(url, headers=HEADERS, timeout=timeout)
            if 400 <= r.status_code < 500:  # blocked / not found: retrying will not help
                log(f"  {url}: HTTP {r.status_code} (blocked or moved); not retrying")
                return None
            r.raise_for_status()
            return r.json()
        except Exception as e:
            back = 2 * 2 ** attempt
            log(f"  {url}: attempt {attempt + 1}/{retries} failed ({type(e).__name__}: {str(e)[:100]}); retry in {back}s")
            if attempt < retries - 1:
                time.sleep(back)
    return None


ESPN_TO_NBA = {"GS": "GSW", "NY": "NYK", "NO": "NOP", "SA": "SAS", "UTAH": "UTA", "WSH": "WAS", "PHO": "PHX"}


def _abbr(a):
    """ESPN tricodes differ from NBA.com's for a few teams; the site keys on NBA tricodes."""
    return ESPN_TO_NBA.get(a, a)


def _num(v):
    try:
        return None if v in (None, "") else float(v)
    except (TypeError, ValueError):
        return None


def _int(v):
    n = _num(v)
    return None if n is None else int(n)


def nba_scoreboard():
    j = get_json(NBA_SCOREBOARD)
    sb = (j or {}).get("scoreboard")
    if not sb or not isinstance(sb.get("games"), list):
        return None

    def side(t):
        name = f"{t.get('teamCity', '')} {t.get('teamName', '')}".strip() or t.get("teamTricode")
        rec = f"{t['wins']}-{t['losses']}" if t.get("wins") is not None else None
        return {"abbr": t.get("teamTricode"), "name": name, "score": _int(t.get("score")), "record": rec}

    games = [{"id": g.get("gameId"), "status": {3: "final", 2: "live"}.get(g.get("gameStatus"), "pre"),
              "detail": str(g.get("gameStatusText", "")).strip(), "start": g.get("gameTimeUTC"),
              "away": side(g["awayTeam"]), "home": side(g["homeTeam"])} for g in sb["games"]]
    return {"source": "NBA.com live data", "date": sb.get("gameDate"), "games": games}


def espn_scoreboard():
    j = get_json(ESPN_SCOREBOARD)
    if not j or not isinstance(j.get("events"), list):
        return None
    games = []
    for ev in j["events"]:
        comp = (ev.get("competitions") or [None])[0]
        if not comp:
            continue

        def side(ha):
            c = next(k for k in comp["competitors"] if k.get("homeAway") == ha)
            recs = c.get("records") or [{}]
            return {"abbr": _abbr(c["team"].get("abbreviation")), "name": c["team"].get("displayName"),
                    "score": _int(c.get("score")), "record": recs[0].get("summary")}
        state = ((ev.get("status") or {}).get("type") or {}).get("state")
        games.append({"id": ev.get("id"), "status": {"post": "final", "in": "live"}.get(state, "pre"),
                      "detail": ((ev.get("status") or {}).get("type") or {}).get("shortDetail", ""),
                      "start": ev.get("date"), "away": side("away"), "home": side("home")})
    return {"source": "ESPN", "date": ((j.get("day") or {}).get("date")), "games": games}


def espn_standings():
    j = get_json(ESPN_STANDINGS)
    if not j or not isinstance(j.get("children"), list):
        return None
    out = {"source": "ESPN", "East": [], "West": []}
    for ch in j["children"]:
        conf = "East" if "east" in (ch.get("name") or ch.get("abbreviation") or "").lower() else "West"
        for e in (ch.get("standings") or {}).get("entries", []):
            st = {s.get("name"): s for s in e.get("stats", [])}
            w, l = _int((st.get("wins") or {}).get("value")), _int((st.get("losses") or {}).get("value"))
            pct = _num((st.get("winPercent") or {}).get("value"))
            if pct is None and w is not None and l is not None and w + l:
                pct = w / (w + l)
            logos = e["team"].get("logos") or [{}]
            out[conf].append({"abbr": _abbr(e["team"].get("abbreviation")), "name": e["team"].get("displayName"),
                              "w": w, "l": l, "pct": pct,
                              "gb": (st.get("gamesBehind") or {}).get("displayValue"),
                              "streak": (st.get("streak") or {}).get("displayValue"),
                              "seed": _int((st.get("playoffSeed") or {}).get("value")),
                              "logo": logos[0].get("href")})
    for k in ("East", "West"):
        out[k].sort(key=lambda t: -(t["pct"] if t["pct"] is not None else -1))
    return out if out["East"] or out["West"] else None


def build_live(prev=None):
    """Fetch scoreboard (NBA CDN, then ESPN) and standings (ESPN). Keep previous values on failure."""
    prev = prev or {}
    sb = nba_scoreboard() or espn_scoreboard()
    st = espn_standings()
    if sb and st:  # ESPN's scoreboard often lacks team records: fill from standings
        rec = {t["abbr"]: f"{t['w']}-{t['l']}" for c in ("East", "West") for t in st[c] if t["w"] is not None}
        for g in sb["games"]:
            for side in ("away", "home"):
                if not g[side].get("record"):
                    g[side]["record"] = rec.get(g[side]["abbr"])
    if sb is None:
        log("  scoreboard: all sources failed" + ("; keeping previous snapshot" if prev.get("scoreboard") else ""))
    if st is None:
        log("  standings: ESPN failed" + ("; keeping previous snapshot" if prev.get("standings") else ""))
    return {"generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            "scoreboard": sb or prev.get("scoreboard"), "standings": st or prev.get("standings")}


def write_live(out_dir):
    """Returns the list of source dicts (for meta.json) that actually contributed, [] on total failure."""
    path = os.path.join(out_dir, "live.json")
    prev = None
    if os.path.exists(path):
        try:
            with open(path) as f:
                prev = json.load(f)
        except (OSError, ValueError):
            prev = None
    live = build_live(prev)
    if not live["scoreboard"] and not live["standings"]:
        log("  live: nothing fetched; live.json not written (the site falls back to browser fetch / local data)")
        return []
    os.makedirs(out_dir, exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(live, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, path)
    used = {(live["scoreboard"] or {}).get("source"), (live["standings"] or {}).get("source")}
    srcs = []
    if any(s and s.startswith("NBA.com") for s in used):
        srcs.append({"name": "NBA.com live data (cdn.nba.com, unofficial)", "url": "https://www.nba.com/games"})
    if "ESPN" in used:
        srcs.append({"name": "ESPN public site API (unofficial)", "url": "https://www.espn.com/nba/"})
    log(f"  live.json written ({', '.join(s['name'] for s in srcs) or 'previous data'})")
    return srcs


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=os.path.join(HERE, "..", "data"))
    write_live(os.path.abspath(ap.parse_args().out))
