// Stint trends (comparison): inside every stint, the laps where the lap time trend changes.
// Each stint is split into straight segments by changepoint detection (optimal partitioning, the optimum PELT
// finds, Killick et al. 2012), a new segment only when it explains the lap times much better (BIC-like penalty).
// A change is a cliff when the slope grows by more than CLIFF_SLOPE, a pace up when lap times drop by more than
// PUSH_JUMP at once. Green-flag laps inside the Gaps & tyres zoom, for every compared driver.

import { d3, latestOnly, COMPOUNDS, tyreColors } from "../lib.js";
import { loadRace, loadDrivers } from "../data.js";
import { setState } from "../state.js";

const SLOW = 1.04, MIN_SEG = 5, CLIFF_SLOPE = 0.05, CLIFF_MIN = 0.03, PUSH_JUMP = -0.2;
const NEUTRALISED = /[4567]/;
const KIND = { cliff: "cliff", push: "pace up", change: "other change" };

export function createStintTrends(el) {
  return latestOnly(async (state, isCurrent) => {
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    const byId = Object.fromEntries(race.results.map((r) => [r.DriverId, r]));
    const ids = [state.driver, ...state.drivers.filter((id) => id !== state.driver)].filter((id) => byId[id]); // reference first
    const [from, to] = state.range ?? [1, race.totalLaps];
    const tyre = tyreColors();
    const cols = Math.min(2, ids.length);
    const width = Math.floor(((el.clientWidth || 900) - 20 * (cols - 1)) / cols);

    // one cursor per panel, all on the same lap
    const charts = [];
    const showLap = (lap) => { for (const c of charts) c.showLap(lap); };

    const used = new Set();
    const grid = Object.assign(document.createElement("div"), { className: "stint-grid" });
    grid.style.setProperty("--cols", cols);
    for (const id of ids) {
      const stints = d3.groups(cleanLaps(drivers[id]?.laps ?? []).filter((l) => l.lapNumber >= from && l.lapNumber <= to), (l) => l.stint)
        .map(([stint, laps]) => ({ stint, compound: laps[0].compound, pts: laps.map((l) => ({ x: l.lapNumber, y: l.lapTime, l })) }))
        .filter((s) => s.pts.length >= 3);
      for (const s of stints) { s.segs = segment(s.pts); used.add(s.compound); }

      const panel = Object.assign(document.createElement("div"), { className: "stint-panel" });
      const title = Object.assign(document.createElement("div"), { className: "stint-title" });
      title.innerHTML = `<span class="team-color" style="background:${byId[id].TeamColor}"></span>${byId[id].Abbreviation}` +
        (id === state.driver ? " <small>reference</small>" : "");
      panel.append(title);
      if (!stints.length) panel.append(note(`No green-flag laps in laps ${from}–${to}.`));
      else {
        const c = chart({ width, from, to, stints, abbr: byId[id].Abbreviation, pick: state.pick, tyre, showLap });
        charts.push(c);
        panel.append(c.node);
      }
      grid.append(panel);
    }

    const head = Object.assign(document.createElement("div"), { className: "tele-head" });
    head.innerHTML = `<span class="tele-delta">${state.range ? `Laps ${from}–${to}` : "Whole race"}</span>`;
    el.replaceChildren(legend(tyre, COMPOUNDS.filter((c) => used.has(c))), head, grid);
  });
}

