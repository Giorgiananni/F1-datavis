// Car-to-car proximity (overview, selected year): who crossed the line less than 1 s behind whom, and what it cost.
// Contact = less than CLOSE s behind the car ahead at the line, green flag, no pit laps, lap 1 left out.
// Cost = mean lap time in those laps minus the driver's own clean-air pace (more than CLEAN s from the car ahead)
// in the same stint, at the same tyre age (straight line fitted on the clean laps).

import { d3, latestOnly } from "../lib.js";
import { loadRace, loadDrivers, validLap } from "../data.js";
import { setState } from "../state.js";

const CLOSE = 1.0, CLEAN = 2.5;
const green = (l) => !/[4567]/.test(l?.trackStatus || "");
const usable = (l) => l && l.lapNumber > 1 && green(l) && !l.pitIn && !l.pitOut && l.lapTime;

export function createCarProximity(el) {
  let pinned = null, pinnedYear = null; // driver whose arcs stay highlighted after a click

  return latestOnly(async (state, isCurrent) => {
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    const { edges, per } = exposure(drivers);
    const info = Object.fromEntries(race.results.map((r) => [r.DriverId, r]));
    const order = race.results.map((r) => r.DriverId).filter((id) => per[id]);
    const abbr = (id) => info[id]?.Abbreviation ?? id;
    if (pinnedYear !== state.year || !per[pinned]) pinned = null;

    const box = document.createElement("div");
    box.className = "cp-box";
    const tip = Object.assign(document.createElement("div"), { className: "pit-tip", hidden: true });
    const showTip = (event, html) => {
      tip.innerHTML = html;
      tip.hidden = false;
      const [px, py] = d3.pointer(event, box);
      const left = px + 14 + tip.offsetWidth > box.clientWidth ? px - 14 - tip.offsetWidth : px + 14;
      tip.style.left = `${Math.max(0, left)}px`;
      tip.style.top = `${py + 14}px`;
    };

    const width = el.clientWidth || 900;
    const rowH = 22, top = 26, height = top + order.length * rowH + 8;
    const arcW = Math.min(260, width * 0.28), nameW = 70, barX = arcW + nameW + 8;
    const barW = Math.max(200, width - barX - 130), mid = barX + barW / 2;
    const yOf = Object.fromEntries(order.map((id, i) => [id, top + i * rowH + rowH / 2]));
    const maxLaps = d3.max(edges, (e) => e.laps.length) || 1;
    const maxDose = d3.max(order, (id) => Math.max(per[id].follow, per[id].followed)) || 1;
    const xb = d3.scaleLinear([0, maxDose], [0, barW / 2 - 24]);

    const svg = d3.create("svg").attr("class", "cp-chart").attr("viewBox", `0 0 ${width} ${height}`)
      .attr("width", width).attr("height", height).attr("role", "img")
      .attr("aria-label", `Laps spent less than ${CLOSE} s behind another car in ${race.year}`);

    text(svg, arcW - 4, 14, "followed whom", "cp-label", "end");
    text(svg, mid - 6, 14, "← in dirty air (laps)", "cp-label", "end");
    text(svg, mid + 6, 14, "car behind (laps) →", "cp-label", "start");
    text(svg, barX + barW + 12, 14, "cost vs clean air", "cp-label", "start");

    // two cars that swapped places have an arc each way: for the highlighted driver the "followed by" one is tighter
    const arcPath = (e, tight) => {
      const y1 = yOf[e.from], y2 = yOf[e.to];
      if (y1 == null || y2 == null) return null;
      const bulge = Math.min(arcW - 10, Math.abs(y1 - y2) * 0.8 + 8) * (tight ? 0.55 : 1);
      return `M${arcW},${y1} C${arcW - bulge},${y1} ${arcW - bulge},${y2} ${arcW},${y2}`;
    };
    const arcWidth = (e) => 1 + 7 * e.laps.length / maxLaps;
    const arcs = svg.append("g").selectAll("path").data(edges).join("path").attr("stroke-width", arcWidth);
    // invisible wider copies on top: thin arcs are easy to hover
    const hits = svg.append("g").selectAll("path").data(edges).join("path")
      .attr("class", "cp-arc-hit").attr("stroke-width", (e) => Math.max(10, arcWidth(e) + 6));

    const rows = svg.append("g").selectAll("g").data(order).join("g")
      .attr("class", (id) => `cp-row${id === state.driver ? " sel" : ""}`)
      .attr("transform", (id) => `translate(0,${yOf[id]})`);
    rows.append("rect").attr("class", "cp-row-bg").attr("x", arcW).attr("y", -rowH / 2).attr("width", width - arcW).attr("height", rowH);
    rows.append("rect").attr("x", arcW + 4).attr("y", -6).attr("width", 3).attr("height", 12).attr("fill", (id) => info[id].TeamColor || "#999");
    rows.append("text").attr("class", "cp-name").attr("x", arcW + 12).attr("y", 4)
      .text((id) => `${info[id].Position ? `P${info[id].Position}` : ""} ${abbr(id)}`);
    rows.append("rect").attr("class", "cp-follow").attr("x", (id) => mid - xb(per[id].follow)).attr("y", -6).attr("height", 12).attr("width", (id) => xb(per[id].follow));
    rows.append("rect").attr("class", "cp-followed").attr("x", mid).attr("y", -6).attr("height", 12).attr("width", (id) => xb(per[id].followed));
    rows.append("text").attr("class", "cp-label").attr("x", (id) => mid - xb(per[id].follow) - 4).attr("y", 4).attr("text-anchor", "end").text((id) => per[id].follow || "");
    rows.append("text").attr("class", "cp-label").attr("x", (id) => mid + xb(per[id].followed) + 4).attr("y", 4).text((id) => per[id].followed || "");
    rows.append("text").attr("class", (id) => `cp-cost${per[id].cost == null ? "" : per[id].cost > 0 ? " lost" : " gained"}`)
      .attr("x", barX + barW + 12).attr("y", 4)
      .text((id) => per[id].cost == null ? "–" : `${per[id].cost > 0 ? "+" : ""}${per[id].cost.toFixed(2)} s/lap`);
    svg.append("line").attr("class", "cp-axis").attr("x1", mid).attr("x2", mid).attr("y1", top - 4).attr("y2", height - 6);

    // id = driver to highlight (null = all arcs); hovered = arc under the pointer
    const show = (id, hovered = null) => {
      const role = (e) => (!id ? "" : e.from === id ? " out" : e.to === id ? " in" : " faded");
      arcs.attr("class", (e) => `cp-arc${hovered && !id ? (e === hovered ? " out" : " faded") : role(e)}${hovered ? (e === hovered ? " hl" : " dim") : ""}`)
        .attr("d", (e) => arcPath(e, id != null && e.to === id));
      hits.attr("d", (e) => arcPath(e, id != null && e.to === id))
        .style("pointer-events", (e) => (!id || e.from === id || e.to === id ? "stroke" : "none"));
      if (id) {
        arcs.filter((e) => e.from === id || e.to === id).raise();
        hits.filter((e) => e.from === id || e.to === id).raise();
      }
      rows.classed("pinned", (r) => r === pinned)
        .classed("pair", (r) => hovered != null && (r === hovered.from || r === hovered.to));
    };
    const rest = () => { show(pinned); tip.hidden = true; };

    rows
      .on("pointerenter", (event, id) => { if (!pinned) show(id); })
      .on("pointermove", (event, id) => showTip(event,
        `<b>${abbr(id)}</b>: ${laps(per[id].follow)} less than ${CLOSE} s behind someone, ${laps(per[id].followed)} with someone less than ${CLOSE} s behind`))
      .on("pointerleave", rest)
      .on("click", (event, id) => {
        event.stopPropagation();
        pinned = pinned === id ? null : id;
        pinnedYear = state.year;
        rest();
        if (pinned) setState({ driver: id, lap: validLap(drivers[id], state.lap) });
      });
    hits
      .on("pointermove", (event, e) => {
        show(pinned, e);
        showTip(event, `<b>${abbr(e.from)}</b> behind <b>${abbr(e.to)}</b>: ${laps(e.laps.length)} (${ranges(e.laps)})`);
      })
      .on("pointerleave", rest)
      .on("click", (event, e) => {
        event.stopPropagation();
        setState({
          page: "compare", driver: e.to, drivers: [e.to, e.from], pick: null,
          range: [Math.max(1, e.laps[0] - 2), Math.min(race.totalLaps, e.laps.at(-1) + 2)],
        });
      });
    svg.on("click", () => { if (pinned) { pinned = null; rest(); } }); // click on empty space: unpin

    show(pinned);
    box.append(svg.node(), tip);
    el.replaceChildren(legend(), box);
  });
}

