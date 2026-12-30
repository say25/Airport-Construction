/* global d3 */
// Passenger chart: every airport ranked by 2025 passengers, optionally split by airline.
import * as Filters from "./filters.js";
import { AIRLINE_CODES, HUB_LABELS, getAirlineColor } from "./constants.js";
import { airports, byCode, shares, escapeHtml, formatInteger, formatPassengers, formatShare, getPassengers, renderChip, renderClearChip } from "./shared.js";

const saved = Filters.saved("passengers");
// Segments stack in this order in every bar, so an airline keeps its place and color from airport to airport.
const SPLIT_AIRLINES = Object.keys(AIRLINE_CODES);
const OTHER_CARRIERS = "Other carriers";
const state = {
  hub: typeof saved.hub === "string" ? saved.hub : "all",
  scale: typeof saved.scale === "string" ? saved.scale : "linear",
  split: saved.split ?? true,
  hiddenCarriers: Filters.set(saved.hiddenCarriers, [...SPLIT_AIRLINES, OTHER_CARRIERS], []),
  focus: null,
};
Filters.register("passengers", () => ({ hub: state.hub, scale: state.scale, split: state.split, hiddenCarriers: [...state.hiddenCarriers] }));

const HUB_FILTERS = [["all", "All airports"], ["L", "Large hubs"], ["M", "Medium hubs"], ["S", "Small hubs"], ["other", "Nonhub and other"]];
// The log axis starts at 1,000 passengers; the few airports below that sit on the baseline.
const LOG_FLOOR = 0.001;
const OTHER_COLOR = "#5a6885";
// Regionals that fly for several airlines, which the source reports under their own name without saying for whom.
// Here each one's passengers go to its largest partner at the airport, or stay with other carriers where no partner is listed.
const SHARED_REGIONALS = {
  SkyWest: ["United", "Delta", "American", "Alaska"],
  "Republic Airline": ["American", "Delta", "United"],
};
// Stacked lengths only add up on a linear axis, so the split is not drawn on the log scale.
const isSplit = () => state.split && state.scale === "linear";
const bars = document.getElementById("bars");
const chartTooltip = document.getElementById("chart-tip");
let chartRows = [];
let chartX = null;

function renderControls() {
  const hubChips = HUB_FILTERS.map(([hub, label]) => renderChip("hub", hub, label, state.hub === hub)).join("");
  const scaleChips = [["linear", "Linear scale"], ["log", "Log scale"]].map(([scale, label]) => renderChip("scale", scale, label, state.scale === scale)).join("");
  const focus = escapeHtml(state.focus);
  const clearChip = state.focus ? renderClearChip(focus, `Clear highlight of ${focus}`) : "";
  const splitChip = renderChip("split", "airline", "Split by airline", isSplit());
  return hubChips + `<span class="chip-gap"></span>` + scaleChips + `<span class="chip-gap"></span>` + splitChip + clearChip;
}

/** An airport's passengers by airline: the named airlines in a fixed order, then every other carrier as one segment. */
function getSegments(airport) {
  const total = getPassengers(airport);
  const rows = shares.airports[airport.iata];
  if (!rows) {
    return [{ carrier: OTHER_CARRIERS, color: OTHER_COLOR, share: null, passengers: total }];
  }
  const whole = d3.sum(rows, (row) => row.share) || 1;
  const shareByCarrier = new Map(rows.map((row) => [row.carrier, row.share]));
  const assignedByCarrier = new Map();
  for (const [regional, partners] of Object.entries(SHARED_REGIONALS)) {
    const partner = d3.greatest(partners.filter((name) => shareByCarrier.has(name)), (name) => shareByCarrier.get(name));
    if (partner && shareByCarrier.has(regional)) {
      const share = shareByCarrier.get(regional);
      shareByCarrier.set(partner, shareByCarrier.get(partner) + share);
      shareByCarrier.delete(regional);
      assignedByCarrier.set(partner, [...(assignedByCarrier.get(partner) || []), { carrier: regional, share: share / whole * 100 }]);
    }
  }
  const segments = SPLIT_AIRLINES.filter((carrier) => shareByCarrier.has(carrier))
    .map((carrier) => ({ carrier, color: getAirlineColor(carrier), share: shareByCarrier.get(carrier), assigned: assignedByCarrier.get(carrier) }));
  const rest = whole - d3.sum(segments, (segment) => segment.share);
  if (rest > 0.005) {
    segments.push({ carrier: OTHER_CARRIERS, color: OTHER_COLOR, share: rest });
  }
  return segments.map((segment) => ({ ...segment, share: segment.share / whole * 100, passengers: total * segment.share / whole }));
}

