import { d3, Plot, latestOnly, cssColor } from "../lib.js";
import { loadRace, loadDrivers, loadTrack } from "../data.js";

const MARGIN = { marginLeft: 64, marginRight: 16, style: { fontSize: "12px", color: "var(--text)" } };

export function createTelemetryStrip(el) {
  let pickedB = null; // kept while the year stays the same

  const update = latestOnly(async (state, isCurrent) => {
    const [race, drivers, track] = await Promise.all([loadRace(state.year), loadDrivers(state.year), loadTrack()]);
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

    const width = el.clientWidth || 900;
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

    el.replaceChildren(picker, head, readout, ...plots);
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
