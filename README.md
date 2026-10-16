datainfastf1.py can be deleted later, prints out all callable functions and methods available in FastF1 - used to understand which data export

## json files:

_races.json and track.json are the same for all the years, race.json, drivers.json, telemetry.json are divided into years_

- races.json - races indexed by year, for each race: year, round, name, date, winner, drivers, for each driver: DriverId, abbreviation, full name, country code, teamName, driverNumber, position
- track.json - data about the Imola track: name, location, country, lapLenghtMeasured, x and y outline coordinates, corners coordinates, number, letter, angle, distance
- race.json - single json file for each race: year, round, name, date, totalLaps, t0date, results (DriverId, abbreviation, fullName, TeamName, DriverNumber, GridPosition, Position, ClassifiedPosition, Status, Points, TotalTimeSeconds), winnerFastestLap (DriverId, name, lapNumber, lapTime, compound), weather (time, AirTemp, Humidity, Pressure, Rainfall, TrackTemp, WindDirection, WindSpeed), LapWeather (LapNumber, AirTemp, TrackTemp, Humidity, Rainfall, WindSpeed), raceControlMessages (time, category, message,status,flag,scope,sector,racingnumber,lap), trackStatus (time,status,message), sessionStatus (time, status)


## hypotetical workflow
1. the main page loads track.json and races.json, showing the track and year selector
2. once the year is selected (shown by races.json) load race.json and drivers.json for that specific year 
3. once the driver is selected (read values in race.json) telemetry.json shows the relative information

## problems with the data
race.json for 2024 and 2025 fasf1 is missing data:
- 2024 missing weather_data , race_control_messages  
- 2025 missing laps, total_laps, weather_data, race_control_messages, track_status, session_status
-> available in openf1

2024

mapping data fastf1-openf1 


| fastf1               | openf1         | actions on openf1              | 
|----------------------|----------------|--------------------------------|
| weather              | /weather       |rainfall converted into boolean |
| weather.time         | date           | calculate offset*              |
| raceControlMessages  | /race_control  | nothing-time is already absolute ISO timestamp |  
| raceControlMessages  | /race_control  | convert driver_number to string|
| totalLaps            | /lap           | max of lap_number                 |
|                      |                |                                |
|lap_weather   | doesn't exist | interpolate data** |
| raceControlMessages.Status  | doesn't exist | set to null |




*fastf1 time is based on t0date value which is the zero of the live timing clock. OpenF1 doesn't have the same exact value, but has date_start which is the scheduled start. As we have the t0date value for all the years, we will use the FastF1 t0date as the reference and compute, where needed, the OpenF1 time as _date - t0date_.

**Weather data is interpolated at the midpoint of each lap to estimate the weather conditions for that lap. Rainfall (0/1) is handled separately, checking whether rain occurred at any point during the lap


2025

| trackStatus          | doesn't exist  | could be rebuilt from race control message |
| sessionStatus        | doesn't exist  | 

## to do
- fix race.json :  2025 all -merge with openf1
- create drivers.json - ....., fastestLaps (name, lapNumber, lapTime, compound, telemetry, speed, throttle, brake, rpm, gear), pitStops (driverId, code, stop, inLap, outLap, pitInTime, pitOutTime, pitLaneTime, compoundBefore, compoundAfter, tyreAgeBefore, tyreAgeAfter)
  _TO CHECK PIT TIMES->during a red flag, cars sit in the pit lane for many minutes, so pitLaneTime becomes huge_
- create telemetry.json (telemetry for each lap)
