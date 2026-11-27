// Pit stops (overview, selected year): pit lane time of every stop by lap.
// The selected driver (and, if switched on, their teammate) is highlighted, the rest of the field is grey.
// Stops slower than Y_MAX and red-flag tyre changes sit above the scale as arrows.
// Every colour comes from css/style.css through the .pit-* classes (highlight colour: --pit-highlight).

import { d3, latestOnly } from "../lib.js";
import { loadRace, loadDrivers, validLap } from "../data.js";
import { setState } from "../state.js";
import { neutralisations } from "./positions.js";

// y axis in seconds: always from Y_MIN, up to the slowest stop of the race but never past Y_MAX
// (slower stops become arrows); same px per second every year so the years compare
const Y_MIN = 27, Y_MAX = 46, PX_PER_S = 15;
const SHORT = { "Safety car": "SC", VSC: "VSC", "Red flag": "RF" };
const BAND_CLASS = { "Safety car": "pit-band-sc", VSC: "pit-band-vsc", "Red flag": "pit-band-rf" };
const ORDER = { f: 0, tm: 1, sel: 2 }; // drawing order: highlighted dots on top

export function createPitStops(el) {
  const options = { teammate: true, median: true }; // this view's switches, kept across redraws
  let lastState = null;

  const update = latestOnly(async (state, isCurrent) => {
    lastState = state;
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    const info = Object.fromEntries(race.results.map((r) => [r.DriverId, r]));
    const { stops, redFlag } = pitStops(drivers, info);
    const selected = state.driver;
    const team = info[selected]?.TeamName;
    const mates = race.results.filter((r) => r.TeamName === team && r.DriverId !== selected).map((r) => r.DriverId);
    const role = (id) => (id === selected ? "sel" : options.teammate && mates.includes(id) ? "tm" : "f");

    const leaderLaps = drivers[race.results[0].DriverId].laps;
    const bands = mergeBands(neutralisations(race.trackStatus, leaderLaps));
    const select = (id) => setState({ driver: id, lap: validLap(drivers[id], state.lap) });

    const box = document.createElement("div");
    box.className = "pit-box";
    const tip = Object.assign(document.createElement("div"), { className: "pit-tip", hidden: true });
    const svg = chart({ width: el.clientWidth || 900, race, stops, redFlag, bands, role, info, selected, options, tip, box, select });
    box.append(svg, tip);

    const n = stops.filter((s) => s.id === selected).length;
    const head = document.createElement("div");
    head.className = "pit-head";
    head.innerHTML = `<b class="pit-who">${info[selected]?.Abbreviation ?? selected}</b> ${team ?? ""}` +
      (options.teammate && mates.length ? ` · teammate ${mates.map((id) => info[id].Abbreviation).join(", ")}` : "") +
      ` · ${n} timed stop${n === 1 ? "" : "s"}`;

    el.replaceChildren(controls(options, () => update(lastState)), legend(options), head, box);
  });
  return update;
}

// Every pit stop: pit-in on lap N to pit-out on lap N+1. Tyre changes made while the red flag was out
// (cars parked in the pit lane) are kept apart: one per driver, their longest stay.
function pitStops(drivers, info) {
  const stops = [], redFlag = new Map();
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
      if ((l.trackStatus ?? "").includes("5")) {
        if (!redFlag.has(id) || stop.time > redFlag.get(id).time) redFlag.set(id, stop);
      } else stops.push(stop);
    }
  }
  return { stops, redFlag: [...redFlag.values()] };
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

const fmt = (s) => (s >= 120 ? `${(s / 60).toFixed(1)} min` : `${s.toFixed(1)} s`);

