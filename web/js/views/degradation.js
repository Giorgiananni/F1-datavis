// Tyre degradation: lap time against tyre age, one panel per compound,
// with a least-squares line per stint for the reference (A) and one other driver (B).
// Only green-flag laps inside the Gaps & tyres zoom; the lap picked there is circled.
// Panels share the x scale and the seconds shown on y, each centred on its own laps:
// the same slope has the same angle in every panel, even when wet and dry laps are far apart.

import { d3, Plot, latestOnly, cssColor, COMPOUNDS, tyreColors } from "../lib.js";
import { loadRace, loadDrivers } from "../data.js";

const SLOW = 1.04;
const MIN_LAPS = 4;
const PER_ROW = 3;
const NEUTRALISED = /[4567]/;

export function createDegradation(el) {
  let pickedB = null;

  const update = latestOnly(async (state, isCurrent) => {
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    const byId = Object.fromEntries(race.results.map((r) => [r.DriverId, r]));
    const idA = state.driver;
    const others = race.results.map((r) => r.DriverId).filter((id) => id !== idA && state.drivers.includes(id));
    if (!others.includes(pickedB)) pickedB = others[0] ?? null;
    const picker = driverPicker(others, byId, pickedB, (id) => {
      pickedB = id;
      update(state);
    });
    if (!pickedB) return el.replaceChildren(note("Add a driver in Gaps & tyres to compare with the reference."));

    const [from, to] = state.range ?? [1, race.totalLaps];
    const colors = { A: cssColor("--cmp-a"), B: cssColor("--cmp-b") };
    const who = [["A", idA], ["B", pickedB]];
    const points = who.flatMap(([side, id]) =>
      cleanLaps(drivers[id]?.laps ?? [])
        .filter((l) => l.lapNumber >= from && l.lapNumber <= to)
        .map((l) => ({ side, abbr: byId[id].Abbreviation, lap: l.lapNumber, age: l.tyreLife, time: l.lapTime, stint: l.stint, compound: l.compound })));
    const fits = d3.groups(points, (p) => p.side, (p) => p.stint)
      .flatMap(([, stints]) => stints.map(([, laps]) => fit(laps)))
      .filter(Boolean);

    const head = Object.assign(document.createElement("div"), { className: "tele-head" });
    head.innerHTML = who.map(([side, id]) =>
      `<span class="tele-key"><i class="${side === "B" ? "dashed" : ""}" style="border-color:${colors[side]}"></i><b>${byId[id].Abbreviation}</b></span>`).join("") +
      `<span class="tele-delta">${state.range ? `Laps ${from}–${to}` : "Whole race"}</span>`;
    if (!points.length) return el.replaceChildren(picker, head, note(`No green-flag laps for these drivers in laps ${from}–${to}.`));

    const compounds = COMPOUNDS.filter((c) => points.some((p) => p.compound === c));
    const tyre = tyreColors();
    const cols = Math.min(PER_ROW, compounds.length);
    const gapPx = 20;
    const width = Math.max(240, Math.floor(((el.clientWidth || 900) - gapPx * (cols - 1)) / cols));
    const xDomain = d3.extent(points, (p) => p.age).map((v, i) => v + (i ? 1 : -1));
    const extents = new Map(compounds.map((c) => [c, d3.extent(points.filter((p) => p.compound === c), (p) => p.time)]));
    const widest = d3.max(extents.values(), ([lo, hi]) => hi - lo);
    const yStep = widest + 1 > 8 ? 2 : 1;
    const span = Math.max(2, Math.ceil((widest + yStep) / yStep) * yStep);
    const yDomainOf = (c) => {
      const [lo, hi] = extents.get(c);
      const start = yStep * Math.round(((lo + hi) / 2 - span / 2) / yStep);
      return [start, start + span];
    };

    const grid = Object.assign(document.createElement("div"), { className: "degr-grid" });
    grid.style.setProperty("--cols", cols);
    for (const compound of compounds) {
      const here = points.filter((p) => p.compound === compound);
      const lines = fits.filter((f) => f.compound === compound);
      const picked = here.filter((p) => p.lap === state.pick);
      const plot = Plot.plot({
        width, height: 260, marginTop: 30, marginLeft: 56, marginRight: 12, marginBottom: 36,
        style: { fontSize: "12px", color: "var(--text)" },
        x: { domain: xDomain, label: "Tyre age (laps) →", labelAnchor: "right", grid: true },
        y: { domain: yDomainOf(compound), label: "↑ Lap time", grid: true, ticks: d3.range(yDomainOf(compound)[0], yDomainOf(compound)[1] + 1, yStep), tickFormat: (d) => lapClock(d) },
        marks: [
          Plot.link(lines.filter((f) => f.side === "B"), { x1: "x1", y1: "y1", x2: "x2", y2: "y2", stroke: colors.B, strokeWidth: 2, strokeDasharray: "5,3" }),
          Plot.link(lines.filter((f) => f.side === "A"), { x1: "x1", y1: "y1", x2: "x2", y2: "y2", stroke: colors.A, strokeWidth: 2 }),
          Plot.dot(here.filter((p) => p.side === "B"), { x: "age", y: "time", r: 3.5, stroke: colors.B, strokeWidth: 1.5, fill: "none" }),
          Plot.dot(here.filter((p) => p.side === "A"), { x: "age", y: "time", r: 3.5, fill: colors.A }),
          Plot.dot(picked, { x: "age", y: "time", r: 8, stroke: cssColor("--text"), strokeWidth: 1.5, fill: "none" }),
          Plot.tip(here, Plot.pointer({ x: "age", y: "time",
            title: (p) => `${p.abbr} · lap ${p.lap} · stint ${p.stint}\n${lapClock(p.time, 3)} · tyre age ${p.age}` })),
        ],
      });

      const panel = Object.assign(document.createElement("div"), { className: "degr-panel" });
      const title = Object.assign(document.createElement("div"), { className: "degr-title" });
      title.innerHTML = `<i style="background:${tyre[compound]}"></i>${compound[0] + compound.slice(1).toLowerCase()}`;
      const labels = Object.assign(document.createElement("div"), { className: "degr-labels" });
      for (const f of lines.sort((a, b) => a.side.localeCompare(b.side) || a.stint - b.stint)) {
        const key = Object.assign(document.createElement("span"), { className: "tele-key" });
        key.innerHTML = `<i class="${f.side === "B" ? "dashed" : ""}" style="border-color:${colors[f.side]}"></i>` +
          `${f.abbr} stint ${f.stint} <b>${signed(f.slope)} s/lap</b>`;
        labels.append(key);
      }
      if (!lines.length) labels.append(Object.assign(document.createElement("span"), { textContent: `No stint with ${MIN_LAPS}+ laps here` }));
      panel.append(title, plot, labels);
      grid.append(panel);
    }

    const foot = note(`Lap times also drop as fuel burns off: a flat line can still hide tyre wear.`);
    el.replaceChildren(picker, head, grid, foot);
  });
  return update;
}

