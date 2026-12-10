// Entry point: page menu, selectors, lap control, redraw of the views of the open page.

import { state, setState, onChange, readUrl, MAX_DRIVERS, withRef } from "./state.js";
import { loadRaces, loadRace, loadDrivers, fastestLapOf, validLap  } from "./data.js";
import { createTrack } from "./views/track.js";
import { createResults } from "./views/results.js";
import { createPositionsByLap } from "./views/positionsByLap.js";
import { createWeather } from "./views/weather.js";
import { createGapsTyres } from "./views/gapsTyres.js";
import { createWeatherTyres } from "./views/weatherTyres.js";
import { createTelemetryStrip } from "./views/telemetryStrip.js";
import { createUnrolledLap } from "./views/unrolledLap.js";
import { createPitTimes } from "./views/pitTimes.js";
import { createCombinedBestLap } from "./views/combinedBestLap.js";
import { createFactorCorrelation } from "./views/factorCorrelation.js";
import { createCarProximity } from "./views/carProximity.js";
import { createStintTrends } from "./views/stintTrends.js";
import { createOvertakes } from "./views/overtakes.js";

const $ = (id) => document.getElementById(id);
const yearSelect = $("year-select");
const driverSelect = $("driver-select");
const status = $("status");

// Each view belongs to one page; only the open page is drawn (hidden elements have no width).
let races = [];

const views = [
  { page: "overview", update: createTrack($("track"), $("track-note")) },
  { page: "overview", update: createResults($("results"), $("results-order")) },
  { page: "overview", update: createPositionsByLap($("positions-by-lap")) },
  { page: "overview", update: createWeather($("weather")) },
  { page: "overview", update: createWeatherTyres($("weather-tyres")) },
  { page: "overview", update: createPitTimes($("pit-times")) },
  { page: "overview", update: createFactorCorrelation($("factor-correlation")) },
  { page: "overview", update: createCombinedBestLap($("combined-best-lap")) },
  { page: "overview", update: createCarProximity($("car-proximity")) },
  { page: "compare", update: createGapsTyres($("gaps-tyres"), $("compare-drivers")) },
  { page: "overview", update: createOvertakes($("overtakes")) },
  { page: "compare", update: createUnrolledLap($("unrolled-lap")) },
  { page: "compare", update: createStintTrends($("stint-trends")) },
  { page: "compare", update: createTelemetryStrip($("telemetry-strip")) },
];

// Side menu: the button at the top left opens a full-height panel with the cards of the open page and pushes
// the page to the right; a click scrolls the card under the header. Charts are redrawn at the new width.
const menuToggle = $("menu-toggle"), chartMenu = $("chart-menu");
const setMenu = (open) => {
  document.body.classList.toggle("menu-open", open);
  chartMenu.inert = !open;
  menuToggle.setAttribute("aria-expanded", open);
  setTimeout(redraw, 220); // after the slide
};
let menuItems = [];
const cardTitle = (card) => {
  const h2 = card.querySelector("h2").cloneNode(true);
  h2.querySelectorAll("small, span, button").forEach((n) => n.remove());
  return h2.textContent.trim();
};
// one line per row of the page: cards side by side share it, titles joined by a dash
function buildMenu() {
  const list = chartMenu.querySelector(`ul[data-page="${state.page}"]`);
  const cards = [...document.querySelectorAll(`main section[data-page="${state.page}"]`)];
  const rows = [];
  for (const card of cards) {
    const top = card.getBoundingClientRect().top, last = rows.at(-1);
    if (last && Math.abs(last.top - top) < 2) last.cards.push(card);
    else rows.push({ top, cards: [card] });
  }
  menuItems = rows.map(({ cards: row }) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: row.map(cardTitle).join(" – ") });
    b.addEventListener("click", () => {
      const top = row[0].getBoundingClientRect().top + window.scrollY - document.querySelector("header").offsetHeight - 12;
      window.scrollTo({ top, behavior: "smooth" });
    });
    const li = document.createElement("li");
    li.append(b);
    return { card: row[0], b, li };
  });
  list.replaceChildren(...menuItems.map((m) => m.li));
}
menuToggle.addEventListener("click", () => setMenu(!document.body.classList.contains("menu-open")));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.body.classList.contains("menu-open")) { setMenu(false); menuToggle.focus(); }
});
// the card being read is marked in the menu
const markCurrent = () => {
  const line = document.querySelector("header").offsetHeight + 40;
  const shown = menuItems.filter(({ card }) => card.offsetParent);
  // the lowest card that has reached the header; of cards side by side, the first
  let current = shown[0], best = -Infinity;
  for (const m of shown) {
    const top = m.card.getBoundingClientRect().top;
    if (top <= line && top > best + 1) { current = m; best = top; }
  }
  for (const m of menuItems) m.b.classList.toggle("current", m === current);
};
window.addEventListener("scroll", markCurrent, { passive: true });

const navButtons = [...document.querySelectorAll("#page-nav [data-goto]")];
navButtons.forEach((b) => b.addEventListener("click", () => setState({ page: b.dataset.goto })));

