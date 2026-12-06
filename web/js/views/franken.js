import { d3, latestOnly, cssColor } from "../lib.js";
import { loadTrack, loadRace, loadFranken } from "../data.js";
import { setState, MAX_DRIVERS } from "../state.js";
import { preferB } from "./telemetryStrip.js";

const SURE = 0.5; 

export function createFranken(el) {
  let raf = null;

  const update = latestOnly(async (state, isCurrent) => {
    const [track, race, fr] = await Promise.all([loadTrack(), loadRace(state.year), loadFranken(state.year).catch(() => null)]);
    if (!isCurrent()) return;
    if (raf) cancelAnimationFrame(raf), (raf = null);
    if (!fr) return el.replaceChildren(note(`No Franken-lap for ${state.year}.`));

    const byId = Object.fromEntries(race.results.map((r) => [r.DriverId, r]));
    const bg = cssColor("--bg");
    const soft = (c, mix) => { const h = d3.hsl(c); h.s *= 0.65; return d3.interpolateRgb(h.formatHex(), bg)(mix); };
    const team = (id) => byId[id]?.TeamColor ?? cssColor("--muted");
    const color = (id) => soft(team(id), id === state.driver ? 0.05 : 0.35);
    const labelColor = (id) => { const h = d3.hsl(team(id)); h.s *= 0.7; h.l = Math.min(h.l, 0.42); return h.formatHex(); };
    const abbr = (id) => fr.drivers[id]?.abbr ?? byId[id]?.Abbreviation ?? id;
    const me = fr.drivers[state.driver] ? state.driver : null;
    const P = fr.pieces;
    const ownerTime = P.map((p) => fr.drivers[p.owner].piece[P.indexOf(p)]);
    const sure = (j) => fr.drivers[P[j].owner].wins[j];
    const own = Object.entries(fr.drivers).map(([id, d]) => ({ id, sum: d3.sum(d.piece) })).sort((a, b) => a.sum - b.sum);
    const bestDriver = own[0];

    // ---------- headline ----------
    const head = document.createElement("div");
    head.className = "fr-kpis";
    const kpi = (label, value, sub) => `<div class="fr-kpi"><div>${label}</div><b>${value}</b><span>${sub}</span></div>`;
    head.innerHTML =
      kpi("Franken-lap", fmt(fr.ideal), `90 % range ${fmt(fr.idealRange[0])} – ${fmt(fr.idealRange[1])}`) +
      kpi("Gain from mixing drivers", `${sgn(fr.ideal - bestDriver.sum)} s`,
        `against the best single driver (${abbr(bestDriver.id)}, mean of ${fr.top} fastest laps)`) +
      kpi("Fastest real lap", fmt(fr.bestLap.time), `${abbr(fr.bestLap.driver)}, lap ${fr.bestLap.lap} · a single lap, not a mean`) +
      (me ? kpi(`${abbr(me)}'s fastest lap`, fmt(fr.drivers[me].best.time),
        me === fr.bestLap.driver ? `lap ${fr.drivers[me].best.lap} · the fastest of the race`
          : `lap ${fr.drivers[me].best.lap} · ${sgn(fr.drivers[me].best.time - fr.bestLap.time)} s to the fastest`)
        : kpi("Selected driver", "–", `${abbr(state.driver)}: fewer than 10 green laps`));

    // ---------- controls ----------
    const ctl = document.createElement("div");
    ctl.className = "gap-picker fr-controls";
    const btn = (text, on, click) => {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: text });
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on);
      b.addEventListener("click", click);
      ctl.append(b);
      return b;
    };
    const play = me ? btn(`▶ Race ${abbr(me)}'s fastest lap`, false, () => race_()) : null;

    // ---------- map ----------
    const full = el.clientWidth || 900;
    const sideW = full >= 900 ? 320 : 0;
    const W = Math.min(760, full - sideW - (sideW ? 24 : 0)), H = Math.round(W * 0.6), pad = 26;
    const xs = track.outline.x, ys = track.outline.y;
    const [x0, x1] = d3.extent(xs), [y0, y1] = d3.extent(ys);
    const k = Math.min((W - 2 * pad) / (x1 - x0), (H - 2 * pad) / (y1 - y0));
    const ox = (W - k * (x1 - x0)) / 2, oy = (H - k * (y1 - y0)) / 2;
    const pts = xs.map((x, i) => [ox + k * (x - x0), H - oy - k * (ys[i] - y0)]);
    pts.push(pts[0]);
    const along = [0];
    for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const total = along[along.length - 1];
    const at = (d) => { // metres from the line -> point and unit normal on the outline
      const s = ((((d / fr.length) % 1) + 1) % 1) * total;
      const i = Math.min(pts.length - 2, Math.max(0, d3.bisectRight(along, s) - 1));
      const f = (s - along[i]) / (along[i + 1] - along[i] || 1);
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], n = Math.hypot(bx - ax, by - ay) || 1;
      return { x: ax + (bx - ax) * f, y: ay + (by - ay) * f, nx: -(by - ay) / n, ny: (bx - ax) / n };
    };
    const piecePath = (p) => d3.line()(d3.range(p.from, p.to, 6).concat([p.to]).map((d) => { const q = at(d); return [q.x, q.y]; }));

    const ink = cssColor("--text"), muted = cssColor("--muted"), card = cssColor("--card");

    const svg = d3.create("svg").attr("viewBox", [0, 0, W, H]).attr("width", W).attr("height", H);
    svg.append("path").attr("d", d3.line()(pts)).attr("fill", "none").attr("stroke", "#e4e4e1").attr("stroke-width", 20).attr("stroke-linejoin", "round");
    const hl = svg.append("path").attr("fill", "none").attr("stroke", ink).attr("stroke-opacity", 0.12).attr("stroke-width", 22).style("display", "none");
    const pieces = svg.append("g").selectAll("path").data(P).join("path")
      .attr("d", piecePath).attr("fill", "none").attr("stroke-width", 11)
      .attr("stroke", (p) => color(p.owner))
      .attr("stroke-opacity", (p, j) => (sure(j) < SURE ? 0.35 : 1))
      .style("cursor", "pointer");
    svg.append("g").selectAll("line").data(P).join("line").each(function (p) {
      const q = at(p.from);
      d3.select(this).attr("x1", q.x - q.nx * 8).attr("y1", q.y - q.ny * 8).attr("x2", q.x + q.nx * 8).attr("y2", q.y + q.ny * 8);
    }).attr("stroke", card).attr("stroke-width", 2);
    // corner numbers; corners whose labels would touch are merged into one ("14–15")
    const marks = [];
    for (const c of track.corners) {
      const q = at(c.Distance * fr.length / track.lapLengthMeasured);
      const x = q.x - q.nx * 21, y = q.y - q.ny * 21, last = marks[marks.length - 1];
      if (last && Math.hypot(x - last.x, y - last.y) < 16) Object.assign(last, { to: c.Number + c.Letter, x: (last.x0 + x) / 2, y: (last.y0 + y) / 2 });
      else marks.push({ from: c.Number + c.Letter, to: null, x, y, x0: x, y0: y });
    }
    for (const m of marks)
      svg.append("text").attr("x", m.x).attr("y", m.y).attr("dy", "0.35em").attr("text-anchor", "middle")
        .attr("font-size", 10).attr("fill", muted).text(m.to ? `${m.from}–${m.to}` : m.from);
    const sf = at(0);
    svg.append("line").attr("x1", sf.x - sf.nx * 12).attr("y1", sf.y - sf.ny * 12).attr("x2", sf.x + sf.nx * 12).attr("y2", sf.y + sf.ny * 12)
      .attr("stroke", ink).attr("stroke-width", 3);
    svg.append("g").attr("font-size", 12).attr("font-weight", 700).selectAll("text").data(P).join("text").each(function (p, j) {
      const q = at((p.from + p.to) / 2);
      d3.select(this).attr("x", q.x + q.nx * 22).attr("y", q.y + q.ny * 22).attr("dy", "0.35em").attr("text-anchor", "middle")
        .attr("font-weight", p.owner === me ? 700 : 500)
        .attr("fill", labelColor(p.owner))
        .text(abbr(p.owner));
    });
    const ghosts = svg.append("g");

    // ---------- side panel ----------
    const side = document.createElement("div");
    side.className = "fr-side";
    const owned = d3.rollups(P, (v) => v.length, (p) => p.owner).sort((a, b) => b[1] - a[1]);
    const overview = () => {
      hl.style("display", "none");
      const rows = owned.map(([id, n]) => `<tr${id === me ? ' class="me"' : ""}><td><i style="background:${color(id)}"></i>${abbr(id)}</td><td>${n}</td>` +
        `<td class="bar"><span style="width:${(n / owned[0][1]) * 100}%;background:${color(id)}"></span></td></tr>`).join("");
      side.innerHTML = `<div class="fr-side-title">Pieces owned</div><table>${rows}</table>`;
    };
    const focus = (p, j) => {
      hl.attr("d", piecePath(p)).style("display", null);
      const ranked = Object.entries(fr.drivers).map(([id, d]) => ({ id, t: d.piece[j], se: d.se[j], w: d.wins[j] })).sort((a, b) => a.t - b.t);
      const shown = ranked.slice(0, 6);
      if (me && !shown.some((r) => r.id === me)) shown.push(ranked.find((r) => r.id === me));
      const t0 = ranked[0].t;
      side.innerHTML = `<div class="fr-side-title">${p.name} <span class="fr-muted">${Math.round(p.from)}–${Math.round(p.to)} m</span></div>` +
        `<table>${shown.map((r) => `<tr${r.id === me ? ' class="me"' : ""}><td><i style="background:${color(r.id)}"></i>${abbr(r.id)}</td>` +
          `<td>${r.t.toFixed(3)}</td><td>${r.t === t0 ? "" : "+" + (r.t - t0).toFixed(3)}</td></tr>`).join("")}</table>`;
    };
    pieces.on("pointerenter", (_, p) => focus(p, P.indexOf(p))).on("pointerleave", overview)
      .on("click", (_, p) => {
        const j = P.indexOf(p);
        const rival = p.owner !== state.driver ? p.owner
          : Object.entries(fr.drivers).filter(([id]) => id !== state.driver).sort((a, b) => a[1].piece[j] - b[1].piece[j])[0]?.[0];
        if (!rival) return;
        preferB(rival);
        const rest = state.drivers.filter((id) => id !== state.driver && id !== rival).slice(0, MAX_DRIVERS - 2);
        setState({ page: "compare", drivers: [state.driver, ...rest, rival] });
      });
    overview();

    // ---------- ghost race: Franken car against the selected driver's fastest lap ----------
    function race_() {
      if (raf) { cancelAnimationFrame(raf); raf = null; play.textContent = `▶ Race ${abbr(me)}'s fastest lap`; return; }
      const c = fr.drivers[me].curve, dist = c.map((_, i) => Math.min(i * fr.curveStep, fr.length));
      dist[dist.length - 1] = fr.length;
      const tOf = d3.scaleLinear(dist, c), dOf = d3.scaleLinear(c, dist);
      const start = [0];
      ownerTime.forEach((t) => start.push(start[start.length - 1] + t));
      const fPos = (t) => { // inside a piece the Franken car follows the shape of this lap, scaled to the piece time
        const j = Math.max(0, Math.min(P.length - 1, d3.bisectRight(start, t) - 1));
        const f = Math.min(1, (t - start[j]) / ownerTime[j]), ta = tOf(P[j].from), tb = tOf(P[j].to);
        return dOf(ta + f * (tb - ta));
      };
      const end = Math.max(c[c.length - 1], start[start.length - 1]);
      ghosts.selectAll("*").remove();
      const dMe = ghosts.append("circle").attr("r", 8).attr("fill", color(me)).attr("stroke", card).attr("stroke-width", 2);
      const dF = ghosts.append("circle").attr("r", 8).attr("fill", card).attr("stroke", ink).attr("stroke-width", 3);
      play.textContent = "■ Stop";
      const SPEED = 4, t0 = performance.now();
      const step = (now) => {
        const t = Math.min(end, ((now - t0) / 1000) * SPEED);
        const a = at(dOf(Math.min(t, c[c.length - 1]))), b = at(fPos(Math.min(t, start[start.length - 1])));
        dMe.attr("cx", a.x).attr("cy", a.y);
        dF.attr("cx", b.x).attr("cy", b.y);
        status.textContent = `${t.toFixed(1)} s · white = Franken car, coloured = ${abbr(me)} · ×${SPEED}`;
        if (t < end) raf = requestAnimationFrame(step);
        else {
          raf = null;
          play.textContent = `▶ Race ${abbr(me)}'s fastest lap`;
          status.textContent = `Finish: Franken car ${fmt(fr.ideal)} · ${abbr(me)} ${fmt(c[c.length - 1])} (lap ${fr.drivers[me].best.lap})`;
        }
      };
      raf = requestAnimationFrame(step);
    }
    const status = Object.assign(document.createElement("div"), { className: "fr-muted fr-status" });

    const body = document.createElement("div");
    body.className = sideW ? "fr-body side" : "fr-body";
    const mapBox = document.createElement("div");
    mapBox.append(svg.node(), status);
    body.append(mapBox, side);
    el.replaceChildren(head, ctl, body);
  });
  return update;
}

function note(text) {
  return Object.assign(document.createElement("p"), { className: "tele-note", textContent: text });
}

const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, "0")}`;
const sgn = (v) => (v > 0 ? "+" : v < 0 ? "−" : "±") + Math.abs(v).toFixed(3);
