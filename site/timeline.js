/* global d3 */
// Construction timeline: one bar per dated project, from construction start to opening.
window.TimelineView = (function () {
  "use strict";

  const { TODAY_POS, STATUS_LABELS, airports, byCode, esc, fmtMoney } = window.Shared;
  const { Filters } = window;
  const saved = Filters.saved("timeline");
  const state = {
    sort: typeof saved.sort === "string" ? saved.sort : "start",
    status: Filters.set(saved.status, Object.keys(STATUS_LABELS), Object.keys(STATUS_LABELS)),
    focus: null,
  };
  Filters.register("timeline", () => ({ sort: state.sort, status: [...state.status] }));

  const TL_END = 2036;
  const TL_SORTS = [["start", "By start year"], ["cost", "By cost"], ["airport", "By airport"]];
  const tlRows = document.getElementById("tl-rows");
  const tlTip = document.getElementById("tl-tip");
  let tlItems = [];

  const onTimeline = (project) => !project.program && (project.start_year != null || project.open_year != null);

  function renderTimeline() {
    document.getElementById("tl-controls").innerHTML =
      TL_SORTS.map(([sort, label]) =>
        `<button type="button" class="chip" data-sort="${sort}" aria-pressed="${state.sort === sort}">${label}</button>`).join("") +
      `<span class="chip-gap"></span>` +
      Object.entries(STATUS_LABELS).map(([status, label]) =>
        `<button type="button" class="chip" data-status="${status}" aria-pressed="${state.status.has(status)}">${label}</button>`).join("") +
      (state.focus ? `<span class="chip-gap"></span><button type="button" class="chip" data-clear aria-pressed="true" aria-label="Show all airports again">Only ${esc(state.focus)} ✕</button>` : "");

    const all = airports.flatMap((airport) => airport.projects.filter((project) => !project.program).map((project) => ({ airport, project })));
    const dated = all.filter(({ project }) => project.start_year != null || project.open_year != null);
    const firstYearOf = ({ project }) => project.start_year ?? project.open_year;
    const items = dated.filter(({ airport, project }) => state.status.has(project.status) && (!state.focus || airport.iata === state.focus));
    const sorters = {
      start: (left, right) => firstYearOf(left) - firstYearOf(right) || (left.project.open_year ?? 9999) - (right.project.open_year ?? 9999),
      cost: (left, right) => (right.project.cost_usd_m || 0) - (left.project.cost_usd_m || 0),
      airport: (left, right) => right.airport.e25 - left.airport.e25 || firstYearOf(left) - firstYearOf(right),
    };
    items.sort(sorters[state.sort]);
    tlItems = items;

    const axisStart = Math.min(2020, d3.min(dated, firstYearOf) ?? 2020);
    const pos = (year) => ((Math.min(Math.max(year, axisStart), TL_END) - axisStart) / (TL_END - axisStart)) * 100;
    const years = d3.range(axisStart, TL_END + 1);
    const grid = years.map((year) => `<i style="left:${pos(year)}%"></i>`).join("") +
      `<i class="today" style="left:${pos(TODAY_POS)}%"></i>`;
    document.getElementById("tl-count").textContent =
      `${items.length} projects shown. ${all.length - dated.length} tracked projects have no start or opening year and are left out, as are whole-airport programs.`;

    const axis = `<div class="tl-row tl-axis" aria-hidden="true"><span></span><span></span>
      <div class="tl-track">${years.filter((year) => year % 2 === 0 && year < TL_END).map((year) => `<b style="left:${pos(year)}%">${year}</b>`).join("")}
        <b class="today-label" style="left:${pos(TODAY_POS)}%">Today</b></div><span></span></div>`;
    tlRows.innerHTML = axis + items.map(({ airport, project }, index) => {
      const from = project.start_year ?? project.open_year;
      const done = project.status === "completed";
      const to = project.open_year != null ? project.open_year + 1 : done ? Math.max(from + 1, TODAY_POS) : TL_END;
      const barClass = `tl-bar ${project.status}${project.open_year == null && !done ? " open-ended" : ""}${project.start_year == null ? " no-start" : ""}`;
      return `<button type="button" class="tl-row" data-i="${index}">
        <span class="code">${esc(airport.iata)}</span><span class="name">${esc(project.name)}</span>
        <span class="tl-track">${grid}<span class="${barClass}" style="left:${pos(from)}%;width:${Math.max(0.6, pos(to) - pos(from))}%"></span></span>
        <span class="val">${project.cost_usd_m ? fmtMoney(project.cost_usd_m) : ""}</span>
      </button>`;
    }).join("");
  }

  document.getElementById("tl-controls").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.sort) state.sort = button.dataset.sort;
    else if (button.dataset.status) {
      state.status.has(button.dataset.status) ? state.status.delete(button.dataset.status) : state.status.add(button.dataset.status);
    } else if ("clear" in button.dataset) state.focus = null;
    else return;
    renderTimeline();
  });
  tlRows.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-i]");
    if (button) location.hash = tlItems[+button.dataset.i].airport.iata;
  });
  tlRows.addEventListener("pointermove", (event) => {
    const button = event.target.closest("button[data-i]");
    if (!button) { tlTip.hidden = true; return; }
    const { airport, project } = tlItems[+button.dataset.i];
    const span = project.start_year && project.open_year ? `${project.start_year}–${project.open_year}`
      : project.start_year ? `from ${project.start_year}, ${project.status === "completed" ? "opening year not known" : "no opening year yet"}`
      : `opens ${project.open_year}, start year not known`;
    tlTip.innerHTML = `<strong>${esc(airport.iata)} · ${esc(project.name)}</strong>
      <span>${esc(airport.name)}<br>${STATUS_LABELS[project.status]} · construction ${span}${project.cost_usd_m ? `<br>${fmtMoney(project.cost_usd_m)}` : ""}${project.gates_added ? ` · +${project.gates_added} gates` : ""}</span>`;
    tlTip.hidden = false;
    tlTip.style.left = Math.max(8, Math.min(event.clientX + 14, window.innerWidth - tlTip.offsetWidth - 8)) + "px";
    tlTip.style.top = Math.max(8, event.clientY - tlTip.offsetHeight - 10) + "px";
  });
  tlRows.addEventListener("pointerleave", () => { tlTip.hidden = true; });

  return {
    show: renderTimeline,
    has: (code) => byCode.get(code).projects.some(onTimeline),
    focus(code) { state.focus = code; renderTimeline(); },
  };
})();