function chart({ width, race, stops, redFlag, bands, role, info, selected, options, tip, box, select }) {
  const m = { left: 58, right: 14, bottom: 34 };
  const x = d3.scaleLinear([0, race.totalLaps], [m.left, width - m.right]);

  // y axis only as tall as this race needs (up to Y_MAX), at a fixed px per second so years compare
  const slowest = d3.max(stops, (s) => s.time) ?? Y_MIN;
  const yMax = Math.min(Y_MAX, Math.max(34, Math.ceil((slowest + 0.5) / 2) * 2));
  const hasOut = stops.some((s) => s.time > yMax);
  const hasRf = redFlag.length > 0;

  // band labels (SC, VSC, RF) in a row at the very top; labels of narrow neighbouring bands stack
  let lastEnd = -Infinity;
  const bandLabels = bands.map((b) => {
    const x1 = x(b.from), x2 = x(b.to), cx = (x1 + x2) / 2, w = SHORT[b.name].length * 7 + 4;
    const row = lastEnd > cx - w / 2 ? 1 : 0;
    lastEnd = row ? -Infinity : cx + w / 2;
    return { b, x1, x2, cx, row };
  });
  const labelH = bands.length ? (bandLabels.some((l) => l.row) ? 28 : 16) : 0;

  // off-scale rows under the labels, then the plot
  let cursor = labelH + 12;
  const rfRow = hasRf ? cursor : null;
  if (hasRf) cursor += 26;
  const outRow = hasOut ? cursor : null;
  if (hasOut) cursor += 26;
  const sepY = hasRf || hasOut ? cursor - 14 : null;
  const top = hasRf || hasOut ? cursor : labelH + 8;
  const plotH = (yMax - Y_MIN) * PX_PER_S, bottom = top + plotH, height = bottom + m.bottom;
  const y = d3.scaleLinear([Y_MIN, yMax], [bottom, top]);

  const svg = d3.create("svg").attr("class", "pit-chart").attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", width).attr("height", height).attr("role", "img")
    .attr("aria-label", `Pit lane time of every stop in ${race.year}, by lap`);

  // VSC = hatched, safety car = solid, red flag = solid red: told apart without relying on hue
  const pat = svg.append("defs").append("pattern").attr("id", "pit-vsc-hatch").attr("width", 6).attr("height", 6)
    .attr("patternUnits", "userSpaceOnUse").attr("patternTransform", "rotate(45)");
  pat.append("rect").attr("class", "pit-hatch-bg").attr("width", 6).attr("height", 6);
  pat.append("line").attr("class", "pit-hatch-line").attr("y2", 6);

  // neutralisation columns over the whole height; labels drawn after so no column covers one
  const g = svg.append("g");
  for (const l of bandLabels) {
    g.append("rect").attr("class", BAND_CLASS[l.b.name]).attr("x", l.x1).attr("y", 0).attr("width", l.x2 - l.x1).attr("height", bottom);
  }
  for (const l of bandLabels) text(g, l.cx, 11 + l.row * 12, SHORT[l.b.name], "pit-band-label", "middle");

  // off-scale row titles, and a dashed line: everything above it is off the scale
  if (hasRf) text(g, m.left - 8, rfRow + 4, "Red flag", "pit-rf-label", "end");
  if (hasOut) text(g, m.left - 8, outRow + 4, `> ${yMax} s`, "pit-axis-label", "end");
  if (sepY != null) {
    g.append("line").attr("class", "pit-rowsep").attr("x1", m.left).attr("x2", width - m.right).attr("y1", sepY).attr("y2", sepY);
  }
  for (let v = 28; v <= yMax; v += 2) {
    g.append("line").attr("class", "pit-grid").attr("x1", m.left).attr("x2", width - m.right).attr("y1", y(v)).attr("y2", y(v));
    text(g, m.left - 8, y(v) + 4, `${v} s`, "pit-axis-label", "end");
  }
  g.append("line").attr("class", "pit-axis").attr("x1", m.left).attr("x2", width - m.right).attr("y1", bottom).attr("y2", bottom);
  for (const l of x.ticks(Math.min(10, Math.floor(width / 70)))) {
    g.append("line").attr("class", "pit-axis").attr("x1", x(l)).attr("x2", x(l)).attr("y1", bottom).attr("y2", bottom + 4);
    text(g, x(l), bottom + 17, l, "pit-axis-label", "middle");
  }
  text(g, width - m.right, height - 2, "Lap →", "pit-axis-label", "end");

  // field median (red-flag stays are not stops, so they are left out)
  if (options.median && stops.length) {
    const med = d3.median(stops, (s) => s.time);
    g.append("line").attr("class", "pit-median").attr("x1", m.left).attr("x2", width - m.right).attr("y1", y(med)).attr("y2", y(med));
    text(g, width - m.right - 2, y(med) - 5, `median ${med.toFixed(1)} s`, "pit-median-label pit-halo", "end");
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

  // red flag: one arrow in the red-flag column, filled when the selected driver changed tyres there
  if (hasRf) {
    const rfBand = bands.find((b) => b.name === "Red flag");
    const cx = rfBand ? x((rfBand.from + rfBand.to) / 2) : x(redFlag[0].lap);
    const mine = redFlag.find((s) => s.id === selected);
    const mate = redFlag.find((s) => role(s.id) === "tm");
    arrow(dots, cx, rfRow, `pit-rf-arrow ${mine ? "sel" : mate ? "tm" : ""}`, 5);
    // short label: number of cars + who of the highlighted drivers was there (times in the tooltip)
    const label = dots.append("text").attr("class", "pit-halo").attr("x", cx + 10).attr("y", rfRow + 4);
    label.append("tspan").attr("class", "pit-axis-label").text(`${redFlag.length} cars`);
    if (mine) label.append("tspan").attr("class", "pit-sel-label").text(` · ${mine.abbr} ${fmt(mine.time)}`);
    if (mate) label.append("tspan").attr("class", "pit-tm-label").text(` · ${mate.abbr} ${fmt(mate.time)}`);
    // tooltip: one short explanation, then every car's time (the selected driver in bold)
    const list = [...redFlag].sort((a, b) => b.time - a.time)
      .map((s) => (s.id === selected ? `<b>${s.abbr} ${fmt(s.time)}</b>` : `${s.abbr} ${fmt(s.time)}`)).join("<br>");
    dots.append("circle").attr("class", "pit-hit").attr("cx", cx).attr("cy", rfRow).attr("r", 10)
      .attr("aria-label", `Red flag: ${redFlag.length} tyre changes`)
      .on("pointerenter pointermove", (event) => showTip(event,
        `<b>Cars parked in the pit lane</b><br>${list}`))
      .on("pointerleave", hideTip);
  }

  // stops: field first, then teammate, then the selected driver on top
  // label text: with the teammate on, both show their code (the selected one is bold via its class)
  const labelText = (s, r) => (r === "tm" || (r === "sel" && options.teammate) ? `${s.abbr} ${fmt(s.time)}` : fmt(s.time));
  const labels = [];
  for (const s of [...stops].sort((a, b) => ORDER[role(a.id)] - ORDER[role(b.id)])) {
    const r = role(s.id), cx = x(s.lap);
    if (s.time > yMax) {
      arrow(dots, cx, outRow, `pit-out ${r}`).attr("data-id", s.id);
      text(dots, cx + 8, outRow + 4, r === "f" ? fmt(s.time) : labelText(s, r),
        `pit-halo ${r === "sel" ? "pit-sel-label" : r === "tm" ? "pit-tm-label" : "pit-axis-label"}`, "start");
      hit(cx, outRow, s);
      continue;
    }
    const cy = y(s.time);
    dots.append("circle").attr("class", `pit-${r}`).attr("data-id", s.id)
      .attr("cx", cx).attr("cy", cy).attr("r", r === "sel" ? 6 : r === "tm" ? 4.6 : 3.6);
    if (r !== "f") labels.push({ cx, cy, s, r });
    hit(cx, cy, s);
  }

  // labels: the selected driver shows its time, the teammate code + time; nudged up away from each other
  const placed = [];
  for (const l of labels.sort((a, b) => b.cy - a.cy)) {
    let ly = l.cy + 4;
    for (let k = 0; k < 6; k++) {
      const near = placed.find((p) => Math.abs(p.x - l.cx) < 90 && Math.abs(p.y - ly) < 12);
      if (!near) break;
      ly = near.y - 12;
    }
    placed.push({ x: l.cx, y: ly });
    const right = l.cx < width - 110;
    text(dots, l.cx + (right ? 10 : -10), ly, labelText(l.s, l.r),
      `pit-halo ${l.r === "sel" ? "pit-sel-label" : "pit-tm-label"}`, right ? "start" : "end");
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
  for (const [key, label] of [["teammate", "Teammate"], ["median", "Field median"]]) {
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

function legend(options) {
  const key = (svg, label) => `<span><svg width="14" height="14" viewBox="-7 -7 14 14">${svg}</svg>${label}</span>`;
  const tri = "M0 -6 L5 4 L-5 4 Z";
  const div = document.createElement("div");
  div.className = "pits-legend";
  div.innerHTML = [
    key('<circle class="pit-sel" r="5.5"/>', "Selected driver"),
    options.teammate ? key('<circle class="pit-tm" r="4.3"/>', "Teammate") : "",
    key('<circle class="pit-f" r="3.5"/>', "Rest of field"),
    options.median ? key('<line class="pit-median" x1="-7" x2="7"/>', "Field median") : "",
    key(`<path class="pit-out f" d="${tri}"/>`, `Off the scale (> ${Y_MAX} s)`),
  ].join("");
  return div;
}
