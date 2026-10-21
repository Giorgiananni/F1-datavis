#additional methods: to_naive_utc(series), openf1_weather(session_key, t0date), 
# openf1_race_control(session_key), lap_weather(winner_laps, weather_df):

import json
import os
import traceback
import numpy as np

import fastf1
import pandas as pd
import requests

os.makedirs("cache", exist_ok=True)  # cache/ is not in git, create it on first run
fastf1.Cache.enable_cache("cache")

YEARS = [2024]
RESULT_COLUMNS = ["DriverId", "Abbreviation", "FullName", "TeamName", "DriverNumber",
                  "GridPosition", "Position", "ClassifiedPosition", "Status", "Points"]


def td_to_seconds(df, columns):
    df = df.copy()
    for c in columns:
        df[c] = df[c].dt.total_seconds()
    return df


def columns_as_lists(df):
    return df.astype(object).where(df.notna(), None).to_dict(orient="list")


#  OpenF1 
BASE = "https://api.openf1.org/v1"


def get(endpoint, **params):
    r = requests.get(f"{BASE}/{endpoint}", params=params, timeout=60)
    r.raise_for_status()
    return r.json()

def openf1_session_key(year):
    sessions = get(
        "sessions",
        year=year,
        circuit_short_name="Imola",
        session_name="Race"
    )

    if not sessions:
        raise ValueError(f"No Imola race found for {year}")

    return sessions[0]["session_key"]

# OpenF1 ISO timestamps convertedto UTC and removes timezone information
# to make them compatible to fastF1 t0date and weather_data
def to_naive_utc(series):
    return pd.to_datetime(
        series,
        format="ISO8601",
        utc=True
    ).dt.tz_localize(None)

#OpenF1 weather samples, renames the columns to match your existing FastF1 JSON structure
# time in seconds relative to fastF1 t0date
def openf1_weather(session_key, t0date):
    """OpenF1 /weather -> same layout as FastF1 session.weather_data (Time = seconds from t0date)."""
    raw = pd.DataFrame(get("weather", session_key=session_key))
    if raw.empty:
        raise RuntimeError("OpenF1 returned no weather data")

    df = pd.DataFrame({
        "Time": (to_naive_utc(raw["date"]) - t0date).dt.total_seconds().round(3),
        "AirTemp": raw["air_temperature"],
        "Humidity": raw["humidity"],
        "Pressure": raw["pressure"],
        "Rainfall": raw["rainfall"].astype(int),
        "TrackTemp": raw["track_temperature"],
        "WindDirection": raw["wind_direction"],
        "WindSpeed": raw["wind_speed"],
    }).sort_values("Time").reset_index(drop=True)
    return df

# maps OpenF1's field names to fastF1's field names
# Missing optional columns are filled with null values.
def openf1_race_control(session_key):
    """OpenF1 /race_control -> same columns as FastF1 session.race_control_messages."""
    raw = pd.DataFrame(get("race_control", session_key=session_key))
    if raw.empty:
        raise RuntimeError("OpenF1 returned no race control messages")

    expected = ["date", "category", "message", "flag", "scope", "sector", "driver_number", "lap_number"]
    for c in expected:
        if c not in raw.columns:
            print(f"  warning: OpenF1 race_control has no '{c}' column, filling with null")
            raw[c] = None

    df = pd.DataFrame({
        "Time": to_naive_utc(raw["date"]),
        "Category": raw["category"],
        "Message": raw["message"],
        "Status": None,    # not available in OpenF1
        "Flag": raw["flag"],
        "Scope": raw["scope"],
        "Sector": raw["sector"].astype("float64"),
        "RacingNumber": raw["driver_number"].apply(lambda x: None if pd.isna(x) else str(int(x))),
        "Lap": raw["lap_number"].astype("int64"),
    }).sort_values("Time").reset_index(drop=True)
    return df

# take the lap mid point time (if the start time is missing, estimate by subtracting the median 
# lap time from the end time) then for each lap, estimates the weather measurement at the
# lap's midpoint for the 4 variables, rainfall is the maximum of the samples between the lap start and end 

