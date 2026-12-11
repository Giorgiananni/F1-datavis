# Imola F1 Explorer

Interactive visualization of the Formula 1 Emilia Romagna Grand Prix at Imola, 2020–2025
(no race in 2023: it was cancelled), for fans who know the sport and want to check what really decided a race.
Thirteen linked views on two pages: an **Overview** of one race (the whole field) and a **Comparison** of two to
four drivers, from the result down to the laps and corners where it was decided.

Data Visualization course project, Aarhus University, 2026, by Francesco Soru, Giorgia Nanni,
Gustav Magnus við Streym K Thomsen and Vladyslav Buzilov.

**Report**: [Imola_F1_Explorer_report.pdf](docs/Imola_F1_Explorer_report.pdf) · **Video**: [demo on YouTube](https://www.youtube.com/watch?v=JWff_cgjrJI)

Data comes from [FastF1](https://docs.fastf1.dev/) and the [OpenF1](https://openf1.org/) API, is exported once
by Python scripts into JSON files, and is drawn in the browser with D3 and Observable Plot.


## Quick start

**See the page** (data is already in the repo):

    python3 web/serve.py

then open http://localhost:8000/web/

**Re-export the data** (only needed after changing an export script):

    python3 -m venv .venv
    source .venv/bin/activate
    pip install -r requirements.txt

Run the scripts from the project root, in this order (later ones read the files written by earlier ones):

| Step | Script | Writes |
|---|---|---|
| 1 | `export_races.py`, `export_track.py` | `races.json`, `track.json` |
| 2 | `export_race202122.py`, `export_race24.py`, `export_race25.py` | `YEARrace.json` |
| 3 | `export_drivers.py` (2020–2024), `export_drivers2025.py` | `YEARdrivers.json` |
| 4 | `export_telemetry.py [years...]` | `YEAR/telemetry/DRIVERID.json` |
| 5 | `export_overtakes.py [years...]` | `YEAR/YEARovertakes.json` |
| 6 | `export_franken.py [years...]` | `YEAR/YEARfranken.json` |

    python "export scripts/export_race24.py"

The first run downloads everything (a few minutes); FastF1 and OpenF1 answers are cached in `cache/`
(not in git), so later runs work offline.


## Repository layout

    export scripts/      Python: FastF1 / OpenF1 -> JSON (common.py = shared helpers)
    data/imola/          the exported JSON, used by the page
    web/                 the page (see "Web page")
    docs/                the project report (PDF)
    exploration/         first weeks: scripts used to explore FastF1 and OpenF1 before the pipeline, and the
                         first data dump (data.json); not needed to run the page or the export
    cache/               FastF1 / OpenF1 download cache, created automatically, not in git
    requirements.txt     Python packages (fastf1 3.8.3, pandas, numpy, requests, requests-cache)


## Data files (data/imola/)

| File | Content |
|---|---|
| `races.json` | list of races: year, round, name, date, winner, drivers (id, abbreviation, name, team, number, position) |
| `track.json` | the Imola track, same for every year |
| `YEAR/YEARrace.json` | one race: results, weather, race control messages, track and session status |
| `YEAR/YEARdrivers.json` | every driver of that race: laps, stints, pit stops, fastest lap with telemetry |
| `YEAR/YEARovertakes.json` | every change of order between two cars, found in the telemetry |
| `YEAR/YEARfranken.json` | Combined best lap: the lap cut into corner pieces, every driver's time per piece, owner of every piece |
| `YEAR/telemetry/DRIVERID.json` | telemetry of every lap of one driver |

**track.json**: `name, location, country, lapLengthMeasured, rotation`,
`outline {x, y}` (positions along the fastest lap, 2024),
`corners [{X, Y, Number, Letter, Angle, Distance}]`,
`startFinish {x, y, angle}` (first point of the lap; angle = direction of travel in degrees),
`pitLane {driver, lap, x, y}` (car positions between pit entry and pit exit of a normal stop, VER lap 24 in 2024).

**YEARrace.json**: `year, round, name, date, raceStartUtc, totalLaps`,
`results [{DriverId, Abbreviation, FullName, TeamName, TeamColor, DriverNumber, GridPosition, Position, ClassifiedPosition, Status, Points, TotalTimeSeconds}]` (TeamColor = official team colour of that season, from FastF1),
`winnerFastestLap {driverId, name, lapNumber, lapTime, compound}`,
`weather {Time, AirTemp, Humidity, Pressure, Rainfall, TrackTemp, WindDirection, WindSpeed}` (one list per column),
`lapWeather {LapNumber, AirTemp, TrackTemp, Humidity, Rainfall, WindSpeed}` (one list per column),
`raceControlMessages [{Time, Category, Message, Status, Flag, Scope, Sector, RacingNumber, Lap}]`,
`trackStatus [{Time, Status, Message}]`, `sessionStatus [{Time, Status}]`.

**YEARdrivers.json**, keyed by driver id:
`laps [{lapNumber, lapTime, sector1, sector2, sector3, lapStart, lapEnd, position, stint, compound, tyreLife, freshTyre, pitIn, pitOut, trackStatus}]`,
`stints [{stint, compound, startLap, endLap, laps, tyreAgeStart, freshTyre}]`,
`pitStops [{stop, inLap, outLap, pitInTime, pitOutTime, pitLaneTime, redFlag, compoundBefore, compoundAfter, tyreAgeBefore, tyreAgeAfter}]`,
`fastestLap {lapNumber, lapTime, sector1, sector2, sector3, compound, tyreLife, deleted, telemetry}`.

**telemetry/DRIVERID.json**, keyed by lap number: `{Time, Speed, Throttle, Brake, nGear, RPM, DRS, Distance, X, Y}`.
Time = seconds from the lap start, Distance = metres from the lap start, Brake = 0/1.

**YEARovertakes.json**: `year, lapLength, overtakes [{time, lap, place, overtaking, overtaken, type, maxGap}]`.
time = seconds from the race start, lap = lap of the overtaking driver, place = where on the lap the order changed (share of the lap from the finish line, 0..1), maxGap = largest distance in metres
between the two cars while the new order lasts.
type: `track` (on track), `pit` (within 2 s of a pit stop of either driver), `neutralized` (SC, VSC or red flag),
`retirement` (the overtaken car had already stopped).
Method: every car is projected on a reference line (lap 10 of the first driver with clean X/Y); a new order counts
only if it lasts at least 1 s and the lead reaches one car length (5.5 m). From lap 2 on it finds 100% of the
OpenF1 `/overtakes` of 2024 (118/118) and 2025 (208/208), plus 6–7 events per race that OpenF1 does not list
(quick pass-and-repass swaps); lap 1 is not comparable, because OpenF1 starts from the first timing point.
Over the five races: 1 510 changes of order, 824 of them on track under green flag.

**YEARfranken.json**: `year, length, top, boot, greenLaps, pieces [{name, from, to, owner}], curveStep,
drivers {ID: {abbr, laps, best {lap, time}, piece [s], se [s], wins [share], curve [s]}}, ideal, idealRange [5 %, 95 %], bestLap {driver, lap, time}`.
Pieces run from the fastest point of one straight to the next (one corner or complex each, boundaries from the
winner's fastest lap). Green laps only (lap 2 on, track status 1, no pit in / out laps), drivers with at least 10.
Position on the lap comes from GPS projected on the track outline, not from Distance: Distance is integrated
speed and drifts by metres per lap, which made a first version 7 s too fast; GPS is noisier per lap but unbiased
(at the official sector lines it matches the sector times to 0.003 s on average, 0.11 s spread per lap).
piece = mean of the driver's `top` (5) fastest laps, se = its standard error, wins = share of `boot` (400)
re-samples of those laps in which the driver is quickest in that piece; ideal = sum of the lowest piece times;
curve = the driver's fastest lap as time against metres, one value every `curveStep` m (ghost race).

Track status codes (FastF1): 1 AllClear, 2 Yellow, 4 SCDeployed, 5 Red, 6 VSCDeployed, 7 VSCEnding.


## Time convention

All years use the same time axis:

- every relative time (`weather.Time`, `trackStatus.Time`, `sessionStatus.Time`, `lapStart`, `lapEnd`, `pitInTime`, `pitOutTime`)
  is in **seconds from the race start** (lights out = start of lap 1). Samples before the start are negative.
- `raceStartUtc` is the absolute race start (UTC). `raceControlMessages.Time` is an absolute UTC timestamp:
  seconds from the start = `Time - raceStartUtc`.
- Why: FastF1 times are relative to the start of the live timing feed, which is 33–62 minutes before the race
  and different every year, so the years could not be compared on one axis.
- Race start: first "Started" in the FastF1 session status (2020–2024), `date_start` of lap 1 in OpenF1 (2025).
  On 2024, where both exist, they agree within 1 ms (13:03:16.59 UTC).


## Data sources

FastF1 is the main source, but its live timing data is incomplete for the last two races:

- **2024**: no weather and no race control messages
- **2025**: only the results; no laps, total laps, weather, race control messages, track status,
  session status, car or position data

Those parts come from OpenF1; the 2025 track and session status exist nowhere and are rebuilt
from the race control messages.

| Data | 2020–2022 | 2024 | 2025 |
|---|---|---|---|
| results, `races.json`, `track.json` | FastF1 | FastF1 | FastF1 |
| race start, laps, fastest lap | FastF1 | FastF1 | OpenF1 (`/laps`, compound from `/stints`) |
| weather | FastF1 | OpenF1 (`/weather`) | OpenF1 (`/weather`) |
| race control messages | FastF1 | OpenF1 (`/race_control`) | OpenF1 (`/race_control`) |
| track / session status | FastF1 | FastF1 | rebuilt from the race control messages |
| drivers: laps, stints, pit stops | FastF1 | FastF1 | OpenF1 (`/laps`, `/stints`, `/pit`, `/position`, `/race_control`) |
| telemetry | FastF1 | FastF1 | OpenF1 (`/car_data`, `/location`) |

**OpenF1 → FastF1 format** (so every year has the same fields):

- weather: Time = seconds from the race start, rainfall as 0/1
- race control messages: driver number as text; `Status` does not exist in OpenF1 and is null
- 2025 laps: lap end = start of the next lap (last lap: start + duration); totalLaps = highest lap number
- 2025 drivers: driver id from the acronym; tyreLife = `tyre_age_at_start + (lap - lap_start) + 1`;
  pit out = pit date + lane duration

**Weather per lap** (`lapWeather`, same method for every year): values interpolated at the midpoint of each
lap of the winner; Rainfall = 1 if it rained at any point during the lap.

**2025 track / session status** (`rebuild_track_status`, `rebuild_session_status` in `common.py`):
the messages are read in order; SC / VSC / red flag last until TRACK CLEAR, yellow flags are tracked per sector,
and the strongest status wins (red > SC > VSC > yellow > clear). Session status has only Started and Finished
(Inactive, Finalised and Ends are not in the messages). Checked against the real FastF1 status of 2020–2024:
every SC, VSC and red flag within 1–2 s. Restarts after a red flag checked on OpenF1 Australia 2023.

**Telemetry**: one file per driver and race (~1 MB; 100 files, 112 MB in total), so the page loads only the selected driver.
Car sensor samples, ~4 per second (~350 per lap, about 2.06 million in total) for every year; X/Y = nearest position sample within 300 ms.
Laps are cut with `lapStart` / `lapEnd` from `YEARdrivers.json`. Checked: green-lap distance ~4860 m
(`track.json` 4875 m), fastest-lap top speed equal to `drivers.json`. The `fastestLap.telemetry` in
`drivers.json` has more samples (~620 per lap, FastF1 `get_telemetry`).


## Known gaps

- 2021 Latifi and 2022 Sainz: one lap only, no pit stops and no fastest lap (both retired on lap 1)
- 2025 telemetry: no data for the retirement laps of Antonelli (lap 45) and Ocon (lap 28)
- 2025 session status: only Started and Finished
- `raceControlMessages.Status`: null in 2024 and 2025 (not in OpenF1)
- pit stops under a red flag have a very long `pitLaneTime`; they are marked with `redFlag: true`
- 2022 telemetry: 37 samples (of ~400 000) without X/Y


## Web page (web/)

Static page, no Node and no backend: the browser downloads the JSON files and draws everything.
D3 7.9 and Observable Plot 0.6.16 are imported from the jsDelivr CDN.

`web/serve.py` is `python3 -m http.server` plus a no-cache header: with the plain server the browser keeps
old JS / JSON for a while, so edits and re-exported data do not show up on reload. Another port:
`python3 web/serve.py 8001`.

**How the page loads data** (each file is downloaded once, only when needed):

1. page opens → `races.json` (year selector) and `track.json` (track map)
2. year selected → `YEARrace.json` and `YEARdrivers.json`: results, positions by lap, track status, weather by lap;
   the driver selector is filled from the results (default: the winner)
3. driver and lap selected → `telemetry/DRIVERID.json`: the lap drawn on the track map, coloured by speed,
   and the weather of that lap (default lap: the driver's fastest lap)
4. a click on a chart or the lap slider changes the selection, and every view redraws

```
web/
  serve.py            local server without browser caching
  index.html          header (year, driver, lap selection) and one card per view
  css/style.css
  js/
    main.js           fills the selectors, keeps the selection valid, redraws all views; menu button at the top left: a side panel listing the cards of the open page (built from their titles) that pushes the page right
    state.js          shared selection {page, year, driver, lap, drivers, range, pick}, kept in the URL
                      (?page=compare&year=2024&driver=hamilton&lap=12&drivers=hamilton,norris&range=10,40&pick=23);
                      drivers = the 2–4 compared drivers, range = laps zoomed in Gaps & tyres, pick = lap clicked there
    data.js           loads and caches the JSON files
    lib.js            D3 + Plot imports, track status colours, latestOnly helper
    views/            one file per card, named after the card title (Overview page first, then Comparison, in page order)
      track.js        Track & weather, track map (D3): corners, start/finish, pit lane, selected lap coloured by speed
      weather.js      Track & weather, weather of the selected lap above the track map
      results.js      Results table, click a row = select driver
      overtakes.js    Overtakes (D3, Overview page): per driver, passes made (right) and suffered (left) on one shared scale,
                      thin inner bar = the difference; buttons choose the kinds counted (track, pits, SC/VSC, DNF) and the sort order;
                      click a driver = select them
      combinedBestLap.js  Combined best lap (D3, Overview page): track map cut into corner pieces coloured by their owner,
                      faded when the owner wins under half of the re-samples; team colours toned down, selected driver stronger,
                      ghost race against their fastest lap; hover = ranking of the piece
      positionsByLap.js  Positions by lap (Plot) from the grid (x = 0, pit lane starters at the back), SC / VSC / red flag bands, click = select driver and lap
      factorCorrelation.js  Factor correlation (D3, Overview page): parallel coordinates, one line per driver across Grid, First stint,
                      Pit stops, Avg pit lane (broken axis), Pit swaps net, Places gained, Finish; selected driver on top,
                      hover a line = every value, click a line or a driver code = select that driver
      weatherTyres.js Weather & tyres (Plot, Overview page): temperature, humidity, wind and share of the cars on each compound,
                      stacked on one lap axis, rain as a background column; fixed y scales so the years compare;
                      hover = one tooltip with every value, click = select the lap; the selected driver's tyre on the selected lap is highlighted
      pitTimes.js     Pit times (D3, Overview page): pit lane time of every stop by lap, full scale break (typical stops in a framed,
                      zoomed box, outliers in their own boxes, stops over 60 s as arrows), SC / VSC / red flag bands;
                      selected driver highlighted, a Teammate switch adds the other driver of the same team, click a dot = select that driver
      carProximity.js Car-to-car proximity (D3, Overview page): laps each driver spent less than 1 s behind another car and with one
                      less than 1 s behind, arcs = who followed whom, cost = lap time lost against their own clean-air pace;
                      hover a driver = their arcs, click = select them and pin their arcs (click again or on empty space to unpin), click an arc = the pair in Comparison
      telemetryStrip.js  Telemetry strip (Plot, Comparison page): fastest laps of the reference (A) and one chosen driver (B)
                      against distance: speed, throttle, brake zones, running gap (time B - time A at the same point);
                      corner numbers on the x axis, one hover cursor through all rows; a Passes row and, on the right, a track map of where A and B passed each other over the whole race (dot in the colour of who passed), with a car that follows the cursor;
                      hovering a dot moves the strip cursor there; choice of kinds shown, counts and field average below
      gapsTyres.js    Gaps & tyres (Plot): 2–4 drivers vs a reference, cumulative gap or lap time drawn as a scale-stack bar chart (Hlawatsch et al., EuroVis 2013: each driver row split into linear bands such as 0–2 s and 0–50 s, scales picked per driver; only red-flag laps left out), race status lane, pit stops, brush to zoom, tooltip on every lap; its driver buttons sit in the page header (#compare-drivers) so they stay visible on the whole Comparison page
      unrolledLap.js  Unrolled lap (Plot, Comparison page): the lap laid out flat, one row per compared driver, each 50 m cell
                      coloured by the time gained or lost on the reference; default = average of the comparable laps in the
                      Gaps & tyres zoom, a lap clicked there = that lap alone
      stintTrends.js  Stint trends (D3, Comparison page): lap times of the compared drivers (reference first), each stint split into
                      straight segments by changepoint detection; dashed lines = cliff (slope up), pace up or other change;
                      one cursor through all panels (hover = same lap everywhere); follows the Gaps & tyres zoom, click a lap = pick it
```

**Adding a view**: create `views/NAME.js` (NAME = the card title in camelCase) exporting `createNAME(el)` that returns
`latestOnly(async (state, isCurrent) => {...})`; load data with `data.js`, draw into `el`, call `setState({...})`
on clicks. Then add a card in `index.html` and the view in `main.js`.

## References

Papers whose methods are used in the views:

- **Gaps & tyres** (`gapsTyres.js`): M. Hlawatsch, F. Sadlo, M. Burch, D. Weiskopf. *Scale-Stack Bar Charts*. Computer Graphics Forum 32(3), EuroVis 2013. doi:10.1111/cgf.12105. Scale-stack bars with negative values below zero; as in fig. 3c, a bar fills every band it overflows and is drawn to scale in the bands it fits. Scale ranges: own choice (highest mean bar height, up to 3 scales per sign) instead of the paper's greedy merge.
- **Factor correlation** (`factorCorrelation.js`): R. Thorsøe, P. Locher, H. Rathish, H.-J. Schulz. *A Framework for Axis Breaks in Charts*. VMV 2024. doi:10.2312/vmv.20241198. Broken "Avg pit lane" axis: dynamic optimisation of the squared skew (φ = 0.9), data size scaling, nice bounds (w = 0.9).
- **Pit times** (`pitTimes.js`): W. S. Cleveland. *Graphical Methods for Data Presentation: Full Scale Breaks, Dot Charts, and Multibased Logging*. The American Statistician 38(4), 1984, 270–280. doi:10.1080/00031305.1984.10483224. Full scale break: the typical stops (inside the Tukey fences) in their own framed panel, outliers in separate panels with a gap between them.
- **Stint trends** (`stintTrends.js`): R. Killick, P. Fearnhead, I. A. Eckley. *Optimal Detection of Changepoints With a Linear Computational Cost*. Journal of the American Statistical Association 107(500), 2012, 1590–1598. doi:10.1080/01621459.2012.737745. Changepoints inside each stint (optimal partitioning with a BIC-like penalty, the optimum PELT finds).
- **Car-to-car proximity** (`carProximity.js`): idea of an exposure / contact network from M. Salathé et al. *A high-resolution human contact network for infectious disease transmission*. PNAS 107(51), 2010. Contact = crossing the line less than 1 s behind another car.
