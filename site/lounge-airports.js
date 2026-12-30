/* global d3 */
// Lounges by airport: one row per airport and one column per provider.
import * as Filters from "./filters.js";
import { escapeHtml, renderChip, renderClearChip } from "./shared.js";
import { airports, providers, shown, getShortName, renderProviderChips, toggleProviders, renderCell, wireDots, load as loadLounges } from "./lounge-shared.js";

const saved = Filters.saved("lounge-airports");
// The airport header steps through these in order; "none" keeps the data order, busiest airport first.
const AIRPORT_SORTS = ["none", "code", "code-desc", "count"];
const SORT_TITLES = { code: "Sort by airport code, A to Z", "code-desc": "Sort by airport code, Z to A", count: "Sort by number of lounges", none: "Clear the sort" };
const SORT_MARKS = { code: "Airport ▲", "code-desc": "Airport ▼", count: "Lounges ▼" };
const state = {
  sort: typeof saved.sort === "string" ? saved.sort : "none",
  status: Filters.set(saved.status, ["open", "planned"], ["open", "planned"]),
  focus: null,
};
Filters.register("lounge-airports", () => ({ sort: state.sort, status: [...state.status] }));
const gridRows = document.getElementById("lgr-rows");
let gridItems = [];

function renderControls() {
  const statusChips = [["open", "Open"], ["planned", "Announced"]]
    .map(([status, label]) => renderChip("status", status, label, state.status.has(status))).join("");
  const clearChip = state.focus ? renderClearChip(`Only ${escapeHtml(state.focus)}`, "Show all airports again") : "";
  return statusChips + clearChip + renderProviderChips();
}

/** Sorts the airport rows in place by the chosen column, or leaves them busiest first. */
function sortRows(rows, columns) {
  // A provider column sorts by that provider's space; lounges with no published size still rank above none.
  const inColumn = ([, items]) => items.filter((item) => item.lounge.provider === state.sort);
  const space = (row) => d3.sum(inColumn(row), (item) => item.lounge.sqft || 0);
  if (state.sort === "code") {
    rows.sort((left, right) => d3.ascending(left[0], right[0]));
  } else if (state.sort === "code-desc") {
    rows.sort((left, right) => d3.descending(left[0], right[0]));
  } else if (columns.some((provider) => provider.name === state.sort)) {
    rows.sort((left, right) => space(right) - space(left) || inColumn(right).length - inColumn(left).length || right[1].length - left[1].length || d3.ascending(left[0], right[0]));
  } else if (state.sort === "count") {
    rows.sort((left, right) => right[1].length - left[1].length || d3.ascending(left[0], right[0]));
  }
}

/** The airport column header, whose button steps through the airport sorts. */
function renderAirportHeader() {
  const next = AIRPORT_SORTS[(Math.max(0, AIRPORT_SORTS.indexOf(state.sort)) + 1) % AIRPORT_SORTS.length];
  const direction = { code: "ascending", "code-desc": "descending", count: "descending" }[state.sort];
  return `
    <span role="columnheader"${direction ? ` aria-sort="${direction}"` : ""}>
      <button type="button" data-sort="${next}" title="${SORT_TITLES[next]}">${SORT_MARKS[state.sort] || "Airport"}</button>
    </span>`;
}

function renderProviderHeader(provider, count) {
  const name = escapeHtml(provider.name);
  const sorted = state.sort === provider.name;
  return `
    <span role="columnheader"${sorted ? ` aria-sort="descending"` : ""}>
      <button type="button" data-sort="${name}" title="Sort by ${name} lounge space">
        <span class="lgr-full">${name}</span>
        <abbr class="lgr-short" title="${name}">${escapeHtml(getShortName(provider.name))}</abbr>
        <b>${count}${sorted ? " ▼" : ""}</b>
      </button>
    </span>`;
}

function renderRow([code, items], columns) {
  const cells = d3.group(items, (item) => item.lounge.provider);
  const airport = items[0].airport;
  return `
    <div class="ltl-row">
      <span class="ltl-label">
        <span class="code">${escapeHtml(code)}</span>
        <span class="name">${escapeHtml(airport.city || airport.name)}</span>
        <b>${items.length}</b>
      </span>
      ${columns.map((provider) => renderCell(cells.get(provider.name))).join("")}
    </div>`;
}

function renderGrid() {
  document.getElementById("lgr-controls").innerHTML = renderControls();

  const getStatus = (lounge) => (lounge.status === "open" ? "open" : "planned");
  gridItems = airports.flatMap((airport) => airport.lounges.map((lounge) => ({ airport, lounge })))
    .filter(({ airport, lounge }) => shown.has(lounge.provider) && state.status.has(getStatus(lounge)) && (!state.focus || airport.iata === state.focus))
    .map((item, index) => ({ ...item, index }));
  const columns = providers.filter((provider) => shown.has(provider.name));
  const countByProvider = d3.rollup(gridItems, (items) => items.length, (item) => item.lounge.provider);
  const rows = d3.groups(gridItems, (item) => item.airport.iata);
  if (!AIRPORT_SORTS.includes(state.sort) && !columns.some((provider) => provider.name === state.sort)) {
    state.sort = "none";
  }
  sortRows(rows, columns);

  const open = gridItems.filter(({ lounge }) => lounge.status === "open").length;
  document.getElementById("lgr-count").textContent =
    `${gridItems.length} lounges at ${rows.length} airports: ${open} open, ${gridItems.length - open} announced.`;

  gridRows.style.setProperty("--ltl-cols", `minmax(96px, 150px) repeat(${columns.length}, minmax(0, 1fr))`);
  const head = `
    <div class="ltl-row ltl-head lgr-head" role="row">
      ${renderAirportHeader()}
      ${columns.map((provider) => renderProviderHeader(provider, countByProvider.get(provider.name) || 0)).join("")}
    </div>`;
  gridRows.innerHTML = head + rows.map((row) => renderRow(row, columns)).join("") +
    (rows.length ? "" : `<p class="muted">No lounges match these filters.</p>`);
}

document.getElementById("lgr-controls").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) {
    return;
  }
  const flip = (set, key) => (set.has(key) ? set.delete(key) : set.add(key));
  if (button.dataset.status) {
    flip(state.status, button.dataset.status);
  } else if ("clear" in button.dataset) {
    state.focus = null;
  } else if (!toggleProviders(button)) {
    return;
  }
  renderGrid();
});
gridRows.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-sort]");
  if (!button) {
    return;
  }
  state.sort = state.sort === button.dataset.sort ? "none" : button.dataset.sort;
  renderGrid();
});
wireDots(gridRows, document.getElementById("lgr-tip"), () => gridItems);

async function show() {
  if (await loadLounges()) {
    renderGrid();
  } else {
    gridRows.textContent = "The lounge data could not be loaded.";
  }
}

function focus(code) {
  state.focus = code;
  renderGrid();
}

export { show, focus };
