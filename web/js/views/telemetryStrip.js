import { d3, Plot, latestOnly, cssColor } from "../lib.js";
import { loadRace, loadDrivers, loadTrack, loadOvertakes } from "../data.js";

const MARGIN = { marginLeft: 64, marginRight: 16, style: { fontSize: "12px", color: "var(--text)" } };
const SIDE_W = 300; 
// [type in YEARovertakes.json, button, what it counts]
const OT_TYPES = [
  ["track", "Track", "overtakes on track under green flag"],
  ["pit", "Pits", "position changes within 2 s of a pit stop of either driver"],
  ["neutralized", "SC/VSC", "position changes under safety car, VSC or red flag"],
  ["retirement", "DNF", "passing a car that had already stopped"],
];

export function createTelemetryStrip(el) {
  let pickedB = null; // kept while the year stays the same
  const otTypes = new Set(["track"]);

  const update = latestOnly(async (state, isCurrent) => {
    const [race, drivers, track, ot] = await Promise.all([loadRace(state.year), loadDrivers(state.year), loadTrack(),
      loadOvertakes(state.year).catch(() => null)]);
    if (!isCurrent()) return;

    const byId = Object.fromEntries(race.results.map((r) => [r.DriverId, r]));
    const idA = state.driver;
    const others = race.results.map((r) => r.DriverId).filter((id) => id !== idA && state.drivers.includes(id));
    if (!others.includes(pickedB)) pickedB = others[0] ?? null;

    const picker = bPicker(others, byId, pickedB, (id) => { pickedB = id; update(state); });
    const a = fastestLap(drivers, byId, idA);
    const b = pickedB && fastestLap(drivers, byId, pickedB);
    if (!a || !b) {
      const who = !a ? byId[idA]?.Abbreviation : byId[pickedB]?.Abbreviation;
      return el.replaceChildren(picker, note(pickedB
        ? `No fastest-lap telemetry for ${who} in ${state.year}.`
        : "Choose a second driver in Gaps & tyres to compare telemetry."));
    }

    const colorA = cssColor("--cmp-a"), colorB = cssColor("--cmp-b");
    const lapLength = a.length;
    // B is stretched to A's lap length (the two measured laps differ by a few metres)
    const scaleB = lapLength / b.length;
    const rowsA = samples(a.tel, 1);
    const rowsB = samples(b.tel, scaleB);
    const timeB = d3.scaleLinear().domain(rowsB.map((r) => r.d)).range(rowsB.map((r) => r.t)).clamp(true);
    const gap = rowsA.map((r) => ({ d: r.d, gap: timeB(r.d) - r.t }));
    const brakes = [...brakeZones(rowsA, a.abbr), ...brakeZones(rowsB, b.abbr)];
    const corners = track.corners.map((c) => ({ d: c.Distance * lapLength / track.lapLengthMeasured, label: c.Number + c.Letter }))
      .filter((c) => c.d > 0 && c.d < lapLength);

    const full = el.clientWidth || 900;
    const side = full >= 900;
    const width = side ? full - SIDE_W - 41 : full; // panel + its padding, border and the gap
    const x = { domain: [0, lapLength], axis: null };
    const cornerRules = Plot.ruleX(corners, { x: "d", stroke: cssColor("--line") });
    const style = (who) => who === "A"
      ? { stroke: colorA, strokeWidth: 1.6 }
      : { stroke: colorB, strokeWidth: 1.6, strokeDasharray: "4,3" };

    const speed = Plot.plot({ width, height: 170, ...MARGIN, x, y: { label: "Speed (km/h)", grid: true, ticks: 4 },
      marks: [cornerRules, Plot.line(rowsB, { x: "d", y: "v", ...style("B") }), Plot.line(rowsA, { x: "d", y: "v", ...style("A") })] });
    const throttle = Plot.plot({ width, height: 70, ...MARGIN, x, y: { label: "Throttle (%)", domain: [0, 100], ticks: [0, 100] },
      marks: [cornerRules, Plot.line(rowsB, { x: "d", y: "throttle", ...style("B") }), Plot.line(rowsA, { x: "d", y: "throttle", ...style("A") })] });
    const brake = Plot.plot({ width, height: 50, ...MARGIN, marginTop: 6, marginBottom: 6, x,
      y: { label: "Brake", domain: [a.abbr, b.abbr] },
      marks: [cornerRules,
        Plot.rectX(brakes, { x1: "from", x2: "to", y: "who", fill: (z) => (z.who === a.abbr ? colorA : colorB), inset: 2 })] });
    // last row carries the corner numbers
    const gapPlot = Plot.plot({ width, height: 110, ...MARGIN, marginBottom: 30,
      x: { domain: [0, lapLength], ticks: corners.map((c) => c.d), tickFormat: (d) => corners.find((c) => c.d === d)?.label, label: "Corner" },
      y: { label: `Gap (s) · ↑ ${a.abbr} ahead`, grid: true, ticks: 3 },
      marks: [cornerRules, Plot.ruleY([0], { stroke: cssColor("--muted") }), Plot.line(gap, { x: "d", y: "gap", stroke: cssColor("--text"), strokeWidth: 1.6 })] });

    const readout = Object.assign(document.createElement("div"), { className: "tele-readout" });
    const plots = [speed, throttle, brake, gapPlot];
    linkCursor(plots, readout, (d) => {
      const at = (rows, key) => interpolate(rows, d, key);
      const g = interpolate(gap, d, "gap");
      return `${Math.round(d)} m · ${a.abbr} ${Math.round(at(rowsA, "v"))} km/h, throttle ${Math.round(at(rowsA, "throttle"))} %` +
        ` · ${b.abbr} ${Math.round(at(rowsB, "v"))} km/h, throttle ${Math.round(at(rowsB, "throttle"))} %` +
        ` · ${g >= 0 ? `${a.abbr} ahead by` : `${b.abbr} ahead by`} ${Math.abs(g).toFixed(3)} s`;
    });

    const head = Object.assign(document.createElement("div"), { className: "tele-head" });
    head.innerHTML =
      `<span class="tele-key"><i style="border-color:${colorA}"></i><b>${a.abbr}</b> lap ${a.lap} · ${fmt(a.time)} · ${a.compound}</span>` +
      `<span class="tele-key"><i class="dashed" style="border-color:${colorB}"></i><b>${b.abbr}</b> lap ${b.lap} · ${fmt(b.time)} · ${b.compound}</span>` +
      `<span class="tele-delta">${b.abbr} ${b.time >= a.time ? "+" : "−"}${Math.abs(b.time - a.time).toFixed(3)} s</span>`;

    const strip = Object.assign(document.createElement("div"), { className: "tele-strip" });
    strip.append(readout, ...plots);
    const panel = Object.assign(document.createElement("div"), { className: "tele-side" });
    const who = [{ id: idA, label: a.abbr, color: colorA }, { id: pickedB, label: b.abbr, color: colorB }];
    const drawPanel = () => panel.replaceChildren(...overtakesPanel(ot, race, who, otTypes, side ? SIDE_W : Math.min(full, 420), drawPanel));
    drawPanel();
    const body = Object.assign(document.createElement("div"), { className: side ? "tele-body side" : "tele-body" });
    body.append(strip, panel);
    el.replaceChildren(picker, head, body);
  });
  return update;
}

