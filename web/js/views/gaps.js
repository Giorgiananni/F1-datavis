// Gaps to the best-placed of 4 drivers, one bar per lap coloured by compound.
import { d3, Plot, NEUTRALISATION, latestOnly } from "../lib.js";
import { loadRace, loadDrivers, isRetired, fastestLapOf } from "../data.js";
import { neutralisations } from "./positions.js";
import { setState } from "../state.js";

const COMPOUND = {
    SOFT: "#da291c",
    MEDIUM: "#ffd12e",
    HARD: "#f2f2f2",
    INTERMEDIATE: "#1b9e77",
    WET: "#0067ad",
};

const COLOR = {domain: Object.keys(COMPOUND), range: Object.values(COMPOUND)};

const STATUS_CODE = {SC: "4", VSC: "6", RED: "5"};

const LABEL = {LAP1: "Start", RESTART: "Restart", PIT: "Pit stop"};

// Race status lane: our Start/Restart plus Vlad's neutralisation colours and names.
const STATUS_COLOR = {
    Start: "#c9b8e6",
    Restart: "#9f88d1",
    ...Object.fromEntries(Object.values(NEUTRALISATION).map((n) => [n.name, n.color])),
};
const STATUS_ORDER = Object.keys(STATUS_COLOR);

export function createGaps(el) {
    let chosen = null;
    let ref = null;
    let mode = "cum"; // "cum" | "lap"
    let chosenYear = null;
    let lastDriver = null;
    const update = latestOnly(async (state, isCurrent) => {
        const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
        if (!isCurrent()) return;

        if (state.year !== chosenYear) {
            chosen = race.results.slice(0, 4).map((r) => r.DriverId);
            ref = null;
            chosenYear = state.year;
            lastDriver = null;
        }

        if (state.driver !== lastDriver) {
            lastDriver = state.driver;
            ref = state.driver;
            if (!chosen.includes(ref)) {
                if (chosen.length === 4) {
                const worst = race.results.map((r) => r.DriverId).filter((id) => chosen.includes(id)).at(-1);
                chosen = chosen.filter((id) => id !== worst);
                }   
                chosen = [...chosen, ref];
            }
        }

        const order = race.results.map((r) => r.DriverId).filter((id) => chosen.includes(id));
        const refId = chosen.includes(ref) ? ref: order[0];
        const ids = [refId, ...order.filter((id) => id !== refId)];

        const rows = gapRows(drivers, ids);

        const leaderLaps = drivers[race.results[0].DriverId].laps;
        const neutral = neutralisations(race.trackStatus, leaderLaps);
        const lane = [
            {name: "Start", from: 1, to: 2},
            ...neutral,
            ...neutral.filter((b) => b.name === NEUTRALISATION["5"].name).map((b) => ({name: "Restart", from: b.to, to: b.to + 1})),
        ];

        const laneCells = lane.flatMap((b) => d3.range(b.from, b.to).map((lap) => ({...b, lap})));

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

        const isLap = mode === "lap";
        const others = rows.filter((r) => r.id !== ids[0]);

        const refStops = drivers[ids[0]].laps.filter(isStop).map((l) => l.lapNumber + 1);

        const ownStops = ids.slice(1).flatMap((id) => drivers[id].laps.filter(isStop).map((l) => ({id, lap: l.lapNumber + 1})));

        const strip = Plot.plot({
            width: W,
            height: 50,
            ...MARGIN,
            x: {...X, axis: null},
            fy: {domain: [ids[0]], label: null, axis: "right", tickFormat: (id) => `${abbr[id]} (ref)`,},
            color: COLOR,
            marks: [
                Plot.rect(rows.filter((r) => r.id === ids[0]), {x1: "lap", x2: (r) => r.lap + 1, fy: "id", fill: "compound", stroke: "#333", strokeWidth: 0.75}),
                Plot.ruleX(refStops, {
                    fy: () => ids[0], stroke: "#000", strokeWidth: 2.5,
                    insetTop: -5, insetBottom: -5,
                }),
            ]
        });

        const laneP = Plot.plot({
            width: W,
            height: 40, marginTop: 12, marginBottom: 12,
            ...MARGIN,
            x: {...X, axis: null},
            fy: {domain: ["status"], label: null, axis: "right", tickFormat: () => "Race status"},
            marks: [
                Plot.rect(d3.range(1, race.totalLaps + 1), {
                    x1: (lap) => lap, x2: (lap) => lap + 1, fy: () => "status",
                    fill: "none", stroke: "#e2e2e0", strokeWidth: 0.75,
                }),
                Plot.rect(laneCells, {
                    x1: "lap", x2: (c) => c.lap + 1, fy: () => "status",
                    fill: (c) => STATUS_COLOR[c.name], stroke: "#333", strokeWidth: 0.75,
                    title: (c) => `${c.name} · lap ${c.from}` + (c.to - c.from > 1 ? `–${c.to - 1}` : ""),
                }),
            ],
        });

        const statusNames = STATUS_ORDER.filter((n) => lane.some((b) => b.name === n));
        const statusLegend = Plot.legend({
            color: {domain: statusNames, range: statusNames.map((n) => STATUS_COLOR[n])},
        });

        const reasonText = (r) => r.reason === "REF_PIT" ? `${abbr[ids[0]]} pit stop` : NEUTRALISATION[STATUS_CODE[r.reason]]?.name ?? LABEL[r.reason];
        const excluded = others.filter((r) => !r.comparable);

        const plot = Plot.plot({
            width: W,
            height: (ids.length - 1) * 80 + 40,
            ...MARGIN,
            x: { ...X, label: "Lap" },
            y: { label: isLap ? "Lap time vs ref (s) · + slower, - faster" : "Gap to ref (s) · + behind, - ahead", grid: true, ticks: 4},
            fy: { domain: ids.slice(1), label: null, tickFormat: (id) => abbr[id],},
            color: COLOR,
            marks: [
                Plot.rect(isLap ? excluded : excluded.filter((r) => r.reason === "RED"), {
                    x1: "lap", x2: (r) => r.lap + 1,
                    fy: "id", fill: "#f1f1ef",
                    title: (r) => `Lap ${r.lap} · ${reasonText(r)}` + (r.lapDelta == null ? "" : ` · ${r.lapDelta.toFixed(1)} s`),
                }),
                Plot.rectY(isLap ? others.filter((r) => r.comparable) : others.filter((r) => r.reason !== "RED"), {
                    x: "lap", interval: 1, 
                    y: isLap ? "lapDelta" : "gap", 
                    fy: "id", fill: "compound", stroke: "#333", strokeWidth: 0.75,
                    }),
                Plot.ruleY([0]),
                Plot.ruleX(ownStops, {x: "lap", fy: "id", stroke: "#000", strokeWidth: 2.5}),
                Plot.ruleX(refStops, {stroke: "#000", strokeWidth: 1.2, strokeDasharray: "4,3"}),
            ],
        });

        const pickRef = (id) => {
            const laps = drivers[id].laps.map((l) => l.lapNumber);
            const lap = laps.includes(state.lap) ? state.lap : fastestLapOf(drivers[id]) ?? laps[0];
            setState({ driver: id, lap });
        };

        const picker = driverPicker(race, abbr, chosen, refId,
            (next) => {
                chosen = next;
                if (next.includes(refId)) update(state);
                else pickRef(race.results.map((r) => r.DriverId).find((id) => next.includes(id)));
            },
            pickRef);
        const toggle = modeToggle(mode, (next) => {mode = next; update(state);});
        const legends = document.createElement("div");
        legends.className = "legends";
        legends.append(
            legendRow("Tyre", legend),
            legendRow("Race status", statusLegend),
            legendRow("Pit stop", pitKey(abbr[ids[0]])),
        );
        el.replaceChildren(picker, toggle, legends, strip, laneP, plot);
    });
    return update;
}

