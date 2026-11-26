// Unrolled lap: the lap laid out flat, one row per compared driver,
// each 50 m cell coloured by the time gained or lost on the reference.
// Default: average of the comparable laps in the Gaps & tyres zoom; a lap clicked there shows that lap alone.

import { d3, Plot, latestOnly, cssColor } from "../lib.js";
import { loadRace, loadDrivers, loadTrack, loadTelemetry } from "../data.js";
import { setState } from "../state.js";
import { gapRows } from "./gaps.js";

const STEP = 50; // metres per cell
// fixed class width (s): a single lap varies more than the average of many laps
const CLASS = { lap: 0.02, avg: 0.01 };

export function createUnrolled(el) {
  return latestOnly(async (state, isCurrent) => {
    // the reference is state.driver, never a position in state.drivers
    const refId = state.driver;
    const others = state.drivers.filter((id) => id !== refId);
    const ids = [refId, ...others];
    const [race, drivers, track, ...tels] = await Promise.all([
      loadRace(state.year), loadDrivers(state.year), loadTrack(),
      ...ids.map((id) => loadTelemetry(state.year, id).catch(() => null)),
    ]);
    if (!isCurrent()) return;

    const abbr = Object.fromEntries(race.results.map((r) => [r.DriverId, r.Abbreviation]));
    if (!others.length) return el.replaceChildren(note("Add a driver in Gaps & tyres to compare with the reference."));

    // which laps: the one clicked in Gaps & tyres, or every comparable lap inside its zoom
    const [from, to] = state.range ?? [1, race.totalLaps];
    const single = state.pick != null;
    const lapsOf = (id) => single ? [state.pick]
      : gapRows(drivers, [refId, id])
          .filter((r) => r.id === id && r.comparable && r.lap >= from && r.lap <= to)
          .map((r) => r.lap);

    // every lap is stretched to the measured track length, so cells line up across laps and drivers
    const L = track.lapLengthMeasured;
    const edges = [...d3.range(0, L, STEP), L];
    const cells = [], missing = [], count = {};
    const lapTime = ids.map((id) => new Map((drivers[id]?.laps ?? []).map((l) => [l.lapNumber, l.lapTime])));
    others.forEach((id, k) => {
      const runs = []; // per lap: running gap to the reference at each edge
      for (const lap of lapsOf(id)) {
        const a = toRows(tels[0]?.[lap], lapTime[0].get(lap));
        const b = toRows(tels[k + 1]?.[lap], lapTime[k + 1].get(lap));
        if (!a || !b) continue;
        const fa = timeAt(a), fb = timeAt(b); // build each interpolator once per lap: building it is the slow part
        const ta = edges.map((d) => fa(d * a.dist.at(-1) / L));
        const tb = edges.map((d) => fb(d * b.dist.at(-1) / L));
        runs.push(edges.map((_, i) => (tb[i] - tb[0]) - (ta[i] - ta[0])));
      }
      if (!runs.length) return missing.push(abbr[id]);
      count[abbr[id]] = runs.length;
      const gap = edges.map((_, i) => d3.mean(runs, (g) => g[i])); // average running gap
      for (let i = 0; i < edges.length - 1; i++) {
        cells.push({ who: abbr[id], from: edges[i], to: edges[i + 1], delta: gap[i + 1] - gap[i], total: gap[i + 1] });
      }
    });

    const head = Object.assign(document.createElement("div"), { className: "tele-head" });
    if (single) {
      const back = Object.assign(document.createElement("button"), { type: "button", textContent: "↺ Average of comparable laps" });
      back.addEventListener("click", () => setState({ pick: null }));
      head.append(`Lap ${state.pick} · `, back);
    } else {
      const n = Object.entries(count).map(([who, c]) => `${who} ${c}`).join(", ");
      head.append(`Average of the comparable laps between lap ${from} and ${to} · laps used: ${n} · click a lap in Gaps & tyres to see it alone`);
    }
    const why = single ? `no telemetry on lap ${state.pick}` : "no comparable laps with telemetry";
    if (!cells.length) return el.replaceChildren(head, note(`${missing.join(", ")}: ${why}.`));

    const W = single ? CLASS.lap : CLASS.avg;
    const thresholds = [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].map((k) => k * W);
    const rows = others.map((id) => abbr[id]).filter((a) => !missing.includes(a));
    const totals = rows.map((who) => cells.findLast((c) => c.who === who));
    const corners = track.corners
      .map((c) => ({ d: c.Distance, label: c.Number + (c.Letter ?? "") }))
      .filter((c) => c.d > 0 && c.d < L);
    // corners closer than 80 m share one axis label ("14/15")
    const ticks = [];
    for (const c of corners) {
      const last = ticks.at(-1);
      if (last && c.d - last.d < 100) last.label += "/" + c.label;
      else ticks.push({ ...c });
    }
    const avg = single ? "" : " (average)";

    const RAIL = 236; // rail width + gap
    const plot = Plot.plot({
      width: Math.max(420, (el.clientWidth || 900) - RAIL),
      height: 50 + 34 * rows.length,
      marginLeft: 48, marginRight: 90, marginBottom: 30,
      style: { fontSize: "12px", color: "var(--text)" },
      x: { domain: [0, L], ticks: ticks.map((c) => c.d),
           tickFormat: (d) => ticks.find((c) => c.d === d)?.label, label: "Corner", labelAnchor: "left"},
      y: { domain: rows, label: null },
      color: { type: "threshold", domain: thresholds, range: [...d3.schemePiYG[7]].reverse(),
               legend: true, width: 300, ticks: thresholds,
               tickFormat: (d) => `${d > 0 ? "+" : "−"}${Math.round(Math.abs(d) * 1000)}`,
               label: `Time gained (−) or lost (+) on ${abbr[refId]} in each 50 m, in ms${avg}` },
      marks: [
        Plot.barX(cells, { x1: "from", x2: "to", y: "who", fill: "delta", inset: 0.5, tip: true,
          title: (c) => `${c.who} · ${Math.round(c.from)}–${Math.round(c.to)} m${avg}\n` +
                        `${c.delta >= 0 ? "+" : "−"}${Math.round(Math.abs(c.delta) * 1000)} ms in this 50 m\n` +
                        `${sec(c.total)} on ${abbr[refId]} so far` }),
        Plot.ruleX(corners, { x: "d", stroke: cssColor("--muted"), strokeOpacity: 0.35 }),
        Plot.text(totals, { x: L, y: "who", text: (c) => `${sec(c.total)}${single ? "" : "/lap"}`,
                            textAnchor: "start", dx: 8, fontWeight: 600 }),
      ],
    });

    const map = miniMap(track, L);
    const rail = Object.assign(document.createElement("div"), { className: "unrolled-rail" });
    rail.append(map.node);

    // with a legend Plot returns a <figure>: the chart is its last <svg>
    const chart = plot.tagName.toLowerCase() === "svg" ? plot : [...plot.querySelectorAll(":scope > svg")].at(-1);
    const sx = plot.scale("x");
    const [top, bottom] = plot.scale("y").range;
    const cursor = d3.select(chart).insert("line", "[aria-label=tip]")
      .attr("y1", top).attr("y2", bottom)
      .attr("stroke", cssColor("--text")).attr("stroke-width", 1).attr("pointer-events", "none").style("display", "none");
    const hide = () => {
      map.hide();
      cursor.style("display", "none");
    };
    chart.addEventListener("pointermove", (e) => {
      const box = chart.getBoundingClientRect();
      const px = (e.clientX - box.left) * (Number(chart.getAttribute("width")) / box.width);
      const [lo, hi] = sx.range;
      if (px < lo || px > hi) return hide();
      const d = sx.invert(px);
      map.show(d);
      cursor.attr("x1", px).attr("x2", px).style("display", null);
    });
    chart.addEventListener("pointerleave", hide);

    const body = Object.assign(document.createElement("div"), { className: "unrolled-body" });
    body.append(plot, rail);
    const extra = missing.length ? [note(`${missing.join(", ")}: ${why}.`)] : [];
    el.replaceChildren(head, body, ...extra);
  });
}

