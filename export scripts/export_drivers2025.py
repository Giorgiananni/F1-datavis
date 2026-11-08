import json
import os
import re
import time
from datetime import timedelta

import pandas as pd
import requests

from common import (columns_as_lists, get, iso, openf1_race_start,
                    openf1_session_key, to_naive_utc)

YEAR = 2025
MIN_INTERVAL = 2.2     

# OpenF1 name_acronym  key fastf1
DRIVER_IDS = {
    "VER": "max_verstappen", "NOR": "norris",     "PIA": "piastri",    "LEC": "leclerc",
    "HAM": "hamilton",       "RUS": "russell",    "ANT": "antonelli",  "ALO": "alonso",
    "STR": "stroll",         "GAS": "gasly",      "COL": "colapinto",  "ALB": "albon",
    "SAI": "sainz",          "TSU": "tsunoda",    "LAW": "lawson",     "HAD": "hadjar",
    "OCO": "ocon",           "BEA": "bearman",    "HUL": "hulkenberg", "BOR": "bortoleto",
}


# OpenF1 
def fetch(endpoint, **params):
    """common.get() as a DataFrame. 404 (= no rows) gives an empty frame.
    Requests that took real network time are followed by a pause to stay under the rate limit;
    answers served from the requests_cache file come back instantly and skip the pause."""
    t = time.monotonic()
    try:
        rows = get(endpoint, **params)
    except requests.HTTPError as e:
        if e.response is None or e.response.status_code != 404:
            raise
        rows = []
    from_network = time.monotonic() - t > 0.15
    print(f"{endpoint} {params} -> {len(rows)} rows ({'network' if from_network else 'cache'})")
    if from_network:
        time.sleep(MIN_INTERVAL)
    return pd.DataFrame(rows)


#  converters (same as in export_drivers.py)
def to_int(x):
    return None if pd.isna(x) else int(x)

def num(x):
    return None if pd.isna(x) else round(float(x), 3)

def val(x):
    return None if pd.isna(x) else x

def has_red_flag(status):
    return status is not None and "5" in str(status)


#- load the session 
key = openf1_session_key(YEAR)
T0 = openf1_race_start(key)        

drivers_df = fetch("drivers", session_key=key)
laps_all = fetch("laps", session_key=key)
stints_all = fetch("stints", session_key=key)
pit_all = fetch("pit", session_key=key)
pos_all = fetch("position", session_key=key)
rc = fetch("race_control", session_key=key)

for df, col in ((laps_all, "date_start"), (pit_all, "date"), (pos_all, "date"), (rc, "date")):
    if col in df.columns:
        df[col] = to_naive_utc(df[col])

if "lane_duration" not in pit_all.columns and "pit_duration" in pit_all.columns:   # older OpenF1 naming
    pit_all["lane_duration"] = pit_all["pit_duration"]

pos_all = pos_all.sort_values("date")


def rel(dt):
    """Timestamp -> seconds from race start (same convention as common.py)."""
    return None if pd.isna(dt) else round((dt - T0).total_seconds(), 3)


#  track status timeline (race_control -> FastF1 codes)
# 1 clear, 2 yellow, 4 safety car, 5 red, 6 VSC, 7 VSC ending
def build_status_events(rc):
    events = []
    for _, m in rc.sort_values("date").iterrows():
        cat, fl, scope = m.get("category"), m.get("flag"), m.get("scope")
        msg = str(m.get("message", "")).upper()
        code = None
        if cat == "SafetyCar":
            if "VIRTUAL" in msg:
                code = "7" if "ENDING" in msg else "6"
            elif "DEPLOYED" in msg:
                code = "4"
        elif fl == "RED":
            code = "5"
        elif scope == "Track" and fl in ("CLEAR", "GREEN"):
            code = "1"
        elif scope == "Track" and fl in ("YELLOW", "DOUBLE YELLOW"):
            code = "2"
        if code:
            events.append((m["date"], code))
    return events

STATUS_EVENTS = build_status_events(rc)

def track_status(start, end):
    """All status codes active during [start, end], in order, as one string (like FastF1)."""
    if pd.isna(start) or pd.isna(end):
        return None
    state = "1"
    for t, code in STATUS_EVENTS:
        if t <= start:
            state = code
    codes = [state]
    for t, code in STATUS_EVENTS:
        if start < t <= end and codes[-1] != code:
            codes.append(code)
    return "".join(codes)


# deleted laps: "CAR 10 (GAS) TIME 1:25.766 DELETED - ... LAP 3 ..."
DELETED = set()
for msg in rc["message"].dropna():
    m = re.search(r"CAR (\d+) .*?DELETED.*?LAP (\d+)", msg.upper())
    if m:
        DELETED.add((int(m.group(1)), int(m.group(2))))