// Laps that say something about the tyre: timed, not lap 1, not in or out of the pits,
// no safety car, VSC or red flag, and within SLOW of the median of their stint.
function cleanLaps(laps) {
  const green = laps.filter((l) => l.lapTime != null && l.lapNumber > 1 && l.pitIn == null && l.pitOut == null &&
    l.compound && l.tyreLife != null && !NEUTRALISED.test(l.trackStatus ?? ""));
  return d3.groups(green, (l) => l.stint).flatMap(([, stint]) => {
    const median = d3.median(stint, (l) => l.lapTime);
    return stint.filter((l) => l.lapTime <= median * SLOW);
  });
}

// Least-squares line of lap time on tyre age for one stint, drawn over the ages it covers.
function fit(laps) {
  if (laps.length < MIN_LAPS) return null;
  const mx = d3.mean(laps, (p) => p.age), my = d3.mean(laps, (p) => p.time);
  const sxx = d3.sum(laps, (p) => (p.age - mx) ** 2);
  if (!sxx) return null;
  const slope = d3.sum(laps, (p) => (p.age - mx) * (p.time - my)) / sxx;
  const [x1, x2] = d3.extent(laps, (p) => p.age);
  const { side, abbr, stint, compound } = laps[0];
  return { side, abbr, stint, compound, slope, x1, x2, y1: my + slope * (x1 - mx), y2: my + slope * (x2 - mx) };
}

function driverPicker(ids, byId, current, onPick) {
  const box = Object.assign(document.createElement("div"), { className: "gap-picker" });
  if (ids.length) box.append(Object.assign(document.createElement("span"), { className: "tele-label", textContent: "Compare with" }));
  for (const id of ids) {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "name", textContent: byId[id].Abbreviation });
    b.style.setProperty("--team", byId[id].TeamColor);
    b.classList.toggle("on", id === current);
    b.setAttribute("aria-pressed", id === current);
    b.addEventListener("click", () => onPick(id));
    box.append(b);
  }
  return box;
}

function note(text) {
  return Object.assign(document.createElement("p"), { className: "tele-note", textContent: text });
}

const lapClock = (s, digits = 1) => `${Math.floor(s / 60)}:${(s % 60).toFixed(digits).padStart(digits + 3, "0")}`;

const signed = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(3)}`;
