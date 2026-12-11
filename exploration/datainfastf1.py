# This script is used to generate a list of FastF1 classes and methods.
# It categorizes them into different files based on their functionality

import os
import inspect
import fastf1
from fastf1.core import Session, Laps, Lap, Telemetry, SessionResults, DriverResult
from fastf1.events import EventSchedule, Event

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")  # repo root, whatever the working folder
CACHE_DIR = os.path.join(ROOT, "cache")  # same cache as the export pipeline, not in git
os.makedirs(CACHE_DIR, exist_ok=True)
fastf1.Cache.enable_cache(CACHE_DIR)

YEAR = 2024 

#  load laps and take the class from a real object.
try:
    from fastf1.mvapi import CircuitInfo
except ImportError:
    _session = fastf1.get_event(YEAR, "Imola").get_race()
    _session.load(laps=True, telemetry=False, weather=False, messages=False)
    CircuitInfo = type(_session.get_circuit_info())

CLASSES = {
    "EventSchedule": EventSchedule,
    "Event": Event,
    "Session": Session,
    "Laps": Laps,
    "Lap": Lap,
    "Telemetry": Telemetry,
    "SessionResults": SessionResults,
    "DriverResult": DriverResult,
    "CircuitInfo": CircuitInfo,
}


FILES = {
    "track.json": [
        "CircuitInfo.corners", "CircuitInfo.marshal_lights",
        "CircuitInfo.marshal_sectors", "CircuitInfo.rotation",
        "Session.get_circuit_info",
        "Lap.get_pos_data",            # X/Y of a lap -> circuit outline
    ],
    "races.json": [
        "EventSchedule.get_event_by_name", "EventSchedule.get_event_by_round",
        "Event.get_race", "Event.get_session", "Event.get_session_name",
        "Event.get_session_date",
        "Session.event", "Session.name", "Session.date", "Session.results",
    ],
    "race.json": [
        "Session.results", "Session.weather_data", "Session.race_control_messages",
        "Session.track_status", "Session.session_status", "Session.session_info",
        "Session.total_laps", "Session.t0_date", "Session.laps",
        "Laps.pick_box_laps", "Laps.pick_wo_box", "Laps.pick_track_status",
        "Laps.get_weather_data",
    ],
    "drivers.json": [
        "Session.drivers", "Session.get_driver", "Session.laps", "Session.results",
        "Laps.pick_drivers", "Laps.pick_teams", "Laps.pick_laps",
        "Laps.pick_fastest", "Laps.pick_quicklaps", "Laps.pick_accurate",
        "Laps.pick_not_deleted", "Laps.pick_box_laps", "Laps.pick_wo_box",
        "Laps.pick_compounds", "Laps.pick_tyre", "Laps.iterlaps",
        "Laps.get_weather_data", "Lap.get_weather_data",
        "DriverResult.dnf", "DriverResult.name",
    ],
    "telemetry.json": [
        "Session.car_data", "Session.pos_data",
        "Laps.get_telemetry", "Laps.get_car_data", "Laps.get_pos_data",
        "Lap.get_telemetry", "Lap.get_car_data", "Lap.get_pos_data",
        "Telemetry.add_distance", "Telemetry.add_relative_distance",
        "Telemetry.add_differential_distance", "Telemetry.add_driver_ahead",
        "Telemetry.add_track_status", "Telemetry.calculate_driver_ahead",
        "Telemetry.integrate_distance", "Telemetry.merge_channels",
        "Telemetry.resample_channels", "Telemetry.fill_missing",
        "Telemetry.slice_by_lap", "Telemetry.slice_by_time",
        "Telemetry.slice_by_mask",
    ],
}


def fastf1_members(cls):
    """Public members defined by FastF1 classes (skips inherited pandas ones)."""
    found = {}
    for klass in cls.__mro__:
        if not klass.__module__.startswith("fastf1"):
            continue
        for name, raw in vars(klass).items():
            if name.startswith("_") or name in found:
                continue
            member = getattr(cls, name, raw)
            doc = (inspect.getdoc(raw) or inspect.getdoc(member) or "").split("\n")[0]
            if isinstance(raw, property):
                kind, sig = "property", ""
            elif callable(member):
                kind = "method"
                try:
                    sig = str(inspect.signature(member))
                except (TypeError, ValueError):
                    sig = "(...)"
            else:
                kind, sig = "attribute", ""
            found[name] = (kind, sig, doc)
    return found


# ---- collect everything ----
ALL = {}  # "Class.member" -> (kind, signature, doc)
for cls_name, cls in CLASSES.items():
    for name, info in fastf1_members(cls).items():
        ALL[f"{cls_name}.{name}"] = info

# ---- print by file ----
classified = set()
for file_name, names in FILES.items():
    print("\n" + "=" * 70)
    print(file_name)
    print("=" * 70)
    for full in names:
        classified.add(full)
        if full not in ALL:
            print(f"  {full:<42} MISSING in this FastF1 version")
            continue
        kind, sig, doc = ALL[full]
        print(f"  {full}{sig}  [{kind}]")
        if doc:
            print(f"      {doc}")

# ---- everything else ----
print("\n" + "=" * 70)
print("NOT CLASSIFIED (review: anything useful here?)")
print("=" * 70)
for full in sorted(ALL):
    if full in classified:
        continue
    kind, sig, doc = ALL[full]
    print(f"  {full}{sig}  [{kind}]")
    if doc:
        print(f"      {doc}")