import json
import os
import fastf1

os.makedirs("cache", exist_ok=True)  # cache/ is not in git, create it on first run
fastf1.Cache.enable_cache("cache")

YEARS = [2020, 2021, 2022, 2024, 2025]  # 2023 was cancelled
COLUMNS = ["DriverId", "Abbreviation", "FullName", "CountryCode",
           "TeamName", "DriverNumber", "Position"]  

os.makedirs("data/imola", exist_ok=True) # creates imola folder

races = []
for year in YEARS:
    session = fastf1.get_session(year, "Emilia-Romagna", "R")
    session.load(laps=False, telemetry=False, weather=False, messages=False)

    results = session.results
    drivers = json.loads(results[COLUMNS].to_json(orient="records"))  # NaN=null

    races.append({
        "year": year,
        "round": int(session.event["RoundNumber"]),
        "name": session.event["EventName"],
        "date": session.date.strftime("%Y-%m-%d"),
        "winner": results.iloc[0]["FullName"],  # results are sorted by finishing position
        "drivers": drivers,
    })
    print(year, "ok")

with open("data/imola/races.json", "w", encoding="utf-8") as f:
    json.dump(races, f, indent=2, ensure_ascii=False)