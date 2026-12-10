// Weather & tyres of the selected race: four panels stacked on one lap axis
// (temperature · humidity · wind · share of the cars still in the race on each compound).
// Rain is a light background column behind every panel. The y scales are fixed, the same for every year,
// so switching year compares races directly. One hover layer spans the whole stack: a lap rule through
// every panel and one tooltip with all values. Click = select that lap (like the positions chart).
// The tyre panel always highlights the selected driver's tyre on the selected lap (the dashed line):
// in that lap's column their compound stays at full colour with a dark outline, everything else fades.
// It follows the lap slider, the driver selector and clicks on any chart.

import { Plot, COMPOUNDS, latestOnly, cssColor, tyreColors } from "../lib.js";
import { loadRace, loadDrivers, isRetired } from "../data.js";
import { setState } from "../state.js";

// Y axes sized to the data of the year: each axis starts at 0 and ends at the first tick step above the
// year's highest value (+ a little headroom); the panel height follows at a fixed number of pixels per unit,
// so a quiet year gets a short panel, a hot / humid / windy one a tall panel, and the same change
// looks the same size in every year. The tyre panel is a share of the cars, so it always ends at 100%.
//   step = tick spacing, pad = headroom above the highest value, px = pixels per unit
const AXES = {
  temp: { step: 10, pad: 3, px: 2.9 },  // °C   2020–2022: 0–30°, 2024–2025: 0–50°
  hum: { step: 25, pad: 3, px: 0.8 },   // %    2024: 0–75%, 2025: 0–50%, 2021–2022: 0–100%
  wind: { step: 1, pad: 0.5, px: 16 },  // m/s  2021: 0–2, 2025: 0–6
};

// Axis for one panel: domain end and tick values.
function yAxis(values, { step, pad }) {
  const max = Math.max(...values.filter((v) => v != null));
  const yMax = Math.ceil((max + pad) / step) * step;
  return { yMax, ticks: Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => +(i * step).toFixed(2)) };
}

// Layout, identical in every panel so their x scales line up exactly.
const M = { marginLeft: 50, marginRight: 70 };
const H = { tyre: 150 };
const ARROW_ROW = 18; // extra space above the wind panel for the arrows
const ARROW_EVERY = 4; // one wind arrow every 4 laps

const FADE = 0.3; // opacity of the tyre bands outside the selected driver's, in the chart and in the legend

const TYRE_NAMES = { SOFT: "Soft", MEDIUM: "Medium", HARD: "Hard", INTERMEDIATE: "Intermediate", WET: "Wet" };

// Display options, kept while the page is open (toggle buttons above the legend).
const options = { average: false, arrows: false };

export function createWeatherTyres(el) {
  let last = null;
  const update = latestOnly(async (state, isCurrent) => {
    last = state;
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    const d = prepare(race, drivers, state.driver);
    d.selectedLap = state.lap;
    d.highlight = d.highlight.filter((h) => h.lap === state.lap); // the selected lap only
    const width = el.clientWidth || 900;
    const redraw = () => update(last);
    const ownLaps = new Set((drivers[state.driver]?.laps ?? []).map((l) => l.lapNumber));
    const pickLap = (lap) => { if (ownLaps.has(lap)) setState({ lap }); };

    el.replaceChildren(optionToggles(redraw), legends(d), chart(d, width, state.lap, pickLap));
  });
  return update;
}

// ---------- data ----------

