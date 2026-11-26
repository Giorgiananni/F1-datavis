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
      if (last && c.d - last.d < 80) last.label += "/" + c.label;
      else ticks.push({ ...c });
    }
    const avg = single ? "" : " (average)";

    const plot = Plot.plot({
      width: el.clientWidth || 900,
      height: 50 + 34 * rows.length,
      marginLeft: 48, marginRight: 64, marginBottom: 30,
      style: { fontSize: "12px", color: "var(--text)" },
      x: { domain: [0, L], ticks: ticks.map((c) => c.d),
           tickFormat: (d) => ticks.find((c) => c.d === d)?.label, label: "Corner" },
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
        Plot.text(totals, { x: L, y: "who", text: (c) => sec(c.total), textAnchor: "start", dx: 6 }),
      ],
    });

    const extra = missing.length ? [note(`${missing.join(", ")}: ${why}.`)] : [];
    el.replaceChildren(head, plot, ...extra);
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

// time at any distance: straight line between the two nearest samples (extended at the ends)
const timeAt = (lap) => d3.scaleLinear().domain(lap.dist).range(lap.time);

const sec = (s) => `${s >= 0 ? "+" : "−"}${Math.abs(s).toFixed(3)} s`;

function note(text) {
  return Object.assign(document.createElement("p"), { className: "tele-note", textContent: text });
}
