// Parallel coordinates (overview, selected year): one line per driver across strategy and result axes.
// The selected driver's line is highlighted on top; the rest of the field is one muted colour in the back.
// Click a line or a driver code at the Finish axis to make that driver the selected one.
// Every colour comes from css/style.css through the .pc-* classes (highlight colour: --pc-highlight).

import { d3, latestOnly } from "../lib.js";
import { loadRace, loadDrivers, loadOvertakes, validLap } from "../data.js";
import { setState } from "../state.js";

// axes, left to right; "down" = position axes where P1 is at the top,
// "int" = whole numbers only (no 1.5 pit stops), "tight" = scale ends exactly at the lowest and highest value
// so the lines spread over the whole height (no rounding of the ends)
const AXES = [
  { key: "grid", label: "Grid", down: true, fmt: (v) => `P${v}` },
  { key: "firstStint", label: "First stint (laps)", int: true, fmt: (v) => `${v} laps` },
  { key: "stops", label: "Pit stops", int: true, fmt: (v) => `${v}` },
  { key: "pitTime", label: "Avg pit lane (s)", tight: true, fmt: (v) => `${v.toFixed(1)} s` },
  // tooltip shows the sum: places gained − places lost in pit-related position changes = net
  { key: "pitNet", label: "Pit swaps net", int: true,
    fmt: (v, r) => `${r.pitGain} − ${r.pitLoss} = ${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}` },
  { key: "gained", label: "Places gained", int: true, fmt: (v) => (v > 0 ? `+${v}` : `${v}`) },
  { key: "finish", label: "Finish", down: true, fmt: (v) => `P${v}` },
];

export function createParallel(el) {
  return latestOnly(async (state, isCurrent) => {
    const [race, drivers, overtakes] = await Promise.all([loadRace(state.year), loadDrivers(state.year), loadOvertakes(state.year)]);
    if (!isCurrent()) return;

    const rows = driverRows(race, drivers, overtakes.overtakes);
    const select = (id) => setState({ driver: id, lap: validLap(drivers[id], state.lap) });

    const box = document.createElement("div");
    box.className = "pc-box";
    const tip = Object.assign(document.createElement("div"), { className: "pit-tip", hidden: true });
    box.append(chart({ width: el.clientWidth || 900, rows, selected: state.driver, tip, box, select }), tip);
    el.replaceChildren(header(rows, state.driver), box);
  });
}

// One row of values per driver. Grid 0 (pit-lane start) counts as last on the grid.
// Pit stops and pit lane time leave out tyre changes made under the red flag (cars parked, not a stop).
// Pit swaps net = places won minus places lost in position changes caused by pit stops (overtakes export).
function driverRows(race, drivers, overtakes) {
  const n = race.results.length;
  return race.results.filter((r) => drivers[r.DriverId]).map((r) => {
    const d = drivers[r.DriverId];
    const stops = d.pitStops.filter((p) => !p.redFlag);
    const timed = stops.filter((p) => p.pitLaneTime != null);
    const first = d.stints[0];
    const pit = overtakes.filter((o) => o.type === "pit");
    const grid = r.GridPosition >= 1 ? r.GridPosition : n;
    return {
      id: r.DriverId, abbr: r.Abbreviation, name: r.FullName, team: r.TeamName,
      grid, finish: r.Position, gained: grid - r.Position,
      firstStint: first ? first.endLap - first.startLap + 1 : null,
      stops: stops.length,
      pitTime: timed.length ? d3.mean(timed, (p) => p.pitLaneTime) : null,
      pitGain: pit.filter((o) => o.overtaking === r.DriverId).length,
      pitLoss: pit.filter((o) => o.overtaken === r.DriverId).length,
    };
  }).map((row) => ({ ...row, pitNet: row.pitGain - row.pitLoss }));
}

function header(rows, selected) {
  const div = document.createElement("div");
  div.className = "pit-head";
  const me = rows.find((r) => r.id === selected);
  div.innerHTML = `<b class="pc-who">${me?.abbr ?? ""}</b> ${me?.team ?? ""}`;
  return div;
}

