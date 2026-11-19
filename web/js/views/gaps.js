// Gaps to the best-placed of 4 drivers, one bar per lap coloured by compound.
import { d3, Plot, latestOnly } from "../lib.js";
import { loadRace, loadDrivers } from "../data.js";

export function createGaps(el) {
  return latestOnly(async (state, isCurrent) => {
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    const ids = race.results.slice(0, 4).map((r) => r.DriverId);
    const rows = gapRows(drivers, ids);
    console.table(rows.filter((r) => r.lap > 55));
    el.textContent = `${rows.length} rows`;
  })
};

function gapRows(drivers, ids) {
  const refEnd = new Map(drivers[ids[0]].laps.map((l) => [l.lapNumber,l.lapEnd]));
  const rows = [];
  for (const id of ids) {
    for (const l of drivers[id].laps) {
        const ref = refEnd.get(l.lapNumber);
        if (ref == null || l.lapEnd == null) continue;
        rows.push({
            id,
            lap: l.lapNumber,
            gap: l.lapEnd - ref,
            compound: l.compound,
            pit: l.pitIn != null || l.pitOut != null,
            trackStatus: l.trackStatus,
        });
    }
  }
  
  return rows;
}