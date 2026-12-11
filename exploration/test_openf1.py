# trying to find out if the missing data in fastf1 can be found in openf1
import os
import time
import requests
import requests_cache
import pandas as pd

YEAR = 2025
GP = "Imola"          # circuit_short_name
DRIVER = "VER"        # name_acronym
BASE = "https://api.openf1.org/v1"

# persistent cache in the repo's cache/ folder (not in git), never expires
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")  # repo root, whatever the working folder
os.makedirs(os.path.join(ROOT, "cache"), exist_ok=True)
http = requests_cache.CachedSession(os.path.join(ROOT, "cache", "openf1_explore"), backend="sqlite", expire_after=-1)

MIN_INTERVAL = 2.2    # seconds between *uncached* requests -> stays under 30/min


def get(endpoint, **params):
    r = None
    for attempt in range(6):
        r = http.get(f"{BASE}/{endpoint}", params=params, timeout=60)
        src = "cache" if getattr(r, "from_cache", False) else "network"
        print(f"{endpoint} {params} -> HTTP {r.status_code} ({src})")

        if r.status_code == 429:
            wait = int(r.headers.get("Retry-After", 15 * (attempt + 1)))
            print(f"  rate limited, waiting {wait}s...")
            time.sleep(wait)
            continue
        break

    if r.status_code == 404:                  # OpenF1 returns 404 when there are no rows
        return pd.DataFrame()
    r.raise_for_status()

    if not getattr(r, "from_cache", False):   # throttle only real network calls
        time.sleep(MIN_INTERVAL)
    return pd.DataFrame(r.json())


def show(name, df):
    print(f"\n=== {name} ===")
    print("rows:", len(df))
    if not df.empty:
        print("columns:", list(df.columns))
        print(df.head(3).to_string())


sessions = get("sessions", year=YEAR, circuit_short_name="Imola", session_name="Race")
show("sessions", sessions)
key = int(sessions.iloc[0]["session_key"])

laps = get("laps", session_key=key)
show("laps", laps)

# total_laps: no endpoint, only the highest lap number seen
print("\n=== total_laps ===")
print("max lap_number:", laps["lap_number"].max())

weather_data = get("weather", session_key=key)
show("weather_data", weather_data)

race_control_messages = get("race_control", session_key=key)
show("race_control_messages", race_control_messages)

# track_status / session_status: no endpoints, so see what race control contains
print("\n=== track_status / session_status candidates ===")
for col in ("category", "flag", "scope"):
    if col in race_control_messages.columns:
        print(f"\n{col} values:")
        print(race_control_messages[col].value_counts(dropna=False).to_string())


def check(title, df, mapping):
    """mapping: target field -> list of OpenF1 columns, or None if it must be derived"""
    print(f"\n--- field check: {title} ---")
    for target, cols in mapping.items():
        if cols is None:
            print(f"  [derived ] {target}")
        elif all(c in df.columns for c in cols):
            nulls = int(df[cols].isna().all(axis=1).sum()) if not df.empty else 0
            print(f"  [direct  ] {target} <- {cols} (all-null rows: {nulls}/{len(df)})")
        else:
            missing = [c for c in cols if c not in df.columns]
            print(f"  [MISSING ] {target} <- {cols} (absent: {missing})")

drivers = get("drivers", session_key=key)
show("drivers", drivers)
num = int(drivers.loc[drivers["name_acronym"] == DRIVER, "driver_number"].iloc[0])
print(f"\nusing driver {DRIVER} -> number {num}, session_key {key}")

# ---------------------------------------------------------------- laps
laps = get("laps", session_key=key, driver_number=num)
show("laps", laps)
check("laps", laps, {
    "lapNumber": ["lap_number"],
    "lapTime": ["lap_duration"],
    "sector1": ["duration_sector_1"],
    "sector2": ["duration_sector_2"],
    "sector3": ["duration_sector_3"],
    "lapStart": ["date_start"],
    "lapEnd": None,          # date_start of next lap (or date_start + lap_duration)
    "position": None,        # from /position stream
    "stint": None,           # from /stints
    "compound": None,        # from /stints
    "tyreLife": None,        # tyre_age_at_start + (lap - lap_start)
    "freshTyre": None,       # tyre_age_at_start == 0
    "pitIn": None,           # from /pit
    "pitOut": ["is_pit_out_lap"],
    "trackStatus": None,     # from /race_control flags
})

# ---------------------------------------------------------------- stints
stints = get("stints", session_key=key, driver_number=num)
show("stints", stints)
check("stints", stints, {
    "stint": ["stint_number"],
    "compound": ["compound"],
    "startLap": ["lap_start"],
    "endLap": ["lap_end"],
    "laps": None,            # lap_end - lap_start + 1
    "tyreAgeStart": ["tyre_age_at_start"],
    "freshTyre": None,       # tyre_age_at_start == 0
})

