# 🏀 The Basketball Index

**A fast, free NBA stats site: look up any player, compare them side by side, chart their form and follow today's games.**

👉 **[Open the site](https://yash503.github.io/basketball-index/)**

The Basketball Index covers every NBA player and team across five regular seasons (2022-23 to 2026-27) with traditional and advanced stats, game-by-game logs and similar-player search. There's nothing to sign up for or install, and it works on desktop and mobile.

## What you can do

### 🔴 Live
Today's scoreboard and the conference standings, with a refresh button. Games involving teams you follow appear first.

### 👤 Players
Browse the whole league in one table. Search by name, filter by team, position or draft class, sort by any column, and switch between basic, advanced and "all stats" views. A minimum-games filter stops one-game wonders from topping the shooting charts.

### 📋 Player pages
Each player gets a bio, a season-by-season stat table, a trend chart and a list of the **most similar players** in the league, found by comparing their per-36 production, efficiency, role and size.

### ⚖️ Compare
Put two to four players side by side. You see their stats in one table, plus a radar or bar chart that ranks each player against the rest of the league. Add players from any table or player page, and the site remembers your list.

### 🏟️ Teams and league hub
Team pages show the record, offensive, defensive and net ratings with league ranks, the roster, and a game-by-game margin chart. The league hub adds power rankings, auto-generated storylines and a strip of today's games.

### 📈 Graphs
Chart any stat for up to six players or teams at once. Timescales run from the last 5 games, through 30 or 60 days and a full season, to every loaded season. Add a rolling average to smooth out the noise.

### 🔵 Scatter
Plot every player in a season on any two stats you choose, such as usage against efficiency. Presets and labelled quadrants help you spot outliers.

### ✨ Small touches
- **★ Follow** players and teams. Your follows are saved in your browser and shown first wherever they matter.
- **⌘K / Ctrl+K search** jumps to any player or team. Press **?** to see the keyboard shortcuts.
- **Light and dark themes** (press **T**).
- **Shareable links:** every page, chart and comparison has its own URL.
- **Season picker** in the header. The season you choose carries across pages.

## Where the data comes from

Season stats, game logs and bios come from NBA.com (via the open-source [`nba_api`](https://github.com/swar/nba_api)). Live scores and standings come from NBA.com and ESPN's public feeds. Season stats are updated periodically rather than in real time; the footer of the site shows when the data was last refreshed.

*The Basketball Index is an independent fan project for personal and educational use. It is not affiliated with or endorsed by the NBA or ESPN.*

---

## For developers

It's a static site with no build step: plain HTML, CSS and JavaScript modules, plus [Chart.js](https://www.chartjs.org/) from a CDN.

```bash
python3 -m http.server 8000      # then open http://localhost:8000
```

- **Refresh the data:** `pipeline/fetch_data.py` (see [`pipeline/README.md`](pipeline/README.md)).
- **Run the tests:** `npm install && npm test`.
- **Data formats, page internals and change notes:** [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).
