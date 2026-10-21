# Race export for 2025: results from FastF1, everything else from OpenF1
# (FastF1 has no laps, weather, messages or status for this race).
# trackStatus and sessionStatus are rebuilt from the race control messages.
# Run from the project root: python "export scripts/export_race25.py"

import json
import os
import traceback

import fastf1

from common import (iso, columns_as_lists, results_records, openf1_session_key, openf1_race_start,
                    openf1_weather, openf1_race_control, openf1_laps_seconds, openf1_fastest_lap,
                    lap_weather, rebuild_track_status, rebuild_session_status)

fastf1.Cache.enable_cache("cache")

YEARS = [2025]


def export_year(year):
    folder = f"data/imola/{year}"
    os.makedirs(folder, exist_ok=True)

    session = fastf1.get_session(year, "Emilia-Romagna", "R")
    try:  # loads results even if the rest of the FastF1 data is missing
        session.load(laps=True, telemetry=False, weather=False, messages=False)
    except Exception as e:
        print(f"  FastF1 load failed: {e}")
    session_key = openf1_session_key(year)

    race_start_utc = openf1_race_start(session_key)  # start of lap 1

    winner = session.results.iloc[0]
    winner_laps = openf1_laps_seconds(session_key, winner["DriverNumber"], race_start_utc)
    fastest = openf1_fastest_lap(session_key, winner["DriverNumber"], winner_laps)

    weather_df = openf1_weather(session_key, race_start_utc)
    messages = json.loads(openf1_race_control(session_key).to_json(orient="records", date_format="iso"))

    race = {
        "year": year,
        "round": int(session.event["RoundNumber"]),
        "name": session.event["EventName"],
        "date": session.date.strftime("%Y-%m-%d"),
        "raceStartUtc": iso(race_start_utc),
        "totalLaps": int(winner_laps["LapNumber"].max()),  # there's no session.total_laps
        "results": results_records(session),
        "winnerFastestLap": None if fastest is None else {
            "driverId": winner["DriverId"],
            "name": winner["FullName"],
            **fastest,
        },
        "weather": columns_as_lists(weather_df),
        "lapWeather": columns_as_lists(lap_weather(winner_laps, weather_df)),
        "raceControlMessages": messages,
        "trackStatus": rebuild_track_status(messages, race_start_utc),      # not in FastF1/OpenF1
        "sessionStatus": rebuild_session_status(messages, race_start_utc),  # not in FastF1/OpenF1
    }

    with open(f"{folder}/{year}race.json", "w", encoding="utf-8") as f:
        json.dump(race, f, indent=2, ensure_ascii=False)

    print(f"{year} ok: race start {race['raceStartUtc']} UTC, {len(race['results'])} drivers, "
          f"{len(weather_df)} weather samples, {len(messages)} messages")


for year in YEARS:
    print(year, "loading...")
    try:
        export_year(year)
    except Exception as e:
        print(year, "FAILED:", type(e).__name__, e)
        traceback.print_exc()
