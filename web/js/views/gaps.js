// Gaps to the best-placed of 4 drivers, one bar per lap coloured by compound.
import { d3, Plot, NEUTRALISATION, STATUS_ORDER, latestOnly, cssColor, tyreColors, statusFill, statusLegend as statusKey } from "../lib.js";
import { loadRace, loadDrivers, isRetired, validLap } from "../data.js";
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
        // race status lane: Start/Restart plus the neutralisations (fills from lib.js statusFill)
        const refId = state.driver;
        const chosen = race.results.map((r) => r.DriverId)
            .filter((id) => id === refId || state.drivers.includes(id));
        const ids = [refId, ...chosen.filter((id) => id !== refId)];

        const range = state.range;
        const [from, to] = range ?? [1, race.totalLaps];
        const inView = (lap) => lap >= from && lap <= to;
        const inX = (x) => x > from && x <= to + 1;
        const rows = gapRows(drivers, ids).filter((r) => inView(r.lap));
        // race status lane read from the reference's own laps, with the same rule that leaves laps out of the
        // chart: a car further back gets the red flag (and the restart) a lap later or earlier than the leader
        const lane = [];
        let wasRed = false;
        for (const l of drivers[ids[0]].laps) {
            const st = l.trackStatus ?? "", red = st.includes("5");
            const name = l.lapNumber === 1 ? "Start"
                : red ? "Red flag"
                : wasRed ? "Restart"
                : st.includes("4") ? "Safety car"
                : /[67]/.test(st) ? "VSC" : null;
            wasRed = red;
            if (!name) continue;
            const last = lane.at(-1);
            if (last && last.name === name && last.to === l.lapNumber) last.to++;
            else lane.push({ name, from: l.lapNumber, to: l.lapNumber + 1 });
        }

        const laneCells = lane.flatMap((b) => d3.range(b.from, b.to).map((lap) => ({...b, lap}))).filter((c) => inView(c.lap));
        
        const used = new Set(rows.filter((r) => r.reason !== "REF_OUT").map((r) => r.compound));
        const domain = Object.keys(COMPOUND).filter((c) => used.has(c));
        const colors = domain.map((c) => COMPOUND[c]);
        const abbr = Object.fromEntries(race.results.map((r) => [r.DriverId,r.Abbreviation]));
        const W = el.clientWidth || 900;
        const MARGIN = {marginLeft: 64, marginRight: 70};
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
                ...STATUS_ORDER.map((name) => Plot.rect(laneCells.filter((c) => c.name === name), {
                    x1: "lap", x2: (c) => c.lap + 1, fy: () => "status",
                    fill: statusFill(name), stroke: "#333", strokeWidth: 0.75,
                    title: (c) => `${c.name} · lap ${c.from}` + (c.to - c.from > 1 ? `–${c.to - 1}` : ""),
                })),
            ],
        });

        const statusNames = STATUS_ORDER.filter((n) => lane.some((b) => b.name === n));
        const statusLegend = statusKey(statusNames);

        const reasonText = (r) => r.reason === "REF_PIT" ? `${abbr[ids[0]]} pit stop`
            : r.reason === "REF_OUT" ? `${abbr[ids[0]]} retired`
            : NEUTRALISATION[STATUS_CODE[r.reason]]?.name ?? LABEL[r.reason];

        // Every lap is a bar except the red flag (the lap includes the suspension), laps after the ref retired and,
        // for lap times, the restart (its difference would be taken against the red-flag lap).
        const val = (r) => isLap ? r.lapDelta : r.gap;
        const isBar = (r) => r.reason !== "RED" && r.reason !== "REF_OUT" && !(isLap && r.reason === "RESTART") && val(r) != null;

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
        // Scale-stack bar chart (Hlawatsch et al., EuroVis 2013): each driver row is split into bands, every band a
        // linear scale starting at 0; behind / slower grows up from the zero line, ahead / faster hangs below it,
        // smaller scales nearest to zero. Variant of fig. 3c: a lap is drawn in every band it fits in, and a dashed
        // line marks the bands it overflows.
        // Band k of a sign spans y in [k, k + 1] (sign +) or [-k - 1, -k] (sign -).
        const bars = others.filter(isBar);
        const stacks = {};
        for (const id of ids.slice(1)) {
            const vs = bars.filter((r) => r.id === id).map(val);
            stacks[id] = { 1: stackScales(vs.filter((v) => v >= 0)), [-1]: stackScales(vs.filter((v) => v < 0).map((v) => -v)) };
        }
        // bands above and below zero: as many as the driver needing the most, at least one each
        const NB = { [1]: Math.max(1, ...Object.values(stacks).map((st) => st[1].length)),
                     [-1]: Math.max(1, ...Object.values(stacks).map((st) => st[-1].length)) };
        const pieces = [], overflow = [], tipY = new Map();
        for (const r of bars) {
            const v = val(r), sign = v < 0 ? -1 : 1, scales = stacks[r.id][sign];
            scales.forEach((max, k) => {
                if (Math.abs(v) > max) { overflow.push({ ...r, y1: sign * k, y2: sign * (k + 1) }); return; }
                const y2 = sign * (k + Math.abs(v) / max);
                pieces.push({ ...r, y1: sign * k, y2 });
                if (!tipY.has(r)) tipY.set(r, y2);
            });
        }
        const bandLabels = ids.slice(1).flatMap((id) => [1, -1].flatMap((sign) => stacks[id][sign].map((max, k) => ({
            id, y: sign * (k + 0.5),
            text: sign > 0 ? `0–${fmtSec(max)} s` : `−${fmtSec(max)}–0 s`,
        }))));
        const BAND = NB[1] + NB[-1] > 4 ? 22 : 26;
        const H = (ids.length - 1) * ((NB[1] + NB[-1]) * BAND + 30) + 40;
        const plot = Plot.plot({
            width: W,
            height: H,
            ...MARGIN,
            x: { ...X, label: "Lap", labelAnchor: "left", ticks: d3.ticks(from, to + 1, 10).filter(Number.isInteger), tickFormat: "d" },
            y: { domain: [-NB[-1], NB[1]], axis: null },
            fy: { domain: ids.slice(1), label: null, axis: "right", tickFormat: (id) => abbr[id], padding: 0.25 },
            color: COLOR,
            marks: [
                Plot.frame({ fill: "#fafaf8", stroke: cssColor("--line") }), // one box per driver
                // laps left out: red flag / restart with their race status pattern, after the ref retired plain grey
                ...[["RED", statusFill("Red flag")], ["RESTART", statusFill("Restart")], [null, "#f1f1ef"]].map(([why, fill]) =>
                    Plot.rect(others.filter((r) => !isBar(r) && (why ? r.reason === why : r.reason !== "RED" && r.reason !== "RESTART")), {
                        x1: "lap", x2: (r) => r.lap + 1, fy: "id", fill,
                    })),
                Plot.ruleY(d3.range(-NB[-1], NB[1]).map((k) => k + 0.5), { stroke: cssColor("--line"), strokeWidth: 0.5 }),
                Plot.ruleY(d3.range(-NB[-1], NB[1] + 1).filter((k) => k !== 0), { stroke: "#999", strokeWidth: 1 }),
                Plot.ruleX(overflow, {
                    x: (r) => r.lap + 0.5, y1: "y1", y2: "y2", fy: "id",
                    stroke: "#888", strokeWidth: 0.75, strokeDasharray: "2,2",
                }),
                Plot.rect(pieces, {
                    x1: "lap", x2: (r) => r.lap + 1, y1: "y1", y2: "y2",
                    fy: "id", fill: "compound", stroke: "#333", strokeWidth: 0.75,
                }),
                Plot.ruleY([0], { stroke: "#000", strokeWidth: 1.25 }),
                Plot.text(bandLabels, {
                    y: "y", fy: "id", text: "text", frameAnchor: "left", textAnchor: "end", dx: -6,
                    fontSize: 9.5, fill: cssColor("--muted"),
                }),
                Plot.ruleX(ownStops, {x: "lap", fy: "id", stroke: "#000", strokeWidth: 2.5}),
                Plot.ruleX(refStops, {stroke: "#000", strokeWidth: 2.5, strokeDasharray: "4,3"}),
                Plot.tip([...others, ...retired], Plot.pointerX({
                    x: (r) => r.lap + 0.5,
                    y: (r) => tipY.get(r) ?? 0,
                    fy: "id",
                    title: tipText,
                    maxRadius: Infinity,
                })),
            ],
        });
        const caption = document.createElement("div");
        caption.className = "stack-caption";
        caption.textContent = isLap ? "Lap time vs ref · above the line slower, below faster" : "Gap to ref · above the line behind, below ahead";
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
        el.replaceChildren(toggle, legends, laneP, strip, caption, plot);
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