# laps
def build_laps(dl, st, pit, pos):
    # in-lap -> pit entry time, out-lap (= in-lap + 1) -> pit exit time
    pit_in, pit_out = {}, {}
    for _, p in pit.iterrows():
        n = to_int(p["lap_number"])
        if n is None:
            continue
        pit_in[n] = p["date"]
        if not pd.isna(p["lane_duration"]):
            pit_out[n + 1] = p["date"] + timedelta(seconds=float(p["lane_duration"]))

    last_lap = int(dl["lap_number"].max())
    out = []
    for i, l in dl.iterrows():
        n = int(l["lap_number"])
        start = l["date_start"]

        # lap end = start of the next lap, or start + duration for the last one
        if i + 1 < len(dl) and not pd.isna(dl.iloc[i + 1]["date_start"]):
            end = dl.iloc[i + 1]["date_start"]
        elif not pd.isna(start) and not pd.isna(l["lap_duration"]):
            end = start + timedelta(seconds=float(l["lap_duration"]))
        else:
            end = pd.NaT

        # stint containing this lap
        s = None
        for _, row in st.iterrows():
            ls = 1 if pd.isna(row["lap_start"]) else int(row["lap_start"])
            le = last_lap if pd.isna(row["lap_end"]) else int(row["lap_end"])
            if ls <= n <= le:
                s, s_start = row, ls
                break
        has_age = s is not None and not pd.isna(s["tyre_age_at_start"])

        # position at the END of the lap (last position update before lapEnd)
        position = None
        if not pd.isna(end) and len(pos):
            idx = pos["date"].searchsorted(end, side="right") - 1
            if idx >= 0:
                position = to_int(pos.iloc[idx]["position"])

        out.append({
            "lapNumber": n,
            "lapTime": num(l["lap_duration"]),
            "sector1": num(l["duration_sector_1"]),
            "sector2": num(l["duration_sector_2"]),
            "sector3": num(l["duration_sector_3"]),
            "lapStart": rel(start),
            "lapEnd": rel(end),
            "position": position,
            "stint": to_int(s["stint_number"]) if s is not None else None,
            "compound": val(s["compound"]) if s is not None else None,
            # FastF1 counts the current lap: a new tyre has TyreLife 1 on its first lap
            "tyreLife": int(s["tyre_age_at_start"]) + n - s_start + 1 if has_age else None,
            "freshTyre": int(s["tyre_age_at_start"]) == 0 if has_age else None,
            "pitIn": rel(pit_in.get(n, pd.NaT)),
            "pitOut": rel(pit_out.get(n, pd.NaT)),
            "trackStatus": track_status(start, end),
        })
    return out


#  stints (built from the laps, like export_drivers.py)
def build_stints(laps):
    groups = {}
    for l in laps:
        if l["stint"] is not None:
            groups.setdefault(l["stint"], []).append(l)
    out = []
    for stint, g in sorted(groups.items()):
        g = sorted(g, key=lambda x: x["lapNumber"])
        first = g[0]
        out.append({
            "stint": stint,
            "compound": first["compound"],
            "startLap": g[0]["lapNumber"],
            "endLap": g[-1]["lapNumber"],
            "laps": len(g),
            "tyreAgeStart": first["tyreLife"],
            "freshTyre": first["freshTyre"],
        })
    return out


# pit stops (in lap + following out lap)
def build_pit_stops(laps):
    laps = sorted(laps, key=lambda x: x["lapNumber"])
    stops = []
    for i, l in enumerate(laps):
        if l["pitIn"] is None or i + 1 >= len(laps):
            continue
        nxt = laps[i + 1]
        if nxt["pitOut"] is None:
            continue
        pit_in, pit_out = l["pitIn"], nxt["pitOut"]
        stops.append({
            "stop": len(stops) + 1,
            "inLap": l["lapNumber"],
            "outLap": nxt["lapNumber"],
            "pitInTime": pit_in,
            "pitOutTime": pit_out,
            "pitLaneTime": round(pit_out - pit_in, 3),
            "redFlag": has_red_flag(l["trackStatus"]) or has_red_flag(nxt["trackStatus"]),
            "compoundBefore": l["compound"],
            "compoundAfter": nxt["compound"],
            "tyreAgeBefore": l["tyreLife"],
            "tyreAgeAfter": nxt["tyreLife"],
        })
    return stops


