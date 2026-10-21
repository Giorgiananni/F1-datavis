import os
import fastf1
import pandas as pd
import json

YEAR = 2020

os.makedirs("cache", exist_ok=True)  # cache/ is not in git, create it on first run
fastf1.Cache.enable_cache("cache") #Line for caching data for the website


session = fastf1.get_session(YEAR, "Emilia-Romagna", 'R')
session.load(laps = True)

data={
    "year": YEAR,
    "event": session.event.EventName,
    "date": session.date.strftime("%d-%m-%Y"),
    "drivers": session.drivers,
    #"laps": session.laps,
    "session info": session.session_info,
    
}

with open('data.json', 'w') as f:
    json.dump(data, f, indent=2, default=str)