# ---------------------------------------------------------------- pit
pit = get("pit", session_key=key, driver_number=num)
show("pit", pit)
check("pit", pit, {
    "stop": None,            # row index
    "inLap": ["lap_number"],
    "outLap": None,          # lap_number + 1
    "pitInTime": ["date"],
    "pitOutTime": None,      # date + lane duration
    "pitLaneTime": ["lane_duration"],        # older data may only have pit_duration
    "pitLaneTime (old name)": ["pit_duration"],
    "stopTime (extra)": ["stop_duration"],
    "compoundBefore": None,  # from /stints
    "compoundAfter": None,   # from /stints
    "tyreAgeBefore": None,   # from /stints
    "tyreAgeAfter": None,    # from /stints
})

# ---------------------------------------------------------------- race control (track status, red flag, deleted laps)
rc = get("race_control", session_key=key)
show("race_control", rc)

print("\n=== flag values ===")
if "flag" in rc.columns:
    print(rc["flag"].value_counts(dropna=False).to_string())
    print("RED flag messages:", int((rc["flag"] == "RED").sum()))
if "message" in rc.columns:
    deleted = rc[rc["message"].str.contains("DELETED", case=False, na=False)]
    print("\n'DELETED' messages:", len(deleted))
    print(deleted[["lap_number", "message"]].head(5).to_string())

# ---------------------------------------------------------------- position stream
pos = get("position", session_key=key, driver_number=num)
show("position", pos)

if not pos.empty and not laps.empty and "date_start" in laps.columns:
    l = laps.dropna(subset=["date_start"]).copy()
    l["date_start"] = pd.to_datetime(l["date_start"], format="ISO8601")
    p = pos.copy()
    p["date"] = pd.to_datetime(p["date"], format="ISO8601")
    m = pd.merge_asof(l.sort_values("date_start"), p.sort_values("date")[["date", "position"]],
                      left_on="date_start", right_on="date", direction="backward")
    print("\nposition at lap start (sample):")
    print(m[["lap_number", "date_start", "position"]].head(5).to_string())

# ---------------------------------------------------------------- fastest lap + telemetry
valid = laps.dropna(subset=["lap_duration"])
fl = valid.loc[valid["lap_duration"].idxmin()]
t0 = pd.to_datetime(fl["date_start"], format="ISO8601")
t1 = t0 + pd.to_timedelta(fl["lap_duration"], unit="s")
print(f"\n=== fastest lap === lap {int(fl['lap_number'])}, {fl['lap_duration']} s, {t0} -> {t1}")

win = {"date>": t0.strftime("%Y-%m-%dT%H:%M:%S.%f"), "date<": t1.strftime("%Y-%m-%dT%H:%M:%S.%f")}
car = get("car_data", session_key=key, driver_number=num, **win)
loc = get("location", session_key=key, driver_number=num, **win)
show("car_data", car)
show("location", loc)

check("fastest lap telemetry", car, {
    "time": ["date"],
    "Speed": ["speed"],
    "Throttle": ["throttle"],
    "Brake": ["brake"],
    "nGear": ["n_gear"],
    "RPM": ["rpm"],
    "DRS": ["drs"],
    "Distance": None,        # integrate speed over time
})
check("fastest lap location", loc, {"X": ["x"], "Y": ["y"]})

if not car.empty and not loc.empty:
    car["date"] = pd.to_datetime(car["date"], format="ISO8601")
    loc["date"] = pd.to_datetime(loc["date"], format="ISO8601")
    tel = pd.merge_asof(car.sort_values("date"), loc.sort_values("date")[["date", "x", "y"]],
                        on="date", direction="nearest", tolerance=pd.Timedelta("300ms"))
    dt = tel["date"].diff().dt.total_seconds().fillna(0)
    tel["distance"] = (tel["speed"] / 3.6 * dt).cumsum()
    print("\nmerged telemetry rows:", len(tel), "| rows without x/y:", int(tel["x"].isna().sum()))
    print("approx lap distance (m):", round(tel["distance"].iloc[-1], 1))
    print(tel.head(3).to_string())

# fastest-lap "deleted" flag: look for a DELETED message on that lap number
if "message" in rc.columns and "lap_number" in rc.columns:
    d = rc[(rc["lap_number"] == fl["lap_number"]) & rc["message"].str.contains("DELETED", case=False, na=False)]
    print(f"\nfastest lap deleted? -> {len(d) > 0}")