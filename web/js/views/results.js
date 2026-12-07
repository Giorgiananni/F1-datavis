// Results table with team colours: click a row to select that driver.

import { latestOnly } from "../lib.js";
import { loadRace, loadDrivers, fastestLapOf, isRetired } from "../data.js";
import { setState, withRef } from "../state.js";

export function createResults(el, orderEl) {
  let order = "pos"; // "pos" | "team"
  const update = latestOnly(async (state, isCurrent) => {
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    const table = document.createElement("table");
    table.innerHTML = `<thead><tr>
      <th class="num">Pos</th><th>Driver</th><th>Team</th><th class="num">Grid</th><th>Status</th><th class="num">Pts</th>
    </tr></thead>`;
    const body = table.createTBody();
    const rows = order === "team"
      ? [...Map.groupBy(race.results, (r) => r.TeamName).values()].flat()
      : race.results;
    for (const r of rows) {
      const tr = body.insertRow();
      const dnf = isRetired(r);
      tr.classList.toggle("selected", r.DriverId === state.driver);
      tr.classList.toggle("retired", dnf);
      const pos = r.ClassifiedPosition === "R" ? "DNF" : r.ClassifiedPosition;
      const status = dnf ? `<span class="dnf">DNF</span> ${r.Status}` : r.Status;
      tr.innerHTML = `<td class="num">${pos}</td><td>${r.FullName}</td><td><span class="team"></span></td>
        <td class="num">${r.GridPosition ?? ""}</td><td>${status}</td><td class="num">${r.Points ?? 0}</td>`;
      const swatch = Object.assign(document.createElement("span"), { className: "team-color" });
      swatch.style.background = r.TeamColor ?? "transparent";
      tr.querySelector(".team").append(swatch, r.TeamName);
      tr.addEventListener("click", () => {
        setState({ driver: r.DriverId, lap: fastestLapOf(drivers[r.DriverId]) ?? state.lap, drivers: withRef(state.drivers, state.driver, r.DriverId) });
      });
    }
    el.replaceChildren(table);
    orderEl.replaceChildren(...[["pos", "Position"], ["team", "Team"]].map(([value, label]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.classList.toggle("on", value === order);
      b.setAttribute("aria-pressed", value === order);
      b.addEventListener("click", () => { order = value; update(state); });
      return b;
    }));
  });
  return update;
}
