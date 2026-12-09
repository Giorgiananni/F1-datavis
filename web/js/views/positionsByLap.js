// Positions by lap (Plot) with SC / VSC / red flag bands. Lines start from the grid (x = 0), so passes on lap 1 show.
// Hover = highlight a driver, click = select driver and lap.

import { d3, Plot, NEUTRALISATION, latestOnly, cssColor, statusFill, statusLegend } from "../lib.js";
import { loadRace, loadDrivers, lapAtTime, isRetired } from "../data.js";
import { setState } from "../state.js";

export function createPositionsByLap(el) {
  return latestOnly(async (state, isCurrent) => {
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    const abbr = Object.fromEntries(race.results.map((r) => [r.DriverId, r.Abbreviation]));
    const laps = Object.entries(drivers).flatMap(([id, d]) =>
      d.laps.filter((l) => l.position != null).map((l) => ({ id, abbr: abbr[id], lap: l.lapNumber, position: l.position })));
    const retired = new Set(race.results.filter(isRetired).map((r) => r.DriverId));
    const ends = lineEnds(laps, race.results, retired);
    // out on lap 1 before any recorded position: their end point joins the line
    const lap1Out = ends.filter((e) => !laps.some((r) => r.id === e.id));
    // grid = lap 0, in grid order; pit lane starters (grid 0) at the back
    const grid = race.results.filter((r) => ends.some((e) => e.id === r.DriverId))
      .sort((a, b) => (a.GridPosition || 99) - (b.GridPosition || 99))
      .map((r, i) => ({ id: r.DriverId, abbr: r.Abbreviation, lap: 0, position: i + 1, pitLane: !r.GridPosition }));
    const rows = [...grid, ...laps, ...lap1Out.map(({ id, abbr: a, lap, position }) => ({ id, abbr: a, lap, position }))]
      .sort((a, b) => a.lap - b.lap);
    const selected = rows.filter((r) => r.id === state.driver);

    const leaderLaps = drivers[race.results[0].DriverId].laps;
    const bands = neutralisations(race.trackStatus, leaderLaps);
    const ink = cssColor("--text"), muted = cssColor("--muted"), accent = cssColor("--accent");
    const kinds = ["VSC", "Safety car", "Red flag"].filter((k) => bands.some((b) => b.name === k)); // only this year's

    const plot = Plot.plot({
      width: el.clientWidth || 900,
      height: 360,
      marginRight: 56,
      x: { label: "Lap", domain: [0, race.totalLaps], tickFormat: (d) => (d === 0 ? "Grid" : d) },
      y: { label: "Position", reverse: true, domain: [1, 20], ticks: 10 },
      marks: [
        ...kinds.map((k) => Plot.rectX(bands.filter((b) => b.name === k), { x1: "from", x2: "to", fill: statusFill(k) })),
        Plot.line(rows, { x: "lap", y: "position", z: "id", stroke: "#b8b8b4", strokeWidth: 1 }),
        Plot.line(selected, { x: "lap", y: "position", stroke: accent, strokeWidth: 2.5 }),
        Plot.dot(ends.filter((r) => retired.has(r.id)), { x: "lap", y: "position", symbol: "times", r: 4, stroke: ink, strokeWidth: 2 }),
        Plot.text(ends, { x: "lap", y: "labelY", text: (r) => (retired.has(r.id) ? `${r.abbr} DNF` : r.abbr),
          dx: 8, textAnchor: "start", fontSize: 9, fill: (r) => (retired.has(r.id) ? ink : muted),
          fontWeight: (r) => (retired.has(r.id) ? 600 : 400) }),
        state.lap ? Plot.ruleX([state.lap], { stroke: ink, strokeDasharray: "3,3" }) : null,
        Plot.dot(rows, Plot.pointer({ x: "lap", y: "position", r: 4, fill: ink, tip: true,
          title: (r) => (r.lap === 0 ? `${r.abbr} · grid P${r.position}${r.pitLane ? " (pit lane start)" : ""}` : `${r.abbr} · lap ${r.lap} · P${r.position}`) })),
      ],
    });

    highlightOnHover(plot, rows);
    plot.addEventListener("click", () => {
      if (plot.value) setState({ driver: plot.value.id, lap: Math.max(1, plot.value.lap) });
    });
    el.replaceChildren(statusLegend(kinds), plot);
  });
}

// Draws the whole line of the driver under the pointer, below the pointer dot.
function highlightOnHover(plot, rows) {
  const svg = d3.select(plot.tagName.toLowerCase() === "svg" ? plot : plot.querySelector(":scope > svg"));
  const x = plot.scale("x"), y = plot.scale("y");
  const line = d3.line().x((r) => x.apply(r.lap)).y((r) => y.apply(r.position));
  const path = svg.insert("path", 'g[aria-label="dot"]')
    .attr("fill", "none").attr("stroke", cssColor("--text")).attr("stroke-width", 2).attr("pointer-events", "none");
  let shown = null;
  plot.addEventListener("input", () => {
    const id = plot.value?.id ?? null;
    if (id === shown) return;
    shown = id;
    path.attr("d", id ? line(rows.filter((r) => r.id === id)) : null);
  });
}

// Last point of every line (for labels and the DNF cross). Drivers out before their first recorded
// position (lap 1 crash) get a point at lap 1 on their grid slot. Labels that would overlap move up.
function lineEnds(rows, results, retired) {
  const last = new Map();
  for (const r of rows) if (!last.has(r.id) || r.lap > last.get(r.id).lap) last.set(r.id, r);
  for (const res of results) {
    if (!last.has(res.DriverId) && retired.has(res.DriverId) && res.GridPosition) {
      last.set(res.DriverId, { id: res.DriverId, abbr: res.Abbreviation, lap: 1, position: res.GridPosition });
    }
  }
  const ends = [...last.values()].sort((a, b) => a.lap - b.lap);
  ends.forEach((e, i) => {
    const near = ends.slice(0, i).filter((o) => o.position === e.position && Math.abs(o.lap - e.lap) <= 6);
    e.labelY = e.position - 0.6 * near.length; // half a position up per overlapping label
  });
  return ends;
}

// trackStatus -> bands [{name, from, to}] in leader laps; a band ends where the next starts, so they never overlap.
export function neutralisations(trackStatus, leaderLaps) {
  const out = [];
  trackStatus.forEach((s, i) => {
    const kind = NEUTRALISATION[s.Status];
    if (!kind) return;
    const end = trackStatus[i + 1]?.Time ?? leaderLaps[leaderLaps.length - 1].lapEnd;
    if (end <= 0) return;
    const from = lapAtTime(leaderLaps, s.Time);
    out.push({ name: kind.name, from, to: Math.max(lapAtTime(leaderLaps, end), from + 1) });
  });
  return out;
}
