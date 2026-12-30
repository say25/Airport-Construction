/* global d3 */
// Formatters, small HTML pieces, and the airport data that the views share.
import { getAirlineColor } from "./constants.js";

// Filled in place by load(), so views can hold on to these from the start.
const airports = [];   // busiest first
const byCode = new Map();
const shares = { period: "", airports: {} };

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const getSafeUrl = (url) => (typeof url === "string" && /^https?:\/\//i.test(url) ? url : null);
const formatInteger = d3.format(",");
const formatMillions = (millions) => (millions >= 100 ? millions.toFixed(0) : millions.toFixed(1).replace(/\.0$/, "")) + "M";
const formatPassengers = (millions) => (millions >= 1000 ? (millions / 1000).toFixed(millions % 1000 ? 2 : 0) + "B" : millions >= 1 ? formatMillions(millions) : millions >= 0.001 ? Math.round(millions * 1000) + "K" : "<1K");
const formatPercent = (ratio) => Math.round(ratio * 100) + "%";
const formatMoney = (millions) => (millions >= 1000 ? "$" + (millions / 1000).toFixed(millions >= 10000 ? 0 : 1) + "B" : "$" + formatInteger(Math.round(millions)) + "M");
const getHost = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "source";
  }
};

/** Annual passengers in millions. FAA counts boardings, so total passengers are about twice that. */
const getPassengers = (airport) => (airport.e25 * 2) / 1e6;

const formatShare = (value) => value.toFixed(1) + "%";

/** A toggle chip. The value and label go into the page as given, so escape them first if they come from data. */
const renderChip = (attribute, value, label, pressed) =>
  `<button type="button" class="chip" data-${attribute}="${value}" aria-pressed="${pressed}">${label}</button>`;

/** The chip that shows a view is narrowed to one airport, and clears that when pressed. */
const renderClearChip = (label, description) => `
  <span class="chip-gap"></span>
  <button type="button" class="chip" data-clear aria-pressed="true" aria-label="${description}">${label} ✕</button>`;

const renderTile = (value, label) => `
  <div class="tile">
    <b>${value}</b>
    <span>${label}</span>
  </div>`;

/** A panel section that folds down to its heading and a one-line summary of what is inside. */
const renderFold = (title, summary, open, body) => `
  <details class="fold"${open ? " open" : ""}>
    <summary>
      <h3>${title}</h3>
      <span class="muted small">${summary}</span>
    </summary>
    ${body}
  </details>`;

/** Whether the panel sits under the map instead of beside it; long filter lists start folded there. */
const isStacked = () => matchMedia("(max-width: 860px)").matches;

function renderAirportHead(airport, extra = "") {
  return `
    <div class="airport-head">
      <span class="iata">${escapeHtml(airport.iata)}</span>
      <div>
        <h2>${escapeHtml(airport.name)}</h2>
        <div class="meta">${escapeHtml(airport.city)}, ${escapeHtml(airport.st)}${extra}</div>
      </div>
    </div>`;
}

const renderSourceLink = (url, prefix = "") =>
  `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${prefix}${escapeHtml(getHost(url))}</a>`;

/** Bars for an airport's passenger share by carrier, scaled to the largest share. */
function renderShareBar(row, top) {
  const width = (row.share / top * 100).toFixed(1);
  const color = getAirlineColor(row.carrier) || "var(--muted)";
  return `
    <span class="name">${escapeHtml(row.carrier)}</span>
    <span class="bar"><i style="width:${width}%;background:${color}"></i></span>
    <span class="num">${formatShare(row.share)}</span>`;
}

/** Bars for an airport's passenger share by carrier, scaled to the largest share. */
function renderShareBars(rows) {
  const top = Math.max(...rows.map((row) => row.share));
  return `<div class="hub-shares">${rows.map((row) => renderShareBar(row, top)).join("")}</div>`;
}

/** Fetches one of the site's data files. */
async function getJson(file) {
  const response = await fetch("data/" + file);
  if (!response.ok) {
    throw new Error(file + " " + response.status);
  }
  return response.json();
}

async function load() {
  const [list, projects, grants, shareDoc] = await Promise.all([
    getJson("airports.json"), getJson("projects.json"), getJson("grants.json"), getJson("shares.json"),
  ]);
  Object.assign(shares, shareDoc);

  const projectsByCode = new Map(projects.map((entry) => [entry.iata, entry]));
  const grantByCode = new Map(grants.map((grant) => [grant.iata, grant]));
  const loaded = list.map((airport) => {
    const entry = projectsByCode.get(airport.iata) || projectsByCode.get(airport.id) || {};
    const projectList = entry.projects || [];
    const upcoming = projectList.filter((project) => project.status !== "completed" && project.open_year != null).map((project) => project.open_year);
    return {
      ...airport,
      projects: projectList,
      capNow: entry.airport_capacity_now_map ?? null,
      capFuture: entry.airport_capacity_future_map ?? null,
      capFutureYear: entry.airport_capacity_future_year ?? (upcoming.length ? Math.max(...upcoming) : null),
      capNote: entry.capacity_note || null,
      capSource: getSafeUrl(entry.capacity_source),
      gatesNow: entry.gates_now ?? null,
      gatesAsOf: entry.gates_as_of || null,
      gatesSource: getSafeUrl(entry.gates_source),
      gatesNote: entry.gates_note || null,
      grant: grantByCode.get(airport.iata) || grantByCode.get(airport.id) || null,
    };
  }).filter((airport) => airport.e25 > 0);
  loaded.sort((left, right) => right.e25 - left.e25);
  airports.push(...loaded);
  for (const airport of airports) {
    byCode.set(airport.iata, airport);
  }

}

export {
  airports, byCode, shares, load, getJson,
  escapeHtml, getSafeUrl, getHost, getPassengers,
  formatInteger, formatMillions, formatPassengers, formatPercent, formatMoney, formatShare,
  renderChip, renderClearChip, renderTile, renderFold, isStacked, renderAirportHead, renderSourceLink, renderShareBars,
};