// Contacts between consecutive cars at the line (edges follower -> car ahead) and, per driver,
// laps following / followed and the cost in dirty air.
export function exposure(drivers) {
  const lapsByN = new Map();
  for (const [id, d] of Object.entries(drivers)) for (const l of d.laps) {
    if (l.lapEnd == null) continue;
    if (!lapsByN.has(l.lapNumber)) lapsByN.set(l.lapNumber, []);
    lapsByN.get(l.lapNumber).push({ id, l });
  }
  const ahead = new Map();
  for (const [n, cars] of lapsByN) {
    cars.sort((a, b) => a.l.lapEnd - b.l.lapEnd);
    cars.forEach((c, i) => ahead.set(`${c.id}|${n}`, i ? { id: cars[i - 1].id, gap: c.l.lapEnd - cars[i - 1].l.lapEnd, l: cars[i - 1].l } : null));
  }

  const per = {};
  for (const [id, d] of Object.entries(drivers)) {
    per[id] = { follow: 0, followed: 0, residuals: [] };
    for (const [, laps] of d3.group(d.laps.filter(usable), (l) => l.stint)) {
      const clean = laps.filter((l) => { const a = ahead.get(`${id}|${l.lapNumber}`); return !a || a.gap > CLEAN; });
      if (clean.length < 4) continue;
      const med = d3.median(clean, (l) => l.lapTime);
      const pts = clean.filter((l) => l.lapTime < med * 1.04); // slow outliers (traffic, mistakes) left out
      const mx = d3.mean(pts, (l) => l.tyreLife), my = d3.mean(pts, (l) => l.lapTime);
      const sxx = d3.sum(pts, (l) => (l.tyreLife - mx) ** 2) || 1;
      const slope = d3.sum(pts, (l) => (l.tyreLife - mx) * (l.lapTime - my)) / sxx;
      for (const l of laps) {
        const a = ahead.get(`${id}|${l.lapNumber}`);
        if (a && a.gap < CLOSE && l.lapTime < med * 1.04) per[id].residuals.push(l.lapTime - (my + slope * (l.tyreLife - mx)));
      }
    }
  }

  const edges = new Map();
  for (const [id, d] of Object.entries(drivers)) for (const l of d.laps) {
    if (!usable(l)) continue;
    const a = ahead.get(`${id}|${l.lapNumber}`);
    if (!a || a.gap >= CLOSE || !green(a.l)) continue;
    const key = `${id}>${a.id}`;
    if (!edges.has(key)) edges.set(key, { from: id, to: a.id, laps: [] });
    edges.get(key).laps.push(l.lapNumber);
    per[id].follow++;
    per[a.id].followed++;
  }
  for (const p of Object.values(per)) p.cost = p.residuals.length >= 3 ? d3.mean(p.residuals) : null;
  return { edges: [...edges.values()], per };
}

const laps = (n) => `${n} lap${n === 1 ? "" : "s"}`;

// [2, 3, 4, 5, 27] -> "2–5, 27"
function ranges(laps) {
  const out = [];
  for (const n of laps) {
    const r = out.at(-1);
    if (r && n === r[1] + 1) r[1] = n;
    else out.push([n, n]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ");
}

function text(parent, x, y, value, cls, anchor) {
  return parent.append("text").attr("class", cls).attr("x", x).attr("y", y).attr("text-anchor", anchor).text(value);
}

function legend() {
  const div = document.createElement("div");
  div.className = "pits-legend";
  div.innerHTML = [
    '<span><i class="cp-key cp-follow"></i>in dirty air</span>',
    '<span><i class="cp-key cp-followed"></i>car behind</span>',
    '<span><i class="cp-key line out"></i>followed</span>',
    '<span><i class="cp-key line in"></i>followed by</span>',
  ].join("");
  return div;
}