function gapRows(drivers, ids) {
  const refLaps = new Map(drivers[ids[0]].laps.map((l) => [l.lapNumber, l]));
  const rows = [];
  for (const id of ids) {
    let prevGap = null;
    let prevReason = null;
    for (const l of drivers[id].laps) {
        const r = refLaps.get(l.lapNumber);
        if (r == null || r.lapEnd == null || l.lapEnd == null) {
            prevGap = null;
            prevReason = null;
            continue;
        }
        const gap = l.lapEnd - r.lapEnd;
        const reason = notComparable(l, r, prevGap, prevReason);

        rows.push({
            id,
            lap: l.lapNumber,
            gap,
            lapDelta: prevGap == null ? null : gap - prevGap,
            compound: l.compound,
            trackStatus: l.trackStatus,
            reason,
            comparable: reason == null,
        });
        prevGap = gap;
        prevReason = reason;
    }
  }
  
  return rows;
}

function isPit(lap) {
    return lap.pitIn != null || lap.pitOut != null;
}

// A real pit stop: entering the pit lane, except during a red flag (the whole field is parked there).
function isStop(lap) {
    return lap.pitIn != null && !(lap.trackStatus ?? "").includes("5");
}

// Why a lap can't be compared with the reference, or null if it can.
function notComparable(lap, refLap, prevGap, prevReason) {
    if (prevGap == null) return "LAP1";
    const status = (lap.trackStatus ?? "") + (refLap.trackStatus ?? "");
    if (status.includes("5")) return "RED";
    if (prevReason === "RED") return "RESTART";
    if (status.includes("4")) return "SC";
    if (status.includes("6") || status.includes("7")) return "VSC";
    if (isPit(lap)) return "PIT";
    if (isPit(refLap)) return "REF_PIT";
    return null;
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

// Two buttons to switch between cumulative gap and per-lap time; calls onChange with the new mode.
function modeToggle(mode, onChange) {
    const box = document.createElement("div");
    box.className = "gap-picker";
    for (const [value, label] of [["cum", "Gap to ref"], ["lap", "Lap time"]]) {
        const on = value === mode;
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", on);
        b.addEventListener("click", () => {onChange(value)});
        box.append(b);
    }
    return box;
}

// A legend with its title above.
function legendRow(title, node) {
    const row = document.createElement("div");
    row.className = "legend-row";
    const t = document.createElement("span");
    t.className = "legend-title";
    t.textContent = title;
    row.append(t, node);
    return row;
}

// Key for the pit lines: solid = the driver's own stop, dashed = the reference's.
function pitKey(refAbbr) {
    const box = document.createElement("div");
    box.className = "pit-key";
    const line = (width, dash) =>
        `<svg width="12" height="14"><line x1="6" x2="6" y1="0" y2="14" stroke="#000" stroke-width="${width}" stroke-dasharray="${dash}"/></svg>`;
    box.innerHTML = `<span>${line(2.5, "none")} Own pit stop</span><span>${line(1.2, "4,3")} ${refAbbr} pit stop (reference)</span>`;
    return box;
}