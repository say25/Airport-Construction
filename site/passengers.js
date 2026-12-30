/* global d3 */
// Passenger chart: every airport ranked by 2025 passengers.
import * as Filters from "./filters.js";
import { HUB_LABELS } from "./constants.js";
import { airports, byCode, escapeHtml, formatInteger, formatPassengers, getPassengers, renderChip, renderClearChip } from "./shared.js";

const saved = Filters.saved("passengers");
const state = {
  hub: typeof saved.hub === "string" ? saved.hub : "all",
  scale: typeof saved.scale === "string" ? saved.scale : "linear",
  focus: null,
};
Filters.register("passengers", () => ({ hub: state.hub, scale: state.scale }));

const HUB_FILTERS = [["all", "All airports"], ["L", "Large hubs"], ["M", "Medium hubs"], ["S", "Small hubs"], ["other", "Nonhub and other"]];
// The log axis starts at 1,000 passengers; the few airports below that sit on the baseline.
const LOG_FLOOR = 0.001;
const bars = document.getElementById("bars");
const chartTooltip = document.getElementById("chart-tip");
let chartRows = [];
let chartX = null;

function renderControls() {
  const hubChips = HUB_FILTERS.map(([hub, label]) => renderChip("hub", hub, label, state.hub === hub)).join("");
  const scaleChips = [["linear", "Linear scale"], ["log", "Log scale"]].map(([scale, label]) => renderChip("scale", scale, label, state.scale === scale)).join("");
  const focus = escapeHtml(state.focus);
  const clearChip = state.focus ? renderClearChip(focus, `Clear highlight of ${focus}`) : "";
  return hubChips + `<span class="chip-gap"></span>` + scaleChips + clearChip;
}

/** The chart's size and scales for the rows it will draw. */
function getLayout(rows) {
  const width = Math.max(320, bars.clientWidth);
  const height = Math.max(340, Math.min(620, window.innerHeight - 300));
  const margin = { top: 14, right: 10, bottom: 46, left: 54 };
  const count = rows.length;
  const xScale = d3.scaleBand().domain(d3.range(count)).range([margin.left, width - margin.right]).paddingInner(count <= 90 ? 0.22 : 0);
  const top = d3.max(rows, getPassengers) || 1;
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

  const layout = getLayout(chartRows);
  const { width, height, margin, base } = layout;
  chartX = layout.xScale;
  bars.innerHTML = `<svg class="vchart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img"
      aria-label="Bar chart of ${layout.count} airports ranked by 2025 passengers, ${layout.log ? "log" : "linear"} scale">
    ${renderGridLines(layout)}${renderFound(layout)}${renderBars(layout)}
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
    <span>${place}<br>${traffic}${yearOverYear}</span>`;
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
  } else if ("clear" in button.dataset) {
    state.focus = null;
  } else {
    return;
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
  bars.querySelectorAll(".vbar.on").forEach((bar) => bar.classList.remove("on"));
  if (index < 0) {
    chartTooltip.hidden = true;
    return;
  }
  const airport = chartRows[index];
  bars.querySelector(`.vbar[data-i="${index}"]`).classList.add("on");
  chartTooltip.innerHTML = renderTooltip(airport, index);
  chartTooltip.hidden = false;
  chartTooltip.style.left = Math.max(8, Math.min(event.clientX + 14, window.innerWidth - chartTooltip.offsetWidth - 8)) + "px";
  chartTooltip.style.top = Math.max(8, event.clientY - chartTooltip.offsetHeight - 10) + "px";
});
bars.addEventListener("pointerleave", () => {
  chartTooltip.hidden = true;
  bars.querySelectorAll(".vbar.on").forEach((bar) => bar.classList.remove("on"));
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
