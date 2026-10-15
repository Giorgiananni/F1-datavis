datainfastf1.py can be deleted later, prints out all callable functions and methods available in FastF1 - used to understand which data export

## json files:

_races.json and track.json are the same for all the years, race.json, drivers.json, telemetry.json are divided into years_

- races.json - races indexed by year, for each race: year, round, name, date, winner, drivers, for each driver: DriverId, abbreviation, full name, country code, teamName, driverNumber, position
- track.json - data about the Imola track: name, location, country, lapLenghtMeasured, x and y outline coordinates, corners coordinates, number, letter, angle, distance


## hypotetical workflow
1. the main page loads track.json and races.json, showing the track and year selector
2. once the year is selected (shown by races.json) drivers.json shows all the drivers for that specific year
3. once the driver is selected (read values in drivers.json) telemetry.json shows the relative information
