import os
import traceback
import pandas as pd
import fastf1

CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "cache")
os.makedirs(CACHE_DIR, exist_ok=True)
fastf1.Cache.enable_cache(CACHE_DIR)

YEARS = [2020, 2021, 2022, 2024, 2025]   # same list as export_drivers.py

LAP_COLS = ["LapNumber", "LapTime", "Sector1Time", "Sector2Time", "Sector3Time",
            "LapStartTime", "Time", "Position", "Stint", "Compound", "TyreLife",
            "FreshTyre", "PitInTime", "PitOutTime", "IsPersonalBest", "Deleted",
            "TrackStatus"]
TEL_COLS = ["Speed", "Throttle", "Brake", "nGear", "RPM", "DRS", "Distance", "X", "Y"]

problems = []   # collected for the final summary

for year in YEARS:
    print(f"\n{'=' * 12} {year} {'=' * 12}")

    # ---- load ----
    try:
        # use the same session loading as in export_raceperyear.py
        session = fastf1.get_session(year, "Emilia-Romagna", "R")
        session.load(laps=True, telemetry=True, weather=False, messages=False)
        laps = session.laps
        results = session.results
    except Exception as e:
        print(f"LOAD FAILED: {e!r}")
        traceback.print_exc()          # shows exactly where it fails
        problems.append((year, "load failed"))
        continue

    print(f"laps rows: {len(laps)} | results rows: {len(results)}")
    if len(laps) == 0:
        problems.append((year, "no laps"))
        continue

    # ---- results keys needed for the export ----
    for c in ["DriverId", "Abbreviation"]:
        if c not in results.columns or results[c].isna().any():
            print(f"results: problem with column {c}")
            problems.append((year, f"results.{c}"))

    # ---- lap columns: % non-null ----
    print("\nlap columns (% non-null):")
    for c in LAP_COLS:
        if c not in laps.columns:
            print(f"  {c:<16} MISSING COLUMN")
            problems.append((year, f"laps.{c} missing"))
        else:
            pct = laps[c].notna().mean() * 100
            print(f"  {c:<16} {pct:5.1f}%")

    # ---- per driver ----
    print("\nper driver:")
    print(f"  {'id':<18}{'abbr':<6}{'laps':>5}{'pitIn':>6}  fastest lap / telemetry")
    for _, r in results.iterrows():
        did, abbr = r["DriverId"], r["Abbreviation"]
        dl = laps.pick_drivers(abbr)
        n_pit = int(dl["PitInTime"].notna().sum()) if "PitInTime" in dl.columns else -1

        fast = dl.pick_fastest() if len(dl) else None
        if fast is None and len(dl) and dl["LapTime"].notna().any():
            fast = dl.loc[dl["LapTime"].idxmin()]   # fallback: quickest raw lap, even if deleted
            print(
                f"  FALLBACK: {did} ({abbr}) - "
                f"using minimum LapTime: {fast['LapTime']} "
                f"(lap {int(fast['LapNumber'])})"
            )
        if fast is None:
            msg = "NO FASTEST LAP"
            problems.append((year, f"{did}: no fastest lap"))
        else:
            try:
                tel = fast.get_telemetry()
                missing = [c for c in TEL_COLS if c not in tel.columns]
                nan_cols = [c for c in TEL_COLS
                            if c in tel.columns and tel[c].isna().any()]
                msg = f"lap {int(fast['LapNumber'])}, {len(tel)} samples"
                if missing:
                    msg += f" | MISSING: {missing}"
                    problems.append((year, f"{did}: telemetry missing {missing}"))
                if nan_cols:
                    msg += f" | NaN in: {nan_cols}"
                    problems.append((year, f"{did}: telemetry NaN in {nan_cols}"))
            except Exception as e:
                msg = f"TELEMETRY FAILED: {e!r}"
                traceback.print_exc()
                problems.append((year, f"{did}: telemetry failed"))

        print(f"  {did:<18}{abbr:<6}{len(dl):>5}{n_pit:>6}  {msg}")

# ---- final summary ----
print(f"\n{'=' * 12} SUMMARY {'=' * 12}")
if not problems:
    print("no problems found")
else:
    for year, p in problems:
        print(f"{year}: {p}")