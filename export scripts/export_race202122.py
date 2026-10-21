# Race export for 2020-2022: everything from FastF1.
# Run from the project root: python "export scripts/export_race202122.py"

import json
import os

import fastf1

from common import (iso, columns_as_lists, results_records, fastf1_race_start, fastf1_laps_seconds,
                    fastf1_weather, fastf1_status, fastf1_winner_fastest_lap, lap_weather)

fastf1.Cache.enable_cache("cache")

YEARS = [2020, 2021, 2022]  # 2023 was cancelled, 2024 and 2025 have missing values-different file


def export_year(year):
    folder = f"data/imola/{year}"
    os.makedirs(folder, exist_ok=True)

    session = fastf1.get_session(year, "Emilia-Romagna", "R")
    # telemetry is loaded only to get t0_date, needed for the absolute race start
    session.load(laps=True, telemetry=True, weather=True, messages=True)

    race_start = fastf1_race_start(session)  # timedelta from FastF1 t0
    race_start_utc = session.t0_date + race_start

    winner = session.results.iloc[0]
    winner_laps = fastf1_laps_seconds(session.laps.pick_drivers(winner["Abbreviation"]), race_start)

    weather_df = fastf1_weather(session, race_start)
    messages = json.loads(session.race_control_messages.to_json(orient="records", date_format="iso"))

    race = {
        "year": year,
        "round": int(session.event["RoundNumber"]),
        "name": session.event["EventName"],
        "date": session.date.strftime("%Y-%m-%d"),
        "raceStartUtc": iso(race_start_utc),
        "totalLaps": int(session.total_laps),
        "results": results_records(session),
        "winnerFastestLap": fastf1_winner_fastest_lap(session),
        "weather": columns_as_lists(weather_df),
        "lapWeather": columns_as_lists(lap_weather(winner_laps, weather_df)),
        "raceControlMessages": messages,
        "trackStatus": fastf1_status(session.track_status, race_start),
        "sessionStatus": fastf1_status(session.session_status, race_start),
    }

    with open(f"{folder}/{year}race.json", "w", encoding="utf-8") as f:
        json.dump(race, f, indent=2, ensure_ascii=False)

    print(f"{year} ok: race start {race['raceStartUtc']} UTC, {len(race['results'])} drivers, "
          f"{len(weather_df)} weather samples, {len(messages)} messages")


for year in YEARS:
    print(year, "loading...")
    try:
        export_year(year)
    except Exception as e:  # one failing year must not stop the others
        print(year, "FAILED:", type(e).__name__, e)
