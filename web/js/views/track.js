// Track map (D3): outline, corners, pit lane, start/finish, selected lap coloured by speed.

import { d3, Plot, latestOnly, cssColor } from "../lib.js";
import { loadTrack, loadTelemetry } from "../data.js";

// fixed scale: the same colour means the same speed on every lap, driver and year;
// viridis: brightness grows with speed, readable with colour blindness
const SPEED_DOMAIN = [0, 340];
const SPEED_TICKS = [0, 50, 100, 150, 200, 250, 300, 340];

// The lap as short segments along the track outline (smooth, no GPS noise), each coloured by the speed
// at the same share of the lap distance, linearly interpolated between telemetry samples.
function speedSegments(xs, ys, lap) {
  const along = [0];
  for (let i = 1; i < xs.length; i++) along.push(along[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
  const total = along[along.length - 1];
  const lapDistance = lap.Distance[lap.Distance.length - 1];
  const speedAt = d3.scaleLinear().domain(lap.Distance).range(lap.Speed).clamp(true);

  const segments = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const share = (along[i] + along[i + 1]) / 2 / total;
    segments.push({ x1: xs[i], y1: ys[i], x2: xs[i + 1], y2: ys[i + 1], v: speedAt(share * lapDistance) });
  }
  return segments;
}

export function createTrack(el, note) {
  return latestOnly(async (state, isCurrent) => {
    const track = await loadTrack();
    let lap = null;
    if (state.driver && state.lap) {
      const tel = await loadTelemetry(state.year, state.driver).catch(() => null);
      lap = tel?.[state.lap] ?? null;
    }
    if (!isCurrent()) return;

    const ink = cssColor("--text"), muted = cssColor("--muted");
    const width = el.clientWidth || 500;
    const height = Math.round(width * 0.62);
    const pad = 30;
    const xs = track.outline.x, ys = track.outline.y;
    const [x0, x1] = d3.extent(xs), [y0, y1] = d3.extent(ys);
    const k = Math.min((width - 2 * pad) / (x1 - x0), (height - 2 * pad) / (y1 - y0)); // equal scale on x and y
    const ox = (width - k * (x1 - x0)) / 2, oy = (height - k * (y1 - y0)) / 2;
    const px = (x) => ox + k * (x - x0);
    const py = (y) => height - oy - k * (y - y0); // data y points up

    const svg = d3.create("svg").attr("viewBox", [0, 0, width, height]).attr("width", width).attr("height", height);

    const outline = xs.map((x, i) => [px(x), py(ys[i])]);
    svg.append("path")
      .attr("d", d3.line()(outline) + "Z")
      .attr("fill", "none").attr("stroke", "#c9c9c6").attr("stroke-width", 8).attr("stroke-linejoin", "round");

    let legend = null;
    if (lap) {
      const speed = d3.scaleSequential(d3.interpolateViridis).domain(SPEED_DOMAIN).clamp(true);
      svg.append("g").attr("stroke-width", 5).attr("stroke-linecap", "round")
        .selectAll("line").data(speedSegments(xs, ys, lap)).join("line")
        .attr("x1", (s) => px(s.x1)).attr("y1", (s) => py(s.y1))
        .attr("x2", (s) => px(s.x2)).attr("y2", (s) => py(s.y2))
        .attr("stroke", (s) => speed(s.v));
      legend = Plot.legend({
        color: { type: "linear", scheme: "viridis", domain: SPEED_DOMAIN, label: "Speed (km/h)" },
        width: 300, ticks: SPEED_TICKS,
      });
      const [lo, hi] = d3.extent(lap.Speed);
      note.textContent = `lap ${state.lap} · this lap ${Math.round(lo)}–${Math.round(hi)} km/h`;
    } else {
      note.textContent = state.driver ? "no telemetry for this lap" : "";
    }

    // pit lane drawn over the lap, otherwise it hides under it
    if (track.pitLane) {
      const pit = track.pitLane.x.map((x, i) => [px(x), py(track.pitLane.y[i])]);
      svg.append("path")
        .attr("d", d3.line()(pit))
        .attr("fill", "none").attr("stroke", ink).attr("stroke-width", 2).attr("stroke-dasharray", "5,3");
      const [mx, my] = pit[Math.floor(pit.length / 2)];
      svg.append("text").attr("x", mx).attr("y", my - 8).attr("text-anchor", "middle")
        .attr("font-size", 11).attr("fill", ink).text("Pit lane");
    }

    const label = svg.append("g").attr("font-size", 11).attr("fill", muted).attr("text-anchor", "middle");
    for (const c of track.corners) {
      const a = (c.Angle * Math.PI) / 180;
      label.append("text")
        .attr("x", px(c.X + Math.cos(a) * 450)).attr("y", py(c.Y + Math.sin(a) * 450))
        .attr("dy", "0.35em").text(c.Number + c.Letter);
    }

    // start/finish: line across the track + arrow in the direction of travel
    if (track.startFinish) {
      const sf = track.startFinish;
      const a = (sf.angle * Math.PI) / 180;
      const dir = [Math.cos(a), -Math.sin(a)];
      const across = [-dir[1], dir[0]];
      const [cx, cy] = [px(sf.x), py(sf.y)];
      const g = svg.append("g").attr("stroke", ink).attr("fill", ink);
      g.append("line")
        .attr("x1", cx - across[0] * 11).attr("y1", cy - across[1] * 11)
        .attr("x2", cx + across[0] * 11).attr("y2", cy + across[1] * 11)
        .attr("stroke-width", 3);
      const tip = [cx + dir[0] * 26, cy + dir[1] * 26];
      g.append("line").attr("x1", cx + dir[0] * 6).attr("y1", cy + dir[1] * 6)
        .attr("x2", tip[0]).attr("y2", tip[1]).attr("stroke-width", 1.5);
      g.append("path").attr("stroke", "none").attr("d", d3.line()([
        tip,
        [tip[0] - dir[0] * 7 + across[0] * 4, tip[1] - dir[1] * 7 + across[1] * 4],
        [tip[0] - dir[0] * 7 - across[0] * 4, tip[1] - dir[1] * 7 - across[1] * 4],
      ]) + "Z");
      g.append("text").attr("stroke", "none")
        .attr("x", cx - across[0] * 20).attr("y", cy - across[1] * 20)
        .attr("text-anchor", "middle").attr("dy", "0.35em").attr("font-size", 11).attr("font-weight", 600)
        .text("S/F");
    }

    el.replaceChildren(...(legend ? [legend] : []), svg.node());
  });
}
