datainfastf1.py can be deleted later, prints out all callable functions and methods available in FastF1 - used to understand which data export

## json files:

_races.json and track.json are the same for all the years, YEARrace.json, YEARdrivers.json and telemetry/ are divided into years_

- races.json - races indexed by year, for each race: year, round, name, date, winner, drivers, for each driver: DriverId, abbreviation, full name, country code, teamName, driverNumber, position
- track.json - data about the Imola track: name, location, country, lapLenghtMeasured, x and y outline coordinates, corners coordinates, number, letter, angle, distance
- YEARrace.json - single json file for each year race: year, round, name, date, raceStartUtc, totalLaps, results (DriverId, abbreviation, fullName, TeamName, DriverNumber, GridPosition, Position, ClassifiedPosition, Status, Points, TotalTimeSeconds), winnerFastestLap (DriverId, name, lapNumber, lapTime, compound), weather (time, AirTemp, Humidity, Pressure, Rainfall, TrackTemp, WindDirection, WindSpeed), LapWeather (LapNumber, AirTemp, TrackTemp, Humidity, Rainfall, WindSpeed), raceControlMessages (time, category, message,status,flag,scope,sector,racingnumber,lap), trackStatus (time,status,message), sessionStatus (time, status)
- YEARdrivers.json - single json file for all the drivers in that year, data for each driver: laps(lapNumber, lapTime, sector1, sector2, sector3, lapStart, lapEnd, position, stint, compound, tyreLife, freshTyre, pitIn, pitOut, trackStatus), stints (stint, compound, startLap, endLap, laps, tyreAgeStart, freshTyre), pitStops (stop, inLap, outLap, pitInTime, pitOutTime, pitLaneTime, redFlag, compoundBefore, compoundAfter, tyreAgeBefore, tyreAgeAfter), fastestLap (lapNumber, lapTime, sector1,sector2, sector3, compound, tyreLife, deleted, telemetry: time, Speed, Throttle, Brake, nGear, RPM, DRS, Distance, X, Y)
- YEAR/telemetry/DRIVERID.json - one file per driver, telemetry of every lap: {"lapNumber": {Time, Speed, Throttle, Brake, nGear, RPM, DRS, Distance, X, Y}}. See "telemetry" below


## time convention (all years)
- every relative time (weather.Time, trackStatus.Time, sessionStatus.Time) is in **seconds from the race start** (lights out = start of lap 1). Samples before the start are negative.
- raceStartUtc = absolute race start (UTC). raceControlMessages.Time is an absolute UTC timestamp: seconds from start = Time - raceStartUtc
- race start comes from FastF1 (first "Started" in session status) for 2020-2024 and from OpenF1 (date_start of lap 1) for 2025. Checked on 2024: both give 13:03:16.59 UTC
- lapWeather is computed the same way for every year (see ** below)
- shared code for the race exports is in export scripts/common.py


## hypotetical workflow
1. the main page loads track.json and races.json, showing the track and year selector
2. once the year is selected (shown by races.json) load race.json and drivers.json for that specific year 
3. once the driver is selected (read values in race.json) load telemetry/DRIVERID.json for the laps of that driver

## problems with the data
### race.json for 2024 and 2025 fasf1 is missing data:
- 2024 missing weather_data , race_control_messages  
- 2025 missing laps, total_laps, weather_data, race_control_messages, track_status, session_status
-> available in openf1

2024

mapping data fastf1-openf1 


| fastf1               | openf1         | actions on openf1              | 
|----------------------|----------------|--------------------------------|
| weather              | /weather       |rainfall converted into boolean |
| weather.time         | date           | seconds from race start*       |
|lap_weather   | doesn't exist | interpolate data** |
| raceControlMessages  | /race_control  | nothing-time is already absolute ISO timestamp |  
| raceControlMessages  | /race_control  | convert driver_number to string|
|                      |                |                                |
| raceControlMessages.Status  | doesn't exist | set to null ***|



*FastF1 times are relative to t0date, the zero of the live timing clock, which is 33-62 minutes before the race start and different every year. To make years comparable, every time is converted to seconds from the race start: FastF1 time - race start, OpenF1 date - raceStartUtc.

