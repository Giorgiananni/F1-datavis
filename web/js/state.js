// Shared selection {year, driver, lap, drivers} plus the open page,
// mirrored in the URL (?page=compare&year=2024&driver=hamilton&lap=12&drivers=hamilton,norris).

const listeners = [];
export const MAX_DRIVERS = 6;
export const PAGES = ["overview", "compare"];
export const state = { page: "overview", year: null, driver: null, lap: null, drivers: [] };

export function onChange(fn) {
  listeners.push(fn);
}

export function setState(patch) {
  if (Object.keys(patch).every((k) => state[k] === patch[k])) return;
  Object.assign(state, patch);
  writeUrl();
  for (const fn of listeners) fn(state);
}

export function readUrl() {
  const p = new URLSearchParams(location.search);
  return {
    page: PAGES.includes(p.get("page")) ? p.get("page") : PAGES[0],
    year: p.has("year") ? Number(p.get("year")) : null,
    driver: p.get("driver"),
    lap: p.has("lap") ? Number(p.get("lap")) : null,
    drivers: p.has("drivers") ? p.get("drivers").split(",") : [],
  };
}

function writeUrl() {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(state)) {
    if (v == null || (Array.isArray(v) && v.length === 0)) continue;
    p.set(k, v);
  }
  history.replaceState(null, "", `${location.pathname}?${p}`);
}
