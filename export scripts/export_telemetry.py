import json
import os
import pandas as pd
import fastf1
from common import fastf1_race_start

os.makedirs("cache", exist_ok=True)
fastf1.Cache.enable_cache("cache")

YEARS = [2020, 2021, 2022, 2024, 2025]
TEL_COLS = ["Speed", "Throttle", "Brake", "nGear", "RPM", "DRS", "Distance", "X", "Y"]


def telemetry_dict(tel):
    """Telemetry DataFrame -> column-oriented, JSON-safe dict (same as export_drivers)."""
    cols = [c for c in TEL_COLS if c in tel.columns]
    t = tel[cols].copy()
    if "Brake" in t.columns:
        t["Brake"] = t["Brake"].astype(int)
    t = t.round(1)
    t.insert(0, "Time", tel["Time"].dt.total_seconds().round(3))
    t = t.astype(object).where(t.notna(), None)
    return t.to_dict(orient="list")


def build_driver_telemetry(dlaps):
    """{ "1": {Time:[...], Speed:[...], ...}, "2": {...}, ... } keyed by lap number."""
    out = {}
    for _, lap in dlaps.iterlaps():
        n = lap["LapNumber"]
        if pd.isna(n):
            continue
        try:
            out[str(int(n))] = telemetry_dict(lap.get_telemetry())
        except Exception as e:
            # e.g. laps with missing start/end time, or no car data
            print(f"    telemetry failed for lap {int(n)}: {e!r}")
            out[str(int(n))] = None
    return out


for year in YEARS:
    session = fastf1.get_session(year, "Emilia-Romagna", "R")
    session.load(laps=True, telemetry=True, weather=False, messages=False)

    telemetry = {}
    for _, r in session.results.iterrows():
        driver_id = r["DriverId"]
        dlaps = session.laps.pick_drivers(r["Abbreviation"])
        telemetry[driver_id] = build_driver_telemetry(dlaps)
        print(f"  {year} {r['Abbreviation']}: {len(telemetry[driver_id])} laps")

    out_dir = os.path.join("data", "imola", str(year))
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, f"{year}telemetry.json"), "w") as f:
        json.dump(telemetry, f, indent=2, allow_nan=False)
    print(year, "done:", len(telemetry), "drivers")