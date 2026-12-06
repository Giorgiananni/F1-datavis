"""Franken-lap: the lap nobody drove.

The lap is cut into pieces, one corner or complex each (boundaries at the fastest point between two braking
corners). For every driver, a piece's time is the mean over their fastest green-flag laps; the Franken-lap is
the sum of the lowest time of every piece.

Position on the lap comes from GPS (X/Y projected on the track outline), not from the Distance channel:
Distance is integrated speed and drifts by metres per lap, and aligning laps by their speed profile shifts
with braking style. GPS is noisier per lap but unbiased (checked against the official sector times), and the
noise averages out over laps. A bootstrap over each driver's laps tells how sure each piece's owner is.

    python "export scripts/export_franken.py" [years...]   ->  data/imola/YEAR/YEARfranken.json
"""
import json
import os
import sys

import numpy as np

YEARS = [2020, 2021, 2022, 2024, 2025]
DATA = os.path.join("data", "imola")
TOP = 5            # a driver's piece time = mean over their TOP fastest laps
MIN_LAPS = 10      # drivers with fewer green laps are left out
BOOT = 400         # bootstrap re-samples
GRID_STEP = 10.0   # m


def load_json(*parts):
    with open(os.path.join(DATA, *parts)) as f:
        return json.load(f)


def green(lap):
    return (lap["lapNumber"] >= 2 and lap["trackStatus"] == "1" and not lap["pitIn"] and not lap["pitOut"]
            and lap["lapTime"])


