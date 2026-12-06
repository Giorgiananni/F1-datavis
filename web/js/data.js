// JSON loading: every file is fetched once and cached.

const DATA = new URL("../../data/imola/", import.meta.url);
const cache = new Map();

function load(path) {
  if (!cache.has(path)) {
    // "no-cache": the browser re-checks the file, so re-exported data shows up on reload
    const promise = fetch(new URL(path, DATA), { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
      return r.json();
    });
    promise.catch(() => cache.delete(path));
    cache.set(path, promise);
  }
  return cache.get(path);
}

export const loadRaces = () => load("races.json");
export const loadTrack = () => load("track.json");
export const loadRace = (year) => load(`${year}/${year}race.json`);
export const loadDrivers = (year) => load(`${year}/${year}drivers.json`);
export const loadTelemetry = (year, driver) => load(`${year}/telemetry/${driver}.json`);
export const loadOvertakes = (year) => load(`${year}/${year}overtakes.json`);
export const loadFranken = (year) => load(`${year}/${year}franken.json`);

// Leader's lap at time t (s from race start); in a gap between laps (red flag) the next lap.
export function lapAtTime(leaderLaps, t) {
  const lap = leaderLaps.find((l) => t < l.lapEnd);
  return (lap ?? leaderLaps[leaderLaps.length - 1]).lapNumber;
}

// Did not finish: any status other than Finished / +N Lap(s) / Lapped (a late retirement can still be classified).
export function isRetired(result) {
  return !/^(Finished|Lapped|\+\d+ Laps?)$/.test(result.Status);
}

export function fastestLapOf(driverData) {
  return driverData?.fastestLap?.lapNumber ?? null;
}

// The wanted lap if this driver ran it, otherwise their fastest lap (or their first).
export function validLap(driverData, lap) {
  const laps = driverData.laps.map((l) => l.lapNumber);
  return laps.includes(lap) ? lap : fastestLapOf(driverData) ?? laps[0];
}