const getShownSegments = (airport) => getSegments(airport).filter((segment) => !state.hiddenCarriers.has(segment.carrier));

/** The height of an airport's bar: all its passengers, or only those on the carriers left switched on when the bars are split. */
const getBarPassengers = (airport) => (isSplit() ? d3.sum(getShownSegments(airport), (segment) => segment.passengers) : getPassengers(airport));

function renderLegend(rows) {
  if (!isSplit()) {
    return "";
  }
  const present = new Set(rows.flatMap((airport) => getSegments(airport).map((segment) => segment.carrier)));
  const entries = SPLIT_AIRLINES.filter((carrier) => present.has(carrier)).map((carrier) => [carrier, getAirlineColor(carrier)]);
  entries.push([OTHER_CARRIERS, OTHER_COLOR]);
  const actions = `
    <button type="button" class="chip" data-carriers="all">Select all</button>
    <button type="button" class="chip" data-carriers="none">Clear all</button>`;
  return actions + entries.map(([carrier, color]) => `
    <button type="button" class="vlegend" data-carrier="${escapeHtml(carrier)}" aria-pressed="${!state.hiddenCarriers.has(carrier)}" title="Show or hide ${escapeHtml(carrier)}">
      <i class="vswatch" style="--c:${color}"></i>${escapeHtml(carrier)}
    </button>`).join("");
}

/** The chart's size and scales for the rows it will draw. */
function getLayout(rows) {
  const width = Math.max(320, bars.clientWidth);
  const height = Math.max(340, Math.min(620, window.innerHeight - 300));
  const margin = { top: 14, right: 10, bottom: 46, left: 54 };
  const count = rows.length;
  const xScale = d3.scaleBand().domain(d3.range(count)).range([margin.left, width - margin.right]).paddingInner(count <= 90 ? 0.22 : 0);
  const top = d3.max(rows, getBarPassengers) || 1;
  const log = state.scale === "log";
  const yScale = log
    ? d3.scaleLog().domain([LOG_FLOOR, top]).range([height - margin.bottom, margin.top]).nice().clamp(true)
    : d3.scaleLinear().domain([0, top]).range([height - margin.bottom, margin.top]).nice(5);
  const ticks = log
    ? d3.range(Math.round(Math.log10(yScale.domain()[0])), Math.round(Math.log10(yScale.domain()[1])) + 1).map((exponent) => Math.pow(10, exponent))
    : yScale.ticks(5);
  const barWidth = Math.max(1, xScale.bandwidth());
  return { rows, width, height, margin, count, xScale, yScale, ticks, log, barWidth, base: yScale.range()[0], cornerRadius: barWidth >= 8 ? 3 : 0 };
}

function renderGridLines({ ticks, margin, width, yScale }) {
  return ticks.map((tick) => `
    <line class="grid" x1="${margin.left}" x2="${width - margin.right}" y1="${yScale(tick)}" y2="${yScale(tick)}"></line>
    <text class="tick" x="${margin.left - 8}" y="${yScale(tick) + 3.5}" text-anchor="end">${tick === 0 ? "0" : formatPassengers(tick)}</text>`).join("");
}

function renderBars({ rows, xScale, yScale, log, base, barWidth, cornerRadius }) {
  return rows.map((airport, index) => {
    const barTop = yScale(Math.max(getPassengers(airport), log ? LOG_FLOOR : 0));
    const barHeight = Math.max(1, base - barTop);
    const classes = `vbar${airport.iata === state.focus ? " found" : ""}`;
    const box = `x="${xScale(index)}" y="${base - barHeight}" width="${barWidth}" height="${barHeight}" rx="${Math.min(cornerRadius, barHeight)}"`;
    return `<rect class="${classes}" data-i="${index}" ${box}></rect>`;
  }).join("");
}

