// Weather of the selected lap, shown as a line of values above the track map.

import { latestOnly } from "../lib.js";
import { loadRace } from "../data.js";

const RAIN = "#cde1f2";

export function createWeather(el) {
  return latestOnly(async (state, isCurrent) => {
    const race = await loadRace(state.year);
    if (!isCurrent()) return;

    const w = race.lapWeather;
    const i = Math.max(0, w.LapNumber.indexOf(state.lap));
    el.replaceChildren(statsStrip([
      ["Track", `${w.TrackTemp[i].toFixed(1)} °C`],
      ["Air", `${w.AirTemp[i].toFixed(1)} °C`],
      ["Humidity", `${Math.round(w.Humidity[i])} %`],
      ["Wind", `${w.WindSpeed[i].toFixed(1)} m/s`],
      [w.Rainfall[i] ? "Rain" : "Dry", w.Rainfall[i] ? "wet lap" : "no rain", w.Rainfall[i] ? RAIN : null],
    ], `lap ${w.LapNumber[i]}`));
  });
}

// [[label, value, colour?], ...] -> row of small stats
function statsStrip(items, caption) {
  const strip = Object.assign(document.createElement("div"), { className: "weather-stats" });
  strip.append(Object.assign(document.createElement("span"), { className: "weather-caption", textContent: caption }));
  for (const [label, value, color] of items) {
    const stat = Object.assign(document.createElement("span"), { className: "weather-stat" });
    const key = Object.assign(document.createElement("span"), { className: "weather-label", textContent: label });
    if (color) {
      const dot = Object.assign(document.createElement("span"), { className: "weather-dot" });
      dot.style.background = color;
      key.prepend(dot);
    }
    stat.append(key, Object.assign(document.createElement("b"), { textContent: value }));
    strip.append(stat);
  }
  return strip;
}