# fastest lap + telemetry
def build_telemetry(number, t0, t1):
    win = {"date>": iso(t0), "date<": iso(t1)}
    car = fetch("car_data", session_key=key, driver_number=number, **win)
    loc = fetch("location", session_key=key, driver_number=number, **win)
    if car.empty:
        return None
    car["date"] = to_naive_utc(car["date"])
    car = car.sort_values("date")
    if not loc.empty:
        loc["date"] = to_naive_utc(loc["date"])
        tel = pd.merge_asof(car, loc.sort_values("date")[["date", "x", "y"]],
                            on="date", direction="nearest",
                            tolerance=pd.Timedelta(milliseconds=300))
    else:
        tel = car.assign(x=None, y=None)

    dt = tel["date"].diff().dt.total_seconds().fillna(0)
    t = pd.DataFrame({
        "Speed": tel["speed"].astype(float),
        "Throttle": tel["throttle"].astype(float),
        "Brake": (tel["brake"] > 0).astype(int),          # FastF1 exports Brake as 0/1
        "nGear": tel["n_gear"],
        "RPM": tel["rpm"].astype(float),
        "DRS": tel["drs"],
        "Distance": (tel["speed"] / 3.6 * dt).cumsum(),   # integrated from speed
        "X": tel["x"].astype(float),
        "Y": tel["y"].astype(float),
    })
    t = t.round(1)                                                                # round first...
    t.insert(0, "Time", (tel["date"] - tel["date"].iloc[0]).dt.total_seconds().round(3))   # ...Time starts at 0
    return columns_as_lists(t)


def build_fastest_lap(number, dl, laps):
    cand = dl.dropna(subset=["lap_duration", "date_start"])
    cand = cand[[(number, int(n)) not in DELETED for n in cand["lap_number"]]]   # like pick_fastest
    if cand.empty:
        return None
    fast = cand.loc[cand["lap_duration"].idxmin()]
    n = int(fast["lap_number"])
    mine = next(l for l in laps if l["lapNumber"] == n)   

    out = {
        "lapNumber": n,
        "lapTime": num(fast["lap_duration"]),
        "sector1": num(fast["duration_sector_1"]),
        "sector2": num(fast["duration_sector_2"]),
        "sector3": num(fast["duration_sector_3"]),
        "compound": mine["compound"],
        "tyreLife": mine["tyreLife"],
        "deleted": (number, n) in DELETED,
        "telemetry": None,
    }
    try:
        t0 = fast["date_start"]
        t1 = t0 + timedelta(seconds=float(fast["lap_duration"]))
        out["telemetry"] = build_telemetry(number, t0, t1)
    except Exception as e:
        print(f"    telemetry failed for lap {n}: {e!r}")
    return out



results = []
for _, d in drivers_df.iterrows():
    number = int(d["driver_number"])
    acr = d["name_acronym"]
    driver_id = DRIVER_IDS.get(acr)
    if driver_id is None:
        driver_id = str(d["last_name"]).lower()
        print(f"  WARNING: no DRIVER_IDS entry for {acr}, using '{driver_id}'")

    dl = laps_all[laps_all["driver_number"] == number].sort_values("lap_number").reset_index(drop=True)
    if dl.empty:
        print(f"  {acr}: no laps, skipped")
        continue
    st = stints_all[stints_all["driver_number"] == number].sort_values("stint_number")
    pit = pit_all[pit_all["driver_number"] == number]
    pos = pos_all[pos_all["driver_number"] == number]

    laps = build_laps(dl, st, pit, pos)
    data = {
        "laps": laps,
        "stints": build_stints(laps),
        "pitStops": build_pit_stops(laps),
        "fastestLap": build_fastest_lap(number, dl, laps),
    }
    final_pos = laps[-1]["position"] if laps[-1]["position"] is not None else 99
    results.append((-len(laps), final_pos, number, driver_id, data))
    print(f"  {acr}: {len(laps)} laps, {len(data['stints'])} stints, {len(data['pitStops'])} stops")

# classification-like order: more laps first, then position at the end of the last lap
results.sort(key=lambda r: r[:3])
drivers = {driver_id: data for *_, driver_id, data in results}

# sanity check: DRIVER_IDS vs the keys of the FastF1 export
old_path = os.path.join("data", "imola", "2024", "2024drivers.json")
if os.path.exists(old_path):
    with open(old_path) as f:
        old_keys = set(json.load(f))
    print("\nIDs not present in 2024drivers.json (expected only for new drivers):",
          sorted(set(drivers) - old_keys))

out_dir = os.path.join("data", "imola", str(YEAR))
os.makedirs(out_dir, exist_ok=True)
with open(os.path.join(out_dir, f"{YEAR}drivers.json"), "w") as f:
    json.dump(drivers, f, indent=2, allow_nan=False)
print(YEAR, "done:", len(drivers), "drivers")