/** One bar per airport, built from an airline segment each, with a thin gap between segments when the bars are wide enough to show it. */
function renderStacks({ rows, xScale, yScale, base, barWidth }) {
  const gap = barWidth >= 8 ? 2 : 0;
  return rows.map((airport, index) => {
    const shown = getShownSegments(airport);
    const full = base - yScale(d3.sum(shown, (segment) => segment.passengers));
    // Bars shorter than a pixel are stretched to one so the smallest airports still show.
    const stretch = full > 0 ? Math.max(1, full) / full : 1;
    let top = base;
    const segments = shown.map((segment) => {
      const height = (base - yScale(segment.passengers)) * stretch;
      top -= height;
      return `<rect x="${xScale(index)}" y="${top}" width="${barWidth}" height="${Math.max(0, height - gap)}" fill="${segment.color}"></rect>`;
    });
    return `<g class="vstack${airport.iata === state.focus ? " found" : ""}" data-i="${index}">${segments.join("")}</g>`;
  }).join("");
}

/** Airport codes under the bars when there is room, otherwise a rank every 25, 50, or 100 bars. */
function renderBarLabels({ rows, count, xScale, base, barWidth }) {
  const renderLabel = (index, text, anchor = "middle") =>
    `<text class="tick" x="${xScale(index) + barWidth / 2}" y="${base + 15}" text-anchor="${anchor}">${text}</text>`;
  if (xScale.step() >= 22) {
    return rows.map((airport, index) => renderLabel(index, escapeHtml(airport.iata))).join("");
  }
  const every = count > 300 ? 100 : count > 120 ? 50 : 25;
  const labeled = [0].concat(d3.range(every - 1, count, every));
  return labeled.map((index) => renderLabel(index, `#${index + 1}`, index === 0 ? "start" : "middle")).join("");
}

/** A marker line and label over the airport a search asked for. */
function renderFound({ rows, width, margin, xScale, base, barWidth }) {
  const index = rows.findIndex((airport) => airport.iata === state.focus);
  if (index < 0) {
    return "";
  }
  const airport = rows[index];
  const centerX = xScale(index) + barWidth / 2;
  const anchor = centerX > width - 170 ? "end" : centerX < margin.left + 90 ? "start" : "middle";
  const label = `#${index + 1} · ${escapeHtml(airport.iata)} · ${formatPassengers(getPassengers(airport))} passengers`;
  return `
    <line class="found-line" x1="${centerX}" x2="${centerX}" y1="${margin.top + 16}" y2="${base}"></line>
    <text class="found-label" x="${centerX}" y="${margin.top + 11}" text-anchor="${anchor}">${label}</text>`;
}

function renderChart() {
  document.getElementById("hub-filter").innerHTML = renderControls();

  const inHub = (airport) => state.hub === "all" || (state.hub === "other" ? !"LMS".includes(airport.hub) : airport.hub === state.hub);
  if (state.focus && !inHub(byCode.get(state.focus))) {
    state.hub = "all";
    return renderChart();
  }
  chartRows = airports.filter(inHub);
  const total = d3.sum(chartRows, getPassengers);
  document.getElementById("chart-count").textContent =
    `${formatInteger(chartRows.length)} airports, ${total >= 1000 ? (total / 1000).toFixed(2) + " billion" : formatPassengers(total)} passengers in total.` +
    (state.scale === "log" ? " On a log scale each gridline is ten times the one below." : "");

  document.getElementById("chart-legend").innerHTML = renderLegend(chartRows);

  const layout = getLayout(chartRows);
  const { width, height, margin, base } = layout;
  chartX = layout.xScale;
  bars.innerHTML = `<svg class="vchart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img"
      aria-label="Bar chart of ${layout.count} airports ranked by 2025 passengers, ${layout.log ? "log" : "linear"} scale${isSplit() ? ", each bar split by airline" : ""}">
    ${renderGridLines(layout)}${renderFound(layout)}${isSplit() ? renderStacks(layout) : renderBars(layout)}
    <line class="axis" x1="${margin.left}" x2="${width - margin.right}" y1="${base}" y2="${base}"></line>
    ${renderBarLabels(layout)}
    <text class="axis-title" x="${(margin.left + width - margin.right) / 2}" y="${height - 6}" text-anchor="middle">Airports ranked by 2025 passengers, largest first</text>
    <rect class="hit" x="${margin.left}" y="${margin.top}" width="${width - margin.left - margin.right}" height="${base - margin.top + 20}"></rect>
  </svg>`;
}

