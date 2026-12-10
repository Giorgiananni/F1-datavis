// Pit times (overview, selected year): pit lane time of every stop by lap.
// The selected driver is highlighted, the rest of the field is grey; "Teammate" adds the other driver of the
// same team as rings in the same colour (same pit crew, so their stops compare directly).
// Typical stops sit in a framed, zoomed box; outliers in their own box (full scale break).
// Stops slower than Y_MAX sit above the scale as arrows; red-flag tyre changes are left out.
// Every colour comes from css/style.css through the .pit-* classes (highlight colour: --pit-highlight).

import { d3, latestOnly } from "../lib.js";
import { loadRace, loadDrivers, validLap } from "../data.js";
import { setState } from "../state.js";
import { neutralisations } from "./positionsByLap.js";

// y axis in seconds, split in zones: the typical stops of the race (inside the Tukey fences,
// Q1 - 1.5 IQR .. Q3 + 1.5 IQR) get a framed, stretched box so close times are told apart; outliers
// sit outside it in squeezed zones; stops slower than Y_MAX become arrows in the off-scale row.
// Px per second are fixed (not fitted per race) so the years still compare.
const Y_MAX = 60;
const BOX_PX_PER_S = 40, BOX_PAD = 10;               // typical-stops box
const OUT_PX_PER_S = 6.5, OUT_PAD = 6, ZONE_GAP = 16;             // outlier zones, and the gap to the box
const OUT_STEPS = [2, 4, 5, 10], OUT_MAX_TICKS = 5;  // outlier tick step: smallest one giving <= 5 ticks
const SHORT = { "Safety car": "SC", VSC: "VSC", "Red flag": "RF" };
const BAND_CLASS = { "Safety car": "pit-band-sc", VSC: "pit-band-vsc", "Red flag": "pit-band-rf" };
const ORDER = { f: 0, mate: 1, sel: 2 }; // drawing order: highlighted dots on top

export function createPitTimes(el) {
  const options = { median: false, mate: false }; // this view's switches, kept across redraws
  let lastState = null;

  const update = latestOnly(async (state, isCurrent) => {
    lastState = state;
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    const info = Object.fromEntries(race.results.map((r) => [r.DriverId, r]));
    const stops = pitStops(drivers, info);
    const selected = state.driver;
    const team = info[selected]?.TeamName;
    const mate = race.results.find((r) => r.TeamName === team && r.DriverId !== selected)?.DriverId;
    const role = (id) => (id === selected ? "sel" : options.mate && id === mate ? "mate" : "f");

    const leaderLaps = drivers[race.results[0].DriverId].laps;
    const bands = mergeBands(neutralisations(race.trackStatus, leaderLaps));
    const select = (id) => setState({ driver: id, lap: validLap(drivers[id], state.lap) });

    const box = document.createElement("div");
    box.className = "pit-box";
    const tip = Object.assign(document.createElement("div"), { className: "pit-tip", hidden: true });
    const svg = chart({ width: el.clientWidth || 900, race, stops, bands, role, options, tip, box, select });
    box.append(svg, tip);

    const count = (id) => {
      const n = stops.filter((s) => s.id === id).length;
      return n ? `${n} timed stop${n === 1 ? "" : "s"}` : "no timed stops";
    };
    const mateAbbr = info[mate]?.Abbreviation ?? mate;
    const head = document.createElement("div");
    head.className = "pit-head";
    head.innerHTML = `<b class="pit-who">${info[selected]?.Abbreviation ?? selected}</b> ${team ?? ""}` +
      ` · ${count(selected)}` + (options.mate && mate ? ` · <b class="pit-who">${mateAbbr}</b> ${count(mate)}` : "");

    el.replaceChildren(controls(options, () => update(lastState)), legend(options, mate && mateAbbr), head, box);
  });
  return update;
}

// Every pit stop: pit-in on lap N to pit-out on lap N+1. Tyre changes made while the red flag was out
// (cars parked in the pit lane) are not pit stops and are left out of the chart.
function pitStops(drivers, info) {
  const stops = [];
  for (const [id, d] of Object.entries(drivers)) {
    const byLap = new Map(d.laps.map((l) => [l.lapNumber, l]));
    for (const l of d.laps) {
      if (l.pitIn == null) continue;
      const out = byLap.get(l.lapNumber + 1);
      if (out?.pitOut == null) continue;
      const status = (l.trackStatus ?? "") + (out.trackStatus ?? "");
      const stop = {
        id, abbr: info[id]?.Abbreviation ?? id, name: info[id]?.FullName ?? id, team: info[id]?.TeamName ?? "",
        lap: l.lapNumber, time: out.pitOut - l.pitIn,
        under: status.includes("4") ? "safety car" : /[67]/.test(status) ? "VSC" : null,
      };
      if (!(l.trackStatus ?? "").includes("5")) stops.push(stop);
    }
  }
  return stops;
}

