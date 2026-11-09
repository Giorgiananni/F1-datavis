// Weather by lap (Plot): track/air temperature, rainy laps shaded. Click = select lap.

import { Plot, latestOnly } from "../lib.js";
import { loadRace } from "../data.js";
import { setState } from "../state.js";

export function createWeather(el) {
  return latestOnly(async (state, isCurrent) => {
    const race = await loadRace(state.year);
    if (!isCurrent()) return;

    const w = race.lapWeather;
    const rows = w.LapNumber.flatMap((lap, i) => [
      { lap, what: "Track", temp: w.TrackTemp[i] },
      { lap, what: "Air", temp: w.AirTemp[i] },
    ]);
    const rain = w.LapNumber.filter((_, i) => w.Rainfall[i]).map((lap) => ({ from: lap, to: lap + 1 }));

    const plot = Plot.plot({
      width: el.clientWidth || 450,
      height: 260,
      x: { label: "Lap", domain: [1, race.totalLaps + 1] },
      y: { label: "°C", grid: true },
      color: { legend: true, domain: ["Track", "Air", "Rain"], range: ["#d1291f", "#2f6db5", "#cde1f2"] },
      marks: [
        Plot.rectX(rain, { x1: "from", x2: "to", fill: () => "Rain" }),
        Plot.line(rows, { x: "lap", y: "temp", stroke: "what", strokeWidth: 2 }),
        state.lap ? Plot.ruleX([state.lap], { stroke: "#1d1d1f", strokeDasharray: "3,3" }) : null,
        Plot.dot(rows, Plot.pointerX({ x: "lap", y: "temp", fill: "what", tip: true,
          title: (r) => `lap ${r.lap} · ${r.what} ${r.temp} °C` })),
      ],
    });
    plot.addEventListener("click", () => {
      if (plot.value) setState({ lap: plot.value.lap });
    });
    el.replaceChildren(plot);
  });
}
