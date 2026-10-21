import json
import os
import fastf1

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
}

with open("data/imola/track.json", "w", encoding="utf-8") as f:
    json.dump(track, f, indent=2, ensure_ascii=False)

print("track.json ok:", len(track["outline"]["x"]), "outline points,",
      len(track["corners"]), "corners, length", track["lapLengthMeasured"], "m")