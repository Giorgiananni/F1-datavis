// Gaps & tyres: gaps to the best-placed of 4 drivers, one bar per lap coloured by compound.
import { d3, Plot, NEUTRALISATION, STATUS_ORDER, latestOnly, cssColor, tyreColors, statusFill, statusLegend as statusKey } from "../lib.js";
import { loadRace, loadDrivers, isRetired, validLap } from "../data.js";
import { setState, MAX_DRIVERS } from "../state.js";

const STATUS_CODE = {SC: "4", VSC: "6", RED: "5"};

const LABEL = {LAP1: "Start", RESTART: "Restart", PIT: "Pit stop"};

export function createGapsTyres(el, pickerEl) {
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

        const statusNames = STATUS_ORDER.filter((n) => laneCells.some((c) => c.name === n));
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
        // smaller scales nearest to zero. Variant of fig. 3c: a lap fills every band it overflows
        // and is drawn to scale in the bands it fits in.
        // Layout as in the paper: every scale is its own row (all rows equally tall) and a driver gets only the
        // rows it needs: its positive scales above the zero line (largest on top), its negative ones below.
        // Each row is a facet with y in [0, 1]: above zero the bars grow up from 0, below zero they hang from 1.
        const bars = others.filter(isBar);
        const stacks = {};
        for (const id of ids.slice(1)) {
            const vs = bars.filter((r) => r.id === id).map(val);
            stacks[id] = { 1: stackScales(vs.filter((v) => v >= 0)), [-1]: stackScales(vs.filter((v) => v < 0).map((v) => -v)) };
            if (!stacks[id][1].length && !stacks[id][-1].length) stacks[id][1] = [1]; // no bar at all: one empty row
        }
        const rowsOf = {}, keys = [];
        ids.slice(1).forEach((id, i) => {
            if (i) keys.push(`gap|${i}`); // empty row between two drivers
            const pos = stacks[id][1].map((max, k) => ({ key: `${id}|1|${k}`, id, sign: 1, k, max })).reverse();
            const neg = stacks[id][-1].map((max, k) => ({ key: `${id}|-1|${k}`, id, sign: -1, k, max }));
            rowsOf[id] = [...pos, ...neg];
            keys.push(...rowsOf[id].map((b) => b.key));
        });
        const bands = Object.values(rowsOf).flat();
        // the row next to the zero line carries the driver's name and the zero line itself
        const zeroRow = Object.fromEntries(ids.slice(1).map((id) => {
            const inner = rowsOf[id].find((b) => b.sign === 1 && b.k === 0) ?? rowsOf[id].find((b) => b.sign === -1 && b.k === 0);
            return [id, inner];
        }));
        const pieces = [];
        for (const r of bars) {
            const v = val(r), sign = v < 0 ? -1 : 1;
            stacks[r.id][sign].forEach((max, k) => {
                const key = `${r.id}|${sign}|${k}`;
                const h = Math.min(1, Math.abs(v) / max);
                pieces.push({ ...r, key, sign, y1: sign > 0 ? 0 : 1, y2: sign > 0 ? h : 1 - h });
            });
        }
        const perRow = (list) => list.flatMap((r) => rowsOf[r.id].map((b) => ({ ...r, key: b.key })));
        const allRows = bands.map((b) => ({ ...b }));
        const BAND = 24;
        const H = keys.length * BAND + 50;
        const plot = Plot.plot({
            width: W,
            height: H,
            ...MARGIN,
            marginTop: 20,
            x: { ...X, label: "Lap", labelAnchor: "left", ticks: d3.ticks(from, to, 10).filter(Number.isInteger).map((t) => t + 0.5), tickFormat: (t) => t - 0.5 },
            y: { domain: [0, 1], axis: null },
            fy: { domain: keys, label: null, axis: "right", padding: 0,
                  tickFormat: (key) => { const b = bands.find((x) => x.key === key); return b && zeroRow[b.id] === b ? abbr[b.id] : ""; } },
            color: COLOR,
            marks: [
                Plot.rect(allRows, { x1: from, x2: to + 1, y1: 0, y2: 1, fy: "key", fill: "#fafaf8" }),
                // invisible mark in the spacer rows, so Plot does not treat them as empty and repeat the x axis
                Plot.ruleY(keys.filter((k) => k.startsWith("gap|")), { y: 0, fy: (k) => k, strokeOpacity: 0 }),
                // laps left out: red flag / restart with their race status pattern, after the ref retired plain grey
                ...[["RED", statusFill("Red flag")], ["RESTART", statusFill("Restart")], [null, "#f1f1ef"]].map(([why, fill]) =>
                    Plot.rect(perRow(others.filter((r) => !isBar(r) && (why ? r.reason === why : r.reason !== "RED" && r.reason !== "RESTART"))), {
                        x1: "lap", x2: (r) => r.lap + 1, y1: 0, y2: 1, fy: "key", fill,
                    })),
                // as in the paper (fig. 2): thin grid lines inside each row, every row delimited by bold lines
                Plot.ruleY(allRows.flatMap((b) => [0.25, 0.5, 0.75].map((y) => ({ ...b, y }))),
                    { y: "y", fy: "key", stroke: cssColor("--line"), strokeWidth: 0.5 }),
                // behind / slower = solid tyre colour, ahead / faster = the same colour lighter
                Plot.rect(pieces, {
                    x1: "lap", x2: (r) => r.lap + 1, y1: "y1", y2: "y2",
                    fy: "key", fill: "compound", fillOpacity: (r) => (r.sign < 0 ? 0.4 : 1),
                    stroke: "#333", strokeWidth: 0.75, strokeOpacity: (r) => (r.sign < 0 ? 0.5 : 1),
                }),
                Plot.ruleY(allRows.flatMap((r) => [0, 1].map((y) => ({ ...r, y }))),
                    { y: "y", fy: "key", stroke: "#555", strokeWidth: 1.5 }),
                // zero line: bottom of the smallest positive row, or top of the smallest negative one
                Plot.ruleY(Object.values(zeroRow), { y: (b) => (b.sign > 0 ? 0 : 1), fy: "key", stroke: "#000", strokeWidth: 2 }),
                Plot.text(Object.values(zeroRow), { y: (b) => (b.sign > 0 ? 0 : 1), fy: "key", text: () => "0",
                    frameAnchor: "left", textAnchor: "end", dx: -6, fontSize: 10, fontWeight: 700 }),
                // each band's full-scale value at its outer edge
                ...[[1, 1, "top", "+"], [-1, 0, "bottom", "−"]].map(([sign, y, lineAnchor, prefix]) => Plot.text(allRows.filter((b) => b.sign === sign), {
                    y, fy: "key", text: (b) => `${prefix}${fmtSec(b.max)} s`, lineAnchor,
                    frameAnchor: "left", textAnchor: "end", dx: -6, fontSize: 9.5, fill: cssColor("--muted"),
                })),
                Plot.ruleX(perRow(ownStops), { x: "lap", fy: "key", stroke: "#000", strokeWidth: 2.5 }),
                Plot.ruleX(allRows.flatMap((b) => refStops.map((lap) => ({ lap, key: b.key }))),
                    { x: "lap", fy: "key", stroke: "#000", strokeWidth: 2.5, strokeDasharray: "4,3" }),
                Plot.tip(perRow([...others, ...retired]), Plot.pointerX({
                    x: (r) => r.lap + 0.5, y: 0.5, fy: "key",
                    title: tipText,
                    maxRadius: Infinity,
                })),
            ],
        });
        const caption = document.createElement("div");
        caption.className = "stack-caption";
        caption.textContent = isLap ? "Lap time vs ref · solid above 0 = slower, light below 0 = faster"
            : "Gap to ref · solid above 0 = behind, light below 0 = ahead";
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
        );
        if (statusNames.length) legends.append(legendRow("Race status", statusLegend));
        if (ownStops.length || refStops.length) legends.append(legendRow("Pit stop", pitKey(abbr[ids[0]], ownStops.length > 0, refStops.length > 0)));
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
function pitKey(refAbbr, own, ref) {
    const box = document.createElement("div");
    box.className = "pit-key";
    const line = (width, dash) =>
        `<svg width="12" height="14"><line x1="6" x2="6" y1="0" y2="14" stroke="#000" stroke-width="${width}" stroke-dasharray="${dash}"/></svg>`;
    box.innerHTML = (own ? `<span>${line(2.5, "none")} Own pit stop</span>` : "")
        + (ref ? `<span>${line(2.5, "4,3")} ${refAbbr} pit stop (reference)</span>` : "");
    return box;
}