def lap_weather(winner_laps, weather_df):
    """Per-lap weather for the winner's laps: interpolated at lap midpoint"""
    laps = winner_laps.sort_values("LapNumber").set_index("LapNumber")
    end = laps["Time"].dt.total_seconds()
    start = laps["LapStartTime"].dt.total_seconds()
    start = start.fillna(end.shift(1))               # lap 1 / missing starts
    start = start.fillna(end - end.diff().median()) 
    mid = (start + end) / 2

    w = weather_df.sort_values("Time").reset_index(drop=True)
    t = w["Time"].to_numpy()
    rain = w["Rainfall"].to_numpy()

    out = pd.DataFrame({"LapNumber": end.index.astype(int)})
    for col in ["AirTemp", "TrackTemp", "Humidity", "WindSpeed"]:
        out[col] = np.round(np.interp(mid.to_numpy(), t, w[col].to_numpy()), 2)

    rainfall = []
    for s, e in zip(start.to_numpy(), end.to_numpy()):
        i0 = max(np.searchsorted(t, s, side="right") - 1, 0)  # sample in effect at lap start
        i1 = np.searchsorted(t, e, side="right")              # samples up to lap end
        rainfall.append(int(rain[i0:max(i1, i0 + 1)].max()))
    out["Rainfall"] = rainfall

    return out[["LapNumber", "AirTemp", "TrackTemp", "Humidity", "Rainfall", "WindSpeed"]]

# year
def export_year(year):
    folder = f"data/imola/{year}"
    os.makedirs(folder, exist_ok=True)

    # weather and messages are no longer loaded from FastF1
    session = fastf1.get_session(year, "Emilia-Romagna", "R")
    session.load(laps=True, telemetry=True, weather=False, messages=False)
    session_key = openf1_session_key(year)
    t0date = session.t0_date                             

    # results
    results = session.results[RESULT_COLUMNS].copy()
    gap = session.results["Time"].dt.total_seconds()
    winner_total = gap.iloc[0]
    results["TotalTimeSeconds"] = (gap + winner_total).round(3)
    results.loc[results.index[0], "TotalTimeSeconds"] = round(winner_total, 3)
    results = json.loads(results.to_json(orient="records"))

    rc_df = openf1_race_control(session_key)
    messages = json.loads(rc_df.to_json(orient="records", date_format="iso"))

    # winner fastest lap 
    winner = session.results.iloc[0]
    winner_laps = session.laps.pick_drivers(winner["Abbreviation"])
    fastest = winner_laps.pick_fastest()
    winner_fastest_lap = None if fastest is None else {
        "driverId": winner["DriverId"],
        "name": winner["FullName"],
        "lapNumber": int(fastest["LapNumber"]),
        "lapTime": round(fastest["LapTime"].total_seconds(), 3),
        "compound": None if pd.isna(fastest["Compound"]) else fastest["Compound"],
    }

    #weather and lap weather from OpenF1, converted to FastF1 format
    weather_df = openf1_weather(session_key, t0date)
    weather = columns_as_lists(weather_df)
    lap_weather_df = lap_weather(winner_laps, weather_df)
    lapWeather = columns_as_lists(lap_weather_df)


    try:
        track_status = json.loads(
            td_to_seconds(session.track_status, ["Time"]).to_json(orient="records")
        )
    except Exception as e:
        print(f"  Track status unavailable: {e}")
        track_status = []

    try:
        session_status = json.loads(
            td_to_seconds(session.session_status, ["Time"]).to_json(orient="records")
        )
    except Exception as e:
        print(f"  Session status unavailable: {e}")
        session_status = []
    race = {
        "year": year,
        "round": int(session.event["RoundNumber"]),
        "name": session.event["EventName"],
        "date": session.date.strftime("%Y-%m-%d"),
        "totalLaps": int(session.total_laps),
        "results": results,
        "winnerFastestLap": winner_fastest_lap,
        "weather": weather,
        "lapWeather": lapWeather,
        "raceControlMessages": messages,
        "trackStatus": track_status,
        "sessionStatus": session_status,
    }

    with open(f"{folder}/{year}race.json", "w", encoding="utf-8") as f:
        json.dump(race, f, indent=2, ensure_ascii=False)

    print(f"{year} ok: {len(results)} drivers, {len(weather['Time'])} weather samples, "
          f"{len(messages)} messages, t0date={t0date}")


for year in YEARS:
    print(year, "loading...")
    try:
        export_year(year)
    except Exception as e:
        print(year, "FAILED:", type(e).__name__, e)
        traceback.print_exc()