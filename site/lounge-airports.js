/* global d3 */
// Lounges by airport: one row per airport and one column per provider.
window.LoungeAirportsView = (function () {
  "use strict";

  const { Filters, Lounges } = window;
  const { esc } = window.Shared;
  const { airports, providers, shown, renderProviderChips, toggleProviders, bySize, renderDot, wireDots } = Lounges;
  const saved = Filters.saved("lounge-airports");
  // The airport header steps through these in order; "none" keeps the data order, busiest airport first.
  const AIRPORT_SORTS = ["none", "code", "code-desc", "count"];
  const state = {
    sort: typeof saved.sort === "string" ? saved.sort : "none",
    status: Filters.set(saved.status, ["open", "planned"], ["open", "planned"]),
    focus: null,
  };
  Filters.register("lounge-airports", () => ({ sort: state.sort, status: [...state.status] }));
  const gridRows = document.getElementById("lgr-rows");
  let gridItems = [];

  function renderGrid() {
    const chip = (attr, key, label, on) => `<button type="button" class="chip" data-${attr}="${key}" aria-pressed="${on}">${label}</button>`;
    document.getElementById("lgr-controls").innerHTML =
      [["open", "Open"], ["planned", "Announced"]].map(([status, label]) => chip("status", status, label, state.status.has(status))).join("") +
      (state.focus ? `<span class="chip-gap"></span><button type="button" class="chip" data-clear aria-pressed="true" aria-label="Show all airports again">Only ${esc(state.focus)} ✕</button>` : "") +
      renderProviderChips();

    const statusOf = (lounge) => (lounge.status === "open" ? "open" : "planned");
    gridItems = airports.flatMap((airport) => airport.lounges.map((lounge) => ({ airport, lounge })))
      .filter(({ airport, lounge }) => shown.has(lounge.provider) && state.status.has(statusOf(lounge)) && (!state.focus || airport.iata === state.focus))
      .map((item, index) => ({ ...item, index }));
    const columns = providers.filter((provider) => shown.has(provider.name));
    const countByProvider = d3.rollup(gridItems, (items) => items.length, (item) => item.lounge.provider);
    const rows = d3.groups(gridItems, (item) => item.airport.iata);
    if (!AIRPORT_SORTS.includes(state.sort) && !columns.some((provider) => provider.name === state.sort)) state.sort = "none";
    // A provider column sorts by that provider's space; lounges with no published size still rank above none.
    const inColumn = ([, items]) => items.filter((item) => item.lounge.provider === state.sort);
    const space = (row) => d3.sum(inColumn(row), (item) => item.lounge.sqft || 0);
    if (state.sort === "code") rows.sort((left, right) => d3.ascending(left[0], right[0]));
    else if (state.sort === "code-desc") rows.sort((left, right) => d3.descending(left[0], right[0]));
    else if (columns.some((provider) => provider.name === state.sort)) rows.sort((left, right) => space(right) - space(left) || inColumn(right).length - inColumn(left).length || right[1].length - left[1].length || d3.ascending(left[0], right[0]));
    else if (state.sort === "count") rows.sort((left, right) => right[1].length - left[1].length || d3.ascending(left[0], right[0]));

    const open = gridItems.filter(({ lounge }) => lounge.status === "open").length;
    document.getElementById("lgr-count").textContent =
      `${gridItems.length} lounges at ${rows.length} airports: ${open} open, ${gridItems.length - open} announced.`;

    gridRows.style.setProperty("--ltl-cols", `minmax(96px, 150px) repeat(${columns.length}, minmax(0, 1fr))`);
    const sorted = (on, direction) => (on ? ` aria-sort="${direction}"` : "");
    const next = AIRPORT_SORTS[(Math.max(0, AIRPORT_SORTS.indexOf(state.sort)) + 1) % AIRPORT_SORTS.length];
    const mark = { code: "Airport ▲", "code-desc": "Airport ▼", count: "Lounges ▼" }[state.sort] || "Airport";
    const head = `<div class="ltl-row ltl-head lgr-head" role="row">
      <span role="columnheader"${sorted(state.sort === "code", "ascending")}${sorted(state.sort === "code-desc" || state.sort === "count", "descending")}><button type="button" data-sort="${next}" title="${{ code: "Sort by airport code, A to Z", "code-desc": "Sort by airport code, Z to A", count: "Sort by number of lounges", none: "Clear the sort" }[next]}">${mark}</button></span>${columns.map((provider) =>
      `<span role="columnheader"${sorted(state.sort === provider.name, "descending")}><button type="button" data-sort="${esc(provider.name)}" title="Sort by ${esc(provider.name)} lounge space">${esc(provider.name)}<b>${countByProvider.get(provider.name) || 0}${state.sort === provider.name ? " ▼" : ""}</b></button></span>`).join("")}</div>`;
    gridRows.innerHTML = head + rows.map(([code, items]) => {
      const cells = d3.group(items, (item) => item.lounge.provider);
      return `<div class="ltl-row"><span class="ltl-label"><span class="code">${esc(code)}</span><span class="name">${esc(items[0].airport.city || items[0].airport.name)}</span><b>${items.length}</b></span>${columns.map((provider) =>
        `<span class="ltl-cell">${(cells.get(provider.name) || []).sort(bySize).map(renderDot).join("")}</span>`).join("")}</div>`;
    }).join("") + (rows.length ? "" : `<p class="muted">No lounges match these filters.</p>`);
  }

  document.getElementById("lgr-controls").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const flip = (set, key) => (set.has(key) ? set.delete(key) : set.add(key));
    if (toggleProviders(button)) { /* selection updated */ }
    else if (button.dataset.status) flip(state.status, button.dataset.status);
    else if ("clear" in button.dataset) state.focus = null;
    else return;
    renderGrid();
  });
  gridRows.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-sort]");
    if (!button) return;
    state.sort = state.sort === button.dataset.sort ? "none" : button.dataset.sort;
    renderGrid();
  });
  wireDots(gridRows, document.getElementById("lgr-tip"), () => gridItems);

  return {
    show() {
      Lounges.load().then((ok) => {
        if (ok) renderGrid();
        else gridRows.textContent = "The lounge data could not be loaded.";
      });
    },
    focus(code) { state.focus = code; renderGrid(); },
  };
})();