function showPage() {
  document.body.dataset.page = state.page;
  requestAnimationFrame(() => { buildMenu(); markCurrent(); });
  // Comparison shows the year only, Overview the winner too
  for (const o of yearSelect.options) {
    const r = races.find((x) => x.year === Number(o.value));
    o.textContent = state.page === "compare" ? `${r.year}` : `${r.year} · winner: ${r.winner}`;
  }
  for (const b of navButtons) {
    if (b.dataset.goto === state.page) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
}

// Closest selection that exists in the data (defaults: latest year, winner, fastest lap).
async function validSelection(wanted, races) {
  const years = races.map((r) => r.year);
  const year = years.includes(wanted.year) ? wanted.year : years[years.length - 1];
  const [race, drivers] = await Promise.all([loadRace(year), loadDrivers(year)]);
  const driver = drivers[wanted.driver] ? wanted.driver : race.results[0].DriverId;
  const lap = validLap(drivers[driver], wanted.lap);
  const ids = race.results.map((r) => r.DriverId);
  const kept = (wanted.drivers ?? []).filter((id) => ids.includes(id));
  const compare = kept.length >= 2 ? kept.slice(0, MAX_DRIVERS) : ids.slice(0, 4);
  const n = race.totalLaps;
  const r = wanted.range;
  const range = r?.length === 2 && r[0] >= 1 && r[1] <= n && r[0] < r[1] ? r : null;
  const pick = wanted.pick >= 1 && wanted.pick <= n ? wanted.pick : null;
  return { year, driver, lap, race, drivers: withRef(compare, null, driver), range, pick };
}

function fillDriverSelect(race, driver) {
  driverSelect.replaceChildren(...race.results.map((r) =>
    new Option(`${r.Abbreviation} · ${r.FullName}`, r.DriverId, false, r.DriverId === driver)));
}

const lapSlider = $("lap-slider");
const lapPrev = $("lap-prev");
const lapNext = $("lap-next");
const lapValue = $("lap-value");
const lapFastest = $("lap-fastest");
let driverLaps = [];
let fastestLap = null;

async function updateLapControl() {
  const drivers = await loadDrivers(state.year);
  const d = drivers[state.driver];
  driverLaps = d ? d.laps.map((l) => l.lapNumber) : [];
  fastestLap = fastestLapOf(d);
  lapSlider.min = driverLaps[0] ?? 1;
  lapSlider.max = driverLaps[driverLaps.length - 1] ?? 1;
  lapSlider.value = state.lap ?? lapSlider.min;
  showLap(state.lap);
}

function showLap(lap) {
  const last = driverLaps[driverLaps.length - 1] ?? "–";
  lapValue.innerHTML = lap == null ? "" :
    `${lap} / ${last}${lap === fastestLap ? '<span class="tag">fastest</span>' : ""}`;
  lapPrev.disabled = lap == null || lap <= driverLaps[0];
  lapNext.disabled = lap == null || lap >= driverLaps[driverLaps.length - 1];
  lapFastest.disabled = fastestLap == null || lap === fastestLap;
}

function goToLap(lap) {
  if (driverLaps.includes(lap)) setState({ lap });
}

let sliderTimer;
lapSlider.addEventListener("input", () => {
  const lap = Number(lapSlider.value);
  showLap(lap);
  clearTimeout(sliderTimer);
  sliderTimer = setTimeout(() => goToLap(lap), 80); // redraw once the thumb pauses
});
lapPrev.addEventListener("click", () => goToLap(state.lap - 1));
lapNext.addEventListener("click", () => goToLap(state.lap + 1));
lapFastest.addEventListener("click", () => goToLap(fastestLap));

async function redraw() {
  showPage();
  if (state.year == null) return; // menu used before the data has loaded
  await updateLapControl();
  status.textContent = "loading…";
  try {
    await Promise.all(views.filter((v) => v.page === state.page).map((v) => v.update(state)));
    status.textContent = "";
  } catch (e) {
    console.error(e);
    status.textContent = `error: ${e.message}`;
  }
}

async function start() {
  races = await loadRaces();
  yearSelect.replaceChildren(...races.map((r) => new Option(`${r.year} · winner: ${r.winner}`, r.year)));

  const wanted = readUrl();
  const first = await validSelection(wanted, races);
  fillDriverSelect(first.race, first.driver);
  yearSelect.value = first.year;

  yearSelect.addEventListener("change", async () => {
    const next = await validSelection({ year: Number(yearSelect.value), driver: state.driver }, races);
    fillDriverSelect(next.race, next.driver);
    setState({ year: next.year, driver: next.driver, lap: next.lap, drivers: next.drivers, range: next.range, pick: next.pick });
  });
  driverSelect.addEventListener("change", async () => {
    const next = await validSelection({ year: state.year, driver: driverSelect.value }, races);
    setState({ driver: next.driver, lap: next.lap, drivers: withRef(state.drivers, state.driver, next.driver) });
  });

  onChange(() => {
    driverSelect.value = state.driver;
    redraw();
  });
  setState({ page: wanted.page, year: first.year, driver: first.driver, lap: first.lap, drivers: first.drivers, range: first.range, pick: first.pick });
}

// "i" next to a card title: open its explanation right under the button, close it on scroll
document.querySelectorAll(".help-pop").forEach((pop) => {
  pop.addEventListener("beforetoggle", (e) => {
    if (e.newState !== "open") return;
    const b = document.querySelector(`[popovertarget="${pop.id}"]`).getBoundingClientRect();
    pop.style.top = `${b.bottom + 6}px`;
    pop.style.left = `${Math.max(8, Math.min(b.left, innerWidth - Math.min(420, innerWidth - 16) - 8))}px`;
  });
});
window.addEventListener("scroll", () => document.querySelector(".help-pop:popover-open")?.hidePopover(), { passive: true });

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(redraw, 200);
});

start().catch((e) => {
  console.error(e);
  status.textContent = `error: ${e.message}`;
});
