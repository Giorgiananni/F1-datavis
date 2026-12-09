// Factor correlation (parallel coordinates) (overview, selected year): one line per driver across strategy and result axes.
// The selected driver's line is highlighted on top; the rest of the field is one muted colour in the back.
// Click a line or a driver code at the Finish axis to make that driver the selected one.
// Every colour comes from css/style.css through the .fc-* classes (highlight colour: --fc-highlight).

import { d3, latestOnly } from "../lib.js";
import { loadRace, loadDrivers, loadOvertakes, validLap } from "../data.js";
import { setState } from "../state.js";

const TICK = 7; // length of the little horizontal tick lines on every axis (px)

// axes, left to right; "down" = position axes where P1 is at the top,
// "int" = whole numbers only (no 1.5 pit stops), "breaks" = broken axis (see axisBreaks below): most cars
// spend about the same time in the pit lane and a few slow stops would squeeze them into one point
const AXES = [
  { key: "grid", label: "Grid", down: true, fmt: (v) => `P${v}` },
  { key: "firstStint", label: "First stint (laps)", int: true, fmt: (v) => `${v} laps` },
  { key: "stops", label: "Pit stops", int: true, fmt: (v) => `${v}` },
  { key: "pitTime", label: "Avg pit lane (s)", breaks: true, fmt: (v) => `${v.toFixed(1)} s` },
  // tooltip shows the sum: places gained − places lost in pit-related position changes = net
  { key: "pitNet", label: "Pit swaps net", int: true,
    fmt: (v, r) => `${r.pitGain} − ${r.pitLoss} = ${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}` },
  { key: "gained", label: "Places gained", int: true, fmt: (v) => (v > 0 ? `+${v}` : `${v}`) },
  { key: "finish", label: "Finish", down: true, fmt: (v) => `P${v}` },
];

export function createFactorCorrelation(el) {
  return latestOnly(async (state, isCurrent) => {
    const [race, drivers, overtakes] = await Promise.all([loadRace(state.year), loadDrivers(state.year), loadOvertakes(state.year)]);
    if (!isCurrent()) return;

    const rows = driverRows(race, drivers, overtakes.overtakes);
    const select = (id) => setState({ driver: id, lap: validLap(drivers[id], state.lap) });

    const box = document.createElement("div");
    box.className = "fc-box";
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
  div.innerHTML = `<b class="fc-who">${me?.abbr ?? ""}</b> ${me?.team ?? ""}`;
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
    else if (a.breaks) y[a.key] = brokenScale(rows.map((r) => r[a.key]).filter((v) => v != null), [height - m.bottom, m.top]);
    else {
      const scale = d3.scaleLinear(ext[0] === ext[1] ? [ext[0] - 1, ext[1] + 1] : ext, [height - m.bottom, m.top]);
      y[a.key] = scale.nice();
    }
  }

  const svg = d3.create("svg").attr("class", "pit-chart fc-chart").attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", width).attr("height", height).attr("role", "img")
    .attr("aria-label", "Parallel coordinates: one line per driver across grid, strategy and result");

  // a gap in the line where a driver has no value (e.g. no timed pit stop)
  const path = (r) => d3.line().defined((p) => p.v != null).x((p) => p.x).y((p) => p.y)(
    AXES.map((a) => ({ v: r[a.key], x: x(a.key), y: r[a.key] == null ? 0 : y[a.key](r[a.key]) })));

  const lines = svg.append("g").attr("fill", "none");
  const field = rows.filter((r) => r.id !== selected);
  const me = rows.find((r) => r.id === selected);
  const fieldPaths = lines.selectAll("path.fc-line").data(field).join("path").attr("class", "fc-line").attr("d", path);
  const mePath = me ? lines.append("path").datum(me).attr("class", "fc-sel").attr("d", path) : null;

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
  hover.selectAll("path").data(rows).join("path").attr("class", "fc-hit").attr("d", path)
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
    if (a.breaks) {
      drawBrokenAxis(g, y[a.key]);
      g.append("text").attr("class", "fc-axis-title").attr("y", m.top - 18).attr("text-anchor", "middle").text(a.label);
      continue;
    }
    const axis = d3.axisLeft(y[a.key]).ticks(5).tickSize(TICK).tickFormat((v) => (a.down ? `P${v}` : d3.format("~g")(v)));
    if (a.int) axis.tickValues(y[a.key].ticks(5).filter(Number.isInteger));
    if (a.down) axis.tickValues([1, ...y[a.key].ticks(5).filter((v) => Number.isInteger(v) && v > 2)]); // always show P1
    g.call(axis);
    g.attr("class", "fc-axis");
    g.append("text").attr("class", "fc-axis-title").attr("y", m.top - 18).attr("text-anchor", "middle").text(a.label);
  }

  // driver codes at the Finish axis: click (or Enter) = make that driver the selected one;
  // hover = preview their line, like hovering the line itself
  const fx = x("finish") + 8;
  const preview = (r, on) => { if (r.id !== selected) fieldPaths.filter((f) => f.id === r.id).classed("pv", on).raise(); mePath?.raise(); };
  svg.append("g").selectAll("text").data(rows).join("text")
    .attr("class", (r) => (r.id === selected ? "fc-label sel" : "fc-label"))
    .attr("x", fx).attr("y", (r) => y.finish(r.finish) + 4).text((r) => r.abbr)
    .attr("tabindex", 0).attr("role", "button").attr("aria-label", (r) => `Select ${r.name}`)
    .on("pointerenter", (event, r) => { showTip(event, r); preview(r, true); })
    .on("pointerleave blur", (event, r) => { tip.hidden = true; preview(r, false); })
    .on("click", (event, r) => { tip.hidden = true; select(r.id); })
    .on("keydown", (event, r) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(r.id); } });

  return svg.node();
}

