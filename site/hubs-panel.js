// Airline hub map side panel: the overview with airline checkboxes, and one airport's details.
import { AIRLINE_COLORS } from "./constants.js";
import { escapeHtml, formatPassengers, formatShare, getPassengers, renderTile, renderFold, renderAirportHead, renderShareBars } from "./shared.js";
import { state, airlines, airports, byCode, shares, getShownEntries, getShareText } from "./hubs-state.js";

const panel = document.getElementById("hub-panel");

function renderBadge(entry) {
  const classes = `hub-badge${entry.role === "hub" ? "" : " focus"}`;
  return `<span class="${classes}" style="--c:${AIRLINE_COLORS[entry.code]}">${escapeHtml(entry.code)}</span>`;
}

function renderSources() {
  return `
    <div class="sources">
      <p><b>Hubs:</b> a curated list from each airline's own description of its network, as of 2026. Airlines add and drop hubs, so treat it as a snapshot.</p>
      <p><b>Terms:</b> a filled badge is a hub or main base; an outlined badge is a secondary focus city. Southwest and JetBlue do not use the word hub, so operating bases (Southwest, Frontier, Allegiant) and JetBlue's focus cities are shown as hubs.</p>
      <p><b>Passenger share:</b> each carrier's share of the airport's passengers on US flights, ${escapeHtml(shares.period)}, from the Bureau of Transportation Statistics. It lists the five largest carriers at each airport. Regional airlines count toward the airline they fly for: Envoy to American, Endeavor to Delta, Horizon to Alaska, Mesa to United. SkyWest flies for several airlines and the source does not split it, so it is assigned to Delta at Detroit, Minneapolis and Salt Lake City, to United at Denver and San Francisco, and to American at Phoenix, and left separate at other airports.</p>
      <p><b>Not covered:</b> Spirit, Sun Country, Breeze, Avelo and regional carriers.</p>
    </div>`;
}
const renderAirlineBadge = (airline) => renderBadge({ code: airline.code, role: "hub" });

function renderHubChip(hub) {
  const code = escapeHtml(hub.iata);
  const classes = `chip${hub.role === "hub" ? "" : " dashed"}`;
  const share = hub.share != null ? ` <span class="hub-share">${Math.round(hub.share)}%</span>` : "";
  return `<button type="button" class="${classes}" data-code="${code}" title="${escapeHtml(hub.label)}">${code}${share}</button>`;
}

function renderAirlineHubs(airline) {
  const open = !state.closedAirlines.has(airline.code);
  const hubs = `
      ${airline.note ? `<p class="muted small">${escapeHtml(airline.note)}</p>` : ""}
      <div class="chips">${airline.hubs.map(renderHubChip).join("")}</div>`;
  return `
    <div class="hub-airline">
      <div class="hub-airline-head">
        <button type="button" class="fold-legend" data-group="${escapeHtml(airline.code)}" aria-expanded="${open}">
          ${renderAirlineBadge(airline)}
          <b>${escapeHtml(airline.airline)}</b>
        </button>
        <span class="muted num">${airline.hubs.length}</span>
      </div>
      ${open ? hubs : ""}
    </div>`;
}

function renderAirlineCheck(airline) {
  const checked = state.airlines.has(airline.code) ? " checked" : "";
  return `
    <label>
      <input type="checkbox" data-airline="${escapeHtml(airline.code)}"${checked}>
      ${renderAirlineBadge(airline)}
      <span>${escapeHtml(airline.airline)}</span>
    </label>`;
}

function renderOverview() {
  const shown = airports.filter((airport) => getShownEntries(airport).length);
  const shared = shown.filter((airport) => getShownEntries(airport).length > 1).length;
  const lists = airlines.filter((airline) => state.airlines.has(airline.code)).map(renderAirlineHubs).join("");
  const filters = `
    <div class="check-actions">
      <button type="button" class="chip" id="hub-all">Select all</button>
      <button type="button" class="chip" id="hub-none">Clear all</button>
    </div>
    <fieldset class="checks hub-checks">
      <legend class="visually-hidden">Airlines shown</legend>
      ${airlines.map(renderAirlineCheck).join("")}
    </fieldset>`;
  return `
    <h2>Airline hubs</h2>
    <p class="muted">Where the largest US airlines base their networks. Select an airport for details.</p>
    <div class="tiles">
      ${renderTile(shown.length, `hub airports for ${state.airlines.size} airline${state.airlines.size === 1 ? "" : "s"}`)}
      ${renderTile(shared, "shared by two or more airlines")}
    </div>

    ${renderFold("Airlines", `${state.airlines.size} of ${airlines.length} shown`, state.filtersOpen, filters)}

    <h3>Hubs by airline</h3>
    ${lists || `<p class="muted">No airline selected.</p>`}
    ${renderSources()}`;
}

function renderCarriers(airport) {
  const rows = shares.airports[airport.iata];
  if (!rows) {
    return "";
  }
  return `
    <h3>Passenger share by carrier</h3>
    ${renderShareBars(rows)}
    <p class="muted small">${escapeHtml(shares.period)}. Regional airlines count toward the airline they fly for. SkyWest flies for several, so it is assigned to the hub airline where one dominates and shown under its own name elsewhere.</p>`;
}

/** The regional carriers counted toward an airline's share, such as Envoy toward American. */
function renderRegionals(entry) {
  if (!entry.regional) {
    return "";
  }
  const parts = entry.regional.map((regional) =>
    `<b>${formatShare(regional.share)}</b> on ${escapeHtml(regional.carrier)}${regional.assumed ? " (assigned)" : ""}`);
  return `<span>including ${parts.join(", ")}</span>`;
}

function renderEntryShare(entry) {
  const share = getShareText(entry);
  if (!share) {
    return "";
  }
  return `
    <div class="facts">
      <span>Passenger share <b>${share}</b></span>
      ${renderRegionals(entry)}
    </div>`;
}

function renderEntry(entry) {
  return `
    <article class="project">
      <div class="project-head">
        <h4>${renderBadge(entry)} ${escapeHtml(entry.airline)}</h4>
        <span class="pill">${escapeHtml(entry.label)}</span>
      </div>
      ${renderEntryShare(entry)}
      ${entry.note ? `<p>${escapeHtml(entry.note)}</p>` : ""}
    </article>`;
}

function renderDetail(airport) {
  const entries = getShownEntries(airport);
  const hidden = airport.entries.length - entries.length;
  return `
    <button type="button" class="back" id="hub-back">← All hubs</button>
    ${renderAirportHead(airport)}
    <div class="tiles">
      ${renderTile(entries.length, `airline${entries.length === 1 ? "" : "s"} based here`)}
      ${renderTile(airport.e25 ? formatPassengers(getPassengers(airport)) : "n/a", "passengers in 2025")}
    </div>

    <h3>Airlines</h3>
    ${entries.map(renderEntry).join("") || `<p class="muted">No selected airline has a hub here.</p>`}
    ${hidden ? `<p class="muted small">${hidden} other airline${hidden > 1 ? "s are" : " is"} hidden by the airline filter.</p>` : ""}
    ${airport.offMap ? `<p class="muted small">This airport is outside the area the map covers.</p>` : ""}
    ${renderCarriers(airport)}
    ${renderSources()}`;
}

function renderPanel(keepScroll) {
  const top = panel.scrollTop;
  const airport = state.selected && byCode.get(state.selected);
  panel.innerHTML = airport ? renderDetail(airport) : renderOverview();
  panel.scrollTop = keepScroll ? top : 0;
}

export { panel, renderPanel };
