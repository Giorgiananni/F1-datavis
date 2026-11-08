# Telemetry of every lap of every driver, one file per driver:
#   data/imola/YEAR/telemetry/<driverId>.json = {"1": {Time: [...], Speed: [...], ...}, "2": {...}, ...}
#
# - 2020-2024 from FastF1 (car data + position data), 2025 from OpenF1 (/car_data + /location)
# - samples = car sensor samples (~4 per second, ~300 per lap) for every year;
#   X/Y = nearest position sample (within 300 ms)
# - laps are cut with lapStart / lapEnd from YEARdrivers.json, so they match the other files
# - Time = seconds from the lap start (race time = lapStart + Time)
# - Distance = metres from the lap start, integrated from the speed
# - compact JSON (no indentation) to keep the files small
#
# Needs YEARrace.json and YEARdrivers.json. Run from the project root:
#   python "export scripts/export_telemetry.py"            all years
#   python "export scripts/export_telemetry.py" 2024 2025  some years

import json
import os
import sys
import time

import fastf1
import numpy as np
import pandas as pd

from common import fastf1_race_start, get, openf1_session_key, to_naive_utc

fastf1.Cache.enable_cache("cache")

YEARS = [2020, 2021, 2022, 2024, 2025]
CHANNELS = ["Speed", "Throttle", "Brake", "nGear", "RPM", "DRS", "X", "Y"]
POS_TOLERANCE = pd.Timedelta(milliseconds=300)


# ---------- one DataFrame per driver: t (seconds from race start) + channels ----------

def fastf1_driver_samples(session, number, race_start):
    car = session.car_data[number]
    pos = session.pos_data[number]
    df = pd.merge_asof(car.sort_values("SessionTime"),
                       pos.sort_values("SessionTime")[["SessionTime", "X", "Y"]],
                       on="SessionTime", direction="nearest", tolerance=POS_TOLERANCE)
    df["t"] = (df["SessionTime"] - race_start).dt.total_seconds()
    df["Brake"] = df["Brake"].astype(int)  # FastF1 gives True/False
    return df[["t"] + CHANNELS]


def openf1_fetch(endpoint, **params):
    """OpenF1 rows as a DataFrame; pauses after real network calls to stay under the rate limit."""
    t = time.monotonic()
    df = pd.DataFrame(get(endpoint, **params))
    if time.monotonic() - t > 0.15:  # answers from the cache come back instantly
        time.sleep(2.5)
    return df


def openf1_driver_samples(session_key, number, race_start_utc, t_end):
    window = {"date>": race_start_utc.isoformat(),
              "date<": (race_start_utc + pd.Timedelta(seconds=t_end + 5)).isoformat()}
    car = openf1_fetch("car_data", session_key=session_key, driver_number=int(number), **window)
    loc = openf1_fetch("location", session_key=session_key, driver_number=int(number), **window)
    if car.empty:
        return pd.DataFrame(columns=["t"] + CHANNELS)
    car["date"] = to_naive_utc(car["date"])
    car = car.sort_values("date")
    if not loc.empty:
        loc["date"] = to_naive_utc(loc["date"])
        car = pd.merge_asof(car, loc.sort_values("date")[["date", "x", "y"]],
                            on="date", direction="nearest", tolerance=POS_TOLERANCE)
    else:
        car = car.assign(x=np.nan, y=np.nan)
    return pd.DataFrame({
        "t": (car["date"] - race_start_utc).dt.total_seconds(),
        "Speed": car["speed"], "Throttle": car["throttle"],
        "Brake": (car["brake"] > 0).astype(int),  # OpenF1 gives 0 / 100, same 0/1 as FastF1
        "nGear": car["n_gear"], "RPM": car["rpm"], "DRS": car["drs"],
        "X": car["x"], "Y": car["y"],
    })


# ---------- cut into laps ----------

def lap_dict(samples, lap):
    s = samples[(samples["t"] >= lap["lapStart"]) & (samples["t"] < lap["lapEnd"])]
    if s.empty:
        return None
    s = s.sort_values("t")
    time_in_lap = s["t"] - lap["lapStart"]
    speed = s["Speed"].astype(float)
    dt = time_in_lap.diff().fillna(time_in_lap.iloc[0])
    distance = (speed / 3.6 * dt).cumsum()  # m/s * s
    out = pd.DataFrame({
        "Time": time_in_lap.round(3),
        "Speed": speed.round(1),
        "Throttle": s["Throttle"].astype(float).round(1),
        "Brake": s["Brake"].astype(int),
        "nGear": s["nGear"].astype(int),
        "RPM": s["RPM"].astype(float).round(1),
        "DRS": s["DRS"].astype(int),
        "Distance": distance.round(1),
        "X": s["X"].astype(float).round(1),
        "Y": s["Y"].astype(float).round(1),
    })
    return out.astype(object).where(out.notna(), None).to_dict(orient="list")


def export_year(year):
    base = f"data/imola/{year}"
    race = json.load(open(f"{base}/{year}race.json", encoding="utf-8"))
    drivers = json.load(open(f"{base}/{year}drivers.json", encoding="utf-8"))
    numbers = {r["DriverId"]: str(r["DriverNumber"]) for r in race["results"]}
    race_start_utc = pd.Timestamp(race["raceStartUtc"])

    if year == 2025:  # FastF1 has no telemetry for this race
        session_key = openf1_session_key(year)
        def samples_for(number, t_end):
            return openf1_driver_samples(session_key, number, race_start_utc, t_end)
    else:
        session = fastf1.get_session(year, "Emilia-Romagna", "R")
        session.load(laps=True, telemetry=True, weather=False, messages=False)
        race_start = fastf1_race_start(session)
        def samples_for(number, t_end):
            return fastf1_driver_samples(session, number, race_start)

    out_dir = f"{base}/telemetry"
    os.makedirs(out_dir, exist_ok=True)
    problems = []
    for driver_id, data in drivers.items():
        laps = [l for l in data["laps"] if l["lapStart"] is not None and l["lapEnd"] is not None]
        skipped = [l["lapNumber"] for l in data["laps"] if l not in laps]
        t_end = max((l["lapEnd"] for l in laps), default=0)
        samples = samples_for(numbers[driver_id], t_end)

        telemetry = {str(l["lapNumber"]): lap_dict(samples, l) for l in laps}
        empty = [n for n, v in telemetry.items() if v is None]
        if skipped or empty:
            problems.append(f"{driver_id}: no lap start/end {skipped}, no samples {empty}")

        with open(f"{out_dir}/{driver_id}.json", "w", encoding="utf-8") as f:
            json.dump(telemetry, f, separators=(",", ":"), allow_nan=False)
        points = sum(len(v["Time"]) for v in telemetry.values() if v)
        print(f"  {year} {driver_id}: {len(telemetry)} laps, {points} samples")

    print(f"{year} done: {len(drivers)} drivers")
    for p in problems:
        print(f"  WARNING {year} {p}")
    return problems


if __name__ == "__main__":
    years = [int(a) for a in sys.argv[1:]] or YEARS
    all_problems = {y: export_year(y) for y in years}
    if any(all_problems.values()):
        print("\nSome laps have no telemetry, see the WARNING lines above.")
