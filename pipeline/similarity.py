"""Similar-player step: standardised features + nearest neighbours (numpy only).

Usable as a module (fetch_data.py imports build_similar) or standalone:
    python similarity.py --data ../data --k 10
"""
import argparse
import json
import os
import sys

import numpy as np

PER36 = ["PTS", "REB", "AST", "STL", "BLK", "TOV", "FG3A", "FTA"]
RATES = ["TS_PCT", "USG_PCT", "AST_PCT", "REB_PCT"]
FEATURES = [f + "_P36" for f in PER36] + RATES + ["HEIGHT_IN"]
MIN_GP = 15
MIN_MPG = 10.0


def build_similar(cols, rows, height_by_id, k=10):
    """cols/rows: a seasons/<s>/players.json table. Returns {player_id: [[id, sim], ...]}.

    sim = 1 / (1 + d / sqrt(n_features)) in (0, 1], d = Euclidean distance on z-scores.
    Only players with GP >= MIN_GP and MIN >= MIN_MPG are compared.
    """
    ix = {("ID" if c == "PLAYER_ID" else c): i for i, c in enumerate(cols)}  # stats/<s>.json keys on PLAYER_ID
    need = ["ID", "GP", "MIN"] + PER36 + RATES
    if any(c not in ix for c in need):
        return {}
    ids, mat = [], []
    for r in rows:
        gp, mpg = r[ix["GP"]], r[ix["MIN"]]
        if gp is None or mpg is None or gp < MIN_GP or mpg < MIN_MPG:
            continue
        vec = []
        for f in PER36:
            v = r[ix[f]]
            vec.append(np.nan if v is None else v / mpg * 36.0)
        for f in RATES:
            v = r[ix[f]]
            vec.append(np.nan if v is None else v)
        h = height_by_id.get(r[ix["ID"]])
        vec.append(np.nan if h is None else h)
        ids.append(r[ix["ID"]])
        mat.append(vec)
    if len(ids) < 3:
        return {}
    X = np.array(mat, dtype=float)
    med = np.nanmedian(X, axis=0)
    med = np.where(np.isnan(med), 0.0, med)
    bad = np.where(np.isnan(X))
    X[bad] = np.take(med, bad[1])
    sd = X.std(axis=0)
    sd[sd == 0] = 1.0
    Z = (X - X.mean(axis=0)) / sd
    d2 = ((Z[:, None, :] - Z[None, :, :]) ** 2).sum(axis=2)
    np.fill_diagonal(d2, np.inf)
    scale = np.sqrt(Z.shape[1])
    out = {}
    kk = min(k, len(ids) - 1)
    for i, pid in enumerate(ids):
        nn = np.argsort(d2[i])[:kk]
        out[str(pid)] = [[ids[j], round(float(1.0 / (1.0 + np.sqrt(d2[i, j]) / scale)), 4)] for j in nn]
    return out


def _main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--data", default=os.path.join(os.path.dirname(__file__), "..", "data"))
    ap.add_argument("--k", type=int, default=10)
    a = ap.parse_args()
    meta = json.load(open(os.path.join(a.data, "meta.json")))
    players = json.load(open(os.path.join(a.data, "players.json")))
    heights = {p["id"]: p.get("height_in") for p in players}
    res = {"features": FEATURES, "k": a.k, "seasons": {}}
    for s in meta["seasons"]:
        path = os.path.join(a.data, "stats", f"{s}.json")
        if not os.path.exists(path):
            continue
        with open(path) as f:
            t = json.load(f)
        res["seasons"][s] = build_similar(t["cols"], t["rows"], heights, a.k)
    out = os.path.join(a.data, "similar.json")
    with open(out + ".tmp", "w") as f:
        json.dump(res, f, separators=(",", ":"))
    os.replace(out + ".tmp", out)
    print("wrote similar.json for", list(res["seasons"]))


if __name__ == "__main__":
    sys.exit(_main())
