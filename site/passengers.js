/* global d3 */
// Passenger chart: every airport ranked by 2025 passengers.
import * as Filters from "./filters.js";
import { HUB_LABELS } from "./constants.js";
import { airports, byCode, escapeHtml, formatInteger, formatPassengers, getPassengers } from "./shared.js";

const saved = Filters.saved("passengers");
const state = {
  hub: typeof saved.hub === "string" ? saved.hub : "all",
  scale: typeof saved.scale === "string" ? saved.scale : "linear",
  focus: null,
};
Filters.register("passengers", () => ({ hub: state.hub, scale: state.scale }));

const HUB_FILTERS = [["all", "All airports"], ["L", "Large hubs"], ["M", "Medium hubs"], ["S", "Small hubs"], ["other", "Nonhub and other"]];
const bars = document.getElementById("bars");
const chartTooltip = document.getElementById("chart-tip");
let chartRows = [];
let chartX = null;

function renderChart() {
  document.getElementById("hub-filter").innerHTML =
    HUB_FILTERS.map(([hub, label]) =>
      `<button type="button" class="chip" data-hub="${hub}" aria-pressed="${state.hub === hub}">${label}</button>`).join("") +
    `<span class="chip-gap"></span>` +
    [["linear", "Linear scale"], ["log", "Log scale"]].map(([scale, label]) =>
      `<button type="button" class="chip" data-scale="${scale}" aria-pressed="${state.scale === scale}">${label}</button>`).join("") +
    (state.focus ? `<span class="chip-gap"></span><button type="button" class="chip" data-clear aria-pressed="true" aria-label="Clear highlight of ${escapeHtml(state.focus)}">${escapeHtml(state.focus)} ✕</button>` : "");

  const inHub = (airport) => state.hub === "all" || (state.hub === "other" ? !"LMS".includes(airport.hub) : airport.hub === state.hub);
  if (state.focus && !inHub(byCode.get(state.focus))) {
    state.hub = "all";
    return renderChart();
  }
  const rows = chartRows = airports.filter(inHub);
  const total = d3.sum(rows, getPassengers);
  document.getElementById("chart-count").textContent =
    `${formatInteger(rows.length)} airports, ${total >= 1000 ? (total / 1000).toFixed(2) + " billion" : formatPassengers(total)} passengers in total.` +
    (state.scale === "log" ? " On a log scale each gridline is ten times the one below." : "");

  const width = Math.max(320, bars.clientWidth);
  const height = Math.max(340, Math.min(620, window.innerHeight - 300));
  const margin = { top: 14, right: 10, bottom: 46, left: 54 };
  const count = rows.length;
  const xScale = chartX = d3.scaleBand().domain(d3.range(count)).range([margin.left, width - margin.right]).paddingInner(count <= 90 ? 0.22 : 0);
  const top = d3.max(rows, getPassengers) || 1;
  const log = state.scale === "log";
  // The log axis starts at 1,000 passengers; the few airports below that sit on the baseline.
  const floor = 0.001;
  const yScale = log
    ? d3.scaleLog().domain([floor, top]).range([height - margin.bottom, margin.top]).nice().clamp(true)
    : d3.scaleLinear().domain([0, top]).range([height - margin.bottom, margin.top]).nice(5);
  const ticks = log
    ? d3.range(Math.round(Math.log10(yScale.domain()[0])), Math.round(Math.log10(yScale.domain()[1])) + 1).map((exponent) => Math.pow(10, exponent))
    : yScale.ticks(5);
  const base = yScale.range()[0];
  const barWidth = Math.max(1, xScale.bandwidth());
  const cornerRadius = barWidth >= 8 ? 3 : 0;

  const grid = ticks.map((tick) => `<line class="grid" x1="${margin.left}" x2="${width - margin.right}" y1="${yScale(tick)}" y2="${yScale(tick)}"></line>
    <text class="tick" x="${margin.left - 8}" y="${yScale(tick) + 3.5}" text-anchor="end">${tick === 0 ? "0" : formatPassengers(tick)}</text>`).join("");
  const marks = rows.map((airport, index) => {
    const barTop = yScale(Math.max(getPassengers(airport), log ? floor : 0));
    const barHeight = Math.max(1, base - barTop);
    return `<rect class="vbar${airport.iata === state.focus ? " found" : ""}" data-i="${index}" x="${xScale(index)}" y="${base - barHeight}" width="${barWidth}" height="${barHeight}" rx="${Math.min(cornerRadius, barHeight)}"></rect>`;
  }).join("");
  let xLabels;
  if (xScale.step() >= 22) {
    xLabels = rows.map((airport, index) => `<text class="tick" x="${xScale(index) + barWidth / 2}" y="${base + 15}" text-anchor="middle">${escapeHtml(airport.iata)}</text>`).join("");
  } else {
    const every = count > 300 ? 100 : count > 120 ? 50 : 25;
    const labeled = [0].concat(d3.range(every - 1, count, every));
    xLabels = labeled.map((index) => `<text class="tick" x="${xScale(index) + barWidth / 2}" y="${base + 15}" text-anchor="${index === 0 ? "start" : "middle"}">#${index + 1}</text>`).join("");
  }
  const focusIndex = rows.findIndex((airport) => airport.iata === state.focus);
  let found = "";
  if (focusIndex >= 0) {
    const airport = rows[focusIndex];
    const centerX = xScale(focusIndex) + barWidth / 2;
    const anchor = centerX > width - 170 ? "end" : centerX < margin.left + 90 ? "start" : "middle";
    found = `<line class="found-line" x1="${centerX}" x2="${centerX}" y1="${margin.top + 16}" y2="${base}"></line>
      <text class="found-label" x="${centerX}" y="${margin.top + 11}" text-anchor="${anchor}">#${focusIndex + 1} · ${escapeHtml(airport.iata)} · ${formatPassengers(getPassengers(airport))} passengers</text>`;
  }
  bars.innerHTML = `<svg class="vchart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img"
      aria-label="Bar chart of ${count} airports ranked by 2025 passengers, ${log ? "log" : "linear"} scale">
    ${grid}${found}${marks}
    <line class="axis" x1="${margin.left}" x2="${width - margin.right}" y1="${base}" y2="${base}"></line>
    ${xLabels}
    <text class="axis-title" x="${(margin.left + width - margin.right) / 2}" y="${height - 6}" text-anchor="middle">Airports ranked by 2025 passengers, largest first</text>
    <rect class="hit" x="${margin.left}" y="${margin.top}" width="${width - margin.left - margin.right}" height="${base - margin.top + 20}"></rect>
  </svg>`;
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
  const yearOverYear = airport.e24 ? (airport.e25 / airport.e24 - 1) * 100 : null;
  chartTooltip.innerHTML = `<strong>#${index + 1} · ${escapeHtml(airport.iata)} · ${escapeHtml(airport.name)}</strong>
    <span>${escapeHtml(airport.city)}, ${escapeHtml(airport.st)} · ${HUB_LABELS[airport.hub] || ""}<br>${formatInteger(airport.e25 * 2)} passengers in 2025 (${formatInteger(airport.e25)} boardings)${yearOverYear == null ? "" : `<br>${yearOverYear >= 0 ? "+" : "−"}${Math.abs(yearOverYear).toFixed(1)}% from 2024`}</span>`;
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
