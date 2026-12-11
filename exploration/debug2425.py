# to understand what is going on with the 2024 race data, some of them are not available in fastf1
# missing 2024 weather_data , race_control_messages  
# missing 2025 laps, total_laps, weather_data, race_control_messages, track_status, session_status
import os
import fastf1
import pandas as pd

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")  # repo root, whatever the working folder
CACHE_DIR = os.path.join(ROOT, "cache")  # same cache as the export pipeline, not in git
os.makedirs(CACHE_DIR, exist_ok=True)
fastf1.Cache.enable_cache(CACHE_DIR)
fastf1.logger.set_log_level("DEBUG")

# Test a working year and the year with missing data
SESSIONS = [
    (2022, "Emilia-Romagna", "R"),
    (2025, "Emilia-Romagna", "R"),
]

ATTRIBUTES = [
    "results",
    "laps",
    "total_laps",
    "weather_data",
    "race_control_messages",
    "track_status",
    "session_status",
]

RESULT_FIELDS = [
    "DriverId",
    "Abbreviation",
    "FullName",
    "TeamName",
    "DriverNumber",
    "GridPosition",
    "Position",
    "ClassifiedPosition",
    "Status",
    "Points",
    "Time",
]

WEATHER_FIELDS = [
    "Time",
    "AirTemp",
    "Humidity",
    "Pressure",
    "Rainfall",
    "TrackTemp",
    "WindDirection",
    "WindSpeed",
]

RACE_CONTROL_FIELDS = [
    "Time",
    "Category",
    "Message",
    "Status",
    "Flag",
    "Scope",
    "Sector",
    "RacingNumber",
    "Lap",
]

TRACK_STATUS_FIELDS = [
    "Time",
    "Status",
    "Message",
]

SESSION_STATUS_FIELDS = [
    "Time",
    "Status",
]

LAP_FIELDS = [
    "Driver",
    "DriverNumber",
    "LapNumber",
    "LapTime",
    "Compound",
    "LapStartTime",
    "LapStartDate",
]


# CHECK DATAFRAME COLUMNS

def check_fields(label, data, required_fields):
    print(f"\n--- {label} ---")

    if data is None:
        print("  DATA MISSING")
        return

    if not isinstance(data, pd.DataFrame):
        print(f"  Object type: {type(data).__name__}")
        print("  Cannot check DataFrame columns.")
        return

    print(f"  Rows: {len(data)}")

    if data.empty:
        print("  WARNING: DataFrame exists but is empty")

    available = set(data.columns)

    for field in required_fields:
        if field in available:
            non_null = data[field].notna().sum()
            print(
                f"  {field:<22} "
                f"OK ({non_null}/{len(data)} non-null)"
            )
        else:
            print(f"  {field:<22} MISSING")


# --------------------------------------------------
# HELPER: TEST RAW FILE DOWNLOADS
# --------------------------------------------------

def test_raw_downloads(session):
    print("\n--- RAW DOWNLOAD TEST ---")

    try:
        path = session.session_info["Path"]
        print("  Session path:", path)
    except Exception as e:
        print(
            "  Cannot read session_info['Path']:",
            type(e).__name__,
            e,
        )
        try:
            print(
                "  Available session_info keys:",
                list(session.session_info.keys()),
            )
        except Exception:
            pass
        return

    if not isinstance(path, str) or not path.strip():
        print("  Invalid or empty session path")
        return



# --------------------------------------------------
# MAIN LOOP
# --------------------------------------------------