function fastestLap(drivers, byId, id) {
  const fl = drivers[id]?.fastestLap;
  const tel = fl?.telemetry;
  if (!tel || !tel.Distance?.length) return null;
  return {
    abbr: byId[id].Abbreviation, lap: fl.lapNumber, time: fl.lapTime,
    compound: (fl.compound ?? "?").toLowerCase(), tel, length: tel.Distance[tel.Distance.length - 1],
  };
}

function samples(tel, scale) {
  return tel.Distance.map((d, i) => ({ d: d * scale, t: tel.Time[i], v: tel.Speed[i], throttle: tel.Throttle[i], brake: tel.Brake[i] }))
    .filter((r) => r.d != null && r.t != null);
}

function brakeZones(rows, who) {
  const zones = [];
  let start = null;
  rows.forEach((r, i) => {
    if (r.brake && start == null) start = r.d;
    if ((!r.brake || i === rows.length - 1) && start != null) {
      zones.push({ who, from: start, to: Math.max(r.d, start + 5) });
      start = null;
    }
  });
  return zones;
}

function interpolate(rows, d, key) {
  const i = Math.max(1, Math.min(rows.length - 1, d3.bisector((r) => r.d).left(rows, d)));
  const p = rows[i - 1], q = rows[i];
  const f = q.d === p.d ? 0 : (d - p.d) / (q.d - p.d);
  return p[key] + (q[key] - p[key]) * Math.max(0, Math.min(1, f));
}