// Touching bands of the same kind become one (e.g. two VSC messages in a row).
function mergeBands(bands) {
  const out = [];
  for (const b of [...bands].sort((a, c) => a.from - c.from)) {
    const last = out[out.length - 1];
    if (last && last.name === b.name && b.from <= last.to) last.to = Math.max(last.to, b.to);
    else out.push({ ...b });
  }
  return out;
}

// Whole-second range of the typical stops: everything inside the Tukey fences (at least 3 s wide).
function coreRange(times) {
  const t = [...times].sort(d3.ascending);
  if (!t.length) return [20, 26];
  let core = t;
  if (t.length >= 4) {
    const q1 = d3.quantileSorted(t, 0.25), q3 = d3.quantileSorted(t, 0.75), iqr = q3 - q1;
    core = t.filter((v) => v >= q1 - 1.5 * iqr && v <= q3 + 1.5 * iqr);
  }
  let lo = Math.floor(core[0]), hi = Math.ceil(core[core.length - 1]);
  const extra = 3 - (hi - lo);
  if (extra > 0) { lo -= Math.floor(extra / 2); hi += Math.ceil(extra / 2); }
  return [lo, hi];
}

const fmt = (s) => (s >= 120 ? `${(s / 60).toFixed(1)} min` : `${s.toFixed(1)} s`);