function prepare(race, drivers, driverId) {
  const w = race.lapWeather;
  const n = race.totalLaps;
  const leaderLaps = drivers[race.results[0].DriverId].laps;

  // Compound of every car on every lap it was in the race, so the shares always add up to 100%:
  // - a retired car leaves the total from the lap it stops;
  // - a lap with no compound in the data (2025: the retirement laps of Antonelli and Ocon) is not counted;
  // - a car that finished laps down has no record for the leader's last laps but is still in the race:
  //   it stays on its last tyre until the end.
  const retired = new Set(race.results.filter(isRetired).map((r) => r.DriverId));
  const tyreOf = {};
  for (const [id, dr] of Object.entries(drivers)) {
    const m = new Map();
    for (const l of dr.laps) {
      if (l.lapNumber >= 1 && l.lapNumber <= n && COMPOUNDS.includes(l.compound)) m.set(l.lapNumber, l.compound);
    }
    const lastLap = Math.max(0, ...dr.laps.map((l) => l.lapNumber));
    if (!retired.has(id) && m.has(lastLap)) {
      for (let lap = lastLap + 1; lap <= n; lap++) m.set(lap, m.get(lastLap));
    }
    tyreOf[id] = m;
  }
  const counts = Array.from({ length: n + 1 }, () => ({}));
  for (const m of Object.values(tyreOf)) {
    for (const [lap, c] of m) counts[lap][c] = (counts[lap][c] ?? 0) + 1;
  }
  const used = COMPOUNDS.filter((c) => counts.some((k) => k[c]));

  const laps = [];
  for (let lap = 1; lap <= n; lap++) {
    const i = w.LapNumber.indexOf(lap);
    laps.push({
      lap,
      track: i < 0 ? null : w.TrackTemp[i],
      air: i < 0 ? null : w.AirTemp[i],
      humidity: i < 0 ? null : w.Humidity[i],
      wind: i < 0 ? null : w.WindSpeed[i],
      windDir: windDirection(race.weather, leaderLaps.find((l) => l.lapNumber === lap)),
      rain: i >= 0 && !!w.Rainfall[i],
      tyres: counts[lap],
      running: Object.values(counts[lap]).reduce((a, b) => a + b, 0),
    });
  }

  // Stacked tyre shares as step-after points at lap edges: lap L covers [L-0.5, L+0.5].
  const tyreRows = [];
  for (const c of used) {
    for (const l of laps) tyreRows.push({ x: l.lap - 0.5, compound: c, share: l.running ? (l.tyres[c] ?? 0) / l.running : 0 });
    const end = laps[laps.length - 1];
    tyreRows.push({ x: end.lap + 0.5, compound: c, share: end.running ? (end.tyres[c] ?? 0) / end.running : 0 });
  }

  // Selected driver: their compound on every lap they ran, and where its band sits in the stack
  // (bands are stacked bottom-up in the order of `used`, as in the stacked area).
  const abbr = race.results.find((r) => r.DriverId === driverId)?.Abbreviation ?? driverId;
  const own = tyreOf[driverId] ?? new Map();
  const highlight = [];
  for (const l of laps) {
    const c = own.get(l.lap);
    l.own = c ?? null;
    if (!c || !l.running) continue;
    let y1 = 0;
    for (const u of used) {
      if (u === c) break;
      y1 += (l.tyres[u] ?? 0) / l.running;
    }
    highlight.push({ lap: l.lap, compound: c, y1, y2: y1 + (l.tyres[c] ?? 0) / l.running });
  }
  // consecutive laps form one run, so the outline breaks where the driver was not in the race
  highlight.forEach((h, i) => { h.run = i > 0 && highlight[i - 1].lap === h.lap - 1 ? highlight[i - 1].run : h.lap; });

  return { n, laps, used, tyreRows, abbr, highlight };
}

// Wind direction (degrees, where the wind comes FROM) during one lap of the winner:
// circular mean of the weather samples inside the lap, or the nearest sample if there is none.
// lapWeather has no direction, so it is computed here from the raw weather samples.
function windDirection(weather, lap) {
  if (!lap || lap.lapStart == null || lap.lapEnd == null) return null;
  const t = weather.Time;
  let idx = t.map((_, i) => i).filter((i) => t[i] >= lap.lapStart && t[i] <= lap.lapEnd);
  if (!idx.length) {
    const mid = (lap.lapStart + lap.lapEnd) / 2;
    idx = [t.reduce((best, v, i) => (Math.abs(v - mid) < Math.abs(t[best] - mid) ? i : best), 0)];
  }
  let sx = 0, cx = 0;
  for (const i of idx) {
    const a = (weather.WindDirection[i] * Math.PI) / 180;
    sx += Math.sin(a);
    cx += Math.cos(a);
  }
  return Math.round(((Math.atan2(sx, cx) * 180) / Math.PI + 360) % 360);
}

const mean = (rows, key) => {
  const v = rows.map((r) => r[key]).filter((x) => x != null);
  return v.reduce((a, b) => a + b, 0) / v.length;
};

// compass name of the direction the wind comes FROM (meteorological convention)
const compass = (deg) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(deg / 45) % 8];

// ---------- toggles + legend (same components as the gaps view) ----------

