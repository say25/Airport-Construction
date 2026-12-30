/* global d3 */
// Airline hub map: one badge per airline at each airport it uses as a hub or focus city.
import * as Basemap from "./basemap.js";
import { AIRLINE_COLORS, getAirlineColor } from "./constants.js";
import { escapeHtml, formatShare } from "./shared.js";
import { state, airlines, airports, byCode, shares, load as loadHubs, getShownEntries, getShareText } from "./hubs-state.js";
import { panel, renderPanel } from "./hubs-panel.js";

const BADGE = { width: 20, height: 13, gap: 2 };
const PIE_RADIUS = 13;
const OTHER_SLICE_COLOR = "#2b3650";
const UNBRANDED_SLICE_COLOR = "#8793ab";
document.getElementById("hub-pies").checked = state.pies;
let ready = null;
let zoomScale = 1;

const basemap = Basemap.create({
  svg: "#hub-map", tooltip: "hub-tooltip", zoomButtons: "hub-zoom",
  onZoom: (scale) => {
    zoomScale = scale;
    place();
  },
  onLayout: placeMarks,
});
const markLayer = basemap.layer();

async function load() {
  await Promise.all([loadHubs(), basemap.load()]);

  markLayer.selectAll("g").data(airports.filter((airport) => !airport.offMap), (airport) => airport.iata).join("g")
    .attr("class", "hub-mark")
    .on("click", (event, airport) => select(airport.iata))
    .on("pointerenter pointermove", renderTooltip)
    .on("pointerleave", basemap.hideTooltip);

  document.getElementById("hub-status").textContent = "";
}

function placeMarks() {
  for (const airport of airports) {
    [airport.x, airport.y] = basemap.projection([airport.lon, airport.lat]);
  }
  renderMarks();
}

// Candidate offsets for a crowded mark, nearest first, in units of its own width and height.
const SLOTS = d3.cross(d3.range(-3, 4), d3.range(-4, 5))
  .sort((left, right) => Math.hypot(left[0], left[1] * 0.7) - Math.hypot(right[0], right[1] * 0.7));

const MARK_TOP = -BADGE.height / 2 - 14;
const pieArc = d3.arc().innerRadius(0).outerRadius(PIE_RADIUS);
const pieSlices = d3.pie().sort(null).value((row) => row.share);
function getSliceColor(carrier) {
  if (carrier === "Other") {
    return OTHER_SLICE_COLOR;
  }
  return getAirlineColor(carrier) || UNBRANDED_SLICE_COLOR;
}

/**
 * Marks keep a near-constant screen size, so zooming in pulls neighboring airports apart.
 * Where they would still overlap, the smaller airport's mark moves to the nearest free spot
 * and a leader line ties it back to the airport.
 */
function place() {
  const scale = basemap.markScale / Math.pow(zoomScale, 0.85);
  const taken = [];
  const free = (rect) => taken.every((other) =>
    rect.x + rect.width <= other.x || other.x + other.width <= rect.x || rect.y + rect.height <= other.y || other.y + other.height <= rect.y);
  const marks = markLayer.selectAll("g.hub-mark").filter((airport) => getShownEntries(airport).length);
  for (const airport of marks.data().sort((left, right) => (right.e25 || 0) - (left.e25 || 0))) {
    const width = (airport.markWidth + 8) * scale;
    const height = (BADGE.height + 18 + airport.pieHeight) * scale;
    const top = MARK_TOP - airport.pieHeight;
    let spot = null;
    for (const [column, row] of SLOTS) {
      const rect = { x: airport.x - width / 2 + column * width * 0.55, y: airport.y + top * scale + row * height, width, height, column, row };
      if (free(rect)) {
        spot = rect;
        break;
      }
    }
    spot = spot || { x: airport.x - width / 2, y: airport.y + top * scale, width, height, column: 0, row: 0 };
    taken.push(spot);
    airport.offsetX = spot.column * width * 0.55;
    airport.offsetY = spot.row * height;
  }
  const isMoved = (airport) => airport.offsetX || airport.offsetY;
  marks.attr("transform", (airport) => `translate(${airport.x + airport.offsetX},${airport.y + airport.offsetY}) scale(${scale})`);
  marks.select(".hub-leader")
    .attr("display", (airport) => (isMoved(airport) ? null : "none"))
    .attr("x1", (airport) => -airport.offsetX / scale).attr("y1", (airport) => -airport.offsetY / scale)
    .attr("y2", (airport) => (airport.offsetY < 0 ? BADGE.height / 2 : airport.offsetY > 0 ? MARK_TOP - airport.pieHeight : 0));
  marks.select(".hub-anchor")
    .attr("display", (airport) => (isMoved(airport) ? null : "none"))
    .attr("cx", (airport) => -airport.offsetX / scale).attr("cy", (airport) => -airport.offsetY / scale);
}

