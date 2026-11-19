// Gaps to the best-placed of 4 drivers, one bar per lap coloured by compound.
import { d3, Plot, latestOnly } from "../lib.js";
import { loadRace, loadDrivers, isRetired } from "../data.js";

const COMPOUND = {
    SOFT: "#da291c",
    MEDIUM: "#ffd12e",
    HARD: "#f2f2f2",
    INTERMEDIATE: "#1b9e77",
    WET: "#0067ad",
};

const COLOR = {domain: Object.keys(COMPOUND), range: Object.values(COMPOUND)};


export function createGaps(el) {
    let chosen = null;
    let ref = null;
    let chosenYear = null;
    const update = latestOnly(async (state, isCurrent) => {
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    if (state.year !== chosenYear) {
        chosen = race.results.slice(0, 4).map((r) => r.DriverId);
        ref = null;
        chosenYear = state.year;
    }

    const order = race.results.map((r) => r.DriverId).filter((id) => chosen.includes(id));
    const refId = chosen.includes(ref) ? ref: order[0];
    const ids = [refId, ...order.filter((id) => id !== refId)];

    const rows = gapRows(drivers, ids);
    const used = new Set(rows.map((r) => r.compound));
    const domain = Object.keys(COMPOUND).filter((c) => used.has(c));
    const range = domain.map((c) => COMPOUND[c]);
    const abbr = Object.fromEntries(race.results.map((r) => [r.DriverId,r.Abbreviation]));
    const W = el.clientWidth || 900;
    const MARGIN = {marginLeft: 50, marginRight: 70};
    const X = {domain: [1, race.totalLaps + 1]};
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
        y: { label: "Gap to ref (s) · + behind, - ahead", grid: true, ticks: 4},
        fy: { domain: ids.slice(1), label: null, tickFormat: (id) => abbr[id],},
        color: COLOR,
        marks: [
            Plot.rectY(rows.filter((r) => r.id !== ids[0]), { x: "lap", interval: 1, y: "gap", fy: "id", fill: "compound", stroke: "#333", strokeWidth: 0.75}),
            Plot.ruleY([0]),
        ],
    });
    const picker = driverPicker(race, abbr, chosen, refId, 
        (next) => {chosen = next; update(state);},
        (next) => {ref = next; update(state);});
    el.replaceChildren(picker,legend,strip, plot);
    });
    return update;
}

function gapRows(drivers, ids) {
  const refEnd = new Map(drivers[ids[0]].laps.map((l) => [l.lapNumber,l.lapEnd]));
  const rows = [];
  for (const id of ids) {
    for (const l of drivers[id].laps) {
        const refLapEnd = refEnd.get(l.lapNumber);
        if (refLapEnd == null || l.lapEnd == null) continue;
        rows.push({
            id,
            lap: l.lapNumber,
            gap: l.lapEnd - refLapEnd,
            compound: l.compound,
            pit: l.pitIn != null || l.pitOut != null,
            trackStatus: l.trackStatus,
        });
    }
  }
  
  return rows;
}

// Row of driver buttons: 2 to 4 can be on; calls onChange with the new list.
function driverPicker(race, abbr, chosen, refId, onChange, onRef) {
    const box = document.createElement("div");
    box.className = "gap-picker";
    for (const r of race.results) {
        const id = r.DriverId;
        const on = chosen.includes(id);
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = abbr[id];
        b.classList.add("name");
        b.classList.toggle("on", on);
        b.style.setProperty("--team", r.TeamColor);
        b.classList.toggle("dnf", isRetired(r));
        b.title = `${r.FullName} · ${r.TeamName} · ${isRetired(r) ? r.Status : `P${r.Position}`}`;
        b.setAttribute("aria-pressed", on);
        b.disabled = (on && chosen.length === 2) || (!on && chosen.length === 4);
        b.addEventListener("click", () => {
            onChange(on ? chosen.filter((x) => x!==id) : [...chosen,id]);
        });
        if (!on) {box.append(b); continue;}
        
        const isRef = id ===refId;
        const pin = document.createElement("button");
        pin.type = "button";
        pin.className = "pin";
        pin.classList.toggle("isref",isRef);
        pin.textContent = isRef ? "●" : "○";
        pin.title = isRef ? `${abbr[id]} is the reference` : `Use ${abbr[id]} as reference`;
        pin.setAttribute("aria-label", pin.title);
        pin.addEventListener("click", () => onRef(id));

        const group = document.createElement("span");
        group.className = "split";
        group.append(b,pin);
        box.append(group);
    }
    return box;
}