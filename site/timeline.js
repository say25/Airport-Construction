/* global d3 */
// Construction timeline: one bar per dated project, from construction start to opening.
import * as Filters from "./filters.js";
import { TODAY_POSITION, STATUS_LABELS } from "./constants.js";
import { airports, byCode, escapeHtml, formatMoney, renderChip, renderClearChip } from "./shared.js";

const saved = Filters.saved("timeline");
const state = {
  sort: typeof saved.sort === "string" ? saved.sort : "start",
  status: Filters.set(saved.status, Object.keys(STATUS_LABELS), Object.keys(STATUS_LABELS)),
  focus: null,
};
Filters.register("timeline", () => ({ sort: state.sort, status: [...state.status] }));

const TIMELINE_END = 2036;
const TIMELINE_SORTS = [["start", "By start year"], ["cost", "By cost"], ["airport", "By airport"]];
const timelineRows = document.getElementById("tl-rows");
const timelineTooltip = document.getElementById("tl-tip");
let timelineItems = [];

const isOnTimeline = (project) => !project.program && (project.start_year != null || project.open_year != null);

function renderControls() {
  const sortChips = TIMELINE_SORTS.map(([sort, label]) => renderChip("sort", sort, label, state.sort === sort)).join("");
  const statusChips = Object.entries(STATUS_LABELS).map(([status, label]) => renderChip("status", status, label, state.status.has(status))).join("");
  const clearChip = state.focus ? renderClearChip(`Only ${escapeHtml(state.focus)}`, "Show all airports again") : "";
  return sortChips + `<span class="chip-gap"></span>` + statusChips + clearChip;
}

const getFirstYear = ({ project }) => project.start_year ?? project.open_year;
const SORTERS = {
  start: (left, right) => getFirstYear(left) - getFirstYear(right) || (left.project.open_year ?? 9999) - (right.project.open_year ?? 9999),
  cost: (left, right) => (right.project.cost_usd_m || 0) - (left.project.cost_usd_m || 0),
  airport: (left, right) => right.airport.e25 - left.airport.e25 || getFirstYear(left) - getFirstYear(right),
};

function renderAxis(years, getOffset) {
  const labels = years.filter((year) => year % 2 === 0 && year < TIMELINE_END).map((year) => `<b style="left:${getOffset(year)}%">${year}</b>`).join("");
  return `
    <div class="tl-row tl-axis" aria-hidden="true">
      <span></span>
      <span></span>
      <div class="tl-track">
        ${labels}
        <b class="today-label" style="left:${getOffset(TODAY_POSITION)}%">Today</b>
      </div>
      <span></span>
    </div>`;
}

/** One project's row. The bar runs from its first year to its opening, or to the end of the axis if it has none. */
function renderRow({ airport, project }, index, grid, getOffset) {
  const from = getFirstYear({ project });
  const done = project.status === "completed";
  const to = project.open_year != null ? project.open_year + 1 : done ? Math.max(from + 1, TODAY_POSITION) : TIMELINE_END;
  const barClass = `tl-bar ${project.status}${project.open_year == null && !done ? " open-ended" : ""}${project.start_year == null ? " no-start" : ""}`;
  const barStyle = `left:${getOffset(from)}%;width:${Math.max(0.6, getOffset(to) - getOffset(from))}%`;
  return `
    <button type="button" class="tl-row" data-i="${index}">
      <span class="code">${escapeHtml(airport.iata)}</span>
      <span class="name">${escapeHtml(project.name)}</span>
      <span class="tl-track">
        ${grid}
        <span class="${barClass}" style="${barStyle}"></span>
      </span>
      <span class="val">${project.cost_usd_m ? formatMoney(project.cost_usd_m) : ""}</span>
    </button>`;
}

function renderTimeline() {
  document.getElementById("tl-controls").innerHTML = renderControls();

  const all = airports.flatMap((airport) => airport.projects.filter((project) => !project.program).map((project) => ({ airport, project })));
  const dated = all.filter(({ project }) => project.start_year != null || project.open_year != null);
  timelineItems = dated.filter(({ airport, project }) => state.status.has(project.status) && (!state.focus || airport.iata === state.focus))
    .sort(SORTERS[state.sort]);
  document.getElementById("tl-count").textContent =
    `${timelineItems.length} projects shown. ${all.length - dated.length} tracked projects have no start or opening year and are left out, as are whole-airport programs.`;

  const axisStart = Math.min(2020, d3.min(dated, getFirstYear) ?? 2020);
  const getOffset = (year) => ((Math.min(Math.max(year, axisStart), TIMELINE_END) - axisStart) / (TIMELINE_END - axisStart)) * 100;
  const years = d3.range(axisStart, TIMELINE_END + 1);
  const grid = years.map((year) => `<i style="left:${getOffset(year)}%"></i>`).join("") +
    `<i class="today" style="left:${getOffset(TODAY_POSITION)}%"></i>`;
  timelineRows.innerHTML = renderAxis(years, getOffset) + timelineItems.map((item, index) => renderRow(item, index, grid, getOffset)).join("");
}

function getSpanText(project) {
  if (project.start_year && project.open_year) {
    return `${project.start_year}–${project.open_year}`;
  }
  if (project.start_year) {
    return `from ${project.start_year}, ${project.status === "completed" ? "opening year not known" : "no opening year yet"}`;
  }
  return `opens ${project.open_year}, start year not known`;
}

function renderTooltip({ airport, project }) {
  const cost = project.cost_usd_m ? `<br>${formatMoney(project.cost_usd_m)}` : "";
  const gates = project.gates_added ? ` · +${project.gates_added} gates` : "";
  return `
    <strong>${escapeHtml(airport.iata)} · ${escapeHtml(project.name)}</strong>
    <span>${escapeHtml(airport.name)}<br>${STATUS_LABELS[project.status]} · construction ${getSpanText(project)}${cost}${gates}</span>`;
}

document.getElementById("tl-controls").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) {
    return;
  }
  if (button.dataset.sort) {
    state.sort = button.dataset.sort;
  } else if (button.dataset.status) {
    state.status.has(button.dataset.status) ? state.status.delete(button.dataset.status) : state.status.add(button.dataset.status);
  } else if ("clear" in button.dataset) {
    state.focus = null;
  } else {
    return;
  }
  renderTimeline();
});
timelineRows.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-i]");
  if (button) {
    location.hash = timelineItems[+button.dataset.i].airport.iata;
  }
});
timelineRows.addEventListener("pointermove", (event) => {
  const button = event.target.closest("button[data-i]");
  if (!button) {
    timelineTooltip.hidden = true;
    return;
  }
  timelineTooltip.innerHTML = renderTooltip(timelineItems[+button.dataset.i]);
  timelineTooltip.hidden = false;
  timelineTooltip.style.left = Math.max(8, Math.min(event.clientX + 14, window.innerWidth - timelineTooltip.offsetWidth - 8)) + "px";
  timelineTooltip.style.top = Math.max(8, event.clientY - timelineTooltip.offsetHeight - 10) + "px";
});
timelineRows.addEventListener("pointerleave", () => {
  timelineTooltip.hidden = true;
});

const has = (code) => byCode.get(code).projects.some(isOnTimeline);

function focus(code) {
  state.focus = code;
  renderTimeline();
}

export { renderTimeline as show, has, focus };
