#new methods (other than ones from export_race24.py):openf1_session_start(session_key), 
#openf1_laps(session_key, driver_number, t0date), openf1_fastest_lap(session_key, driver_number, laps)

import json
import os
import traceback
import numpy as np

import fastf1
import pandas as pd
import requests
import requests_cache

os.makedirs("cache", exist_ok=True)  # cache/ is not in git, create it on first run
requests_cache.install_cache("cache/openf1")
fastf1.Cache.enable_cache("cache")

YEARS = [2025]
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


# as fastf1 does not provide a t0_date for 2025, we use the OpenF1 date_start as t0
def openf1_session_start(session_key):
    """OpenF1 session start time, used as t0 when FastF1 has no t0_date."""
    s = get("sessions", session_key=session_key)
    if not s:
        raise RuntimeError("OpenF1 returned no session info")
    return to_naive_utc(pd.Series([s[0]["date_start"]])).iloc[0]


def openf1_laps(session_key, driver_number, t0date):
    """OpenF1 /laps -> DataFrame shaped like FastF1 laps (LapNumber, LapStartTime, Time, LapTime)."""
    raw = pd.DataFrame(get("laps", session_key=session_key, driver_number=int(driver_number)))
    if raw.empty:
        raise RuntimeError(f"OpenF1 returned no laps for driver {driver_number}")

    raw = raw.sort_values("lap_number").reset_index(drop=True)
    start = to_naive_utc(raw["date_start"])                  # start of each lap
    dur = pd.to_timedelta(raw["lap_duration"], unit="s")     # lap time (can be missing on lap 1)

    end = start.shift(-1)                                    # end of lap n = start of lap n+1
    end = end.fillna(start + dur)                            # last lap: start + duration

    return pd.DataFrame({
        "LapNumber": raw["lap_number"].astype(int),
        "LapStartTime": start - t0date,                      # timedelta from t0, like FastF1
        "Time": end - t0date,
        "LapTime": dur,
    })


def openf1_fastest_lap(session_key, driver_number, laps):
    """Fastest lap (smallest lap time) of the driver, tyre compound taken from /stints."""
    valid = laps.dropna(subset=["LapTime"])
    if valid.empty:
        return None
    best = valid.loc[valid["LapTime"].idxmin()]
    lap_no = int(best["LapNumber"])

    compound = None
    stints = pd.DataFrame(get("stints", session_key=session_key, driver_number=int(driver_number)))
    if not stints.empty:
        stints["lap_start"] = pd.to_numeric(stints["lap_start"], errors="coerce")
        stints["lap_end"] = pd.to_numeric(stints["lap_end"], errors="coerce")
        m = stints[(stints["lap_start"] <= lap_no) & (stints["lap_end"] >= lap_no)]
        if not m.empty and pd.notna(m.iloc[0]["compound"]):
            compound = m.iloc[0]["compound"]

    return {"lapNumber": lap_no,
            "lapTime": round(best["LapTime"].total_seconds(), 3),
            "compound": compound}


# year
def export_year(year):
    folder = f"data/imola/{year}"
    os.makedirs(folder, exist_ok=True)

    session = fastf1.get_session(year, "Emilia-Romagna", "R")
    try:                                                     
        session.load(laps=True, telemetry=True, weather=False, messages=False)
    except Exception as e:
        print(f"  FastF1 load failed: {e}")
    session_key = openf1_session_key(year)

    # use FastF1 t0_date if it exists, otherwise the OpenF1 session start
    try:
        t0date = session.t0_date
    except Exception:
        t0date = None
    if t0date is None:
        t0date = openf1_session_start(session_key)
        print(f"  FastF1 t0_date unavailable, using OpenF1 session start: {t0date}")


    raw_weather = pd.DataFrame(get("weather", session_key=session_key))
    weather_dates = to_naive_utc(raw_weather["date"])

    print("t0date:", t0date)
    print("First weather date:", weather_dates.min())
    print("Last weather date:", weather_dates.max())
    print(
        "First weather offset:",
        (weather_dates.min() - t0date).total_seconds()
    )



    # results
    results = session.results[RESULT_COLUMNS].copy()
    gap = session.results["Time"].dt.total_seconds()
    winner_total = gap.iloc[0]
    results["TotalTimeSeconds"] = (gap + winner_total).round(3)
    results.loc[results.index[0], "TotalTimeSeconds"] = round(winner_total, 3)
    results = json.loads(results.to_json(orient="records"))

    rc_df = openf1_race_control(session_key)
    messages = json.loads(rc_df.to_json(orient="records", date_format="iso"))

    #winner laps and fastest lap from OpenF1
    winner = session.results.iloc[0]
    winner_laps = openf1_laps(session_key, winner["DriverNumber"], t0date)
    fastest = openf1_fastest_lap(session_key, winner["DriverNumber"], winner_laps)
    winner_fastest_lap = None if fastest is None else {
        "driverId": winner["DriverId"],
        "name": winner["FullName"],
        **fastest,
    }

    # weather and lap weather 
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
        "totalLaps": int(winner_laps["LapNumber"].max()),    # there's no session.total_laps
        "results": results,
        "winnerFastestLap": winner_fastest_lap,
        "weather": weather,    #same as 2024
        "lapWeather": lapWeather,     #same as 2024
        "raceControlMessages": messages,   #same as 2024
        "trackStatus": track_status,     #probably empty
        "sessionStatus": session_status,   #probably empty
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