function optionToggles(onChange) {
  const box = document.createElement("div");
  box.className = "gap-picker";
  for (const [key, label] of [["average", "Race average"], ["arrows", "Wind arrows"]]) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.classList.toggle("on", options[key]);
    b.setAttribute("aria-pressed", options[key]);
    b.addEventListener("click", () => { options[key] = !options[key]; onChange(); });
    box.append(b);
  }
  return box;
}

function legends(d) {
  const tc = tyreColors();
  const box = document.createElement("div");
  box.className = "legends";
  box.append(
    legendRow("Weather", weatherKey()),
    legendRow("Tyre", tyreKey(d.used.map((c) => [TYRE_NAMES[c], tc[c]]), d.highlight.length ? FADE : 1)),
  );
  if (options.average) addAverageKey(box);
  if (options.arrows) addWindKey(box);
  return box;
}

// Tyre key: one square per compound used in this race. Every key of this legend is a .wt-key row of
// the same height, so the items of all sections sit on one line.
// The squares take the same opacity as the bands in the chart.
function tyreKey(items, opacity) {
  const key = document.createElement("div");
  key.className = "wt-key";
  key.innerHTML = items.map(([label, color]) =>
    `<span><svg width="12" height="12" aria-hidden="true"><rect width="12" height="12" fill="${color}" fill-opacity="${opacity}" stroke="rgba(0,0,0,0.25)"/></svg> ${label}</span>`).join("");
  return key;
}

// Weather key: the four series as lines (as drawn in the panels), rain as a filled square.
// Same markup as the pit stop key of the gaps view.
function weatherKey() {
  const key = document.createElement("div");
  key.className = "wt-key";
  const line = (v) => `<svg width="16" height="4" aria-hidden="true"><line x1="0" x2="16" y1="2" y2="2" stroke="${cssColor(v)}" stroke-width="2"/></svg>`;
  const square = (v) => `<svg width="12" height="12" aria-hidden="true"><rect width="12" height="12" fill="${cssColor(v)}"/></svg>`;
  key.innerHTML = [
    [line("--weather-track"), "Track temp."],
    [line("--weather-air"), "Air temp."],
    [line("--weather-humidity"), "Humidity"],
    [line("--weather-wind"), "Wind speed"],
    [square("--weather-rain"), "Rain falling"],
  ].map(([sw, label]) => `<span>${sw} ${label}</span>`).join("");
  return key;
}

// A legend with its title above (same markup as the gaps view).
function legendRow(title, node) {
  const row = document.createElement("div");
  row.className = "legend-row";
  const t = Object.assign(document.createElement("span"), { className: "legend-title", textContent: title });
  row.append(t, node);
  return row;
}

// Key for the dashed average lines, shown only when "Race average" is on.
function addAverageKey(box) {
  const key = document.createElement("div");
  key.className = "wt-key";
  key.innerHTML = `<span><svg width="16" height="4" aria-hidden="true"><line x1="0" x2="16" y1="2" y2="2" stroke="${cssColor("--muted")}" stroke-width="1.2" stroke-dasharray="5,4"/></svg> Race average</span>`;
  box.append(legendRow("Average", key));
}

// Key for the wind arrows, shown only when "Wind arrows" is on: one compact item,
// an arrow pointing up with "N" above it = an arrow points where the wind blows to, north up.
function addWindKey(box) {
  const key = document.createElement("div");
  key.className = "wt-key";
  key.innerHTML = `<span><svg width="12" height="20" viewBox="-6 -12 12 20" aria-hidden="true">
      <text y="-4" text-anchor="middle" font-size="8" font-weight="bold" fill="${cssColor("--text")}">N</text>
      <path d="M0 7 V-2 M-3 1 L0 -2 L3 1" fill="none" stroke="${cssColor("--muted")}" stroke-width="1.5"/>
    </svg> blowing to, north up</span>`;
  box.append(legendRow("Wind", key));
}

// ---------- chart ----------