for year, event_name, session_type in SESSIONS:

    print("\n" + "=" * 75)
    print(f"YEAR: {year} | EVENT: {event_name} | SESSION: {session_type}")
    print("=" * 75)

    # ---- 1. Load session ----

    try:
        session = fastf1.get_session(
            year,
            event_name,
            session_type,
        )

        session.load(
            laps=True,
            telemetry=False,
            weather=True,
            messages=True,
        )

    except Exception as e:
        print(
            "\nSESSION LOAD ERROR:",
            type(e).__name__,
            e,
        )

        # If the session object was never created, continue.
        if "session" not in locals():
            continue

        # Do not assume data loaded successfully after an error.
        # Continue checking attributes that may still be available.

    # ---- 2. Check high-level attributes ----

    print("\n--- DATA AVAILABLE AFTER LOAD ---")

    for attribute in ATTRIBUTES:
        try:
            value = getattr(session, attribute)

            if value is None:
                print(f"  {attribute:<24} NONE")
            elif hasattr(value, "__len__"):
                print(f"  {attribute:<24} OK ({len(value)} entries)")
            else:
                print(f"  {attribute:<24} OK ({value})")

        except Exception as e:
            print(
                f"  {attribute:<24} "
                f"MISSING/ERROR ({type(e).__name__}: {e})"
            )

    # ---- 3. Check results ----

    try:
        results = session.results

        check_fields(
            "RESULTS",
            results,
            RESULT_FIELDS,
        )

        # Check conversion of result times to seconds.
        if "Time" in results.columns:
            times = pd.to_timedelta(
                results["Time"],
                errors="coerce",
            )

            seconds = times.dt.total_seconds()

            print("\n--- RESULT TIMES IN SECONDS ---")
            print(
                "  Convertible values:",
                seconds.notna().sum(),
                "/",
                len(seconds),
            )
            print(
                "  Missing/unconvertible:",
                seconds.isna().sum(),
            )
            print(seconds.head())

    except Exception as e:
        print("\nRESULTS ERROR:", type(e).__name__, e)

    # ---- 4. Check weather ----

    try:
        check_fields(
            "WEATHER",
            session.weather_data,
            WEATHER_FIELDS,
        )
    except Exception as e:
        print("\nWEATHER ERROR:", type(e).__name__, e)

    # ---- 5. Check race control messages ----

    try:
        check_fields(
            "RACE CONTROL MESSAGES",
            session.race_control_messages,
            RACE_CONTROL_FIELDS,
        )
    except Exception as e:
        print("\nRACE CONTROL ERROR:", type(e).__name__, e)

    # ---- 6. Check track status ----

    try:
        check_fields(
            "TRACK STATUS",
            session.track_status,
            TRACK_STATUS_FIELDS,
        )
    except Exception as e:
        print("\nTRACK STATUS ERROR:", type(e).__name__, e)

    # ---- 7. Check session status ----

    try:
        check_fields(
            "SESSION STATUS",
            session.session_status,
            SESSION_STATUS_FIELDS,
        )
    except Exception as e:
        print("\nSESSION STATUS ERROR:", type(e).__name__, e)

    # ---- 8. Check laps ----

    try:
        laps = session.laps

        check_fields(
            "LAPS",
            laps,
            LAP_FIELDS,
        )

        if not laps.empty and "LapNumber" in laps.columns:
            print(
                "\n  Maximum recorded lap number:",
                laps["LapNumber"].max(),
            )

    except Exception as e:
        print("\nLAPS ERROR:", type(e).__name__, e)


    # ---- 9. Check fastest lap ----

    print("\n--- FASTEST LAP ---")

    try:
        laps = session.laps
        results = session.results

        fastest = laps.pick_fastest()

        if fastest.empty:
            print("  No fastest lap available")
        else:
            abbreviation = fastest["Driver"]

            driver_rows = results[
                results["Abbreviation"] == abbreviation
            ]

            driver_id = (
                driver_rows.iloc[0]["DriverId"]
                if not driver_rows.empty
                else None
            )

            full_name = (
                driver_rows.iloc[0]["FullName"]
                if not driver_rows.empty
                else None
            )

            print("  DriverId:", driver_id)
            print("  Abbreviation:", abbreviation)
            print("  name:", full_name or abbreviation)
            print("  lapNumber:", fastest["LapNumber"])
            print("  lapTime:", fastest["LapTime"])
            print("  compound:", fastest["Compound"])

            if not driver_rows.empty:
                winner = results[results["Position"] == 1]

                is_winner = (
                    not winner.empty
                    and winner.iloc[0]["Abbreviation"] == abbreviation
                )

                print("  Is race winner:", is_winner)

    except Exception as e:
        print("  FASTEST LAP ERROR:", type(e).__name__, e)

    print("\n" + "-" * 75)
    print(f"FINISHED: {year} | {event_name}")
    print("-" * 75)

    # ---- 10. Test raw downloads ----

    test_raw_downloads(session)

    print("\n" + "-" * 75)
    print(f"FINISHED: {year} | {event_name}")
    print("-" * 75)
