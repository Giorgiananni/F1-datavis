import json
import os
import fastf1
import pandas as pd

os.makedirs("cache", exist_ok=True)  # cache/ is not in git, create it on first run
fastf1.Cache.enable_cache("cache")

YEARS = [2020, 2021, 2022]  # 2023 was cancelled, 2024 and 2025 have missing values-different file
RESULT_COLUMNS = ["DriverId", "Abbreviation", "FullName", "TeamName", "DriverNumber",
                  "GridPosition", "Position", "ClassifiedPosition", "Status", "Points"]


def td_to_seconds(df, columns):
    """FastF1 times are timedeltas, which JSON cannot hold: convert them to seconds."""
    df = df.copy()
    for c in columns:
        df[c] = df[c].dt.total_seconds()
    return df


def columns_as_lists(df):
    """DataFrame -> {column: [values]} with NaN replaced by None (valid JSON null)."""
    return df.astype(object).where(df.notna(), None).to_dict(orient="list")


#  year
def export_year(year):
    folder = f"data/imola/{year}"
    os.makedirs(folder, exist_ok=True)  

    session = fastf1.get_session(year, "Emilia-Romagna", "R")
    session.load(laps=True, telemetry=False, weather=True, messages=True)

    # results: one row per driver
    results = session.results[RESULT_COLUMNS].copy()
    gap = session.results["Time"].dt.total_seconds()
    winner_total = gap.iloc[0]
    results["TotalTimeSeconds"] = (gap + winner_total).round(3)                         # others: winner total + gap
    results.loc[results.index[0], "TotalTimeSeconds"] = round(winner_total, 3)          # winner: already the total
    results = json.loads(results.to_json(orient="records"))              

    # weather
    weather = td_to_seconds(session.weather_data, ["Time"])
    weather["Rainfall"] = weather["Rainfall"].astype(int)
    weather = columns_as_lists(weather)

    # winner laps
    winner = session.results.iloc[0]  
    winner_laps = session.laps.pick_drivers(winner["Abbreviation"])

    # weather per lap, taken from the winner's laps
    lap_weather = winner_laps.get_weather_data().reset_index(drop=True)
    lap_weather = lap_weather[["AirTemp", "TrackTemp", "Humidity", "Rainfall", "WindSpeed"]].copy()
    lap_weather["Rainfall"] = lap_weather["Rainfall"].astype(int)
    lap_weather.insert(0, "LapNumber", winner_laps["LapNumber"].astype(int).tolist())
    lap_weather = columns_as_lists(lap_weather)

    # fastest lap of the winner 
    fastest = winner_laps.pick_fastest()
    winner_fastest_lap = None if fastest is None else {
        "driverId": winner["DriverId"],
        "name": winner["FullName"],
        "lapNumber": int(fastest["LapNumber"]),
        "lapTime": round(fastest["LapTime"].total_seconds(), 3),
        "compound": None if pd.isna(fastest["Compound"]) else fastest["Compound"],
    }

    # race control messages, track status, session status 
    messages = json.loads(session.race_control_messages.to_json(orient="records", date_format="iso"))
    track_status = json.loads(td_to_seconds(session.track_status, ["Time"]).to_json(orient="records"))
    session_status = json.loads(td_to_seconds(session.session_status, ["Time"]).to_json(orient="records"))

    race = {
        "year": year,
        "round": int(session.event["RoundNumber"]),
        "name": session.event["EventName"],
        "date": session.date.strftime("%Y-%m-%d"),
        "totalLaps": int(session.total_laps),
        "results": results,
        "winnerFastestLap": winner_fastest_lap,
        "weather": weather,
        "lapWeather": lap_weather,
        "raceControlMessages": messages,
        "trackStatus": track_status,
        "sessionStatus": session_status,
    }

    with open(f"{folder}/{year}race.json", "w", encoding="utf-8") as f:
        json.dump(race, f, indent=2, ensure_ascii=False)

    print(f"{year} ok: {len(results)} drivers, {len(weather['Time'])} weather samples, "
          f"{len(lap_weather['LapNumber'])} laps with weather, {len(messages)} messages, "
          f"winner fastest lap: {winner_fastest_lap and winner_fastest_lap['lapTime']} s")


# over the years
for year in YEARS:
    print(year, "loading...")
    try:
        export_year(year)
    except Exception as e:  # one failing year must not stop the others
        print(year, "FAILED:", type(e).__name__, e)