import json
import os
import pandas as pd
import fastf1
from common import fastf1_race_start

os.makedirs("cache", exist_ok=True)
fastf1.Cache.enable_cache("cache")

YEARS = [2020, 2021, 2022, 2024]   
TEL_COLS = ["Speed", "Throttle", "Brake", "nGear", "RPM", "DRS", "Distance", "X", "Y"]


# NaN/NaT -> None, timedelta -> seconds
def sec(x):
    return None if pd.isna(x) else round(x.total_seconds(), 3)

def rel(x, race_start):
    """session-clock timedelta -> seconds from race start (lights out)"""
    return None if pd.isna(x) else round((x - race_start).total_seconds(), 3)

def to_int(x):
    return None if pd.isna(x) else int(x)

def val(x):
    return None if pd.isna(x) else x

def flag(x):
    # bool(nan) is True, so NaN has to be handled explicitly
    return None if pd.isna(x) else bool(x)


# laps 
def build_laps(dlaps, race_start):
    out = []
    for _, l in dlaps.iterrows():
        out.append({
            "lapNumber": to_int(l["LapNumber"]),
            "lapTime": sec(l["LapTime"]),
            "sector1": sec(l["Sector1Time"]),
            "sector2": sec(l["Sector2Time"]),
            "sector3": sec(l["Sector3Time"]),
            "lapStart": rel(l["LapStartTime"], race_start),     
            "lapEnd": rel(l["Time"], race_start),             
            "position": to_int(l["Position"]),
            "stint": to_int(l["Stint"]),
            "compound": val(l["Compound"]),
            "tyreLife": to_int(l["TyreLife"]),
            "freshTyre": flag(l["FreshTyre"]),
            "pitIn": rel(l["PitInTime"], race_start),
            "pitOut": rel(l["PitOutTime"], race_start),
            "trackStatus": val(l["TrackStatus"]),
        })
    return out


# stints 
def build_stints(dlaps):
    out = []
    for stint, g in dlaps.groupby("Stint"):
        g = g.sort_values("LapNumber")
        first = g.iloc[0]
        out.append({
            "stint": to_int(stint),
            "compound": val(first["Compound"]),
            "startLap": to_int(g["LapNumber"].min()),
            "endLap": to_int(g["LapNumber"].max()),
            "laps": int(len(g)),
            "tyreAgeStart": to_int(first["TyreLife"]),
            "freshTyre": flag(first["FreshTyre"]),
        })
    return out

#in case of a red flag - cars sit in the pit lane for many minutes
def has_red_flag(status):
    return status is not None and "5" in str(status)

# pit stops (in lap + following out lap) 
def build_pit_stops(dlaps, race_start):
    dl = dlaps.sort_values("LapNumber").reset_index(drop=True)
    stops = []
    for idx, l in dl.iterrows():
        if pd.isna(l["PitInTime"]) or idx + 1 >= len(dl):
            continue
        nxt = dl.iloc[idx + 1]
        if pd.isna(nxt["PitOutTime"]):
            continue
        pit_in = rel(l["PitInTime"], race_start)               
        pit_out = rel(nxt["PitOutTime"], race_start)           
        red = has_red_flag(val(l["TrackStatus"])) or has_red_flag(val(nxt["TrackStatus"]))
        stops.append({
            "stop": len(stops) + 1,
            "inLap": to_int(l["LapNumber"]),
            "outLap": to_int(nxt["LapNumber"]),
            "pitInTime": pit_in,
            "pitOutTime": pit_out,
            "pitLaneTime": round(pit_out - pit_in, 3),
            "redFlag": red,
            "compoundBefore": val(l["Compound"]),
            "compoundAfter": val(nxt["Compound"]),
            "tyreAgeBefore": to_int(l["TyreLife"]),
            "tyreAgeAfter": to_int(nxt["TyreLife"]),
        })
    return stops

def telemetry_dict(tel):
    """Telemetry DataFrame -> column-oriented, JSON-safe dict."""
    cols = [c for c in TEL_COLS if c in tel.columns]
    t = tel[cols].copy()
    if "Brake" in t.columns:
        t["Brake"] = t["Brake"].astype(int)
    t = t.round(1)                                          # round first...
    t.insert(0, "Time", tel["Time"].dt.total_seconds().round(3))  # ...then add Time at full precision
    t = t.astype(object).where(t.notna(), None)             # NaN -> None
    return t.to_dict(orient="list")


def build_fastest_lap(dlaps):
    if len(dlaps) == 0:
        return None
    fast = dlaps.pick_fastest()
    if fast is None:
        if dlaps["LapTime"].notna().any():
            fast = dlaps.loc[dlaps["LapTime"].idxmin()]
        else:
            return None
        
    out = {
        "lapNumber": to_int(fast["LapNumber"]),
        "lapTime":   sec(fast["LapTime"]),
        "sector1":   sec(fast["Sector1Time"]),
        "sector2":   sec(fast["Sector2Time"]),
        "sector3":   sec(fast["Sector3Time"]),
        "compound":  val(fast["Compound"]),
        "tyreLife":  to_int(fast["TyreLife"]),
        "deleted":   flag(fast["Deleted"]) if "Deleted" in fast.index else None,
        "telemetry": None,
    }
    try:
        out["telemetry"] = telemetry_dict(fast.get_telemetry())
    except Exception as e:
        print(f"    telemetry failed for lap {out['lapNumber']}: {e!r}")

    return out

for year in YEARS:
    session = fastf1.get_session(year, "Emilia-Romagna", "R")
    session.load(laps=True, telemetry=True, weather=False, messages=False)
    race_start = fastf1_race_start(session)

    drivers = {}
    for _, r in session.results.iterrows():
        driver_id = r["DriverId"]
        dlaps = session.laps.pick_drivers(r["Abbreviation"])
        drivers[driver_id] = {
            "laps": build_laps(dlaps, race_start),
            "stints": build_stints(dlaps),
            "pitStops": build_pit_stops(dlaps, race_start),
            "fastestLap": build_fastest_lap(dlaps)
        }

    out_dir = os.path.join("data", "imola", str(year))   # adjust to your layout
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, f"{year}drivers.json"), "w") as f:
        json.dump(drivers, f, indent=2, allow_nan=False)
    print(year, "done:", len(drivers), "drivers")