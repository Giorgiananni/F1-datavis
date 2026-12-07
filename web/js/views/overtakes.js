// Overtakes (overview, selected year): per driver, how often they passed someone (right) and got passed (left).
// Both sides share one scale starting at the centre, so bar lengths compare directly across and between sides.
// The thin inner bar is the difference, drawn on the side that wins.
// Which position changes count is chosen with the buttons (default "All" = every kind; clicked again, green-flag passes on track only).
// Colours: --ot-done / --ot-lost in css/style.css.

import { d3, latestOnly } from "../lib.js";
import { loadRace, loadDrivers, loadOvertakes, validLap } from "../data.js";
import { setState } from "../state.js";

// [type in YEARovertakes.json, button, what it counts]
const TYPES = [
  ["track", "Track", "passes on track under green flag"],
  ["pit", "Pits", "position changes within 2 s of a pit stop of either driver"],
  ["neutralized", "SC/VSC", "position changes under safety car, VSC or red flag"],
  ["retirement", "DNF", "passing a car that had already stopped"],
];
const SORTS = [["done", "Overtakes"], ["lost", "Got overtaken"], ["net", "Net"], ["finish", "Finish"], ["team", "Teams"]];

// "Max Verstappen" -> "Verstappen", "Nyck de Vries" -> "de Vries": surnames read better than codes for newcomers
const surname = (full, fallback) => (full ? full.split(" ").slice(1).join(" ") || full : fallback);

export function createOvertakes(el) {
  // this view's switches, kept across redraws
  const options = { types: new Set(TYPES.map(([type]) => type)), sort: "done" }; // default: All
  let lastState = null;

  const update = latestOnly(async (state, isCurrent) => {
    lastState = state;
    const [race, drivers, ot] = await Promise.all([
      loadRace(state.year), loadDrivers(state.year), loadOvertakes(state.year).catch(() => null)]);
    if (!isCurrent()) return;
    const redraw = () => update(lastState);
    if (!ot) {
      el.replaceChildren(Object.assign(document.createElement("p"), { className: "ot-note", textContent: "No overtakes data for this year." }));
      return;
    }

    const info = Object.fromEntries(race.results.map((r) => [r.DriverId, r]));
    const name = (id) => surname(info[id]?.FullName, info[id]?.Abbreviation ?? id);
    const events = ot.overtakes.filter((o) => options.types.has(o.type));

    const rows = race.results.map((r) => ({ id: r.DriverId, pos: r.Position ?? 99, team: r.TeamName ?? "", done: [], lost: [] }));
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    for (const o of events) {
      byId[o.overtaking]?.done.push(o);
      byId[o.overtaken]?.lost.push(o);
    }
    for (const r of rows) { r.nDone = r.done.length; r.nLost = r.lost.length; r.net = r.nDone - r.nLost; }
    const teamRank = new Map(d3.sort(d3.rollups(rows, (v) => d3.min(v, (r) => r.pos), (r) => r.team), (t) => t[1]).map(([t], i) => [t, i]));
    const key = {
      done: (r) => [-r.nDone, r.nLost],
      lost: (r) => [-r.nLost, r.nDone],
      net: (r) => [-r.net, -r.nDone],
      finish: (r) => [r.pos, 0],
      team: (r) => [teamRank.get(r.team), r.pos], // teams in order of their best finisher, teammates together
    }[options.sort];
    rows.sort((a, b) => d3.ascending(key(a)[0], key(b)[0]) || d3.ascending(key(a)[1], key(b)[1]) || a.pos - b.pos);

    const box = document.createElement("div");
    box.className = "ot-box";
    const tip = Object.assign(document.createElement("div"), { className: "pit-tip", hidden: true });
    const showTip = (event, html) => {
      tip.innerHTML = html;
      tip.hidden = false;
      const [px, py] = d3.pointer(event, box);
      const left = px + 14 + tip.offsetWidth > box.clientWidth ? px - 14 - tip.offsetWidth : px + 14;
      tip.style.left = `${Math.max(0, left)}px`;
      tip.style.top = `${py + 14}px`;
    };

    const select = (id) => setState({ driver: id, lap: validLap(drivers[id], state.lap) });
    box.append(chart({ width: el.clientWidth || 900, race, rows, selected: state.driver, info, name, showTip, tip, select }), tip);

    el.replaceChildren(controls(options, redraw), caption(options, events.length), legend(), box);
  });
  return update;
}

