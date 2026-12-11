import os
import fastf1
import pandas as pd
import json

YEAR = 2020

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")  # repo root, whatever the working folder
CACHE_DIR = os.path.join(ROOT, "cache")  # same cache as the export pipeline, not in git
os.makedirs(CACHE_DIR, exist_ok=True)
fastf1.Cache.enable_cache(CACHE_DIR)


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

# first look at the data: writes data.json next to this script
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data.json'), 'w') as f:
    json.dump(data, f, indent=2, default=str)

