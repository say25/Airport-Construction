/* global d3 */
// Construction map: airports sized by passengers and colored by project spend.
import * as Filters from "./filters.js";
import * as Basemap from "./basemap.js";
import { LAST_YEAR, TODAY_YEAR } from "./constants.js";
import { airports, byCode, esc, fmtM, fmtMoney, pax } from "./shared.js";
import { POS_LATER, POS_ALL, saved, state, projectsOf, whenLabel, spendOf } from "./map-state.js";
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
const gAirports = basemap.layer();
const gLabels = basemap.layer();
const radius = d3.scaleSqrt().domain([0, 110]).range([1.4, 16]);
// Reported project cost in $ millions, on a log scale from $10M to $10B.
const spendColor = d3.scaleLog()
  .domain([10, 100, 1000, 10000])
  .range(["#3b5fa8", "#37b6c2", "#9bd96a", "#ffe66b"])
  .clamp(true);

function createMarks() {
  gAirports.selectAll("circle").data(airports, (airport) => airport.iata).join("circle")
    .attr("class", "airport")
    .attr("tabindex", -1)
    .on("click", (event, airport) => select(airport.iata))
    .on("pointerenter pointermove", renderTooltip)
    .on("pointerleave", basemap.hideTooltip);

  gLabels.selectAll("text").data(airports, (airport) => airport.iata).join("text")
    .attr("class", "airport-label")
    .text((airport) => airport.iata);
}

function placeAirports() {
  for (const airport of airports) {
    [airport.x, airport.y] = basemap.projection([airport.lon, airport.lat]);
  }
  gAirports.selectAll("circle").attr("cx", (airport) => airport.x).attr("cy", (airport) => airport.y);
  sizeMarks();
}

function labelVisible(airport) {
  if (airport.iata === state.selected) {
    return true;
  }
  if (state.onlyProjects && !projectsOf(airport).length) {
    return false;
  }
  const minZoom = { L: 1.6, M: 3, S: 5.5 }[airport.hub] ?? 9;
  return zoomScale >= minZoom;
}

function sizeMarks() {
  const shrink = Math.pow(zoomScale, 0.62);
  gAirports.selectAll("circle").attr("r", (airport) => (airport.radius = radius(pax(airport)) / shrink));
  gLabels.selectAll("text")
    .attr("display", (airport) => (labelVisible(airport) ? null : "none"))
    .style("font-size", 10.5 / zoomScale + "px")
    .style("stroke-width", 3 / zoomScale + "px")
    .attr("x", (airport) => airport.x + airport.radius + 2.5 / zoomScale)
    .attr("y", (airport) => airport.y + 3.5 / zoomScale);
}

function renderAirports() {
  gAirports.selectAll("circle").each(function (airport) {
    const spend = spendOf(airport);
    const projects = projectsOf(airport);
    d3.select(this)
      .attr("fill", spend > 0 ? spendColor(spend) : null)
      .classed("unknown", !(spend > 0))
      .classed("has-projects", projects.length > 0)
      .classed("dimmed", state.onlyProjects && !projects.length)
      .classed("selected", airport.iata === state.selected);
  });
  gAirports.selectAll("circle.selected").raise();
  sizeMarks();
}

function renderTooltip(event, airport) {
  const spend = spendOf(airport);
  const projectCount = projectsOf(airport).length;
  basemap.showTooltip(event, `<strong>${esc(airport.iata)} · ${esc(airport.name)}</strong>
    <span>${fmtM(pax(airport))} passengers in 2025${projectCount ? ` · ${projectCount} project${projectCount > 1 ? "s" : ""}` : ""}${spend > 0 ? ` · ${fmtMoney(spend)}` : ""}</span>`);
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
  const pos = +yearInput.value;
  state.mode = pos === POS_ALL ? "all" : pos === POS_LATER ? "later" : "year";
  // Capacity figures need a real year: the last one for 2035+, today for All.
  state.year = state.mode === "all" ? TODAY_YEAR : Math.min(pos, LAST_YEAR);
  document.getElementById("year-out").textContent = whenLabel();
  yearInput.setAttribute("aria-valuetext", whenLabel());
}
yearInput.value = Number.isInteger(saved.pos) ? saved.pos : TODAY_YEAR;
readYear();
Filters.register("construction", () => ({ pos: +yearInput.value, types: [...state.types], onlyProjects: state.onlyProjects, list: state.list }));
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
