// Results table: click a row to select that driver.

import { latestOnly } from "../lib.js";
import { loadRace, loadDrivers, fastestLapOf } from "../data.js";
import { setState } from "../state.js";

export function createResults(el) {
  return latestOnly(async (state, isCurrent) => {
    const [race, drivers] = await Promise.all([loadRace(state.year), loadDrivers(state.year)]);
    if (!isCurrent()) return;

    const table = document.createElement("table");
    table.innerHTML = `<thead><tr>
      <th class="num">Pos</th><th>Driver</th><th>Team</th><th class="num">Grid</th><th>Status</th><th class="num">Pts</th>
    </tr></thead>`;
    const body = table.createTBody();
    for (const r of race.results) {
      const tr = body.insertRow();
      if (r.DriverId === state.driver) tr.className = "selected";
      tr.innerHTML = `<td class="num">${r.ClassifiedPosition}</td><td>${r.FullName}</td><td>${r.TeamName}</td>
        <td class="num">${r.GridPosition ?? ""}</td><td>${r.Status}</td><td class="num">${r.Points ?? 0}</td>`;
      tr.addEventListener("click", () =>
        setState({ driver: r.DriverId, lap: fastestLapOf(drivers[r.DriverId]) ?? state.lap }));
    }
    el.replaceChildren(table);
  });
}