**Weather data is interpolated at the midpoint of each lap to estimate the weather conditions for that lap. Rainfall (0/1) is handled separately, checking whether rain occurred at any point during the lap. Used for all years (2020-2022 too, with the FastF1 weather and laps)

***could be rebuilt from race control message ?? 


2025

result from FastF1, everything else from OpenF1


| fastf1               | openf1         | actions on openf1              | 
|----------------------|----------------|--------------------------------|
| race start           | /laps          | date_start of lap 1            |
| totalLaps            | /lap           | max of lap_number              |
| winner_laps.pick_fastest() | /lap           | takes smallest value in LapTime for the winner |
| weather            | /weather           | same as 2024           |
|lap_weather   | doesn't exist | same as 2024 
| raceControlMessages.Status  | doesn't exist | set to null |
| trackStatus          | doesn't exist  | rebuilt from race control messages **** |
| sessionStatus        | doesn't exist  | rebuilt from race control messages **** |

OpenF1/laps are the same as FasfF1 session.laps 

winner fastest lap, tyre compound taken from /stints

#### negative values in weather.Time are samples before the race start (2025: race start 13:03:33 UTC, first weather sample 12:08:08)

****trackStatus and sessionStatus for 2025 are rebuilt from the race control messages (rebuild_track_status, rebuild_session_status in export scripts/common.py), with the same codes as FastF1: 1 AllClear, 2 Yellow, 4 SCDeployed, 5 Red, 6 VSCDeployed, 7 VSCEnding.
- trackStatus: reads the messages in order and keeps the state: SC / VSC / VSC ending / red flag until TRACK CLEAR, sectors under yellow until CLEAR IN TRACK SECTOR. Shown status = the most important one (Red > SC > VSC > VSC ending > Yellow > AllClear)
- sessionStatus: Started at 0, Aborted / Started again / Finished from SESSION ABORTED / SESSION STARTED / SESSION FINISHED (OpenF1) or red / chequered flag. Inactive, Finalised and Ends are not in the messages, so 2025 has only Started and Finished
- checked against the real FastF1 trackStatus 2020-2024: every SC, VSC and red flag within 1-2 s, all yellows in the race match. Restarts after a red flag also checked on OpenF1 Australia 2023 (3 red flags)

### drivers.json

- 2021: latifi: pitStops empty, no fastest lap
- 2022: sainz: pitStops empty, no fastest lap
- 2025: no data from fastF1

 _added added "redFlag" check in PIT TIMES->during a red flag, cars sit in the pit lane for many minutes, so pitLaneTime becomes huge_

 2025 missing from fastf1

| fastf1               | openf1         | actions on openf1              | 
|----------------------|----------------|--------------------------------|
| DriverId              | name_acronym   |mapped |
| lap end              | /       |date_start for next lap |
| lap end (last lap)   | /       |date_start+lap duration |
| tyreLife             | tyre_age_at_start  |tyre_age_at_start + (lap − lap_start) + 1 |
| pitOut              | pit_date   |pit date + lane_duration |
| trackStatus              | /race_control   |rebuilt flags and messages as Fastf1 codes |
| redFlag            | /race_control   |rebuilt flags from code 5 messages |



### telemetry

export scripts/export_telemetry.py, run after the race and drivers exports (it reads YEARrace.json and YEARdrivers.json)

- one file per driver so the page only loads the selected driver (~1 MB each, ~20 MB per year). Compact JSON, no indentation
- samples = car sensor samples, ~4 per second, ~300 per lap, for every year (2025 from OpenF1 has the same rate). X/Y = nearest position sample within 300 ms
- laps are cut with lapStart / lapEnd from YEARdrivers.json, so telemetry matches the other files
- Time = seconds from the lap start (race time = lapStart + Time), Distance = metres from the lap start integrated from the speed
- 2020-2024: FastF1 car_data + pos_data. 2025: OpenF1 /car_data + /location, one request per driver for the whole race
- Brake is 0/1 for every year (OpenF1 gives 0/100)
- checked: green-lap distance ~4860 m (track.json 4875 m), top speed of the fastest lap equal to the fastestLap telemetry in drivers.json
- the fastestLap telemetry in drivers.json has more samples (~620 per lap, FastF1 get_telemetry) than these files


## to do