// Scale ranges for one sign of a scale-stack chart, smallest first, each rounded to 1, 2 or 5 x 10^k.
// The paper's greedy merge (sect. 3.2) maximises the smallest bar of each scale; here most laps sit in a narrow
// range with a few outliers (pit stops, safety car), so the choice maximises the mean bar height instead.
// Up to 3 scales, at least 4x apart; each scale beyond the first must raise the mean height by 0.1.
export function stackScales(values) {
    const v = values.filter((x) => x > 0).sort(d3.ascending);
    if (!v.length) return values.length ? [1] : [];
    const top = niceMax(v.at(-1));
    const cands = [...new Set(v.map(niceMax))].filter((m) => m < top);
    const sets = [[top]];
    for (const a of cands) {
        sets.push([a, top]);
        for (const b of cands) if (b > a) sets.push([a, b, top]);
    }
    const spaced = (set) => set.every((m, i) => i === 0 || m / set[i - 1] >= 4);
    const score = (set) => d3.mean(v, (x) => x / set.find((m) => m >= x - 1e-9)) - 0.1 * (set.length - 1);
    return d3.greatest(sets.filter(spaced), score);
}

function niceMax(x) {
    const p = 10 ** Math.floor(Math.log10(x));
    return [1, 2, 5, 10].map((m) => m * p).find((m) => m >= x - 1e-9);
}

const fmtSec = d3.format("~g");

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