function chart({ width, from, to, stints, abbr, pick, tyre, showLap }) {
  const height = 240, m = { l: 56, r: 12, t: 22, b: 30 };
  const all = stints.flatMap((s) => s.pts.map((p) => ({ ...p, s })));
  const x = d3.scaleLinear([from - 0.5, to + 0.5], [m.l, width - m.r]);
  const y = d3.scaleLinear(d3.extent(all, (p) => p.y), [height - m.b, m.t]).nice();
  const svg = d3.create("svg").attr("class", "stint-chart").attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", width).attr("height", height).attr("role", "img").attr("aria-label", `Lap times of ${abbr} with changes of trend`);

  svg.append("g").attr("class", "stint-axis").attr("transform", `translate(0,${height - m.b})`)
    .call(d3.axisBottom(x).ticks(Math.min(10, Math.floor(width / 60))).tickFormat(d3.format("d")));
  svg.append("g").attr("class", "stint-axis").attr("transform", `translate(${m.l},0)`)
    .call(d3.axisLeft(y).ticks(5).tickSize(-(width - m.l - m.r)).tickFormat((s) => lapClock(s)))
    .call((g) => g.select(".domain").remove());
  svg.append("text").attr("class", "stint-label").attr("x", width - m.r).attr("y", height - 2).attr("text-anchor", "end").text("Lap →");

  for (const s of stints) {
    s.segs.forEach((g, k) => {
      const x0 = s.pts[g.i].x, x1 = s.pts[g.j - 1].x;
      svg.append("line").attr("class", "stint-trend").attr("x1", x(x0)).attr("x2", x(x1)).attr("y1", y(g.a + g.b * x0)).attr("y2", y(g.a + g.b * x1));
      if (k === 0) return;
      const prev = s.segs[k - 1], at = s.pts[g.i];
      const jump = (g.a + g.b * at.x) - (prev.a + prev.b * at.x);
      const kind = g.b - prev.b > CLIFF_SLOPE && g.b > CLIFF_MIN && jump > -0.15 ? "cliff" : jump < PUSH_JUMP ? "push" : "change";
      const cx = x(at.x - 0.5);
      svg.append("line").attr("class", `stint-mark ${kind}`).attr("x1", cx).attr("x2", cx).attr("y1", m.t - 6).attr("y2", height - m.b);
      svg.append("text").attr("class", `stint-mark-label ${kind}`).attr("x", cx + 3).attr("y", m.t - 9)
        .text(kind === "cliff" ? `${KIND[kind]} · age ${at.l.tyreLife}` : KIND[kind]);
    });
  }

  svg.append("g").selectAll("circle").data(all).join("circle")
    .attr("class", (p) => `stint-dot${p.x === pick ? " picked" : ""}`)
    .attr("cx", (p) => x(p.x)).attr("cy", (p) => y(p.y)).attr("r", (p) => (p.x === pick ? 6 : 3.6))
    .attr("fill", (p) => tyre[p.s.compound] ?? "#ccc");

  // cursor: vertical line, ring on the lap and its values next to it
  const cursor = svg.append("g").attr("class", "stint-cursor").style("display", "none");
  const rule = cursor.append("line").attr("y1", m.t).attr("y2", height - m.b);
  const ring = cursor.append("circle").attr("r", 7);
  const bg = cursor.append("rect").attr("class", "stint-cursor-bg").attr("rx", 4);
  const label = cursor.append("text");
  const line1 = label.append("tspan").attr("class", "stint-cursor-main");
  const line2 = label.append("tspan").attr("class", "stint-cursor-sub");
  const byLap = new Map(all.map((p) => [p.x, p]));

  const node = svg.node();
  const showLapHere = (lap) => {
    if (lap == null) return cursor.style("display", "none");
    const cx = x(lap), p = byLap.get(lap);
    const right = cx < width - 170;
    const lx = cx + (right ? 9 : -9), ly = p ? Math.max(m.t + 12, Math.min(height - m.b - 18, y(p.y) - 12)) : m.t + 12;
    cursor.style("display", null);
    rule.attr("x1", cx).attr("x2", cx);
    ring.style("display", p ? null : "none").attr("cx", cx).attr("cy", p ? y(p.y) : 0);
    label.attr("text-anchor", right ? "start" : "end");
    line1.attr("x", lx).attr("y", ly).text(p ? `lap ${lap} · ${lapClock(p.y, 3)}` : `lap ${lap} · not a clean lap`);
    line2.attr("x", lx).attr("y", ly + 11).text(p ? `${title(p.s.compound)}, age ${p.l.tyreLife}` : "");
    const bb = label.node().getBBox();
    bg.attr("x", bb.x - 4).attr("y", bb.y - 2).attr("width", bb.width + 8).attr("height", bb.height + 4);
  };

  // invisible layer over the plot: the pointer picks the nearest lap
  const lapAt = (event) => {
    const [px] = d3.pointer(event, node);
    return Math.max(from, Math.min(to, Math.round(x.invert(px))));
  };
  svg.append("rect").attr("class", "stint-hover").attr("x", m.l).attr("y", m.t).attr("width", width - m.l - m.r).attr("height", height - m.t - m.b)
    .on("pointermove", (event) => showLap(lapAt(event)))
    .on("pointerleave", () => showLap(null))
    .on("click", (event) => setState({ pick: lapAt(event) }));

  return { node, showLap: showLapHere };
}

