import json
import math
import os
import fastf1
import pandas as pd

os.makedirs("cache", exist_ok=True)  # cache/ is not in git, create it on first run
fastf1.Cache.enable_cache("cache")

YEAR = 2024  # any year works the track is the same 

os.makedirs("data/imola", exist_ok=True)  

session = fastf1.get_session(YEAR, "Emilia-Romagna", "R")
session.load(laps=True, telemetry=True, weather=False, messages=False)

# outline of the track = X/Y positions of the fastest lap
lap = session.laps.pick_fastest()
tel = lap.get_telemetry().add_distance()
tel = tel.dropna(subset=["X", "Y"])  # remove invalid rows (NaN=null)

circuit = session.get_circuit_info()


# start/finish = first point of the lap; angle = direction of travel over the next ~20 m
def start_finish(tel):
    x0, y0 = tel["X"].iloc[0], tel["Y"].iloc[0]
    ahead = tel[tel["Distance"] >= tel["Distance"].iloc[0] + 20].iloc[0]
    angle = math.degrees(math.atan2(ahead["Y"] - y0, ahead["X"] - x0))
    return {"x": round(float(x0)), "y": round(float(y0)), "angle": round(angle, 1)}


# pit lane = car positions between PitInTime and PitOutTime of a normal stop (< 60 s, not a red flag)
def pit_lane(session):
    for _, r in session.results.iterrows():
        laps = session.laps.pick_drivers(r["Abbreviation"]).sort_values("LapNumber")
        for _, lap_in in laps[laps["PitInTime"].notna()].iterrows():
            lap_out = laps[laps["LapNumber"] == lap_in["LapNumber"] + 1]
            if lap_out.empty or pd.isna(lap_out["PitOutTime"].iloc[0]):
                continue
            t_in, t_out = lap_in["PitInTime"], lap_out["PitOutTime"].iloc[0]
            if (t_out - t_in).total_seconds() > 60:
                continue
            pos = session.pos_data[r["DriverNumber"]]
            seg = pos[(pos["SessionTime"] >= t_in) & (pos["SessionTime"] <= t_out)].dropna(subset=["X", "Y"])
            return {
                "driver": r["Abbreviation"],
                "lap": int(lap_in["LapNumber"]),
                "x": seg["X"].round(0).tolist(),
                "y": seg["Y"].round(0).tolist(),
            }
    return None


track = {
    "name": "Autodromo Enzo e Dino Ferrari",
    "location": session.event["Location"],
    "country": session.event["Country"],
    "lapLengthMeasured": round(float(tel["Distance"].iloc[-1]), 1),  # meters, approximate
    "rotation": circuit.rotation if circuit is not None else None,
    "outline": {
        "x": tel["X"].round(0).tolist(),
        "y": tel["Y"].round(0).tolist(),
    },
    "corners": json.loads(circuit.corners.to_json(orient="records")) if circuit is not None else [],
    "startFinish": start_finish(tel),
    "pitLane": pit_lane(session),
}

with open("data/imola/track.json", "w", encoding="utf-8") as f:
    json.dump(track, f, indent=2, ensure_ascii=False)

print("track.json ok:", len(track["outline"]["x"]), "outline points,",
      len(track["corners"]), "corners, length", track["lapLengthMeasured"], "m,",
      "start/finish", track["startFinish"], "pit lane",
      f"{len(track['pitLane']['x'])} points ({track['pitLane']['driver']} lap {track['pitLane']['lap']})"
      if track["pitLane"] else "not found")