function chart(d, width, selectedLap, pickLap) {
  const stack = document.createElement("div");
  stack.className = "wt-stack";
  stack.tabIndex = 0;
  stack.setAttribute("role", "img");
  stack.setAttribute("aria-label", "Weather and tyres by lap. Use the left and right arrow keys to read lap by lap, Enter to select the lap.");

  const tens = Array.from({ length: Math.floor(d.n / 10) }, (_, i) => (i + 1) * 10);
  const ticks = [1, ...tens.filter((t) => d.n - t >= 5), d.n]; // last lap always labelled; no crowded 60 | 63
  const x = { domain: [0.5, d.n + 0.5], ticks, axis: "bottom", tickSize: 4, label: null };
  const common = [
    Plot.gridX(ticks, { stroke: cssColor("--line"), strokeOpacity: 1 }),
    // selected lap: dashed rule, as in the positions chart
    selectedLap ? Plot.ruleX([selectedLap], { stroke: cssColor("--text"), strokeDasharray: "3,3" }) : null,
  ];

  const panels = [
    panel("Temperature (°C)", tempPlot(d, width, x, common)),
    panel("Humidity (%)", humPlot(d, width, x, common)),
    panel("Wind (m/s)", windPlot(d, width, x, common)),
    panel("Tyres on track (share of the cars in the race)", tyrePlot(d, width, x, selectedLap), highlightNote(d)),
  ];
  stack.append(...rainBands(d, width), ...panels);
  addHover(stack, panels[0].querySelector("svg"), d, pickLap);
  return stack;
}

// Next to the tyre panel title: which driver's tyre is highlighted, on which lap.
function highlightNote(d) {
  if (d.selectedLap == null) return null;
  const h = d.highlight[0];
  return h
    ? `${d.abbr}'s tyre on lap ${h.lap} is highlighted: ${TYRE_NAMES[h.compound]}`
    : `${d.abbr} was out of the race on lap ${d.selectedLap}`;
}

function panel(title, plot, note = null) {
  const box = document.createElement("div");
  box.className = "wt-panel";
  const t = Object.assign(document.createElement("div"), { className: "wt-title", textContent: title });
  if (note) t.append(Object.assign(document.createElement("span"), { className: "wt-note", textContent: ` · ${note}` }));
  t.style.marginLeft = `${M.marginLeft}px`;
  box.append(t, plot);
  return box;
}

// Rain: one light column per wet stretch, behind every panel and through the gaps between them.
function rainBands(d, width) {
  const step = (width - M.marginLeft - M.marginRight) / d.n;
  const runs = [];
  for (const l of d.laps) {
    if (!l.rain) continue;
    const prev = runs.at(-1);
    if (prev && prev.to === l.lap - 1) prev.to = l.lap;
    else runs.push({ from: l.lap, to: l.lap });
  }
  return runs.map((r) => {
    const el = document.createElement("div");
    el.className = "wt-rain";
    el.style.left = `${((M.marginLeft + (r.from - 1) * step) / width) * 100}%`;
    el.style.width = `${(((r.to - r.from + 1) * step) / width) * 100}%`;
    return el;
  });
}

// Race average as a thin dashed line, labelled at the right edge (only when the toggle is on).
function avgMarks(items) {
  if (!options.average) return [];
  return [
    Plot.ruleY(items, { y: "v", stroke: "c", strokeWidth: 1.2, strokeDasharray: "5,4" }),
    Plot.text(items, { x: "x", y: "ly", text: "t", dx: 6, textAnchor: "start", fontSize: 10 }),
  ];
}

function tempPlot(d, width, x, common) {
  const top = 10, bottom = 24;
  const { yMax, ticks } = yAxis(d.laps.flatMap((l) => [l.track, l.air]), AXES.temp);
  const height = top + bottom + yMax * AXES.temp.px;
  const aT = mean(d.laps, "track"), aA = mean(d.laps, "air");
  // average labels pushed apart when closer than 12 px
  const gap = 12 / AXES.temp.px;
  let lT = aT, lA = aA;
  if (lT - lA < gap) { const mid = (lT + lA) / 2; lT = mid + gap / 2; lA = mid - gap / 2; }
  return Plot.plot({
    width, height, ...M, marginTop: top, marginBottom: bottom,
    x, y: { domain: [0, yMax], ticks, tickFormat: (v) => `${v}°`, label: null, grid: true },
    marks: [
      ...common,
      Plot.ruleY([0]),
      Plot.lineY(d.laps, { x: "lap", y: "air", stroke: cssColor("--weather-air"), strokeWidth: 2 }),
      Plot.lineY(d.laps, { x: "lap", y: "track", stroke: cssColor("--weather-track"), strokeWidth: 2 }),
      ...avgMarks([
        { v: aT, ly: lT, x: d.n + 0.5, c: cssColor("--weather-track"), t: `avg ${aT.toFixed(1)}°` },
        { v: aA, ly: lA, x: d.n + 0.5, c: cssColor("--weather-air"), t: `avg ${aA.toFixed(1)}°` },
      ]),
    ],
  });
}

