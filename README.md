datainfastf1.py can be deleted later, prints out all callable functions and methods available in FastF1 - used to understand which data export

## json files:

_races.json and track.json are the same for all the years, race.json, drivers.json, telemetry.json are divided into years_

- races.json - races indexed by year, for each race: year, round, name, date, winner, drivers, for each driver: DriverId, abbreviation, full name, country code, teamName, driverNumber, position
- track.json - data about the Imola track: name, location, country, lapLenghtMeasured, x and y outline coordinates, corners coordinates, number, letter, angle, distance
- race.json - single json file for each race: year, round, name, date, totalLaps, t0date, results (DriverId, abbreviation, fullName, TeamName, DriverNumber, GridPosition, Position, ClassifiedPosition, Status, Points, TotalTimeSeconds), winnerFastestLap (DriverId, name, lapNumber, lapTime, compound), weather (time, AirTemp, Humidity, Pressure, Rainfall, TrackTemp, WindDirection, WindSpeed), LapWeather (LapNumber, AirTemp, TrackTemp, Humidity, Rainfall, WindSpeed), raceControlMessages (time, category, message,status,flag,scope,sector,racingnumber,lap), trackStatus (time,status,message), sessionStatus (time, status)

## to do
- fix race.json : missing 2024 and 2025 (don't know why)
- create drivers.json - fastestLaps (name, lapNumber, lapTime, compound, telemetry, speed, throttle, brake, rpm, gear), pitStops (driverId, code, stop, inLap, outLap, pitInTime, pitOutTime, pitLaneTime, compoundBefore, compoundAfter, tyreAgeBefore, tyreAgeAfter)
  _TO CHECK PIT TIMES->during a red flag, cars sit in the pit lane for many minutes, so pitLaneTime becomes huge_


## hypotetical workflow
1. the main page loads track.json and races.json, showing the track and year selector
2. once the year is selected (shown by races.json) drivers.json shows all the drivers for that specific year
3. once the driver is selected (read values in drivers.json) telemetry.json shows the relative information