// one lap of telemetry -> distance/time from the line (0 m, 0 s) to the line (official lap time).
// The last samples stop short of the line, so the end is extended at the last speed until the lap time.
function toRows(lap, lapTime) {
  if (!lap?.Distance?.length || lapTime == null) return null;
  const dist = [0], time = [0];
  lap.Distance.forEach((d, i) => {
    const t = lap.Time[i];
    if (d != null && t != null && d > dist.at(-1) && t > time.at(-1) && t < lapTime) { dist.push(d); time.push(t); }
  });
  const v = (lap.Speed?.at(-1) ?? 0) / 3.6; // m/s
  dist.push(dist.at(-1) + Math.max(1, v * (lapTime - time.at(-1))));
  time.push(lapTime);
  return dist.length > 3 ? { dist, time } : null;
}

// small track map with a dot at a distance along the lap; the outline starts on the line,
// so a share of the lap distance is the same share of the outline length (as in track.js)
function miniMap(track, L) {
  const w = 220, h = 150, pad = 12;
  const xs = track.outline.x, ys = track.outline.y;
  const [x0, x1] = d3.extent(xs), [y0, y1] = d3.extent(ys);
  const k = Math.min((w - 2 * pad) / (x1 - x0), (h - 2 * pad) / (y1 - y0));
  const ox = (w - k * (x1 - x0)) / 2, oy = (h - k * (y1 - y0)) / 2;
  const px = (x) => ox + k * (x - x0), py = (y) => h - oy - k * (y - y0);
  const along = [0];
  for (let i = 1; i < xs.length; i++) along.push(along[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
  const share = along.map((a) => a / along.at(-1));
  const at = (d) => {
    const s = Math.max(0, Math.min(1, d / L));
    const i = Math.min(share.length - 1, Math.max(1, d3.bisectLeft(share, s)));
    const f = (s - share[i - 1]) / ((share[i] - share[i - 1]) || 1);
    return [px(xs[i - 1] + f * (xs[i] - xs[i - 1])), py(ys[i - 1] + f * (ys[i] - ys[i - 1]))];
  };

  const svg = d3.create("svg").attr("viewBox", [0, 0, w, h]).attr("width", w).attr("height", h);
  svg.append("path").attr("d", d3.line()(xs.map((x, i) => [px(x), py(ys[i])])) + "Z")
    .attr("fill", "none").attr("stroke", cssColor("--line")).attr("stroke-width", 5).attr("stroke-linejoin", "round");
  const labels = svg.append("g").attr("font-size", 9).attr("fill", cssColor("--muted")).attr("text-anchor", "middle");
  for (const c of track.corners) {
    const a = (c.Angle * Math.PI) / 180;
    labels.append("text").attr("x", px(c.X + Math.cos(a) * 700)).attr("y", py(c.Y + Math.sin(a) * 700))
      .attr("dy", "0.35em").text(c.Number + c.Letter);
  }
  const [sx0, sy0] = at(0);
  svg.append("rect").attr("x", sx0 - 2).attr("y", sy0 - 6).attr("width", 4).attr("height", 12).attr("fill", cssColor("--text")); // start/finish
  const dot = svg.append("circle").attr("r", 6).attr("fill", cssColor("--text"))
    .attr("stroke", cssColor("--card")).attr("stroke-width", 2).style("display", "none");
  return {
    node: svg.node(),
    show: (d) => { const [x, y] = at(d); dot.attr("cx", x).attr("cy", y).style("display", null); },
    hide: () => dot.style("display", "none"),
  };
}

// time at any distance: straight line between the two nearest samples (extended at the ends)
const timeAt = (lap) => d3.scaleLinear().domain(lap.dist).range(lap.time);

const sec = (s) => `${s >= 0 ? "+" : "−"}${Math.abs(s).toFixed(3)} s`;

function note(text) {
  return Object.assign(document.createElement("p"), { className: "tele-note", textContent: text });
}
