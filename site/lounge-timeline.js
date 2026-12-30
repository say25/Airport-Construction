/* global d3 */
// Lounge timeline: one dot per lounge in the year it opened or is due to open.
import * as Filters from "./filters.js";
import { escapeHtml, renderChip, renderClearChip } from "./shared.js";
import { TODAY_YEAR, airports, providers, shown, getYear, renderProviderChips, toggleProviders, renderCell, wireDots, load as loadLounges } from "./lounge-shared.js";

const TIMELINE_FIRST = 2013;
const state = { group: Filters.pick(Filters.saved("lounge-timeline").group, ["provider", "airport"], "provider"), focus: null };
Filters.register("lounge-timeline", () => ({ group: state.group }));
const timelineRows = document.getElementById("ltl-rows");
const timelineTooltip = document.getElementById("ltl-tip");
let timelineItems = [];

function renderControls() {
  const groupChips = [["provider", "By provider"], ["airport", "By airport"]]
    .map(([group, label]) => renderChip("group", group, label, state.group === group)).join("");
  const clearChip = state.focus ? renderClearChip(`Only ${escapeHtml(state.focus)}`, "Show all airports again") : "";
  return groupChips + clearChip + renderProviderChips();
}

/** The column a lounge sits in: its year, "early" for open with no year or before the first column, "tbd" for announced with no date. */
function getColumn(lounge) {
  const year = getYear(lounge);
  if (year == null) {
    return lounge.status === "open" ? "early" : "tbd";
  }
  return year < TIMELINE_FIRST ? "early" : year;
}

const getColumnClass = (column) => (column === TODAY_YEAR ? " now" : "");

function renderColumnHead(column) {
  const label = column === "early" ? `Before ${TIMELINE_FIRST} or year not known`
    : column === "tbd" ? "No date yet"
    : `<i>${String(column).slice(0, 2)}</i>${String(column).slice(2)}`;
  return `<span class="${getColumnClass(column)}">${label}</span>`;
}

function renderRow([key, items], columns, byAirport) {
  const cells = d3.group(items, (item) => getColumn(item.lounge));
  const airport = items[0].airport;
  const label = byAirport
    ? `<span class="code">${escapeHtml(key)}</span>
        <span class="name">${escapeHtml(airport.city || airport.name)}</span>`
    : `<span class="name">${escapeHtml(key)}</span>`;
  return `
    <div class="ltl-row">
      <span class="ltl-label">
        ${label}
        <b>${items.length}</b>
      </span>
      ${columns.map((column) => renderCell(cells.get(column), getColumnClass(column))).join("")}
    </div>`;
}

function renderTimeline() {
  document.getElementById("ltl-controls").innerHTML = renderControls();

  const all = airports.flatMap((airport) => airport.lounges.map((lounge) => ({ airport, lounge })));
  const last = Math.max(TODAY_YEAR + 4, d3.max(all, ({ lounge }) => getYear(lounge) ?? 0));
  const years = d3.range(TIMELINE_FIRST, last + 1);
  const columns = ["early", ...years, "tbd"];
  timelineItems = all.filter(({ airport, lounge }) => shown.has(lounge.provider) && (!state.focus || airport.iata === state.focus));
  const byAirport = state.group === "airport";
  const groups = d3.groups(timelineItems.map((item, index) => ({ ...item, index })), (item) => (byAirport ? item.airport.iata : item.lounge.provider));
  if (byAirport) {
    groups.sort(([leftKey, leftItems], [rightKey, rightItems]) => rightItems.length - leftItems.length || d3.ascending(leftKey, rightKey));
  } else {
    const order = providers.map((provider) => provider.name);
    groups.sort(([leftKey], [rightKey]) => order.indexOf(leftKey) - order.indexOf(rightKey));
  }

  const undated = timelineItems.filter(({ lounge }) => getYear(lounge) == null).length;
  document.getElementById("ltl-count").textContent =
    `${timelineItems.length} lounges at ${new Set(timelineItems.map((item) => item.airport.iata)).size} airports. ${undated} have no year on record: open ones sit in the first column, announced ones in the last.`;

  timelineRows.style.setProperty("--ltl-cols", `minmax(96px, 150px) 3fr repeat(${years.length}, minmax(0, 1fr)) 2fr`);
  const head = `
    <div class="ltl-row ltl-head" aria-hidden="true">
      <span></span>
      ${columns.map(renderColumnHead).join("")}
    </div>`;
  timelineRows.innerHTML = head + groups.map((group) => renderRow(group, columns, byAirport)).join("");
}

document.getElementById("ltl-controls").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) {
    return;
  }
  if (button.dataset.group) {
    state.group = button.dataset.group;
  } else if ("clear" in button.dataset) {
    state.focus = null;
  } else if (!toggleProviders(button)) {
    return;
  }
  renderTimeline();
});
wireDots(timelineRows, timelineTooltip, () => timelineItems);

async function show() {
  if (await loadLounges()) {
    renderTimeline();
  } else {
    timelineRows.textContent = "The lounge data could not be loaded.";
  }
}

function focus(code) {
  state.focus = code;
  renderTimeline();
}

export { show, focus };