// ---------- broken axis: Thorsøe, Locher, Rathish & Schulz, "A Framework for Axis Breaks in Charts", VMV 2024 ----------
// Step 1+2: number and position of the breaks by dynamic optimisation of the squared skew (sect. 3.1-3.3).
// Step 3: data size scaling, each subaxis as tall as its share of the drivers (implied by the cost function).
// Step 4: "nice" subaxis bounds from the candidates 10^m, 10^m/2, 10^m/5, 10^(m-1), ... (sect. 4, w = 0.9).
// Step 5: subaxes drawn as separate segments with a gap, labelled at their bounds.
const PHI = 0.9; // degree of fragmentation: 0 = never break, 1 = break as much as it helps
const K_MAX = 5;
const GAP = 28;  // px between two subaxes (wide enough to read the break at a glance)
// Our additions so a break always skips a real range of values:
// MIN_GAP = a break may only fall between two neighbouring values at least this share of the full range apart
// BOUND_REACH = a subaxis bound may stretch into the gap by at most this share of it, so at least half the gap is cut out
const MIN_GAP = 0.05;
const BOUND_REACH = 0.25;

// Squared skew of one subaxis: points mapped linearly onto [0, 1] vs their uniform positions t / L (def. 1-3).
function segSkew(x, a, b) {
  const L = b - a + 1, lo = x[a], hi = x[b];
  let c = 0;
  for (let t = 0; t < L; t++) {
    const p = hi === lo ? 0.5 : (x[a + t] - lo) / (hi - lo);
    c += (p - (t + 1) / L) ** 2;
  }
  return c;
}

