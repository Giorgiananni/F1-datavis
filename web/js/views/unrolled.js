// Unrolled lap: the lap laid out flat, one row per compared driver,
// each 50 m cell coloured by the time gained or lost on the reference.

import { d3, Plot, latestOnly, cssColor } from "../lib.js";
import { loadRace, loadTrack, loadTelemetry } from "../data.js";

const STEP = 50; // metres per cell

export function createUnrolled(el) {
  return latestOnly(async (state, isCurrent) => {
    // the reference is state.driver, never a position in state.drivers
    const refId = state.driver;
    const others = state.drivers.filter((id) => id !== refId);
    const ids = [refId, ...others];
    const [race, track, ...tels] = await Promise.all([
      loadRace(state.year), loadTrack(),
      ...ids.map((id) => loadTelemetry(state.year, id).catch(() => null)),
    ]);
    if (!isCurrent()) return;

    const abbr = Object.fromEntries(race.results.map((r) => [r.DriverId, r.Abbreviation]));
    if (!others.length) return el.replaceChildren(note("Add a driver in Gaps & tyres to compare with the reference."));

    const laps = tels.map((t) => toRows(t?.[state.lap]));
    const ref = laps[0];
    if (!ref) return el.replaceChildren(note(`No telemetry for ${abbr[refId]} on lap ${state.lap}.`));

    // cell edges every 50 m along the reference lap; the last cell ends at the line
    const lapLength = ref.dist.at(-1);
    const edges = [...d3.range(0, lapLength, STEP), lapLength];
    const refT = edges.map(timeAt(ref));

    const cells = [], missing = [];
    others.forEach((id, k) => {
      const lap = laps[k + 1];
      if (!lap) return missing.push(abbr[id]);
      // each driver's lap is stretched to the reference length (lines differ by a few metres)
      const scale = lapLength / lap.dist.at(-1);
      const t = edges.map((d) => timeAt(lap)(d / scale));
      for (let i = 0; i < edges.length - 1; i++) {
        cells.push({
          who: abbr[id], from: edges[i], to: edges[i + 1],
          delta: (t[i + 1] - t[i]) - (refT[i + 1] - refT[i]), // time lost (+) or gained (−) in this cell
          total: (t[i + 1] - t[0]) - (refT[i + 1] - refT[0]),  // running gap since the start of the lap
        });
      }
    });
    if (!cells.length) return el.replaceChildren(note(`No telemetry on lap ${state.lap} for ${missing.join(", ")}.`));

    const W = 0.02;
    const thresholds = [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].map((k) => k * W);
    const rows = others.map((id) => abbr[id]).filter((a) => !missing.includes(a));
    const totals = rows.map((who) => cells.findLast((c) => c.who === who));
    const corners = track.corners
      .map((c) => ({ d: c.Distance * lapLength / track.lapLengthMeasured, label: c.Number + (c.Letter ?? "") }))
      .filter((c) => c.d > 0 && c.d < lapLength);
    const ticks = [];
    for (const c of corners) {
      const last = ticks.at(-1);
      if (last && c.d - last.d < 80) last.label += "/" + c.label;
      else ticks.push({ ...c });
    }

    const plot = Plot.plot({
      width: el.clientWidth || 900,
      height: 50 + 34 * rows.length,
      marginLeft: 48, marginRight: 64, marginBottom: 30,
      style: { fontSize: "12px", color: "var(--text)" },
      x: { domain: [0, lapLength], ticks: ticks.map((c) => c.d),
           tickFormat: (d) => ticks.find((c) => c.d === d)?.label, label: "Corner" },
      color: { type: "threshold", domain: thresholds, range: [...d3.schemePiYG[7]].reverse(),
               legend: true, width: 260, ticks: thresholds,
               tickFormat: (d) => `${d > 0 ? "+" : "−"}${Math.round(Math.abs(d) * 1000)}`,
               label: `Time gained (−) or lost (+) on ${abbr[refId]} in each 50 m, in ms` },
      y: { domain: rows, label: null },
      marks: [
        Plot.barX(cells, { x1: "from", x2: "to", y: "who", fill: "delta", inset: 0.5, tip: true,
          title: (c) => `${c.who} · ${Math.round(c.from)}–${Math.round(c.to)} m\n` +
                        `${c.delta >= 0 ? "+" : "−"}${Math.round(Math.abs(c.delta) * 1000)} ms in this 50 m\n` +
                        `${sec(c.total)} on ${abbr[refId]} so far` }),
        Plot.ruleX(corners, { x: "d", stroke: cssColor("--muted"), strokeOpacity: 0.35 }),
        Plot.text(totals, { x: lapLength, y: "who", text: (c) => sec(c.total), textAnchor: "start", dx: 6 }),
      ],
    });

    const extra = missing.length ? [note(`No telemetry on lap ${state.lap} for ${missing.join(", ")}.`)] : [];
    el.replaceChildren(plot, ...extra);
  });
}

// one lap of telemetry -> distance/time arrays, keeping only increasing distances
function toRows(lap) {
  if (!lap?.Distance?.length) return null;
  const dist = [], time = [];
  lap.Distance.forEach((d, i) => {
    if (d != null && lap.Time[i] != null && (!dist.length || d > dist.at(-1))) { dist.push(d); time.push(lap.Time[i]); }
  });
  return dist.length > 1 ? { dist, time } : null;
}

// time at any distance: straight line between the two nearest samples (extended at the ends)
const timeAt = (lap) => d3.scaleLinear().domain(lap.dist).range(lap.time);

const sec = (s) => `${s >= 0 ? "+" : "−"}${Math.abs(s).toFixed(3)} s`;

function note(text) {
  return Object.assign(document.createElement("p"), { className: "tele-note", textContent: text });
}