// Laps that say something about the tyre: timed, not lap 1, no pit in / out, green flag, within SLOW of the stint median.
function cleanLaps(laps) {
  const green = laps.filter((l) => l.lapTime != null && l.lapNumber > 1 && l.pitIn == null && l.pitOut == null &&
    l.compound && l.tyreLife != null && !NEUTRALISED.test(l.trackStatus ?? ""));
  return d3.groups(green, (l) => l.stint).flatMap(([, stint]) => {
    const median = d3.median(stint, (l) => l.lapTime);
    return stint.filter((l) => l.lapTime <= median * SLOW);
  });
}

// Straight-line fit of points[i..j) from prefix sums: residual sum of squares, slope b, intercept a.
function fitCost(S, i, j) {
  const n = j - i, sx = S.x[j] - S.x[i], sy = S.y[j] - S.y[i];
  const vx = S.xx[j] - S.xx[i] - sx * sx / n, cxy = S.xy[j] - S.xy[i] - sx * sy / n, vy = S.yy[j] - S.yy[i] - sy * sy / n;
  const b = vx > 0 ? cxy / vx : 0;
  return { cost: Math.max(0, vy - b * cxy), b, a: (sy - b * sx) / n };
}

// Optimal split of one stint into straight segments of at least MIN_SEG laps.
// Penalty from the lap-to-lap noise (MAD of differences) and the stint length.
export function segment(points) {
  const n = points.length, S = { x: [0], y: [0], xx: [0], xy: [0], yy: [0] };
  points.forEach((p, i) => {
    S.x.push(S.x[i] + p.x); S.y.push(S.y[i] + p.y);
    S.xx.push(S.xx[i] + p.x * p.x); S.xy.push(S.xy[i] + p.x * p.y); S.yy.push(S.yy[i] + p.y * p.y);
  });
  const diffs = d3.range(1, n).map((i) => points[i].y - points[i - 1].y);
  const mad = d3.median(diffs.map((d) => Math.abs(d - d3.median(diffs)))) || 0.05;
  const sigma2 = Math.max(0.0025, (mad / 0.6745) ** 2 / 2);
  const beta = 6 * sigma2 * Math.log(n);
  const F = [-beta], last = [0];
  for (let j = 1; j <= n; j++) {
    F[j] = Infinity;
    for (let i = 0; i <= j - MIN_SEG; i++) {
      if ((i > 0 && i < MIN_SEG) || !Number.isFinite(F[i])) continue;
      const v = F[i] + fitCost(S, i, j).cost + beta;
      if (v < F[j]) { F[j] = v; last[j] = i; }
    }
  }
  if (!Number.isFinite(F[n])) return [{ i: 0, j: n, ...fitCost(S, 0, n) }];
  const segs = [];
  for (let j = n; j > 0; j = last[j]) segs.unshift({ i: last[j], j, ...fitCost(S, last[j], j) });
  return segs;
}

function legend(tyre, compounds) {
  const key = (svg, label) => `<span><svg width="16" height="12" viewBox="-8 -6 16 12">${svg}</svg>${label}</span>`;
  const mark = (kind) => `<line class="stint-mark ${kind}" x1="-8" x2="8"/>`;
  const div = Object.assign(document.createElement("div"), { className: "pits-legend" });
  div.innerHTML = [
    ...compounds.map((c) => key(`<circle class="stint-dot" r="4" fill="${tyre[c]}"/>`, title(c))),
    key(mark("cliff"), "cliff"),
    key(mark("push"), "pace up"),
    key(mark("change"), KIND.change),
  ].join("");
  return div;
}

const note = (text) => Object.assign(document.createElement("p"), { className: "tele-note", textContent: text });
const title = (c) => c[0] + c.slice(1).toLowerCase();
const lapClock = (s, digits = 1) => `${Math.floor(s / 60)}:${(s % 60).toFixed(digits).padStart(digits + 3, "0")}`;