function humPlot(d, width, x, common) {
  const aH = mean(d.laps, "humidity");
  const top = 8, bottom = 24;
  const { yMax, ticks } = yAxis(d.laps.map((l) => l.humidity), AXES.hum);
  return Plot.plot({
    width, height: top + bottom + yMax * AXES.hum.px, ...M, marginTop: top, marginBottom: bottom,
    x, y: { domain: [0, yMax], ticks, tickFormat: (v) => `${v}%`, label: null, grid: true },
    marks: [
      ...common,
      Plot.ruleY([0]),
      Plot.lineY(d.laps, { x: "lap", y: "humidity", stroke: cssColor("--weather-humidity"), strokeWidth: 2 }),
      ...avgMarks([{ v: aH, ly: aH, x: d.n + 0.5, c: cssColor("--weather-humidity"), t: `avg ${Math.round(aH)}%` }]),
    ],
  });
}

function windPlot(d, width, x, common) {
  const aW = mean(d.laps, "wind");
  // arrows in a row just above the plot area, pointing where the wind blows (from + 180°), north up
  const arrows = options.arrows ? d.laps.filter((l) => l.windDir != null && (l.lap - 1) % ARROW_EVERY === 0) : [];
  const top = options.arrows ? 10 + ARROW_ROW : 10, bottom = 24;
  const { yMax, ticks } = yAxis(d.laps.map((l) => l.wind), AXES.wind);
  return Plot.plot({
    width, height: top + bottom + yMax * AXES.wind.px, ...M, marginTop: top, marginBottom: bottom,
    x, y: { domain: [0, yMax], ticks, tickFormat: (v) => `${v}`, label: null, grid: true },
    marks: [
      ...common,
      Plot.ruleY([0]),
      Plot.lineY(d.laps, { x: "lap", y: "wind", stroke: cssColor("--weather-wind"), strokeWidth: 2 }),
      Plot.vector(arrows, { x: "lap", y: yMax, dy: -(ARROW_ROW / 2 + 2), rotate: (l) => (l.windDir + 180) % 360, length: 13, anchor: "middle",
        shape: "arrow", stroke: cssColor("--muted"), strokeWidth: 1.5 }),
      ...avgMarks([{ v: aW, ly: aW, x: d.n + 0.5, c: cssColor("--weather-wind"), t: `avg ${aW.toFixed(1)}` }]),
    ],
  });
}

function tyrePlot(d, width, x, selectedLap) {
  const tc = tyreColors();
  const h = d.highlight;
  const ink = cssColor("--text");
  // outline of the driver's band: top and bottom edges as steps, closed at the start and end of each run
  const edge = (key) => h.flatMap((r, i) => {
    const pts = [{ x: r.lap - 0.5, y: r[key], run: r.run }];
    if (h[i + 1]?.run !== r.run) pts.push({ x: r.lap + 0.5, y: r[key], run: r.run });
    return pts;
  });
  const ends = h.filter((r, i) => h[i - 1]?.run !== r.run).map((r) => ({ x: r.lap - 0.5, y1: r.y1, y2: r.y2 }))
    .concat(h.filter((r, i) => h[i + 1]?.run !== r.run).map((r) => ({ x: r.lap + 0.5, y1: r.y1, y2: r.y2 })));
  return Plot.plot({
    width, height: H.tyre + 30, ...M, marginTop: 6, marginBottom: 30,
    x: { ...x, label: "Lap" },
    y: { domain: [0, 1], ticks: [0, 0.5, 1], tickFormat: (v) => `${v * 100}%`, label: null },
    color: { domain: d.used, range: d.used.map((c) => tc[c]) },
    marks: [
      // solid ground, so the rain columns don't show through the faded bands
      Plot.frame({ fill: cssColor("--card") }),
      Plot.areaY(d.tyreRows, Plot.stackY({
        x: "x", y: "share", fill: "compound", z: "compound", order: d.used, curve: "step-after",
        stroke: "#333", strokeWidth: 0.75, // same edge as the tyre strips of the gaps view
        fillOpacity: h.length ? FADE : 1, strokeOpacity: h.length ? FADE : 1,
      })),
      // the selected driver's band at full colour (stroke in the fill colour hides seams between laps)
      Plot.rect(h, { x1: (r) => r.lap - 0.5, x2: (r) => r.lap + 0.5, y1: "y1", y2: "y2", fill: "compound", stroke: "compound", strokeWidth: 1 }),
      Plot.line(edge("y1"), { x: "x", y: "y", z: "run", curve: "step-after", stroke: ink, strokeWidth: 1.5 }),
      Plot.line(edge("y2"), { x: "x", y: "y", z: "run", curve: "step-after", stroke: ink, strokeWidth: 1.5 }),
      Plot.ruleX(ends, { x: "x", y1: "y1", y2: "y2", stroke: ink, strokeWidth: 1.5 }),
      Plot.ruleY([0]),
      selectedLap ? Plot.ruleX([selectedLap], { stroke: cssColor("--text"), strokeDasharray: "3,3" }) : null,
    ],
  });
}

