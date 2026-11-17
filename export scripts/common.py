# Shared helpers for the race export scripts (export_race202122.py, export_race24.py, export_race25.py).
#
# Time convention for every YEARrace.json:
#   all relative times (weather, trackStatus, sessionStatus) are seconds from the RACE START
#   (lights out = start of lap 1). Samples before the start are negative.
#   The absolute start is stored as "raceStartUtc".
# FastF1 and OpenF1 give the same race start (checked on 2024: 13:03:16.594 vs 13:03:16.593 UTC).

import json
import os
import time

import numpy as np
import pandas as pd
import requests
import requests_cache

os.makedirs("cache", exist_ok=True)  # cache/ is not in git, create it on first run
requests_cache.install_cache("cache/openf1")  # OpenF1 answers are cached, so re-runs work offline

RESULT_COLUMNS = ["DriverId", "Abbreviation", "FullName", "TeamName", "DriverNumber",
                  "GridPosition", "Position", "ClassifiedPosition", "Status", "Points"]
LAP_WEATHER_COLUMNS = ["LapNumber", "AirTemp", "TrackTemp", "Humidity", "Rainfall", "WindSpeed"]


# ---------- generic ----------

def td_to_seconds(df, columns):
    """FastF1 times are timedeltas, which JSON cannot hold: convert them to seconds."""
    df = df.copy()
    for c in columns:
        df[c] = df[c].dt.total_seconds()
    return df


def columns_as_lists(df):
    """DataFrame -> {column: [values]} with NaN replaced by None (valid JSON null)."""
    return df.astype(object).where(df.notna(), None).to_dict(orient="list")


def to_naive_utc(series):
    """ISO timestamps -> UTC without timezone, comparable with FastF1 dates."""
    return pd.to_datetime(series, format="ISO8601", utc=True).dt.tz_localize(None)


def iso(ts):
    return ts.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]


# ---------- FastF1 ----------

def results_records(session):
    """One row per driver; TotalTimeSeconds is the full race time (FastF1 gives gaps for non-winners)."""
    results = session.results[RESULT_COLUMNS].copy()
    results.insert(4, "TeamColor", "#" + session.results["TeamColor"].str.upper())  # official colour of that season
    gap = session.results["Time"].dt.total_seconds()
    winner_total = gap.iloc[0]
    results["TotalTimeSeconds"] = (gap + winner_total).round(3)
    results.loc[results.index[0], "TotalTimeSeconds"] = round(winner_total, 3)
    return json.loads(results.to_json(orient="records"))


def fastf1_race_start(session):
    """Race start as a timedelta from FastF1's t0: first 'Started' session status (= start of lap 1)."""
    status = session.session_status
    started = status.loc[status["Status"] == "Started", "Time"]
    if not started.empty:
        return started.iloc[0]
    return session.laps.loc[session.laps["LapNumber"] == 1, "LapStartTime"].min()


def fastf1_laps_seconds(laps, race_start):
    """FastF1 laps -> LapNumber, LapStartTime, Time, LapTime in seconds from race start."""
    return pd.DataFrame({
        "LapNumber": laps["LapNumber"].astype(int).to_numpy(),
        "LapStartTime": (laps["LapStartTime"] - race_start).dt.total_seconds().to_numpy(),
        "Time": (laps["Time"] - race_start).dt.total_seconds().to_numpy(),
        "LapTime": laps["LapTime"].dt.total_seconds().to_numpy(),
    })


def fastf1_weather(session, race_start):
    """FastF1 weather with Time in seconds from race start."""
    weather = session.weather_data.copy()
    weather["Time"] = ((weather["Time"] - race_start).dt.total_seconds()).round(3)
    weather["Rainfall"] = weather["Rainfall"].astype(int)
    return weather.sort_values("Time").reset_index(drop=True)


def fastf1_status(df, race_start):
    """trackStatus / sessionStatus records with Time in seconds from race start."""
    df = df.copy()
    df["Time"] = ((df["Time"] - race_start).dt.total_seconds()).round(3)
    return json.loads(df.to_json(orient="records"))


def fastf1_winner_fastest_lap(session):
    winner = session.results.iloc[0]
    fastest = session.laps.pick_drivers(winner["Abbreviation"]).pick_fastest()
    if fastest is None:
        return None
    return {
        "driverId": winner["DriverId"],
        "name": winner["FullName"],
        "lapNumber": int(fastest["LapNumber"]),
        "lapTime": round(fastest["LapTime"].total_seconds(), 3),
        "compound": None if pd.isna(fastest["Compound"]) else fastest["Compound"],
    }


