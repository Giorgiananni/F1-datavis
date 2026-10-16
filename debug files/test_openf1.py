# trying to find out if the missing data in fastf1 can be found in openf1
import requests
import pandas as pd

YEAR = 2025  
BASE = "https://api.openf1.org/v1"  


def get(endpoint, **params):
    r = requests.get(f"{BASE}/{endpoint}", params=params, timeout=60)
    print(f"{endpoint} {params} -> HTTP {r.status_code}")
    r.raise_for_status()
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