// Airline hub map side panel: the overview with airline checkboxes, and one airport's details.
import { AIRLINE_COLORS, getAirlineColor } from "./constants.js";
import { escapeHtml, formatPassengers, getPassengers } from "./shared.js";
import { state, airlines, airports, byCode, shares, getShownEntries, formatShare, getShareText } from "./hubs-state.js";

const panel = document.getElementById("hub-panel");

const renderBadge = (entry) => `<span class="hub-badge${entry.role === "hub" ? "" : " focus"}" style="--c:${AIRLINE_COLORS[entry.code]}">${escapeHtml(entry.code)}</span>`;

function renderSources() {
  return `<div class="sources">
    <p><b>Hubs:</b> a curated list from each airline's own description of its network, as of 2026. Airlines add and drop hubs, so treat it as a snapshot.</p>
    <p><b>Terms:</b> a filled badge is a hub or main base; an outlined badge is a secondary focus city. Southwest and JetBlue do not use the word hub, so operating bases (Southwest, Frontier, Allegiant) and JetBlue's focus cities are shown as hubs.</p>
    <p><b>Passenger share:</b> each carrier's share of the airport's passengers on US flights, ${escapeHtml(shares.period)}, from the Bureau of Transportation Statistics. It lists the five largest carriers at each airport. Regional airlines count toward the airline they fly for: Envoy to American, Endeavor to Delta, Horizon to Alaska, Mesa to United. SkyWest flies for several airlines and the source does not split it, so it is assigned to Delta at Detroit, Minneapolis and Salt Lake City, to United at Denver and San Francisco, and to American at Phoenix, and left separate at other airports.</p>
    <p><b>Not covered:</b> Spirit, Sun Country, Breeze, Avelo and regional carriers.</p>
  </div>`;
}

function renderOverview() {
  const shown = airports.filter((airport) => getShownEntries(airport).length);
  const shared = shown.filter((airport) => getShownEntries(airport).length > 1).length;
  const lists = airlines.filter((airline) => state.airlines.has(airline.code)).map((airline) => `
    <div class="hub-airline">
      <div class="hub-airline-head">${renderBadge({ code: airline.code, role: "hub" })}<b>${escapeHtml(airline.airline)}</b><span class="muted num">${airline.hubs.length}</span></div>
      ${airline.note ? `<p class="muted small">${escapeHtml(airline.note)}</p>` : ""}
      <div class="chips">${airline.hubs.map((hub) =>
        `<button type="button" class="chip${hub.role === "hub" ? "" : " dashed"}" data-code="${escapeHtml(hub.iata)}" title="${escapeHtml(hub.label)}">${escapeHtml(hub.iata)}${hub.share != null ? ` <span class="hub-share">${Math.round(hub.share)}%</span>` : ""}</button>`).join("")}</div>
    </div>`).join("");
  return `
    <h2>Airline hubs</h2>
    <p class="muted">Where the largest US airlines base their networks. Select an airport for details.</p>
    <div class="tiles">
      <div class="tile"><b>${shown.length}</b><span>hub airports for ${state.airlines.size} airline${state.airlines.size === 1 ? "" : "s"}</span></div>
      <div class="tile"><b>${shared}</b><span>shared by two or more airlines</span></div>
    </div>
    <h3>Airlines</h3>
    <div class="check-actions"><button type="button" class="chip" id="hub-all">Select all</button><button type="button" class="chip" id="hub-none">Clear all</button></div>
    <fieldset class="checks hub-checks"><legend class="visually-hidden">Airlines shown</legend>${airlines.map((airline) =>
      `<label><input type="checkbox" data-airline="${escapeHtml(airline.code)}"${state.airlines.has(airline.code) ? " checked" : ""}>
        ${renderBadge({ code: airline.code, role: "hub" })}<span>${escapeHtml(airline.airline)}</span></label>`).join("")}</fieldset>
    <h3>Hubs by airline</h3>
    ${lists || `<p class="muted">No airline selected.</p>`}
    ${renderSources()}`;
}

function renderCarriers(airport) {
  const rows = shares.airports[airport.iata];
  if (!rows) {
    return "";
  }
  const top = Math.max(...rows.map((row) => row.share));
  return `<h3>Passenger share by carrier</h3>
    <div class="hub-shares">${rows.map((row) => `
      <span class="name">${escapeHtml(row.carrier)}</span>
      <span class="bar"><i style="width:${(row.share / top * 100).toFixed(1)}%;background:${getAirlineColor(row.carrier) || "var(--muted)"}"></i></span>
      <span class="num">${formatShare(row.share)}</span>`).join("")}</div>
    <p class="muted small">${escapeHtml(shares.period)}. Regional airlines count toward the airline they fly for. SkyWest flies for several, so it is assigned to the hub airline where one dominates and shown under its own name elsewhere.</p>`;
}

function renderDetail(airport) {
  const entries = getShownEntries(airport);
  const hidden = airport.entries.length - entries.length;
  return `
    <button type="button" class="back" id="hub-back">← All hubs</button>
    <div class="airport-head">
      <span class="iata">${escapeHtml(airport.iata)}</span>
      <div><h2>${escapeHtml(airport.name)}</h2><div class="meta">${escapeHtml(airport.city)}, ${escapeHtml(airport.st)}</div></div>
    </div>
    <div class="tiles">
      <div class="tile"><b>${entries.length}</b><span>airline${entries.length === 1 ? "" : "s"} based here</span></div>
      <div class="tile"><b>${airport.e25 ? formatPassengers(getPassengers(airport)) : "n/a"}</b><span>passengers in 2025</span></div>
    </div>
    <h3>Airlines</h3>
    ${entries.map((entry) => `<article class="project">
      <div class="project-head"><h4>${renderBadge(entry)} ${escapeHtml(entry.airline)}</h4><span class="pill">${escapeHtml(entry.label)}</span></div>
      ${getShareText(entry) ? `<div class="facts"><span>Passenger share <b>${getShareText(entry)}</b></span>${entry.regional ? `<span>including ${entry.regional.map((regional) => `<b>${formatShare(regional.share)}</b> on ${escapeHtml(regional.carrier)}${regional.assumed ? " (assigned)" : ""}`).join(", ")}</span>` : ""}</div>` : ""}
      ${entry.note ? `<p>${escapeHtml(entry.note)}</p>` : ""}
    </article>`).join("") || `<p class="muted">No selected airline has a hub here.</p>`}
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