// ---------- hover: one lap rule across all panels + one tooltip; click selects the lap ----------

function addHover(stack, svg, d, pickLap) {
  const rule = Object.assign(document.createElement("div"), { className: "wt-rule", hidden: true });
  const tip = Object.assign(document.createElement("div"), { className: "wt-tip", hidden: true });
  stack.append(rule, tip);
  let current = null;
  const vbW = () => svg.viewBox.baseVal.width;
  const step = () => (vbW() - M.marginLeft - M.marginRight) / d.n;
  const k = () => svg.getBoundingClientRect().width / vbW() || 1; // svg may be scaled down by max-width

  function show(lap) {
    current = lap;
    const px = (M.marginLeft + (lap - 0.5) * step()) * k();
    rule.style.left = `${px}px`;
    tip.innerHTML = tipHtml(d.laps[lap - 1], d.abbr);
    rule.hidden = tip.hidden = false;
    const right = px + 14 + tip.offsetWidth < stack.clientWidth;
    tip.style.left = `${right ? px + 14 : Math.max(0, px - 14 - tip.offsetWidth)}px`;
  }
  const hide = () => { current = null; rule.hidden = tip.hidden = true; };
  const lapAt = (e) => {
    const box = svg.getBoundingClientRect();
    const lap = Math.floor(((e.clientX - box.left) / k() - M.marginLeft) / step()) + 1;
    return lap >= 1 && lap <= d.n ? lap : null;
  };

  stack.addEventListener("pointermove", (e) => {
    const lap = lapAt(e);
    if (lap == null) return hide();
    if (lap !== current || tip.hidden) show(lap);
  });
  stack.addEventListener("pointerleave", hide);
  stack.addEventListener("blur", hide);
  stack.addEventListener("click", (e) => { const lap = lapAt(e); if (lap != null) pickLap(lap); });
  stack.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return hide();
    if (e.key === "Enter" && current != null) return pickLap(current);
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    show(Math.min(d.n, Math.max(1, (current ?? 0) + (e.key === "ArrowRight" ? 1 : -1))));
  });
}

function tipHtml(l, abbr) {
  const f = (v, digits, unit) => (v == null ? "–" : `${v.toFixed(digits)}${unit}`);
  const line = (v) => `<span class="wt-sw line" style="background:${cssColor(v)}"></span>`;
  const tyres = Object.entries(l.tyres)
    .sort((a, b) => b[1] - a[1])
    .map(([c, n]) => (c === l.own ? `<b>` : "") + `<span class="wt-sw" style="background:${cssColor(`--tyre-${c.toLowerCase()}`)}"></span>${TYRE_NAMES[c]} ${n}` + (c === l.own ? ` · ${abbr}</b>` : ""))
    .join("<br>");
  return `<b>Lap ${l.lap}</b>
    <table>
      <tr><td>${line("--weather-track")}Track</td><td>${f(l.track, 1, " °C")}</td></tr>
      <tr><td>${line("--weather-air")}Air</td><td>${f(l.air, 1, " °C")}</td></tr>
      <tr><td>${line("--weather-humidity")}Humidity</td><td>${f(l.humidity, 0, " %")}</td></tr>
      <tr><td>${line("--weather-wind")}Wind</td><td>${f(l.wind, 1, " m/s")}${l.windDir == null ? "" : ` from ${compass(l.windDir)}`}</td></tr>
      <tr><td>Rain</td><td>${l.rain ? "yes" : "no"}</td></tr>
    </table>
    <div class="wt-tip-tyres"><span>${l.running} cars in the race</span><br>${tyres}</div>`;
}
