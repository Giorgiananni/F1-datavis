// Gaps to the best-placed of 4 drivers, one bar per lap coloured by compound.
import { d3, Plot, latestOnly } from "../lib.js";
import { loadRace, loadDrivers } from "../data.js";

const COMPOUND = {
    SOFT: "#da291c",
    MEDIUM: "#ffd12e",
    HARD: "#f2f2f2",
    INTERMEDIATE: "#1b9e77",
    WET: "#0067ad",
};

export function createGaps(el) {
  return latestOnly(async (state, isCurrent) => {
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    const ids = race.results.slice(0, 4).map((r) => r.DriverId);
    const rows = gapRows(drivers, ids);
    const used = new Set(rows.map((r) => r.compound));
    const domain = Object.keys(COMPOUND).filter((c) => used.has(c));
    const range = domain.map((c) => COMPOUND[c]);
    const abbr = Object.fromEntries(race.results.map((r) => [r.DriverId,r.Abbreviation]));
    const W = el.clientWidth || 900;
    const MARGIN = {marginLeft: 50, marginRight: 70};
    const X = {domain: [1, race.totalLaps + 1]};
    const COLOR = {domain: Object.keys(COMPOUND), range: Object.values(COMPOUND)}
    const legend = Plot.legend({
        color: {domain,range}
    });
    const strip = Plot.plot({
        width: W,
        height: 50,
        ...MARGIN,
        x: {...X, axis: null},
        fy: {domain: [ids[0]], label: null, axis: "right", tickFormat: (id) => `${abbr[id]} (ref)`,},
        color: COLOR,
        marks: [
            Plot.rect(rows.filter((r) => r.id === ids[0]), {x1: "lap", x2: (r) => r.lap + 1, fy: "id", fill: "compound", stroke: "#333", strokeWidth: 0.75})
        ]
    });
    const plot = Plot.plot({
        width: W,
        height: (ids.length - 1) * 80 + 40,
        ...MARGIN,
        x: { ...X, label: "Lap" },
        y: { label: "Gap (s)", grid: true },
        fy: { domain: ids.slice(1), label: null, tickFormat: (id) => abbr[id],},
        color: COLOR,
        marks: [
            Plot.rectY(rows.filter((r) => r.id !== ids[0]), { x: "lap", interval: 1, y: "gap", fy: "id", fill: "compound", stroke: "#333", strokeWidth: 0.75}),
            Plot.ruleY([0]),
        ],
    });

    el.replaceChildren(legend,strip, plot);
    });
}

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