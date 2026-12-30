/* global d3 */
// Construction map: airports sized by passengers and colored by project spend.
import * as Filters from "./filters.js";
import * as Basemap from "./basemap.js";
import { LAST_YEAR, TODAY_YEAR } from "./constants.js";
import { airports, byCode, escapeHtml, formatMillions, formatMoney, getPassengers } from "./shared.js";
import { POSITION_LATER, POSITION_ALL, saved, state, getProjects, getWhenLabel, getSpend } from "./map-state.js";
import { panel, renderPanel } from "./map-panel.js";

let zoomScale = 1;
const basemap = Basemap.create({
  svg: "#map", tooltip: "tooltip", zoomButtons: "zoom",
  onZoom: (scale) => {
    zoomScale = scale;
    sizeMarks();
  },
  onLayout: placeAirports,
});
const airportLayer = basemap.layer();
const labelLayer = basemap.layer();
const radius = d3.scaleSqrt().domain([0, 110]).range([1.4, 16]);
// Reported project cost in $ millions, on a log scale from $10M to $10B.
const spendColor = d3.scaleLog()
  .domain([10, 100, 1000, 10000])
  .range(["#3b5fa8", "#37b6c2", "#9bd96a", "#ffe66b"])
  .clamp(true);

function createMarks() {
  airportLayer.selectAll("circle").data(airports, (airport) => airport.iata).join("circle")
    .attr("class", "airport")
    .attr("tabindex", -1)
    .on("click", (event, airport) => select(airport.iata))
    .on("pointerenter pointermove", renderTooltip)
    .on("pointerleave", basemap.hideTooltip);

  labelLayer.selectAll("text").data(airports, (airport) => airport.iata).join("text")
    .attr("class", "airport-label")
    .text((airport) => airport.iata);
}

function placeAirports() {
  for (const airport of airports) {
    [airport.x, airport.y] = basemap.projection([airport.lon, airport.lat]);
  }
  airportLayer.selectAll("circle").attr("cx", (airport) => airport.x).attr("cy", (airport) => airport.y);
  sizeMarks();
}

function isLabelVisible(airport) {
  if (airport.iata === state.selected) {
    return true;
  }
  if (state.onlyProjects && !getProjects(airport).length) {
    return false;
  }
  const minZoom = { L: 1.6, M: 3, S: 5.5 }[airport.hub] ?? 9;
  return zoomScale >= minZoom;
}

function sizeMarks() {
  const shrink = Math.pow(zoomScale, 0.62) / basemap.markScale;
  airportLayer.selectAll("circle").attr("r", (airport) => (airport.radius = radius(getPassengers(airport)) / shrink));
  labelLayer.selectAll("text")
    .attr("display", (airport) => (isLabelVisible(airport) ? null : "none"))
    .style("font-size", 10.5 / zoomScale + "px")
    .style("stroke-width", 3 / zoomScale + "px")
    .attr("x", (airport) => airport.x + airport.radius + 2.5 / zoomScale)
    .attr("y", (airport) => airport.y + 3.5 / zoomScale);
}

function renderAirports() {
  airportLayer.selectAll("circle").each(function (airport) {
    const spend = getSpend(airport);
    const projects = getProjects(airport);
    d3.select(this)
      .attr("fill", spend > 0 ? spendColor(spend) : null)
      .classed("unknown", !(spend > 0))
      .classed("has-projects", projects.length > 0)
      .classed("dimmed", state.onlyProjects && !projects.length)
      .classed("selected", airport.iata === state.selected);
  });
  airportLayer.selectAll("circle.selected").raise();
  sizeMarks();
}

function renderTooltip(event, airport) {
  const projectCount = getProjects(airport).length;
  const spend = getSpend(airport);
  const projects = projectCount ? ` · ${projectCount} project${projectCount > 1 ? "s" : ""}` : "";
  const cost = spend > 0 ? ` · ${formatMoney(spend)}` : "";
  basemap.showTooltip(event, `
    <strong>${escapeHtml(airport.iata)} · ${escapeHtml(airport.name)}</strong>
    <span>${formatMillions(getPassengers(airport))} passengers in 2025${projects}${cost}</span>`);
}

function select(code, options = {}) {
  const airport = code && byCode.get(code);
  state.selected = airport ? airport.iata : null;
  try {
    history.replaceState(null, "", airport ? "#" + airport.iata : location.pathname + location.search);
  } catch { /* sandboxed */ }
  renderPanel();
  renderAirports();
  if (airport && options.fly !== false) {
    basemap.flyTo(airport);
  }
}

panel.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) {
    return;
  }
  if (button.dataset.code) {
    return select(button.dataset.code);
  }
  if (button.id === "back") {
    return select(null);
  }
  if (button.dataset.list) {
    state.list = button.dataset.list;
  } else if (button.dataset.type) {
    state.types.has(button.dataset.type) ? state.types.delete(button.dataset.type) : state.types.add(button.dataset.type);
  } else if (button.id === "only-projects") {
    state.onlyProjects = !state.onlyProjects;
  } else {
    return;
  }
  renderPanel();
  renderAirports();
});

const yearInput = document.getElementById("year");
function readYear() {
  const position = +yearInput.value;
  state.mode = position === POSITION_ALL ? "all" : position === POSITION_LATER ? "later" : "year";
  // Capacity figures need a real year: the last one for 2035+, today for All.
  state.year = state.mode === "all" ? TODAY_YEAR : Math.min(position, LAST_YEAR);
  document.getElementById("year-out").textContent = getWhenLabel();
  yearInput.setAttribute("aria-valuetext", getWhenLabel());
}
yearInput.value = Number.isInteger(saved.position) ? saved.position : TODAY_YEAR;
readYear();
Filters.register("construction", () => ({ position: +yearInput.value, types: [...state.types], onlyProjects: state.onlyProjects, list: state.list }));
yearInput.addEventListener("input", () => {
  readYear();
  const top = panel.scrollTop;
  renderPanel();
  panel.scrollTop = top;
  renderAirports();
});

/** Draws the map once the airport data is in. */
async function start() {
  await basemap.load();
  document.getElementById("map-status").textContent = "";
  createMarks();
  basemap.layout();
  renderPanel();
  renderAirports();
}

/** Shows the map with this airport selected, or with nothing selected when the code is not an airport. */
function show(code) {
  basemap.layout();
  const want = byCode.has(code) ? code : null;
  if (want !== state.selected) {
    select(want);
  }
}

export { start, show };