# ---------- OpenF1 ----------

BASE = "https://api.openf1.org/v1"


def get(endpoint, retries=8, **params):
    """GET an OpenF1 endpoint; waits and retries when the API rate limit is hit (HTTP 429).
    Waits 5, 10, 15... s (up to 3 min in total) before giving up."""
    for attempt in range(retries):
        r = requests.get(f"{BASE}/{endpoint}", params=params, timeout=120)
        if r.status_code == 429:
            time.sleep(5 * (attempt + 1))
            continue
        r.raise_for_status()
        return r.json()
    r.raise_for_status()


def openf1_session_key(year):
    sessions = get("sessions", year=year, circuit_short_name="Imola", session_name="Race")
    if not sessions:
        raise ValueError(f"No Imola race found for {year}")
    return sessions[0]["session_key"]


def openf1_race_start(session_key):
    """Absolute race start (UTC, naive): start of lap 1 in OpenF1 /laps."""
    laps = pd.DataFrame(get("laps", session_key=session_key, lap_number=1))
    starts = to_naive_utc(laps["date_start"].dropna())
    if starts.empty:
        raise RuntimeError("OpenF1 has no lap 1 start time")
    return starts.min()


def openf1_weather(session_key, race_start_utc):
    """OpenF1 /weather -> same layout as FastF1 weather, Time in seconds from race start."""
    raw = pd.DataFrame(get("weather", session_key=session_key))
    if raw.empty:
        raise RuntimeError("OpenF1 returned no weather data")
    return pd.DataFrame({
        "Time": (to_naive_utc(raw["date"]) - race_start_utc).dt.total_seconds().round(3),
        "AirTemp": raw["air_temperature"],
        "Humidity": raw["humidity"],
        "Pressure": raw["pressure"],
        "Rainfall": raw["rainfall"].astype(int),
        "TrackTemp": raw["track_temperature"],
        "WindDirection": raw["wind_direction"],
        "WindSpeed": raw["wind_speed"],
    }).sort_values("Time").reset_index(drop=True)


def openf1_race_control(session_key):
    """OpenF1 /race_control -> same columns as FastF1 session.race_control_messages."""
    raw = pd.DataFrame(get("race_control", session_key=session_key))
    if raw.empty:
        raise RuntimeError("OpenF1 returned no race control messages")
    for c in ["date", "category", "message", "flag", "scope", "sector", "driver_number", "lap_number"]:
        if c not in raw.columns:
            print(f"  warning: OpenF1 race_control has no '{c}' column, filling with null")
            raw[c] = None
    return pd.DataFrame({
        "Time": to_naive_utc(raw["date"]),
        "Category": raw["category"],
        "Message": raw["message"],
        "Status": None,  # not available in OpenF1
        "Flag": raw["flag"],
        "Scope": raw["scope"],
        "Sector": raw["sector"].astype("float64"),
        "RacingNumber": raw["driver_number"].apply(lambda x: None if pd.isna(x) else str(int(x))),
        "Lap": raw["lap_number"].astype("int64"),
    }).sort_values("Time").reset_index(drop=True)