function chart({ width, race, stops, bands, role, options, tip, box, select }) {
  const m = { left: 58, right: 14, bottom: 34 };
  const x = d3.scaleLinear([0, race.totalLaps], [m.left, width - m.right]);

  // y axis in zones: a zoomed box for the typical stops, compressed zones above/below it for the
  // outliers, and stops slower than Y_MAX as arrows in the off-scale row
  const onScale = stops.filter((s) => s.time <= Y_MAX).map((s) => s.time);
  const [lo, hi] = coreRange(onScale);
  const highOut = onScale.filter((t) => t > hi), lowOut = onScale.filter((t) => t < lo);
  const hasOut = stops.some((s) => s.time > Y_MAX);

  // band labels (SC, VSC, RF) all on one row at the very top; a label that would overlap the
  // previous one is pushed right just enough to clear it
  let lastEnd = -Infinity;
  const bandLabels = bands.map((b) => {
    const x1 = x(b.from), x2 = x(b.to), w = SHORT[b.name].length * 7 + 4;
    const cx = Math.max((x1 + x2) / 2, lastEnd + w / 2);
    lastEnd = cx + w / 2;
    return { b, x1, x2, cx, row: 0 };
  });
  const labelH = bands.length ? 16 : 0;

  // off-scale row under the labels, then the plot
  const outRow = hasOut ? labelH + 12 : null;
  const top = hasOut ? outRow + 26 : labelH + 8;

  // zone heights: outliers squeezed (OUT_PX_PER_S), typical stops stretched (BOX_PX_PER_S).
  // Each outlier zone is a whole number of equal tick steps counted from the box edge (e.g. 34, 36, 38)
  const outStep = (span) => OUT_STEPS.find((s) => Math.ceil(span / s) <= OUT_MAX_TICKS) ?? OUT_STEPS.at(-1);
  const highStep = highOut.length ? outStep(d3.max(highOut) - hi) : 0;
  const lowStep = lowOut.length ? outStep(lo - d3.min(lowOut)) : 0;
  const highTo = highOut.length ? hi + Math.ceil((d3.max(highOut) - hi) / highStep) * highStep : hi;
  const lowFrom = lowOut.length ? lo - Math.ceil((lo - d3.min(lowOut)) / lowStep) * lowStep : lo;
  // full scale break: every zone is its own framed panel, panels stacked with an empty gap between them
  const panels = [];
  let py = top;
  const addPanel = (from, to, pxPerS, pad, ticks, core = false) => {
    const h = pad * 2 + (to - from) * pxPerS;
    panels.push({ from, to, top: py, bottom: py + h, ticks, core,
      scale: d3.scaleLinear([from, to], [py + h - pad, py + pad]) });
    py += h + ZONE_GAP;
  };
  const range = (a, b, s) => d3.range(a, b + 1e-9, s);
  if (highOut.length) addPanel(hi, highTo, OUT_PX_PER_S, OUT_PAD, range(hi + highStep, highTo, highStep));
  addPanel(lo, hi, BOX_PX_PER_S, BOX_PAD, range(lo, hi, hi - lo <= 6 ? 1 : 2), true);
  if (lowOut.length) addPanel(lowFrom, lo, OUT_PX_PER_S, OUT_PAD, range(lowFrom, lo - lowStep, lowStep));
  const core = panels.find((p) => p.core);
  const bottom = panels.at(-1).bottom, height = bottom + m.bottom;
  const panelOf = (v) => (v > hi ? panels[0] : v < lo ? panels.at(-1) : core);
  const y = (v) => panelOf(v).scale(v);

  const svg = d3.create("svg").attr("class", "pit-chart").attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", width).attr("height", height).attr("role", "img")
    .attr("aria-label", `Pit lane time of every stop in ${race.year}, by lap`);

  // bands use the race status patterns of index.html (VSC lines, safety car cross-hatch, red flag stripes)

  // neutralisation columns: from the very top through the first panel, then inside each other panel
  // only, so nothing crosses the gaps of the scale break; labels drawn after so no column covers one
  const g = svg.append("g");
  for (const l of bandLabels) {
    panels.forEach((p, i) => {
      const y0 = i === 0 ? 0 : p.top;
      g.append("rect").attr("class", BAND_CLASS[l.b.name]).attr("x", l.x1).attr("y", y0).attr("width", l.x2 - l.x1).attr("height", p.bottom - y0);
    });
  }
  for (const l of bandLabels) text(g, l.cx, 11 + l.row * 12, SHORT[l.b.name], "pit-band-label", "middle");

  // panels: frame, grid at evenly spaced ticks (outlier panels count their steps from the box edge)
  for (const p of panels) {
    for (const v of p.ticks) {
      const ty = p.scale(v);
      g.append("line").attr("class", "pit-grid").attr("x1", m.left).attr("x2", width - m.right).attr("y1", ty).attr("y2", ty);
      g.append("line").attr("class", "pit-axis").attr("x1", m.left - 4).attr("x2", m.left).attr("y1", ty).attr("y2", ty);
      text(g, m.left - 8, ty + 4, `${v} s`, "pit-axis-label", "end");
    }
    g.append("rect").attr("class", "pit-core").attr("x", m.left).attr("y", p.top)
      .attr("width", width - m.left - m.right).attr("height", p.bottom - p.top);
  }
  g.append("line").attr("class", "pit-axis").attr("x1", m.left).attr("x2", width - m.right).attr("y1", bottom).attr("y2", bottom);
  for (const l of x.ticks(Math.min(10, Math.floor(width / 70)))) {
    g.append("line").attr("class", "pit-axis").attr("x1", x(l)).attr("x2", x(l)).attr("y1", bottom).attr("y2", bottom + 4);
    text(g, x(l), bottom + 17, l, "pit-axis-label", "middle");
  }
  text(g, width - m.right, height - 2, "Lap →", "pit-axis-label", "end");

  // field average of the typical stops only: red-flag stays are not stops, and outliers (penalties,
  // repairs, long waits) would drag it up, so both are left out
  const regular = stops.filter((s) => s.time >= lo && s.time <= hi);
  if (options.median && regular.length) {
    const avg = d3.mean(regular, (s) => s.time);
    g.append("line").attr("class", "pit-median").attr("x1", m.left).attr("x2", width - m.right).attr("y1", y(avg)).attr("y2", y(avg));
    text(g, width - m.right - 2, y(avg) - 5, `average ${avg.toFixed(1)} s`, "pit-median-label pit-halo", "end");
  }

  // tooltip + hover preview of the driver under the pointer
  const dots = svg.append("g");
  const showTip = (event, html) => {
    tip.innerHTML = html;
    tip.hidden = false;
    const [px, py] = d3.pointer(event, box);
    const left = px + 14 + tip.offsetWidth > box.clientWidth ? px - 14 - tip.offsetWidth : px + 14;
    tip.style.left = `${Math.max(0, left)}px`;
    tip.style.top = `${py + 14}px`;
  };
  const hideTip = () => { tip.hidden = true; svg.classed("previewing", false); dots.selectAll(".pv").classed("pv", false); };
  const hit = (cx, cy, s) => {
    dots.append("circle").attr("class", "pit-hit").attr("cx", cx).attr("cy", cy).attr("r", 9)
      .attr("tabindex", 0).attr("role", "button").attr("aria-label", `${s.abbr} lap ${s.lap}, ${fmt(s.time)}`)
      .on("pointerenter pointermove", (event) => {
        showTip(event, `<b>${s.name}</b> · ${s.team}<br>lap ${s.lap} · ${s.time.toFixed(2)} s${s.under ? ` · under ${s.under}` : ""}`);
        svg.classed("previewing", true);
        dots.selectAll(`.pit-f[data-id="${s.id}"]`).classed("pv", true);
      })
      .on("pointerleave blur", hideTip)
      .on("click", () => { hideTip(); select(s.id); })
      .on("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(s.id); } });
  };
  const arrow = (parent, cx, cy, cls, size = 4.5) =>
    parent.append("path").attr("class", cls).attr("d", `M${cx} ${cy - 6} L${cx + size} ${cy + 4} L${cx - size} ${cy + 4} Z`);


  // stops: field first, then the teammate, then the selected driver on top; both are labelled with the time
  const labelText = (s) => fmt(s.time);
  const labels = [];
  for (const s of [...stops].sort((a, b) => ORDER[role(a.id)] - ORDER[role(b.id)])) {
    const r = role(s.id), cx = x(s.lap);
    if (s.time > Y_MAX) {
      arrow(dots, cx, outRow, `pit-out ${r}`).attr("data-id", s.id);
      text(dots, cx + 8, outRow + 4, r === "f" ? fmt(s.time) : labelText(s, r),
        `pit-halo ${r === "f" ? "pit-axis-label" : `pit-${r}-label`}`, "start");
      hit(cx, outRow, s);
      continue;
    }
    const cy = y(s.time);
    dots.append("circle").attr("class", `pit-${r}`).attr("data-id", s.id)
      .attr("cx", cx).attr("cy", cy).attr("r", r === "sel" ? 6 : r === "mate" ? 5 : 3.6);
    if (r !== "f") labels.push({ cx, cy, s, r });
    hit(cx, cy, s);
  }

  // labels: selected driver's times on the right of the dot, the teammate's on the left (so a double stop on
  // the same lap keeps both readable), nudged up away from other labels on the same side
  const placed = [];
  for (const l of labels.sort((a, b) => b.cy - a.cy)) {
    const right = l.r === "mate" ? l.cx < m.left + 60 : l.cx < width - 110;
    let ly = l.cy + 4;
    for (let k = 0; k < 6; k++) {
      const near = placed.find((p) => p.right === right && Math.abs(p.x - l.cx) < 90 && Math.abs(p.y - ly) < 12);
      if (!near) break;
      ly = near.y - 12;
    }
    placed.push({ x: l.cx, y: ly, right });
    text(dots, l.cx + (right ? 10 : -10), ly, labelText(l.s, l.r),
      `pit-halo pit-${l.r}-label`, right ? "start" : "end");
  }
  // hit areas above every label so hovering always works
  dots.selectAll(".pit-hit").raise();

  return svg.node();
}

function text(parent, x, y, value, cls, anchor) {
  return parent.append("text").attr("class", cls).attr("x", x).attr("y", y).attr("text-anchor", anchor).text(value);
}

// on/off buttons, same component as the toggles of the weather & tyres chart
function controls(options, redraw) {
  const box = document.createElement("div");
  box.className = "gap-picker";
  for (const [key, label] of [["median", "Field average"], ["mate", "Teammate"]]) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.classList.toggle("on", options[key]);
    b.setAttribute("aria-pressed", options[key]);
    b.addEventListener("click", () => { options[key] = !options[key]; redraw(); });
    box.append(b);
  }
  return box;
}

function legend(options, mateAbbr) {
  const key = (svg, label) => `<span><svg width="14" height="14" viewBox="-7 -7 14 14">${svg}</svg>${label}</span>`;
  const div = document.createElement("div");
  div.className = "pits-legend";
  div.innerHTML = [
    key('<circle class="pit-sel" r="5.5"/>', "Selected driver"),
    options.mate && mateAbbr ? key('<circle class="pit-mate" r="4.5"/>', `Teammate (${mateAbbr})`) : "",
    key('<circle class="pit-f" r="3.5"/>', "Rest of field"),
    options.median ? key('<line class="pit-median" x1="-7" x2="7"/>', "Field average") : "",
  ].join("");
  return div;
}