function chart({ width, rows, selected, tip, box, select }) {
  const m = { top: 34, bottom: 14, left: 34, right: 44 };
  const height = 380;
  const x = d3.scalePoint(AXES.map((a) => a.key), [m.left, width - m.right]);
  const y = {};
  for (const a of AXES) {
    const ext = d3.extent(rows, (r) => r[a.key]);
    if (a.down) y[a.key] = d3.scaleLinear([1, d3.max(rows, (r) => r[a.key])], [m.top, height - m.bottom]);
    else {
      const scale = d3.scaleLinear(ext[0] === ext[1] ? [ext[0] - 1, ext[1] + 1] : ext, [height - m.bottom, m.top]);
      y[a.key] = a.tight ? scale : scale.nice();
    }
  }

  const svg = d3.create("svg").attr("class", "pit-chart pc-chart").attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", width).attr("height", height).attr("role", "img")
    .attr("aria-label", "Parallel coordinates: one line per driver across grid, strategy and result");

  // a gap in the line where a driver has no value (e.g. no timed pit stop)
  const path = (r) => d3.line().defined((p) => p.v != null).x((p) => p.x).y((p) => p.y)(
    AXES.map((a) => ({ v: r[a.key], x: x(a.key), y: r[a.key] == null ? 0 : y[a.key](r[a.key]) })));

  const lines = svg.append("g").attr("fill", "none");
  const field = rows.filter((r) => r.id !== selected);
  const me = rows.find((r) => r.id === selected);
  const fieldPaths = lines.selectAll("path.pc-line").data(field).join("path").attr("class", "pc-line").attr("d", path);
  const mePath = me ? lines.append("path").datum(me).attr("class", "pc-sel").attr("d", path) : null;

  // hover + click: wide invisible copies of every line, easier to hit than the thin lines
  const showTip = (event, r) => {
    tip.innerHTML = `<b>${r.name}</b> · ${r.team}<br>` +
      AXES.map((a) => `${a.label}: ${r[a.key] == null ? "–" : a.fmt(r[a.key], r)}`).join("<br>");
    tip.hidden = false;
    const [px, py] = d3.pointer(event, box);
    const left = px + 14 + tip.offsetWidth > box.clientWidth ? px - 14 - tip.offsetWidth : px + 14;
    tip.style.left = `${Math.max(0, left)}px`;
    tip.style.top = `${py + 14}px`;
  };
  const hover = svg.append("g").attr("fill", "none");
  hover.selectAll("path").data(rows).join("path").attr("class", "pc-hit").attr("d", path)
    .on("pointerenter pointermove", (event, r) => {
      showTip(event, r);
      if (r.id !== selected) fieldPaths.filter((f) => f.id === r.id).classed("pv", true).raise();
      mePath?.raise();
    })
    .on("pointerleave", (event, r) => { tip.hidden = true; fieldPaths.filter((f) => f.id === r.id).classed("pv", false); })
    .on("click", (event, r) => { tip.hidden = true; select(r.id); });

  // axes and titles
  for (const a of AXES) {
    const g = svg.append("g").attr("transform", `translate(${x(a.key)},0)`);
    const axis = d3.axisLeft(y[a.key]).ticks(5).tickSize(3).tickFormat((v) => (a.down ? `P${v}` : d3.format(a.tight ? ".1f" : "~g")(v)));
    if (a.int) axis.tickValues(y[a.key].ticks(5).filter(Number.isInteger));
    if (a.down) axis.tickValues([1, ...y[a.key].ticks(5).filter((v) => Number.isInteger(v) && v > 2)]); // always show P1
    g.call(axis);
    g.attr("class", "pc-axis");
    g.append("text").attr("class", "pc-axis-title").attr("y", m.top - 18).attr("text-anchor", "middle").text(a.label);
  }

  // driver codes at the Finish axis: click (or Enter) = make that driver the selected one;
  // hover = preview their line, like hovering the line itself
  const fx = x("finish") + 8;
  const preview = (r, on) => { if (r.id !== selected) fieldPaths.filter((f) => f.id === r.id).classed("pv", on).raise(); mePath?.raise(); };
  svg.append("g").selectAll("text").data(rows).join("text")
    .attr("class", (r) => (r.id === selected ? "pc-label sel" : "pc-label"))
    .attr("x", fx).attr("y", (r) => y.finish(r.finish) + 4).text((r) => r.abbr)
    .attr("tabindex", 0).attr("role", "button").attr("aria-label", (r) => `Select ${r.name}`)
    .on("pointerenter", (event, r) => { showTip(event, r); preview(r, true); })
    .on("pointerleave blur", (event, r) => { tip.hidden = true; preview(r, false); })
    .on("click", (event, r) => { tip.hidden = true; select(r.id); })
    .on("keydown", (event, r) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(r.id); } });

  return svg.node();
}
