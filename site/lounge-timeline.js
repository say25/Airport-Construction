/* global d3 */
// Lounge timeline: one dot per lounge in the year it opened or is due to open.
window.LoungeTimelineView = (function () {
  "use strict";

  const { Filters, Lounges } = window;
  const { esc } = window.Shared;
  const { TODAY_YEAR, airports, providers, shown, yearOf, renderProviderChips, toggleProviders, bySize, renderDot, wireDots } = Lounges;
  const TL_FIRST = 2013;
  const state = { group: Filters.pick(Filters.saved("lounge-timeline").group, ["provider", "airport"], "provider"), focus: null };
  Filters.register("lounge-timeline", () => ({ group: state.group }));
  const tlRows = document.getElementById("ltl-rows");
  const tlTip = document.getElementById("ltl-tip");
  let tlItems = [];

  function renderTimeline() {
    document.getElementById("ltl-controls").innerHTML =
      [["provider", "By provider"], ["airport", "By airport"]].map(([group, label]) =>
        `<button type="button" class="chip" data-group="${group}" aria-pressed="${state.group === group}">${label}</button>`).join("") +
      (state.focus ? `<span class="chip-gap"></span><button type="button" class="chip" data-clear aria-pressed="true" aria-label="Show all airports again">Only ${esc(state.focus)} ✕</button>` : "") +
      renderProviderChips();

    const all = airports.flatMap((airport) => airport.lounges.map((lounge) => ({ airport, lounge })));
    const last = Math.max(TODAY_YEAR + 4, d3.max(all, ({ lounge }) => yearOf(lounge) ?? 0));
    const years = d3.range(TL_FIRST, last + 1);
    const columns = ["early", ...years, "tbd"];
    const columnOf = (lounge) => {
      const year = yearOf(lounge);
      if (year == null) return lounge.status === "open" ? "early" : "tbd";
      return year < TL_FIRST ? "early" : year;
    };
    tlItems = all.filter(({ airport, lounge }) => shown.has(lounge.provider) && (!state.focus || airport.iata === state.focus));
    const byAirport = state.group === "airport";
    const groups = d3.groups(tlItems.map((item, index) => ({ ...item, index })), (item) => (byAirport ? item.airport.iata : item.lounge.provider));
    if (byAirport) groups.sort(([leftKey, leftItems], [rightKey, rightItems]) => rightItems.length - leftItems.length || d3.ascending(leftKey, rightKey));
    else {
      const order = providers.map((provider) => provider.name);
      groups.sort(([leftKey], [rightKey]) => order.indexOf(leftKey) - order.indexOf(rightKey));
    }

    const undated = tlItems.filter(({ lounge }) => yearOf(lounge) == null).length;
    document.getElementById("ltl-count").textContent =
      `${tlItems.length} lounges at ${new Set(tlItems.map((item) => item.airport.iata)).size} airports. ${undated} have no year on record: open ones sit in the first column, announced ones in the last.`;

    tlRows.style.setProperty("--ltl-cols", `minmax(96px, 150px) 3fr repeat(${years.length}, minmax(0, 1fr)) 2fr`);
    const columnClass = (column) => (column === TODAY_YEAR ? " now" : "");
    const head = `<div class="ltl-row ltl-head" aria-hidden="true"><span></span>${columns.map((column) =>
      `<span class="${columnClass(column)}">${column === "early" ? `Before ${TL_FIRST} or year not known` : column === "tbd" ? "No date yet" : `<i>${String(column).slice(0, 2)}</i>${String(column).slice(2)}`}</span>`).join("")}</div>`;

    tlRows.innerHTML = head + groups.map(([key, items]) => {
      const cells = d3.group(items, (item) => columnOf(item.lounge));
      const label = byAirport
        ? `<span class="code">${esc(key)}</span><span class="name">${esc(items[0].airport.city || items[0].airport.name)}</span>`
        : `<span class="name">${esc(key)}</span>`;
      return `<div class="ltl-row"><span class="ltl-label">${label}<b>${items.length}</b></span>${columns.map((column) =>
        `<span class="ltl-cell${columnClass(column)}">${(cells.get(column) || []).sort(bySize).map(renderDot).join("")}</span>`).join("")}</div>`;
    }).join("");
  }

  document.getElementById("ltl-controls").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.group) state.group = button.dataset.group;
    else if (toggleProviders(button)) { /* selection updated */ }
    else if ("clear" in button.dataset) state.focus = null;
    else return;
    renderTimeline();
  });
  wireDots(tlRows, tlTip, () => tlItems);

  return {
    show() {
      Lounges.load().then((ok) => {
        if (ok) renderTimeline();
        else tlRows.textContent = "The lounge data could not be loaded.";
      });
    },
    focus(code) { state.focus = code; renderTimeline(); },
  };
})();
