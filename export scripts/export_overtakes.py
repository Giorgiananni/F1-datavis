import json
import os
import sys

import numpy as np

YEARS = [2020, 2021, 2022, 2024, 2025]
DATA = os.path.join("data", "imola")
DT = 0.1              # common time grid (s)
MIN_HOLD = 1.0        # a new order must last at least this long (s)
CAR_LENGTH = 5.5      # m: minimum lead for a real overtake
PIT_MARGIN = 2.0      # s around pit in / pit out
NEUTRAL = {"4", "5", "6", "7"}  # SC, red flag, VSC, VSC ending
REFERENCE_LAP = "10"  # lap used to build the reference line

def load_json(*parts):
    with open(os.path.join(DATA, *parts)) as f:
        return json.load(f)

#Reference line from a clean lap 
def reference_line(year, driver_ids):
    for d in driver_ids:
        lap = load_json(str(year), "telemetry", f"{d}.json").get(REFERENCE_LAP)
        if lap and all(x is not None for x in lap["X"]):
            xy = np.c_[lap["X"], lap["Y"]].astype(float) / 10.0
            s = np.r_[0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
            grid_s = np.arange(0, s[-1], 1.0)
            ref = np.c_[np.interp(grid_s, s, xy[:, 0]), np.interp(grid_s, s, xy[:, 1])]
            return ref, grid_s, s[-1]
    raise RuntimeError(f"{year}: no clean lap {REFERENCE_LAP} to build the reference line")

#Nearest reference point
def project(ref, ref_s, xy, chunk=4000):
    out = np.empty(len(xy))
    for i in range(0, len(xy), chunk):
        p = xy[i:i + chunk]
        d2 = ((p[:, None, :] - ref[None, :, :]) ** 2).sum(-1)
        out[i:i + chunk] = ref_s[d2.argmin(1)]
    return out

#Progress on the time grid
def progress(year, driver_id, laps, ref, ref_s, lap_length, grid):
    tel = load_json(str(year), "telemetry", f"{driver_id}.json")
    ts, ps = [], []
    for lap in laps:
        n, t0, t1 = lap["lapNumber"], lap["lapStart"], lap["lapEnd"]
        v = tel.get(str(n))
        if not v or t0 is None or t1 is None:
            continue
        keep = [i for i, (x, y) in enumerate(zip(v["X"], v["Y"])) if x is not None and y is not None]
        if not keep:
            continue
        t = t0 + np.asarray(v["Time"], float)[keep]
        xy = np.c_[np.asarray(v["X"], float)[keep], np.asarray(v["Y"], float)[keep]] / 10.0
        f = project(ref, ref_s, xy)
        #near the finish line the projection can jump by one lap
        #fraction of the lap time
        expected = (t - t0) / (t1 - t0) * lap_length
        cand = f[:, None] + np.array([-lap_length, 0, lap_length])[None, :]
        f = cand[np.arange(len(f)), np.abs(cand - expected[:, None]).argmin(1)]
        ts.append(t)
        ps.append((n - 1) * lap_length + f)
    if not ts:
        return np.full_like(grid, np.nan)
    t, p = np.concatenate(ts), np.concatenate(ps)
    o = np.argsort(t)
    return np.interp(grid, t[o], p[o], left=np.nan, right=np.nan)

def pit_windows(laps):
    windows, start = [], None
    for lap in laps:
        if lap["pitIn"] is not None:
            start = lap["pitIn"]
        if lap["pitOut"] is not None and lap["lapNumber"] > 1:
            windows.append((start if start is not None else lap["pitOut"] - 30, lap["pitOut"]))
            start = None
    return windows

def neutralized(race, grid):
    status = sorted(race["trackStatus"], key=lambda e: e["Time"])
    times = np.array([e["Time"] for e in status])
    idx = np.searchsorted(times, grid, side="right") - 1
    return np.array([k >= 0 and status[k]["Status"] in NEUTRAL for k in idx])


def is_retired(status):
    status = str(status)
    return not (status == "Finished" or status.startswith("+") or "Lap" in status)

def overtakes(year):
    race = load_json(str(year), f"{year}race.json")
    drivers = load_json(str(year), f"{year}drivers.json")
    t_end = max(l["lapEnd"] or 0 for v in drivers.values() for l in v["laps"])
    grid = np.arange(0, t_end, DT)
    ref, ref_s, lap_length = reference_line(year, drivers)
    prog = {d: progress(year, d, v["laps"], ref, ref_s, lap_length, grid) for d, v in drivers.items()}

    # a retired car stays at the last point with telemetry
    retired_at = {}
    for r in race["results"]:
        p = prog.get(r["DriverId"])
        if is_retired(r["Status"]) and p is not None and not np.all(np.isnan(p)):
            last = np.flatnonzero(~np.isnan(p))[-1]
            p[last + 1:] = p[last]
            retired_at[r["DriverId"]] = grid[last]

    pits = {d: pit_windows(v["laps"]) for d, v in drivers.items()}
    neutral = neutralized(race, grid)
    hold = int(MIN_HOLD / DT)

    events = []
    ids = sorted(prog)
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            diff = prog[a] - prog[b]
            sign = np.nan_to_num(np.sign(diff), nan=0.0)
            # runs of the same sign
            starts = np.r_[0, np.flatnonzero(np.diff(sign)) + 1]
            lengths = np.diff(np.r_[starts, len(sign)])
            run_sign = sign[starts]
            run_peak = np.maximum.reduceat(np.nan_to_num(np.abs(diff), nan=0.0), starts)
            stable = (run_sign != 0) & (lengths >= hold) & (run_peak >= CAR_LENGTH)
            st_idx, st_sign = starts[stable], run_sign[stable]
            # a change of position = two consecutive stable runs with opposite sign
            changes = np.flatnonzero(st_sign[1:] != st_sign[:-1]) + 1
            for n, c in enumerate(changes):
                k = st_idx[c]
                k_next = st_idx[changes[n + 1]] if n + 1 < len(changes) else len(sign)
                seg = np.abs(diff[k:k_next])
                t = float(grid[k])
                win, lose = (a, b) if st_sign[c] > 0 else (b, a)
                in_pit = any(p0 - PIT_MARGIN <= t <= p1 + PIT_MARGIN
                             for d in (win, lose) for p0, p1 in pits[d])
                if lose in retired_at and t > retired_at[lose]:
                    kind = "retirement"
                elif in_pit:
                    kind = "pit"
                elif neutral[k]:
                    kind = "neutralized"
                else:
                    kind = "track"
                events.append({
                    "time": round(t, 1),
                    "lap": int(prog[win][k] // lap_length) + 1,
                    "place": round(float(prog[win][k] % lap_length / lap_length), 4),
                    "overtaking": win,
                    "overtaken": lose,
                    "type": kind,
                    "maxGap": round(float(np.nanmax(seg)) if np.any(~np.isnan(seg)) else 0.0, 1),
                })
    events.sort(key=lambda e: (e["time"], e["overtaking"]))
    return {"year": year, "lapLength": round(float(lap_length), 1), "overtakes": events}

def main():
    years = [int(y) for y in sys.argv[1:]] or YEARS
    for year in years:
        out = overtakes(year)
        path = os.path.join(DATA, str(year), f"{year}overtakes.json")
        with open(path, "w") as f:
            json.dump(out, f, indent=1)
        counts = {k: sum(e["type"] == k for e in out["overtakes"])
                  for k in ("track", "pit", "neutralized", "retirement")}
        print(f"{year}: {len(out['overtakes'])} overtakes {counts} -> {path}")

if __name__ == "__main__":
    main()
