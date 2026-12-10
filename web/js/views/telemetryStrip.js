import { d3, Plot, latestOnly, cssColor } from "../lib.js";
import { loadRace, loadDrivers, loadTrack, loadOvertakes, loadTelemetry } from "../data.js";

const MARGIN = { marginLeft: 64, marginRight: 16, style: { fontSize: "12px", color: "var(--text)" } };
const SIDE_W = 300; 
// [type in YEARovertakes.json, button, what it counts]
const OT_TYPES = [
  ["track", "Track", "overtakes on track under green flag"],
  ["pit", "Pits", "position changes within 2 s of a pit stop of either driver"],
  ["neutralized", "SC/VSC", "position changes under safety car, VSC or red flag"],
  ["retirement", "DNF", "overtaking a car that had already stopped"],
];


export function createTelemetryStrip(el) {
  let pickedB = null; // kept while the year stays the same
  const otTypes = new Set(OT_TYPES.map(([k]) => k)); // default: All

  let last = null;
  const update = latestOnly(async (state, isCurrent) => {
    last = state;
    const [race, drivers, track, ot] = await Promise.all([loadRace(state.year), loadDrivers(state.year), loadTrack(),
      loadOvertakes(state.year).catch(() => null)]);
    if (!isCurrent()) return;

    const byId = Object.fromEntries(race.results.map((r) => [r.DriverId, r]));
    const idA = state.driver;
    const others = race.results.map((r) => r.DriverId).filter((id) => id !== idA && state.drivers.includes(id));
    if (!others.includes(pickedB)) pickedB = others[0] ?? null;

    const picker = bPicker(others, byId, pickedB, (id) => { pickedB = id; update(state); });
    const [a, b] = await Promise.all([chooseLap(state, drivers, byId, idA), pickedB && chooseLap(state, drivers, byId, pickedB)]);
    if (!isCurrent()) return;
    if (!a || !b) {
      const who = !a ? byId[idA]?.Abbreviation : byId[pickedB]?.Abbreviation;
      const where = state.pick != null ? `on lap ${state.pick}`
        : state.range ? `in laps ${state.range[0]}–${state.range[1]}` : `in ${state.year}`;
      return el.replaceChildren(picker, note(pickedB
        ? `No timed lap with telemetry for ${who} ${where}.`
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
    // last row carries the corner numbers in a smaller font; when two corners are very close
    // the first number sits left of its tick and the second right of it
    const pxPerM = (width - MARGIN.marginLeft - MARGIN.marginRight) / lapLength;
    const labelSide = new Map();
    corners.forEach((c, i) => {
      if (i && !labelSide.has(corners[i - 1]) && (c.d - corners[i - 1].d) * pxPerM < 16) { labelSide.set(corners[i - 1], "end"); labelSide.set(c, "start"); }
    });
    const cornerAxis = (list, textAnchor, extra = {}) => Plot.axisX(list.map((c) => c.d), { textAnchor, fontSize: 9, label: null,
      tickFormat: (d) => corners.find((c) => c.d === d)?.label, ...extra });
    const gapPlot = Plot.plot({ width, height: 110, ...MARGIN, marginBottom: 30,
      x: { domain: [0, lapLength], axis: null },
      y: { label: `Gap (s) · ↑ ${a.abbr} ahead`, grid: true, ticks: 3 },
      marks: [cornerRules, Plot.ruleY([0], { stroke: cssColor("--muted") }), Plot.line(gap, { x: "d", y: "gap", stroke: cssColor("--text"), strokeWidth: 1.6 }),
        cornerAxis(corners.filter((c) => !labelSide.has(c)), "middle", { label: "Corner", labelAnchor: "right" }),
        cornerAxis(corners.filter((c) => labelSide.get(c) === "end"), "end", { dx: 1 }),
        cornerAxis(corners.filter((c) => labelSide.get(c) === "start"), "start", { dx: -1 })] });

    // overtakes between A and B over the whole race, placed on this lap; one mark in the row of who passed
    const who = [{ id: idA, abbr: a.abbr, color: colorA, team: byId[idA].TeamColor }, { id: pickedB, abbr: b.abbr, color: colorB }];
    const events = (ot?.overtakes ?? []).filter((o) => otTypes.has(o.type) && o.place != null &&
      ((o.overtaking === idA && o.overtaken === pickedB) || (o.overtaking === pickedB && o.overtaken === idA)))
      .map((o) => ({ ...o, d: o.place * lapLength, corner: nearestCorner(corners, o.place * lapLength, lapLength) }));
    const marks = events.map((o) => { const w = who.find((x) => x.id === o.overtaking); return { d: o.d, who: w.abbr, color: w.color, o }; });
    const otRow = Plot.plot({ width, height: 70, ...MARGIN, marginTop: 6, marginBottom: 6, x,
      y: { label: "Overtakes", domain: [a.abbr, b.abbr] },
      marks: [cornerRules,
        Plot.dot(marks, { x: "d", y: "who", r: 4.5, fill: "color", title: (m) => describe(m.o, byId) })] });

    const readout = Object.assign(document.createElement("div"), { className: "tele-readout" });
    const plots = [speed, throttle, brake, otRow, gapPlot];
    const onMap = { show() {}, hide() {} }; // hook for the map; it draws no cursor of its own
    const cursor = linkCursor(plots, readout, onMap, (d) => {
      const at = (rows, key) => interpolate(rows, d, key);
      const g = interpolate(gap, d, "gap");
      const near = events.filter((o) => Math.abs(o.d - d) < 25).map((o) => describe(o, byId));
      return `${Math.round(d)} m · ${a.abbr} ${Math.round(at(rowsA, "v"))} km/h, throttle ${Math.round(at(rowsA, "throttle"))} %` +
        ` · ${b.abbr} ${Math.round(at(rowsB, "v"))} km/h, throttle ${Math.round(at(rowsB, "throttle"))} %` +
        ` · ${g >= 0 ? `${a.abbr} ahead by` : `${b.abbr} ahead by`} ${Math.abs(g).toFixed(3)} s` +
        (near.length ? ` · here: ${near.join("; ")}` : "");
    });

    const head = Object.assign(document.createElement("div"), { className: "tele-head" });
    head.innerHTML =
      `<span class="tele-key"><i style="border-color:${colorA}"></i><b>${a.abbr}</b> lap ${a.lap} · ${fmt(a.time)} · ${a.compound}</span>` +
      `<span class="tele-key"><i class="dashed" style="border-color:${colorB}"></i><b>${b.abbr}</b> lap ${b.lap} · ${fmt(b.time)} · ${b.compound}</span>` +
      `<span class="tele-delta">${b.abbr} ${b.time >= a.time ? "+" : "−"}${Math.abs(b.time - a.time).toFixed(3)} s</span>` +
      `<span class="tele-delta">${state.pick != null ? `lap ${state.pick}, picked in Gaps &amp; tyres`
        : state.range ? `fastest laps in laps ${state.range[0]}–${state.range[1]} (Gaps &amp; tyres zoom)` : "fastest laps of the race"}</span>`;

    const strip = Object.assign(document.createElement("div"), { className: "tele-strip" });
    strip.append(readout, ...plots);
    const panel = Object.assign(document.createElement("div"), { className: "tele-side" });
    panel.replaceChildren(...overtakesMap({ ot, track, who, events, types: otTypes, lapLength, cursor, onMap, byId,
      width: side ? SIDE_W : Math.min(full, 420), redraw: () => update(last) }));
    const body = Object.assign(document.createElement("div"), { className: side ? "tele-body side" : "tele-body" });
    body.append(strip, panel);
    el.replaceChildren(picker, head, body);
  });
  return update;
}

// Which lap to draw, following Gaps & tyres: the lap clicked there, else the driver's fastest lap inside its
// zoom (from the per-lap telemetry file), else their fastest lap of the race.
async function chooseLap(state, drivers, byId, id) {
  if (state.pick == null && !state.range) return fastestLap(drivers, byId, id);
  const [from, to] = state.pick != null ? [state.pick, state.pick] : state.range;
  const tels = await loadTelemetry(state.year, id).catch(() => null);
  const lap = (drivers[id]?.laps ?? [])
    .filter((l) => l.lapNumber >= from && l.lapNumber <= to && l.lapTime && tels?.[l.lapNumber]?.Distance?.length)
    .sort((p, q) => p.lapTime - q.lapTime)[0];
  if (!lap) return null;
  const tel = tels[lap.lapNumber];
  return {
    abbr: byId[id].Abbreviation, lap: lap.lapNumber, time: lap.lapTime,
    compound: (lap.compound ?? "?").toLowerCase(), tel, length: tel.Distance[tel.Distance.length - 1],
  };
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

function linkCursor(plots, readout, onMap, text) {
  const xScale = plots[0].scale("x");
  const lines = plots.map((p) => d3.select(p).append("line")
    .attr("y1", 0).attr("y2", p.getAttribute("height")).attr("stroke", cssColor("--text"))
    .attr("stroke-width", 1).attr("pointer-events", "none").style("display", "none"));
  const show = (d) => {
    const px = xScale.apply(d);
    for (const l of lines) l.attr("x1", px).attr("x2", px).style("display", null);
    readout.textContent = text(d);
    onMap.show(d);
  };
  const hide = () => {
    for (const l of lines) l.style("display", "none");
    readout.textContent = "Hover the chart to read both drivers at the same point of the lap.";
    onMap.hide();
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
  return { show, hide };
}

// Where A and B passed each other: dots on the track outline in the colour of who passed.
// Hovering a dot moves the strip cursor to the same point of the lap.
function overtakesMap({ ot, track, who, events, types, lapLength, cursor, onMap, byId, width, redraw }) {
  const title = Object.assign(document.createElement("div"), { className: "tele-side-title", textContent: "Where they overtook" });
  if (!ot) return [title, note("No overtakes data for this year.")];

  const info = Object.assign(document.createElement("div"), { className: "tele-side-info" });
  const show = (lines) => info.replaceChildren(...lines.map(([b, t, color]) => {
    const p = document.createElement("div");
    if (b) p.append(Object.assign(document.createElement("b"), { textContent: b }), " ");
    if (color) p.querySelector("b").style.color = color;
    p.append(t);
    return p;
  }));
  const [A, B] = who;
  // empty unless a dot is hovered; a short note when there is nothing to show
  const summary = () => show(events.length ? []
    : [[null, `${A.abbr} and ${B.abbr} never overtook each other`]]);

  const chips = Object.assign(document.createElement("div"), { className: "gap-picker tele-types" });
  for (const [k, name, about] of OT_TYPES) {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: name, title: about });
    b.classList.toggle("on", types.has(k));
    b.setAttribute("aria-pressed", types.has(k));
    b.addEventListener("click", () => {
      if (types.has(k) && types.size === 1) return; // at least one kind stays shown
      types.has(k) ? types.delete(k) : types.add(k);
      redraw();
    });
    chips.append(b);
  }
  // All: every kind at once, as in Overtakes made and suffered; clicked again, back to track passes only
  const everything = types.size === OT_TYPES.length;
  const all = Object.assign(document.createElement("button"), { type: "button", textContent: "All",
    title: "every position change: track, pits, SC/VSC and DNF" });
  all.classList.toggle("on", everything);
  all.setAttribute("aria-pressed", everything);
  all.addEventListener("click", () => {
    types.clear();
    for (const [k] of everything ? [["track"]] : OT_TYPES) types.add(k);
    redraw();
  });
  chips.append(all);

  // outline scaled like the track view (equal x / y scale, y up)
  const xs = track.outline.x, ys = track.outline.y, pad = 18;
  const [x0, x1] = d3.extent(xs), [y0, y1] = d3.extent(ys);
  const height = Math.round(width * 0.66);
  const k = Math.min((width - 2 * pad) / (x1 - x0), (height - 2 * pad) / (y1 - y0));
  const ox = (width - k * (x1 - x0)) / 2, oy = (height - k * (y1 - y0)) / 2;
  const proj = (x, y) => [ox + k * (x - x0), height - oy - k * (y - y0)];
  const pts = xs.map((x, i) => proj(x, ys[i]));
  pts.push(pts[0]);
  const along = [0];
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = along[along.length - 1];
  // point and unit normal at a share of the lap
  const at = (share) => {
    const s = (((share % 1) + 1) % 1) * total;
    const i = Math.min(pts.length - 2, Math.max(0, d3.bisectRight(along, s) - 1));
    const f = (s - along[i]) / (along[i + 1] - along[i] || 1);
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1], len = Math.hypot(bx - ax, by - ay) || 1;
    return { x: ax + (bx - ax) * f, y: ay + (by - ay) * f, nx: -(by - ay) / len, ny: (bx - ax) / len };
  };

  const ink = cssColor("--text"), muted = cssColor("--muted");
  const svg = d3.create("svg").attr("viewBox", [0, 0, width, height]).attr("width", width).attr("height", height).attr("font-size", 10);
  svg.append("path").attr("d", d3.line()(pts)).attr("fill", "none").attr("stroke", "#d6d6d3").attr("stroke-width", 6).attr("stroke-linejoin", "round");
  const sf = at(0);
  svg.append("line").attr("x1", sf.x - sf.nx * 7).attr("y1", sf.y - sf.ny * 7).attr("x2", sf.x + sf.nx * 7).attr("y2", sf.y + sf.ny * 7)
    .attr("stroke", ink).attr("stroke-width", 2);
  // corner numbers placed like the unrolled-lap map: pushed out along each corner's own angle
  for (const c of track.corners) {
    const r = (c.Angle * Math.PI) / 180, off = 12 / k;
    const [tx, ty] = proj(c.X + Math.cos(r) * off, c.Y + Math.sin(r) * off);
    svg.append("text").attr("x", tx).attr("y", ty).attr("dy", "0.35em").attr("text-anchor", "middle")
      .attr("fill", muted).text(c.Number + c.Letter);
  }

  // one dot per overtake, on the track line, in the colour of who overtook; dots in the same spot are
  // spread along the track (tangent = normal turned by 90°) so none hides another
  const bins = d3.group(events, (o) => Math.round(o.place * 120));
  const dots = events.map((o) => {
    const same = bins.get(Math.round(o.place * 120)), n = same.indexOf(o);
    const p = at(o.place), off = (n - (same.length - 1) / 2) * 9;
    return { o, w: who.find((w) => w.id === o.overtaking), x: p.x + p.ny * off, y: p.y - p.nx * off };
  });
  svg.append("g").selectAll("circle").data(dots).join("circle")
    .attr("cx", (m) => m.x).attr("cy", (m) => m.y).attr("r", 4.5).attr("fill", (m) => m.w.color)
    .attr("stroke", cssColor("--card")).attr("stroke-width", 1.5).style("cursor", "pointer")
    .on("pointerenter", function (_, m) {
      d3.select(this).attr("r", 6.5);
      cursor.show(m.o.d);
      show([[`Lap ${m.o.lap}`, describe(m.o, byId)], [null, OT_TYPES.find(([t]) => t === m.o.type)?.[2] ?? m.o.type]]);
    })
    .on("pointerleave", function () { d3.select(this).attr("r", 4.5); cursor.hide(); summary(); });

  const key = document.createElement("div");
  key.className = "tele-side-key";
  key.innerHTML = who.map((w) => `<span><svg width="12" height="12"><circle cx="6" cy="6" r="4.5" fill="${w.color}"/></svg>${w.abbr} overtook</span>`).join("");

  summary();
  return [title, chips, svg.node(), key, info];
}

function nearestCorner(corners, d, lapLength) {
  let best = null, dist = Infinity;
  for (const c of corners) {
    const e = Math.min(Math.abs(c.d - d), lapLength - Math.abs(c.d - d));
    if (e < dist) { dist = e; best = c; }
  }
  return best ? { label: best.label, before: d < best.d && dist < lapLength / 2, dist } : null;
}

// "NOR overtook PIA · into turn 7" (near a corner) or "· 300 m before turn 2" (on a straight)
function describe(o, byId) {
  const n = (id) => byId[id]?.Abbreviation ?? id;
  const c = o.corner;
  const where = !c ? "" : c.dist < 60 ? ` · at turn ${c.label}` : ` · ${Math.round(c.dist / 10) * 10} m ${c.before ? "before" : "after"} turn ${c.label}`;
  return `${n(o.overtaking)} overtook ${n(o.overtaken)}${where}`;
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