class Outline:
    """Track outline resampled every ~0.5 m; projects X/Y to metres from the finish line."""

    def __init__(self, track, length):
        x, y = np.array(track["outline"]["x"], float), np.array(track["outline"]["y"], float)
        x, y = np.append(x, x[0]), np.append(y, y[0])
        cum = np.r_[0, np.cumsum(np.hypot(np.diff(x), np.diff(y)))]
        s = np.linspace(0, cum[-1], int(cum[-1] / 5))
        self.x, self.y, self.s, self.length = np.interp(s, cum, x), np.interp(s, cum, y), s / cum[-1] * length, length

    def project(self, x, y):
        x, y = np.asarray(x, float), np.asarray(y, float)
        i = np.argmin((self.x[None, :] - x[:, None]) ** 2 + (self.y[None, :] - y[:, None]) ** 2, axis=1)
        s, k, L = self.s[i].copy(), len(i), self.length
        # the first and last samples of a lap sit near the line: keep them on the right side of it
        head, tail = s[: k // 4], s[-(k // 4):]
        head[head > L / 2] -= L
        tail[tail < L / 2] += L
        s[: k // 4], s[-(k // 4):] = head, tail
        return s


def lap_times_on_grid(outline, tel, lap_time, grid):
    """Time since the line at each grid point; wrapped one lap back and forward, so t(L) - t(0) = lap time."""
    if any(v is None for v in tel["X"]) or len(tel["X"]) < 100:
        return None
    t = np.asarray(tel["Time"], float)
    s = outline.project(tel["X"], tel["Y"])
    keep = np.r_[True, np.diff(s) > 0.3]   # GPS fixes repeat between updates
    s, t = s[keep], t[keep]
    keep = np.r_[np.diff(s) > 0, True] & np.r_[True, np.diff(s) > 0]
    s, t = s[keep], t[keep]
    L = outline.length
    sw = np.r_[s[-1] - L, s, s[0] + L]
    tw = np.r_[t[-1] - lap_time, t, t[0] + lap_time]
    tt = np.interp(grid, sw, tw)
    return tt - tt[0]


def piece_bounds(ref_lap, length, corners):
    """Fastest point between consecutive braking corners of the reference lap."""
    d, v = np.array(ref_lap["Distance"], float), np.array(ref_lap["Speed"], float)
    d = d * length / d[-1]
    speed = lambda x: np.interp(x, d, v)
    braking = [c for c in corners if speed(np.arange(c - 60, c + 60, 5)).min() < 250]
    pins = []
    for c in braking:
        if not pins or c > pins[-1] + 60:
            pins.append(c)
    P = [pins[-1] - length] + pins + [pins[0] + length]
    cut = set()
    for a, b in zip(P[:-1], P[1:]):
        xs = np.arange(a + 20, b - 20, 2.0) % length
        cut.add(round(float(xs[np.argmax(speed(xs))]), 1))
    return np.array([0.0] + sorted(x for x in cut if 30 < x < length - 30) + [length])


def franken(year):
    track = load_json("track.json")
    race = load_json(str(year), f"{year}race.json")
    drivers = load_json(str(year), f"{year}drivers.json")
    L = float(track["lapLengthMeasured"])
    outline = Outline(track, L)
    grid = np.r_[np.arange(0, L, GRID_STEP), L]
    corners = [(f'{c["Number"]}{c["Letter"]}', float(c["Distance"])) for c in track["corners"]]

    # reference lap for the piece boundaries: the winner's fastest lap (any driver with telemetry if missing)
    order = [r["DriverId"] for r in race["results"]]
    ref = next(drivers[d]["fastestLap"]["telemetry"] for d in order
               if d in drivers and (drivers[d].get("fastestLap") or {}).get("telemetry"))
    bounds = piece_bounds(ref, L, [d for _, d in corners])
    names = []
    for a, b in zip(bounds[:-1], bounds[1:]):
        inside = [n for n, d in corners if a <= d < b]
        names.append("T" + (f"{inside[0]}–{inside[-1]}" if len(inside) > 1 else inside[0]) if inside else "Straight")

    rows, curves = {}, {}
    for d in order:
        if d not in drivers:
            continue
        try:
            tel = load_json(str(year), "telemetry", f"{d}.json")
        except FileNotFoundError:
            continue
        laps = []
        for lap in drivers[d]["laps"]:
            t = tel.get(str(lap["lapNumber"])) if green(lap) else None
            tt = t and lap_times_on_grid(outline, t, lap["lapTime"], grid)
            if tt is not None:
                laps.append((lap["lapTime"], lap["lapNumber"], tt))
        if len(laps) >= MIN_LAPS:
            laps.sort(key=lambda x: x[0])
            rows[d] = laps
    if not rows:
        return None
    ids = list(rows)
    seg = {d: np.diff(np.array([np.interp(bounds, grid, tt) for _, _, tt in rows[d]]), axis=1) for d in ids}
    M = np.array([seg[d][:TOP].mean(0) for d in ids])
    SE = np.array([seg[d][:TOP].std(0, ddof=1) / np.sqrt(TOP) for d in ids])

    rng = np.random.default_rng(year)
    wins, totals = np.zeros_like(M), []
    for _ in range(BOOT):
        Mb = np.array([seg[d][rng.choice(TOP, TOP)].mean(0) for d in ids])   # re-sample the same laps
        wins[Mb.argmin(0), np.arange(M.shape[1])] += 1
        totals.append(Mb.min(0).sum())
    wins /= BOOT

    info = {r["DriverId"]: r for r in race["results"]}
    best = min(ids, key=lambda d: rows[d][0][0])
    pick = np.arange(0, len(grid), 3)
    return {
        "year": year, "length": round(L, 1), "top": TOP, "boot": BOOT,
        "greenLaps": int(sum(len(r) for r in rows.values())),
        "pieces": [{"name": names[j], "from": round(float(bounds[j]), 1), "to": round(float(bounds[j + 1]), 1),
                    "owner": ids[int(M[:, j].argmin())]} for j in range(M.shape[1])],
        # per driver: piece times (mean of TOP fastest laps), standard errors, bootstrap win shares,
        # and the fastest lap as time against metres (for the ghost race)
        "drivers": {d: {"abbr": info[d]["Abbreviation"], "laps": len(rows[d]),
                        "best": {"lap": rows[d][0][1], "time": round(float(rows[d][0][0]), 3)},
                        "piece": [round(float(x), 3) for x in M[i]],
                        "se": [round(float(x), 3) for x in SE[i]],
                        "wins": [round(float(x), 3) for x in wins[i]],
                        "curve": [round(float(rows[d][0][2][k]), 3) for k in pick] + [round(float(rows[d][0][0]), 3)]}
                    for i, d in enumerate(ids)},
        "curveStep": GRID_STEP * 3,
        "ideal": round(float(M.min(0).sum()), 3),
        # spread of the re-sampled totals around their median, placed around the estimate
        "idealRange": [round(float(M.min(0).sum() + np.percentile(totals, q) - np.median(totals)), 3) for q in (5, 95)],
        "bestLap": {"driver": best, **{"lap": rows[best][0][1], "time": round(float(rows[best][0][0]), 3)}},
    }


def main():
    years = [int(y) for y in sys.argv[1:]] or YEARS
    for year in years:
        out = franken(year)
        if out is None:
            print(f"{year}: no driver with {MIN_LAPS} green laps with GPS")
            continue
        path = os.path.join(DATA, str(year), f"{year}franken.json")
        with open(path, "w") as f:
            json.dump(out, f, separators=(",", ":"))
        owners = {}
        for p in out["pieces"]:
            owners[out["drivers"][p["owner"]]["abbr"]] = owners.get(out["drivers"][p["owner"]]["abbr"], 0) + 1
        print(f"{year}: {len(out['pieces'])} pieces, {len(out['drivers'])} drivers, {out['greenLaps']} laps, "
              f"ideal {out['ideal']} {out['idealRange']} vs best {out['bestLap']['time']}, owners {owners} -> {path}")


if __name__ == "__main__":
    main()