def openf1_laps_seconds(session_key, driver_number, race_start_utc):
    """OpenF1 /laps -> LapNumber, LapStartTime, Time, LapTime in seconds from race start."""
    raw = pd.DataFrame(get("laps", session_key=session_key, driver_number=int(driver_number)))
    if raw.empty:
        raise RuntimeError(f"OpenF1 returned no laps for driver {driver_number}")
    raw = raw.sort_values("lap_number").reset_index(drop=True)
    start = (to_naive_utc(raw["date_start"]) - race_start_utc).dt.total_seconds()
    dur = raw["lap_duration"].astype("float64")       # can be missing on lap 1
    end = start.shift(-1).fillna(start + dur)         # end of lap n = start of lap n+1
    return pd.DataFrame({
        "LapNumber": raw["lap_number"].astype(int),
        "LapStartTime": start,
        "Time": end,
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

    return {"lapNumber": lap_no, "lapTime": round(float(best["LapTime"]), 3), "compound": compound}


# ---------- weather per lap (same method for every year) ----------

def lap_weather(laps, weather_df):
    """Per-lap weather from laps with LapNumber, LapStartTime, Time in seconds (same zero as weather_df).

    AirTemp, TrackTemp, Humidity, WindSpeed: interpolated at the lap midpoint.
    Rainfall: 1 if any sample in effect during the lap shows rain.
    """
    laps = laps.sort_values("LapNumber").set_index("LapNumber")
    end = laps["Time"]
    start = laps["LapStartTime"]
    start = start.fillna(end.shift(1))               # missing start: end of previous lap
    start = start.fillna(end - end.diff().median())  # still missing (lap 1): typical lap length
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

    return out[LAP_WEATHER_COLUMNS]


# ---------- track / session status rebuilt from race control messages ----------
# Used when FastF1 has no status data (2025). Same codes and names as FastF1:
#   1 AllClear, 2 Yellow, 4 SCDeployed, 5 Red, 6 VSCDeployed, 7 VSCEnding
# Validated on 2020-2024 against the real FastF1 trackStatus (see README).

TRACK_STATUS_NAMES = {"1": "AllClear", "2": "Yellow", "4": "SCDeployed",
                      "5": "Red", "6": "VSCDeployed", "7": "VSCEnding"}


def _messages_in_race_seconds(messages, race_start_utc):
    """Race control records -> DataFrame sorted by time, with t = seconds from race start."""
    rc = pd.DataFrame(messages)
    rc["t"] = (pd.to_datetime(rc["Time"]) - race_start_utc).dt.total_seconds().round(3)
    for c in ["Category", "Flag", "Scope", "Message"]:
        rc[c] = rc[c].fillna("").astype(str).str.upper()
    return rc.sort_values("t", kind="stable").reset_index(drop=True)


def rebuild_track_status(messages, race_start_utc):
    """trackStatus records (Time in seconds from race start) rebuilt from race control messages.

    Keeps a state while reading the messages in order:
      - neutralisation: SC / VSC / VSC ending / red flag, ended by TRACK CLEAR
      - sectors under yellow or double yellow, removed by CLEAR IN TRACK SECTOR
    The shown status is the most important one: Red > SC > VSC > VSC ending > Yellow > AllClear.
    """
    rc = _messages_in_race_seconds(messages, race_start_utc)
    neutral = None          # None, "4", "5", "6" or "7"
    yellow = set()          # sectors with a yellow flag
    out = []

    def current():
        if neutral is not None:
            return neutral
        return "2" if yellow else "1"

    def emit(t):
        code = current()
        if not out or out[-1]["Status"] != code:
            out.append({"Time": float(t), "Status": code, "Message": TRACK_STATUS_NAMES[code]})

    for m in rc.itertuples():
        msg, flag, scope = m.Message, m.Flag, m.Scope
        if m.Category == "SAFETYCAR":
            if "VIRTUAL SAFETY CAR DEPLOYED" in msg:
                neutral = "6"
            elif "VIRTUAL SAFETY CAR ENDING" in msg:
                neutral = "7"
            elif "SAFETY CAR DEPLOYED" in msg:
                neutral = "4"
            # "SAFETY CAR IN THIS LAP": status stays SC until TRACK CLEAR
        elif m.Category == "FLAG":
            if flag == "RED":
                neutral = "5"
            elif scope == "TRACK" and flag in ("CLEAR", "GREEN"):
                neutral = None
                yellow.clear()
            elif scope == "SECTOR" and flag in ("YELLOW", "DOUBLE YELLOW"):
                yellow.add(m.Sector)
            elif scope == "SECTOR" and flag == "CLEAR":
                yellow.discard(m.Sector)
        emit(m.t)

    return out


def rebuild_session_status(messages, race_start_utc):
    """sessionStatus records (Time in seconds from race start) rebuilt from race control messages.

    Started = race start (0 s). OpenF1 messages have SESSION ABORTED / SESSION STARTED /
    SESSION FINISHED; without them (FastF1 messages) the red flag and the chequered flag are used.
    A restart after a red flag is only found with the OpenF1 messages.
    Inactive / Finalised / Ends are not in the messages, so they are left out.
    """
    rc = _messages_in_race_seconds(messages, race_start_utc)
    out = [{"Time": 0.0, "Status": "Started"}]
    for m in rc.itertuples():
        if m.t <= 1:  # the start itself is already in the list
            continue
        last = out[-1]["Status"]
        msg = m.Message
        if last == "Started" and (msg == "SESSION ABORTED" or m.Flag == "RED"):
            out.append({"Time": float(m.t), "Status": "Aborted"})
        elif last == "Aborted" and msg == "SESSION STARTED":
            out.append({"Time": float(m.t), "Status": "Started"})
        elif last == "Started" and (msg == "SESSION FINISHED" or m.Flag == "CHEQUERED"):
            out.append({"Time": float(m.t), "Status": "Finished"})
    return out
