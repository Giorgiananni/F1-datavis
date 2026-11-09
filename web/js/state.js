// Shared selection {year, driver, lap}, mirrored in the URL (?year=2024&driver=hamilton&lap=12).

const listeners = [];

export const state = { year: null, driver: null, lap: null };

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
    year: p.has("year") ? Number(p.get("year")) : null,
    driver: p.get("driver"),
    lap: p.has("lap") ? Number(p.get("lap")) : null,
  };
}

function writeUrl() {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(state)) if (v != null) p.set(k, v);
  history.replaceState(null, "", `${location.pathname}?${p}`);
}