function linkCursor(plots, readout, text) {
  const xScale = plots[0].scale("x");
  const lines = plots.map((p) => d3.select(p).append("line")
    .attr("y1", 0).attr("y2", p.getAttribute("height")).attr("stroke", cssColor("--text"))
    .attr("stroke-width", 1).attr("pointer-events", "none").style("display", "none"));
  const show = (d) => {
    const px = xScale.apply(d);
    for (const l of lines) l.attr("x1", px).attr("x2", px).style("display", null);
    readout.textContent = text(d);
  };
  const hide = () => {
    for (const l of lines) l.style("display", "none");
    readout.textContent = "Hover the chart to read both drivers at the same point of the lap.";
  };
  for (const p of plots) {
    p.addEventListener("pointermove", (e) => {
      const box = p.getBoundingClientRect();
      const px = (e.clientX - box.left) * (Number(p.getAttribute("width")) / box.width);
      const [lo, hi] = xScale.range;
      if (px < lo || px > hi) return hide();
      show(xScale.invert(px));
    });
    p.addEventListener("pointerleave", hide);
  }
  hide();
}

function overtakesPanel(ot, race, who, types, width, redraw) {
  const title = Object.assign(document.createElement("div"), { className: "tele-side-title", textContent: "Overtakes in the race" });
  if (!ot) return [title, note("No overtakes data for this year.")];

  const info = Object.assign(document.createElement("div"), { className: "tele-side-info" });
  const show = (lines) => info.replaceChildren(...lines.map(([b, t]) => {
    const p = document.createElement("div");
    if (b) p.append(Object.assign(document.createElement("b"), { textContent: b }), " ");
    p.append(t);
    return p;
  }));
  const counted = () => show(OT_TYPES.filter(([k]) => types.has(k)).map(([, n, about]) => [n, about]));

  const chips = Object.assign(document.createElement("div"), { className: "gap-picker tele-types" });
  for (const [k, name, about] of OT_TYPES) {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: name });
    b.addEventListener("pointerenter", () => show([[name, about], [null, types.has(k) ? "counted · click to leave out" : "not counted · click to add"]]));
    b.addEventListener("pointerleave", counted);
    b.classList.toggle("on", types.has(k));
    b.setAttribute("aria-pressed", types.has(k));
    b.addEventListener("click", () => {
      if (types.has(k) && types.size === 1) return; // at least one kind stays counted
      types.has(k) ? types.delete(k) : types.add(k);
      redraw();
    });
    chips.append(b);
  }

  const list = ot.overtakes.filter((o) => types.has(o.type));
  const kinds = (l) => OT_TYPES.map(([k, n]) => [n, l.filter((o) => o.type === k).length]).filter(([, c]) => c)
    .map(([n, c]) => `${n} ${c}`).join(", ");
  const count = (id) => {
    const done = list.filter((o) => o.overtaking === id), lost = list.filter((o) => o.overtaken === id);
    return { done: done.length, lost: lost.length, tip: [
      ["Overtook", `${done.length}${done.length ? ` (${kinds(done)})` : ""}`],
      ["Got overtaken", `${lost.length}${lost.length ? ` (${kinds(lost)})` : ""}`]] };
  };
  const ids = race.results.map((r) => r.DriverId);
  const field = ids.map(count);
  const rows = [
    ...who.map((w) => ({ ...w, ...count(w.id) })),
    { label: "Avg", color: cssColor("--muted"), done: d3.mean(field, (f) => f.done), lost: d3.mean(field, (f) => f.lost),
      avg: true },
  ];

  const nameW = 44, rowH = 30, top = 22, half = (width - nameW) / 2;
  const max = d3.max(rows, (r) => Math.max(r.done, r.lost)) || 1;
  const len = d3.scaleLinear([0, max], [0, half - 28]);
  const x0R = half + nameW;
  const ink = cssColor("--text"), muted = cssColor("--muted");
  const fmtN = (r, v) => (r.avg ? v.toFixed(1) : v);
  const svg = d3.create("svg").attr("viewBox", [0, 0, width, top + rows.length * rowH + 4])
    .attr("width", width).attr("height", top + rows.length * rowH + 4).attr("font-size", 12).attr("fill", ink);
  svg.append("text").attr("x", half).attr("y", 12).attr("text-anchor", "end").attr("fill", muted).text("← got overtaken");
  svg.append("text").attr("x", x0R).attr("y", 12).attr("fill", muted).text("overtook →");
  const g = svg.append("g").selectAll("g").data(rows).join("g").attr("transform", (_, i) => `translate(0,${top + i * rowH})`);
  g.append("rect").attr("width", width).attr("height", rowH).attr("fill", "transparent");
  g.on("pointerenter", (_, r) => show(r.avg
    ? [["Avg", `average of all ${ids.length} drivers: ${r.done.toFixed(1)} each way (every pass has one winner and one loser)`]]
    : [[r.label, ""], ...r.tip]))
    .on("pointerleave", counted);
  for (const side of ["lost", "done"]) {
    g.append("rect").attr("y", 5).attr("height", rowH - 10).attr("width", (r) => len(r[side]))
      .attr("x", (r) => (side === "lost" ? half - len(r[side]) : x0R))
      .attr("fill", (r) => (r.avg ? "none" : r.color))
      .attr("stroke", (r) => (r.avg ? muted : "none")).attr("stroke-dasharray", "3,2");
    g.append("text").attr("y", rowH / 2).attr("dy", "0.35em").text((r) => fmtN(r, r[side]))
      .attr("x", (r) => (side === "lost" ? half - len(r[side]) - 4 : x0R + len(r[side]) + 4))
      .attr("text-anchor", side === "lost" ? "end" : "start");
  }
  g.append("text").attr("x", half + nameW / 2).attr("y", rowH / 2).attr("dy", "0.35em").attr("text-anchor", "middle")
    .attr("font-weight", (r) => (r.avg ? 400 : 700)).attr("fill", (r) => (r.avg ? muted : ink)).text((r) => r.label);

  counted();
  return [title, chips, svg.node(), info];
}

function bPicker(ids, byId, current, onPick) {
  const box = Object.assign(document.createElement("div"), { className: "gap-picker" });
  if (ids.length) box.append(Object.assign(document.createElement("span"), { className: "tele-label", textContent: "Compare with" }));
  for (const id of ids) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "name";
    b.textContent = byId[id].Abbreviation;
    b.style.setProperty("--team", byId[id].TeamColor);
    b.classList.toggle("on", id === current);
    b.setAttribute("aria-pressed", id === current);
    b.addEventListener("click", () => onPick(id));
    box.append(b);
  }
  return box;
}

function note(text) {
  return Object.assign(document.createElement("p"), { className: "tele-note", textContent: text });
}

const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, "0")}`;
