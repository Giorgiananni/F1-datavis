// Gaps to the best-placed of 4 drivers, one bar per lap coloured by compound.
import { d3, Plot, NEUTRALISATION, STATUS_ORDER, latestOnly, cssColor, tyreColors, statusColors } from "../lib.js";
import { loadRace, loadDrivers, isRetired, validLap } from "../data.js";
import { neutralisations } from "./positions.js";
import { setState, MAX_DRIVERS } from "../state.js";

const STATUS_CODE = {SC: "4", VSC: "6", RED: "5"};

const LABEL = {LAP1: "Start", RESTART: "Restart", PIT: "Pit stop"};

export function createGaps(el, pickerEl) {
    let mode = "cum"; // "cum" | "lap"
    let clickTimer = null, pickBefore = null;
    const update = latestOnly(async (state, isCurrent) => {
        const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
        if (!isCurrent()) return;
        const COMPOUND = tyreColors(); // from the --tyre-* variables in css/style.css
        const COLOR = {domain: Object.keys(COMPOUND), range: Object.values(COMPOUND)};
        // race status lane: Start/Restart plus the neutralisations, from the --status-* variables
        const STATUS_COLOR = statusColors();
        const refId = state.driver;
        const chosen = race.results.map((r) => r.DriverId)
            .filter((id) => id === refId || state.drivers.includes(id));
        const ids = [refId, ...chosen.filter((id) => id !== refId)];

        const range = state.range;
        const [from, to] = range ?? [1, race.totalLaps];
        const inView = (lap) => lap >= from && lap <= to;
        const inX = (x) => x > from && x <= to + 1;
        const rows = gapRows(drivers, ids).filter((r) => inView(r.lap));
        const leaderLaps = drivers[race.results[0].DriverId].laps;
        const neutral = neutralisations(race.trackStatus, leaderLaps);
        const lane = [
            {name: "Start", from: 1, to: 2},
            ...neutral,
            ...neutral.filter((b) => b.name === NEUTRALISATION["5"].name).map((b) => ({name: "Restart", from: b.to, to: b.to + 1})),
        ];

        const laneCells = lane.flatMap((b) => d3.range(b.from, b.to).map((lap) => ({...b, lap}))).filter((c) => inView(c.lap));
        
        const used = new Set(rows.filter((r) => r.reason !== "REF_OUT").map((r) => r.compound));
        const domain = Object.keys(COMPOUND).filter((c) => used.has(c));
        const colors = domain.map((c) => COMPOUND[c]);
        const abbr = Object.fromEntries(race.results.map((r) => [r.DriverId,r.Abbreviation]));
        const W = el.clientWidth || 900;
        const MARGIN = {marginLeft: 50, marginRight: 70};
        const X = {domain: [from, to + 1]};
        const legend = Plot.legend({
            color: {domain,range: colors}
        });

        const isLap = mode === "lap";
        const others = rows.filter((r) => r.id !== ids[0]);

        const refStops = drivers[ids[0]].laps.filter(isStop).map((l) => l.lapNumber + 1).filter(inX);

        const ownStops = ids.slice(1).flatMap((id) => drivers[id].laps.filter(isStop).map((l) => ({id, lap: l.lapNumber + 1}))).filter((s) => inX(s.lap));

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
                    fy: () => ids[0], stroke: "#000", strokeWidth: 2.5, strokeDasharray: "4,3",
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
                Plot.rect(d3.range(from, to + 1), {
                    x1: (lap) => lap, x2: (lap) => lap + 1, fy: () => "status",
                    fill: "none", stroke: cssColor("--line"), strokeWidth: 0.75,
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

        const reasonText = (r) => r.reason === "REF_PIT" ? `${abbr[ids[0]]} pit stop`
            : r.reason === "REF_OUT" ? `${abbr[ids[0]]} retired`
            : NEUTRALISATION[STATUS_CODE[r.reason]]?.name ?? LABEL[r.reason];

        const isBar = (r) => isLap ? r.comparable : r.reason !== "RED" && r.reason !== "REF_OUT";

        const refAbbr = abbr[ids[0]];
        const fmtTime = (s) => s == null ? "–" : `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, "0")}`;
        const signed = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(3)} s`;
        const tipText = (r) => r.retired ? `${abbr[r.id]} · lap ${r.lap}\nRetired` : [
            `${abbr[r.id]} · lap ${r.lap}` + (r.position == null ? "" : ` · P${r.position}`),
            !isBar(r)
                ? `Not compared: ${reasonText(r)}`
                : isLap
                ? `Lap time vs ${refAbbr}  ${signed(r.lapDelta)} (${r.lapDelta >= 0 ? "slower" : "faster"})`
                : `Gap to ${refAbbr}  ${signed(r.gap)} (${r.gap >= 0 ? "behind" : "ahead"})`,
            `Lap time  ${fmtTime(r.lapTime)}  (${refAbbr} ${fmtTime(r.refLapTime)})`,
            `Tyre  ${r.compound}` + (r.tyreLife == null ? "" : ` · ${r.tyreLife} laps old`),
        ].join("\n");

        const retired = ids.slice(1).flatMap((id) => {
            const last = d3.max(drivers[id].laps, (l) => l.lapNumber) ?? 0;
            return d3.range(last + 1, race.totalLaps + 1).filter(inView).map((lap) => ({ id, lap, retired: true }));
        });
        const H = (ids.length - 1) * 80 + 40;
        const plot = Plot.plot({
            width: W,
            height: H,
            ...MARGIN,
            x: { ...X, label: "Lap", labelAnchor: "left", ticks: d3.ticks(from, to + 1, 10).filter(Number.isInteger), tickFormat: "d" },
            y: { label: isLap ? "Lap time vs ref (s) · + slower, - faster" : "Gap to ref (s) · + behind, - ahead", grid: true, ticks: 4},
            fy: { domain: ids.slice(1), label: null, tickFormat: (id) => abbr[id],},
            color: COLOR,
            marks: [
                Plot.rect(others.filter((r) => !isBar(r)), {
                    x1: "lap", x2: (r) => r.lap + 1,
                    fy: "id", fill: "#f1f1ef",
                }),
                Plot.rectY(others.filter(isBar), {
                    x: "lap", interval: 1,
                    y: isLap ? "lapDelta" : "gap",
                    fy: "id", fill: "compound", stroke: "#333", strokeWidth: 0.75,
                }),
                Plot.ruleY([0]),
                Plot.ruleX(ownStops, {x: "lap", fy: "id", stroke: "#000", strokeWidth: 2.5}),
                Plot.ruleX(refStops, {stroke: "#000", strokeWidth: 2.5, strokeDasharray: "4,3"}),
                Plot.tip([...others, ...retired], Plot.pointerX({
                    x: (r) => r.lap + 0.5,
                    y: (r) => r.retired || !isBar(r) ? 0 : (isLap ? r.lapDelta : r.gap),
                    fy: "id",
                    title: tipText,
                    maxRadius: Infinity,
                })),
            ],
        });
        // Brush on the chart: drag over some laps to zoom in.
        const sx = plot.scale("x");
        const brush = d3.brushX()
            .extent([[MARGIN.marginLeft, 0], [W - MARGIN.marginRight, H - 30]])
            .on("end", ({selection, sourceEvent}) => {
                if (!selection) {
                    if (!sourceEvent) return;
                    if (sourceEvent.detail >= 2) {
                        clearTimeout(clickTimer);
                        clickTimer = null;
                        drawOutline(pickBefore);
                        setState({ range: null, pick: pickBefore });
                        return;
                    }
                    pickBefore = state.pick;
                    const lap = Math.floor(sx.invert(d3.pointer(sourceEvent, plot)[0]));
                    const next = state.pick === lap ? null : lap;
                    drawOutline(next);
                    clearTimeout(clickTimer);
                    clickTimer = setTimeout(() => {
                        clickTimer = null;
                        if (inView(lap)) setState({ pick: next });
                    }, 250);
                    return;
                }
                const a = Math.round(sx.invert(selection[0]));
                const b = Math.round(sx.invert(selection[1])) - 1;
                if (b - a < 1) { brushG.call(brush.move, null); return; }
                const next = [Math.max(1, a), Math.min(race.totalLaps, b)];
                const keep = state.pick >= next[0] && state.pick <= next[1];
                setState({ range: next, pick: keep ? state.pick : null });
            });
        const brushG = d3.select(plot).append("g").attr("class", "brush").call(brush);
        const drawOutline = (lap) => {
            d3.select(plot).selectAll(".pick-outline").remove();
            if (lap == null || !inView(lap)) return;
            d3.select(plot).insert("rect", "[aria-label=tip]").attr("class", "pick-outline")
                .attr("x", sx.apply(lap)).attr("width", sx.apply(lap + 1) - sx.apply(lap))
                .attr("y", 0).attr("height", H - 30)
                .attr("fill", "none").attr("stroke", cssColor("--text")).attr("stroke-width", 1.5)
                .attr("pointer-events", "none");
        };
        drawOutline(state.pick);
        const reset = () => setState({ range: null });
        const pickRef = (id, extra = {}) => {
            setState({ driver: id, lap: validLap(drivers[id], state.lap), ...extra });
        };

        const picker = driverPicker(race, abbr, chosen, refId,
            (next) => {
                if (next.includes(refId)) setState({ drivers: next });
                else pickRef(race.results.map((r) => r.DriverId).find((id) => next.includes(id)), { drivers: next });
            },
            (id) => pickRef(id, { drivers: chosen }));
        const toggle = modeToggle(mode, (next) => {mode = next; update(state);});
        if (range) toggle.append(zoomReset(range,reset));
        const legends = document.createElement("div");
        legends.className = "legends";
        legends.append(
            legendRow("Tyre", legend),
            legendRow("Race status", statusLegend),
            legendRow("Pit stop", pitKey(abbr[ids[0]])),
        );
        pickerEl.replaceChildren(picker); // in the page header, visible while scrolling
        el.replaceChildren(toggle, legends, laneP, strip, plot);
    });
    return update;
}

export function gapRows(drivers, ids) {
  const refLaps = new Map(drivers[ids[0]].laps.map((l) => [l.lapNumber, l]));
  const refLast = d3.max(drivers[ids[0]].laps, (l) => l.lapEnd == null ? null : l.lapNumber);
  const rows = [];
  for (const id of ids) {
    let prevGap = null;
    let prevReason = null;
    for (const l of drivers[id].laps) {
        const r = refLaps.get(l.lapNumber);
        if (l.lapNumber > (refLast ?? 0) && l.lapEnd != null) {
            rows.push({
                id,
                lap: l.lapNumber,
                gap: null,
                lapDelta: null,
                compound: l.compound,
                trackStatus: l.trackStatus,
                reason: "REF_OUT",
                comparable: false,
                lapTime: l.lapTime,
                refLapTime: null,
                position: l.position,
                tyreLife: l.tyreLife,
            });
            continue;
        }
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
            lapTime: l.lapTime,
            refLapTime: r.lapTime,
            position: l.position,
            tyreLife: l.tyreLife,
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

// Row of driver buttons: 2 to MAX_DRIVERS can be on; calls onChange with the new list.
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
        b.disabled = (on && chosen.length === 2) || (!on && chosen.length >= MAX_DRIVERS);
        if (b.disabled) b.title += on ? " · at least 2 drivers" : ` · at most ${MAX_DRIVERS} drivers`;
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

// Zoom status, right of the mode toggle: the laps shown and a link back to the whole race.
function zoomReset(range, onReset) {
    const box = document.createElement("span");
    box.className = "zoom-reset";
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = "↺ Reset zoom";
    b.addEventListener("click", onReset);
    box.append(`Laps ${range[0]}–${range[1]}`, b);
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
    box.innerHTML = `<span>${line(2.5, "none")} Own pit stop</span><span>${line(2.5, "4,3")} ${refAbbr} pit stop (reference)</span>`;
    return box;
}