// Clusters of the sorted values, one per subaxis (algorithms 1 and 2; n is ~20, so no prefix sums needed).
export function axisBreaks(values, phi = PHI, kMax = K_MAX) {
  const x = [...values].sort(d3.ascending), n = x.length;
  if (n < 3) return [x];
  kMax = Math.min(kMax, n);
  const minGap = MIN_GAP * (x[n - 1] - x[0]);
  const D = Array.from({ length: kMax + 1 }, () => new Array(n + 1).fill(Infinity));
  const T = Array.from({ length: kMax + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= n; i++) D[1][i] = segSkew(x, 0, i - 1);
  let k = 1;
  for (let m = 2; m <= kMax; m++) {
    for (let i = m; i <= n; i++) {
      for (let j = m - 1; j < i; j++) {
        if (x[j] - x[j - 1] < minGap) continue; // no real gap between x[j - 1] and x[j]: no break here
        const c = (j * j * D[m - 1][j] + (i - j) ** 2 * segSkew(x, j, i - 1)) / (i * i);
        if (c < D[m][i]) { D[m][i] = c; T[m][i] = j; }
      }
    }
    // stopping condition (eq. 1): stop once one more break no longer lowers the skew enough
    if ((D[m - 1][n] - D[m][n]) / n <= (1 - phi) ** 2 + 0.001 * m) break;
    k = m;
  }
  const out = [];
  for (let row = k, col = n; row >= 1; row--) {
    const j = row === 1 ? 0 : T[row][col];
    out.unshift(x.slice(j, col));
    col = j;
  }
  return out;
}

// Nice bound for one end of a cluster (sect. 4): simplicity (earlier candidate = simpler) vs tightness.
function niceBound(r, side, cluster, total, min, max, w = 0.9) {
  const len = d3.max(cluster) - d3.min(cluster) || 10 ** (Math.floor(Math.log10(Math.abs(r) || 1)) - 1);
  const mag = Math.floor(Math.log10(len));
  const cands = [];
  for (let e = mag; e >= mag - 3; e--) for (const q of [1, 2, 5]) {
    const g = 10 ** e / q;
    cands.push(+((side === "lo" ? Math.floor(r / g) : Math.ceil(r / g)) * g).toPrecision(12));
  }
  let best = r, bestScore = -Infinity;
  cands.forEach((b, j) => {
    if (b < min || b > max) return;
    const score = (1 - w) * (1 - j / cands.length) + w * (1 - Math.abs(b - r) / len) * (cluster.length / total);
    if (score > bestScore) { bestScore = score; best = b; }
  });
  return best;
}

// value -> y for a broken axis; .segments keeps each subaxis (bounds and pixel range) for drawing it
function brokenScale(values, [bottom, top]) {
  const clusters = axisBreaks(values), n = values.length;
  const avail = bottom - top - GAP * (clusters.length - 1);
  let y = bottom;
  const segments = clusters.map((c, i) => {
    const prev = clusters[i - 1], next = clusters[i + 1];
    const lo = niceBound(c[0], "lo", c, n, prev ? c[0] - (c[0] - prev.at(-1)) * BOUND_REACH : -Infinity, c[0]);
    const hi = niceBound(c.at(-1), "hi", c, n, c.at(-1), next ? c.at(-1) + (next[0] - c.at(-1)) * BOUND_REACH : Infinity);
    const h = avail * c.length / n;
    const seg = { lo, hi, y0: y, y1: y - h };
    y -= h + GAP;
    return seg;
  });
  const scale = (v) => {
    const s = segments.find((g) => v <= g.hi) ?? segments.at(-1);
    return s.hi === s.lo ? (s.y0 + s.y1) / 2 : s.y0 + (v - s.lo) / (s.hi - s.lo) * (s.y1 - s.y0);
  };
  scale.segments = segments;
  return scale;
}

function drawBrokenAxis(g, scale) {
  g.attr("class", "fc-axis fc-broken");
  const fmt = (v) => d3.format("~f")(+v.toFixed(2));
  const label = (v, yy, dy) => g.append("text").attr("class", "pit-halo").attr("x", -TICK - 3).attr("y", yy).attr("dy", dy)
    .attr("text-anchor", "end").text(fmt(v));
  // every subaxis labelled at both ends (bottom = lo, top = hi), even when two subaxes meet at the same value
  for (const s of scale.segments) {
    g.append("path").attr("class", "domain").attr("d", `M${-TICK},${s.y0}H0V${s.y1}H${-TICK}`);
    if (s.hi === s.lo) { label(s.lo, (s.y0 + s.y1) / 2, "0.35em"); continue; }
    label(s.lo, s.y0, "0.2em");
    label(s.hi, s.y1, "0.75em");
  }
}