function renderMarks() {
  markLayer.selectAll("g.hub-mark")
    .sort((left, right) => (left.e25 || 0) - (right.e25 || 0))
    .attr("display", (airport) => (getShownEntries(airport).length ? null : "none"))
    .classed("selected", (airport) => airport.iata === state.selected)
    .each(function (airport) {
      const entries = getShownEntries(airport);
      const badgesWidth = entries.length * BADGE.width + (entries.length - 1) * BADGE.gap;
      const rows = state.pies ? shares.airports[airport.iata] : null;
      const mark = d3.select(this);
      mark.selectAll("*").remove();
      airport.pieHeight = rows ? PIE_RADIUS * 2 + 4 : 0;
      airport.markWidth = rows ? Math.max(badgesWidth, PIE_RADIUS * 2) : badgesWidth;
      mark.append("line").attr("class", "hub-leader").attr("x2", 0);
      mark.append("circle").attr("class", "hub-anchor").attr("r", 2.2);
      mark.append("rect").attr("class", "hub-hit")
        .attr("x", -airport.markWidth / 2 - 3).attr("y", MARK_TOP - airport.pieHeight)
        .attr("width", airport.markWidth + 6).attr("height", BADGE.height + 17 + airport.pieHeight).attr("rx", 4);
      if (rows) {
        mark.append("g").attr("class", "hub-pie").attr("transform", `translate(0,${MARK_TOP - PIE_RADIUS - 2})`)
          .selectAll("path").data(pieSlices(rows)).join("path")
          .attr("d", pieArc).attr("fill", (slice) => getSliceColor(slice.data.carrier));
      }
      mark.append("text").attr("class", "hub-code").attr("y", -BADGE.height / 2 - 4).attr("text-anchor", "middle").text(airport.iata);
      entries.forEach((entry, index) => {
        const x = -badgesWidth / 2 + index * (BADGE.width + BADGE.gap);
        mark.append("rect").attr("class", "hub-badge-rect" + (entry.role === "hub" ? "" : " focus"))
          .attr("x", x).attr("y", -BADGE.height / 2).attr("width", BADGE.width).attr("height", BADGE.height).attr("rx", 3)
          .style("--c", AIRLINE_COLORS[entry.code]);
        mark.append("text").attr("class", "hub-badge-text" + (entry.role === "hub" ? "" : " focus"))
          .attr("x", x + BADGE.width / 2).attr("y", 3.2).attr("text-anchor", "middle").text(entry.code);
      });
    });
  place();
}

function renderTooltip(event, airport) {
  const carriers = state.pies && shares.airports[airport.iata];
  const renderEntry = (entry) => {
    const share = getShareText(entry);
    return `${escapeHtml(entry.airline)}: ${escapeHtml(entry.label.toLowerCase())}${share ? ` · ${share} of passengers` : ""}`;
  };
  const lines = carriers
    ? carriers.map((row) => `${escapeHtml(row.carrier)}: ${formatShare(row.share)}`)
    : getShownEntries(airport).map(renderEntry);
  basemap.showTooltip(event, `
    <strong>${escapeHtml(airport.iata)} · ${escapeHtml(airport.name)}</strong>
    <span>${lines.join("<br>")}</span>`);
}

function select(code) {
  const airport = code && byCode.get(code);
  state.selected = airport ? airport.iata : null;
  renderMarks();
  renderPanel();
  if (airport && !airport.offMap) {
    basemap.flyTo(airport);
  }
}

panel.addEventListener("click", (event) => {
  const summary = event.target.closest("summary");
  if (summary) {
    // The browser flips the section after this click, so its state now is the opposite of where it will be.
    state.filtersOpen = !summary.parentElement.open;
    return;
  }
  const button = event.target.closest("button");
  if (!button) {
    return;
  }
  if (button.dataset.code) {
    return select(button.dataset.code);
  }
  if (button.id === "hub-back") {
    return select(null);
  }
  if (button.dataset.group) {
    if (!state.closedAirlines.delete(button.dataset.group)) {
      state.closedAirlines.add(button.dataset.group);
    }
    return renderPanel(true);
  }
  if (button.id === "hub-all") {
    state.airlines = new Set(airlines.map((airline) => airline.code));
  } else if (button.id === "hub-none") {
    state.airlines = new Set();
  } else {
    return;
  }
  renderMarks();
  renderPanel(true);
});
panel.addEventListener("change", (event) => {
  const checkbox = event.target.closest("input[data-airline]");
  if (!checkbox) {
    return;
  }
  if (checkbox.checked) {
    state.airlines.add(checkbox.dataset.airline);
  } else {
    state.airlines.delete(checkbox.dataset.airline);
  }
  renderMarks();
  renderPanel(true);
});
document.getElementById("hub-pies").addEventListener("change", (event) => {
  state.pies = event.currentTarget.checked;
  renderMarks();
});

/** Resolves to false when the hub data could not be loaded. */
async function tryLoad() {
  try {
    await load();
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

/** Called each time the hub view becomes visible. */
async function show() {
  const first = !ready;
  ready ??= tryLoad();
  if (!(await ready)) {
    document.getElementById("hub-status").textContent = "The hub data could not be loaded.";
    return;
  }
  basemap.layout();
  if (first || !panel.innerHTML) {
    renderPanel();
  }
}

const has = (code) => byCode.has(code);

export { show, has, select };
