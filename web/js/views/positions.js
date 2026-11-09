// Positions by lap (Plot) with SC / VSC / red flag bands. Click = select driver and lap.

import { Plot, NEUTRALISATION, latestOnly } from "../lib.js";
import { loadRace, loadDrivers, lapAtTime } from "../data.js";
import { setState } from "../state.js";

export function createPositions(el) {
  return latestOnly(async (state, isCurrent) => {
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    const abbr = Object.fromEntries(race.results.map((r) => [r.DriverId, r.Abbreviation]));
    const rows = Object.entries(drivers).flatMap(([id, d]) =>
      d.laps.filter((l) => l.position != null).map((l) => ({ id, abbr: abbr[id], lap: l.lapNumber, position: l.position })));
    const selected = rows.filter((r) => r.id === state.driver);

    const leaderLaps = drivers[race.results[0].DriverId].laps;
    const bands = neutralisations(race.trackStatus, leaderLaps);
    const colors = Object.fromEntries(Object.values(NEUTRALISATION).map((n) => [n.name, n.color]));
    const kinds = ["VSC", "Safety car", "Red flag"]; // same legend every year

    const plot = Plot.plot({
      width: el.clientWidth || 900,
      height: 360,
      marginRight: 40,
      x: { label: "Lap", domain: [1, race.totalLaps] },
      y: { label: "Position", reverse: true, domain: [1, 20], ticks: 10 },
      color: { legend: true, domain: kinds, range: kinds.map((k) => colors[k]) },
      marks: [
        Plot.rectX(bands, { x1: "from", x2: "to", fill: "name" }),
        Plot.line(rows, { x: "lap", y: "position", z: "id", stroke: "#b8b8b4", strokeWidth: 1 }),
        Plot.line(selected, { x: "lap", y: "position", stroke: "#d1291f", strokeWidth: 2.5 }),
        Plot.text(rows.filter((r) => r.lap === lastLap(rows, r.id)), { x: "lap", y: "position", text: "abbr", dx: 18, fontSize: 9, fill: "#6b6b70" }),
        state.lap ? Plot.ruleX([state.lap], { stroke: "#1d1d1f", strokeDasharray: "3,3" }) : null,
        Plot.dot(rows, Plot.pointer({ x: "lap", y: "position", r: 4, fill: "#1d1d1f", tip: true,
          title: (r) => `${r.abbr} · lap ${r.lap} · P${r.position}` })),
      ],
    });

    plot.addEventListener("click", () => {
      if (plot.value) setState({ driver: plot.value.id, lap: plot.value.lap });
    });
    el.replaceChildren(plot);
  });
}

function lastLap(rows, id) {
  let last = 0;
  for (const r of rows) if (r.id === id && r.lap > last) last = r.lap;
  return last;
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