function renderTooltip(airport, index) {
  const change = airport.e24 ? (airport.e25 / airport.e24 - 1) * 100 : null;
  const yearOverYear = change == null ? "" : `<br>${change >= 0 ? "+" : "−"}${Math.abs(change).toFixed(1)}% from 2024`;
  const place = `${escapeHtml(airport.city)}, ${escapeHtml(airport.st)} · ${HUB_LABELS[airport.hub] || ""}`;
  const traffic = `${formatInteger(airport.e25 * 2)} passengers in 2025 (${formatInteger(airport.e25)} boardings)`;
  return `
    <strong>#${index + 1} · ${escapeHtml(airport.iata)} · ${escapeHtml(airport.name)}</strong>
    <span>${place}<br>${traffic}${yearOverYear}</span>
    ${isSplit() ? renderBreakdown(airport) : ""}`;
}

/** The airline rows of the tooltip, largest first, with the catch-all segment last. */
function renderBreakdown(airport) {
  const segments = getSegments(airport);
  if (segments[0].share == null) {
    return `<span class="vtip-rows">No airline breakdown for this airport</span>`;
  }
  const isOther = (segment) => segment.carrier === OTHER_CARRIERS;
  const ordered = segments.slice().sort((left, right) => isOther(left) - isOther(right) || right.share - left.share);
  const rows = ordered.map((segment) => `
      <i class="vswatch" style="--c:${segment.color}"></i>
      <span>${escapeHtml(segment.carrier)}</span>
      <b>${formatShare(segment.share)}</b>
      <span>${formatPassengers(segment.passengers)}</span>`);
  const assigned = segments.flatMap((segment) => (segment.assigned || []).map((part) =>
    `${escapeHtml(segment.carrier)} includes ${formatShare(part.share)} flown by ${escapeHtml(part.carrier)}, assigned to its largest partner here`));
  const note = assigned.length ? `<span class="vtip-note">${assigned.join("<br>")}</span>` : "";
  return `<div class="vtip-rows">${rows.join("")}${note}</div>`;
}

function getBarAt(event) {
  if (!chartX || !chartRows.length) {
    return -1;
  }
  const box = bars.querySelector("svg").getBoundingClientRect();
  const index = Math.floor((event.clientX - box.left - chartX.range()[0]) / chartX.step());
  return index >= 0 && index < chartRows.length ? index : -1;
}

document.getElementById("hub-filter").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) {
    return;
  }
  if (button.dataset.hub) {
    state.hub = button.dataset.hub;
  } else if (button.dataset.scale) {
    state.scale = button.dataset.scale;
  } else if (button.dataset.split) {
    state.split = !isSplit();
    state.scale = "linear";
  } else if ("clear" in button.dataset) {
    state.focus = null;
  } else {
    return;
  }
  renderChart();
});
document.getElementById("chart-legend").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) {
    return;
  }
  if (button.dataset.carriers) {
    state.hiddenCarriers = new Set(button.dataset.carriers === "none" ? [...SPLIT_AIRLINES, OTHER_CARRIERS] : []);
  } else if (!state.hiddenCarriers.delete(button.dataset.carrier)) {
    state.hiddenCarriers.add(button.dataset.carrier);
  }
  renderChart();
});
bars.addEventListener("click", (event) => {
  const index = getBarAt(event);
  if (index >= 0) {
    location.hash = chartRows[index].iata;
  }
});
bars.addEventListener("pointermove", (event) => {
  const index = getBarAt(event);
  bars.querySelectorAll(".on").forEach((bar) => bar.classList.remove("on"));
  if (index < 0) {
    chartTooltip.hidden = true;
    return;
  }
  const airport = chartRows[index];
  bars.querySelector(`[data-i="${index}"]`).classList.add("on");
  chartTooltip.innerHTML = renderTooltip(airport, index);
  chartTooltip.hidden = false;
  chartTooltip.style.left = Math.max(8, Math.min(event.clientX + 14, window.innerWidth - chartTooltip.offsetWidth - 8)) + "px";
  chartTooltip.style.top = Math.max(8, event.clientY - chartTooltip.offsetHeight - 10) + "px";
});
bars.addEventListener("pointerleave", () => {
  chartTooltip.hidden = true;
  bars.querySelectorAll(".on").forEach((bar) => bar.classList.remove("on"));
});
let chartWidth = 0;
new ResizeObserver(() => {
  if (bars.clientWidth && bars.clientWidth !== chartWidth) {
    chartWidth = bars.clientWidth;
    renderChart();
  }
}).observe(bars);

function focus(code) {
  state.focus = code;
  renderChart();
}

export { renderChart as show, focus };
