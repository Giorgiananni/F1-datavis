export * as d3 from "https://cdn.jsdelivr.net/npm/d3@7.9.0/+esm";
export * as Plot from "https://cdn.jsdelivr.net/npm/@observablehq/plot@0.6.16/+esm";

// FastF1 track status codes shown as shaded bands ("VSC ending" counts as VSC)
export const NEUTRALISATION = {
  "4": { name: "Safety car" },
  "6": { name: "VSC" },
  "7": { name: "VSC" },
  "5": { name: "Red flag" },
};

// ---------- colours: defined once in css/style.css ----------
// SVG attributes can't use var(--...), so charts read the actual values with these helpers when they draw.
export function cssColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// Tyre compounds in display order -> --tyre-soft, --tyre-medium, ...
export const COMPOUNDS = ["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"];

export function tyreColors() {
  return Object.fromEntries(COMPOUNDS.map((c) => [c, cssColor(`--tyre-${c.toLowerCase()}`)]));
}

// Race status names in display order -> their --status-* variable.
const STATUS_VARS = {
  Start: "--status-start",
  Restart: "--status-restart",
  "Safety car": "--status-sc",
  VSC: "--status-vsc",
  "Red flag": "--status-red",
};
export const STATUS_ORDER = Object.keys(STATUS_VARS);

export function statusColors() {
  return Object.fromEntries(STATUS_ORDER.map((n) => [n, cssColor(STATUS_VARS[n])]));
}

// Fill of a race status: every status uses a pattern defined in index.html.
const STATUS_PATTERN = {
  Start: "url(#status-start)", Restart: "url(#status-restart)",
  VSC: "url(#status-vsc)", "Safety car": "url(#status-sc)", "Red flag": "url(#status-red)",
};
export function statusFill(name) {
  return STATUS_PATTERN[name] ?? cssColor(STATUS_VARS[name]);
}

// Legend of race statuses with the same fills as the charts.
export function statusLegend(names) {
  const div = document.createElement("div");
  div.className = "status-legend";
  div.innerHTML = names.map((n) =>
    `<span><svg width="15" height="15"><rect x="0.5" y="0.5" width="14" height="14" fill="${statusFill(n)}" stroke="#999" stroke-width="0.5"/></svg>${n}</span>`).join("");
  return div;
}

// Only the latest call draws: results that arrive after a newer selection are dropped.
export function latestOnly(update) {
  let token = 0;
  return async (state) => {
    const mine = ++token;
    await update(state, () => mine === token);
  };
}