function chart({ width, race, rows, selected, info, name, showTip, tip, select }) {
  const rowH = 24, top = 30, nameW = 124, gap = 6, numW = 34;
  const height = top + rows.length * rowH + 6;
  const half = Math.max(120, (width - nameW) / 2 - gap - numW);
  const midL = width / 2 - nameW / 2 - gap, midR = width / 2 + nameW / 2 + gap;
  const max = d3.max(rows, (r) => Math.max(r.nDone, r.nLost)) || 1;
  const x = d3.scaleLinear([0, max], [0, half]);
  const yTop = top - 4, yBottom = height - 4;

  const svg = d3.create("svg").attr("class", "ot-chart").attr("viewBox", `0 0 ${width} ${height}`)
    .attr("width", width).attr("height", height).attr("role", "img")
    .attr("aria-label", `Overtakes made and suffered by each driver in ${race.year}`);

  svg.append("text").attr("class", "ot-head lost").attr("x", midL).attr("y", 16).attr("text-anchor", "end").text("← got overtaken");
  svg.append("text").attr("class", "ot-head done").attr("x", midR).attr("y", 16).text("overtakes made →");

  // zero lines: both bars grow outwards from here
  svg.append("line").attr("class", "ot-zero").attr("x1", midL).attr("x2", midL).attr("y1", yTop).attr("y2", yBottom);
  svg.append("line").attr("class", "ot-zero").attr("x1", midR).attr("x2", midR).attr("y1", yTop).attr("y2", yBottom);

  const g = svg.append("g").selectAll("g").data(rows).join("g")
    .attr("class", (r) => `ot-row${r.id === selected ? " sel" : ""}`)
    .attr("transform", (r, i) => `translate(0,${top + i * rowH + rowH / 2})`);

  g.append("rect").attr("class", "ot-row-bg").attr("x", 0).attr("y", -rowH / 2).attr("width", width).attr("height", rowH);
  const barH = 16, innerH = 4;
  g.append("rect").attr("class", "ot-bar lost").attr("x", (r) => midL - x(r.nLost)).attr("y", -barH / 2).attr("width", (r) => x(r.nLost)).attr("height", barH);
  g.append("rect").attr("class", "ot-bar done").attr("x", midR).attr("y", -barH / 2).attr("width", (r) => x(r.nDone)).attr("height", barH);
  // difference, on the side that wins
  g.append("rect").attr("class", "ot-diff")
    .attr("x", (r) => (r.nDone >= r.nLost ? midR : midL - x(r.nLost - r.nDone)))
    .attr("y", -innerH / 2).attr("height", innerH).attr("width", (r) => x(Math.abs(r.net)));

  g.append("text").attr("class", "ot-num").attr("x", (r) => midL - x(r.nLost) - 5).attr("y", 4).attr("text-anchor", "end").text((r) => r.nLost);
  g.append("text").attr("class", "ot-num").attr("x", (r) => midR + x(r.nDone) + 5).attr("y", 4).text((r) => r.nDone);

  // team colour next to the name; the outline keeps white (or very light) team colours visible
  const nameX = width / 2 - nameW / 2 + 18;
  g.append("rect").attr("class", "ot-team").attr("x", nameX - 15).attr("y", -5).attr("width", 10).attr("height", 10).attr("rx", 2)
    .attr("fill", (r) => info[r.id]?.TeamColor || "#999");
  g.append("text").attr("class", "ot-name").attr("x", nameX).attr("y", 4).text((r) => name(r.id));

  g.attr("tabindex", 0).attr("role", "button")
    .attr("aria-label", (r) => `${info[r.id]?.FullName ?? r.id}: ${r.nDone} overtakes, got overtaken ${r.nLost} times, net ${r.net}`)
    .on("pointerenter pointermove", (event, r) => showTip(event, tipHtml(r, info, name)))
    .on("pointerleave blur", () => { tip.hidden = true; })
    .on("click", (event, r) => { tip.hidden = true; select(r.id); })
    .on("keydown", (event, r) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(r.id); } });

  return svg.node();
}

// details on demand: net, and the drivers they passed / were passed by most often
function tipHtml(r, info, name) {
  const top3 = (list, field) => d3.sort(d3.rollups(list, (v) => v.length, (o) => o[field]), (d) => -d[1]).slice(0, 3)
    .map(([id, n]) => `${name(id)}${n > 1 ? ` ×${n}` : ""}`).join(", ") || "nobody";
  const net = r.net > 0 ? `+${r.net}` : `${r.net}`;
  return `<b>${info[r.id]?.FullName ?? r.id}</b> · ${info[r.id]?.TeamName ?? ""}<br>`
    + `made ${r.nDone} · got overtaken ${r.nLost} · net <b>${net}</b><br>`
    + `passed most: ${top3(r.done, "overtaken")}<br>`
    + `passed by most: ${top3(r.lost, "overtaking")}`;
}

// one line saying what is counted, so the numbers can't be read as "all position changes" by mistake
function caption(options, total) {
  const p = document.createElement("p");
  p.className = "ot-note";
  const counted = TYPES.filter(([t]) => options.types.has(t)).map(([, , what]) => what);
  p.textContent = counted.length === 0
    ? "Nothing selected: switch on at least one kind of position change."
    : `Counting ${counted.join("; ")} · ${total} in total`;
  return p;
}

// two rows of buttons: what counts, and the order of the rows
function controls(options, redraw) {
  const wrap = document.createElement("div");
  wrap.className = "ot-controls";
  const group = (label) => {
    const box = document.createElement("div");
    box.className = "gap-picker";
    box.append(Object.assign(document.createElement("span"), { className: "ot-group", textContent: label }));
    wrap.append(box);
    return box;
  };
  const button = (box, text, on, title, onClick) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: text, title });
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on);
    b.addEventListener("click", () => { onClick(); redraw(); });
    box.append(b);
  };

  const count = group("Count");
  for (const [type, label, title] of TYPES) {
    button(count, label, options.types.has(type), title, () => {
      if (options.types.has(type)) options.types.delete(type);
      else options.types.add(type);
    });
  }
  // All: every kind of position change at once; clicked again, back to track passes only
  const everything = options.types.size === TYPES.length;
  button(count, "All", everything, "every position change: track, pits, SC/VSC and DNF", () => {
    options.types = new Set(everything ? ["track"] : TYPES.map(([type]) => type));
  });

  const sort = group("Sort");
  for (const [key, label] of SORTS) button(sort, label, options.sort === key, `sort by ${label.toLowerCase()}`, () => { options.sort = key; });
  return wrap;
}

function legend() {
  const div = document.createElement("div");
  div.className = "pits-legend";
  div.innerHTML = [
    '<span><i class="ot-key done"></i>overtakes made</span>',
    '<span><i class="ot-key lost"></i>got overtaken</span>',
    '<span><i class="ot-key diff"></i>difference (on the side that wins)</span>',
  ].join("");
  return div;
}
