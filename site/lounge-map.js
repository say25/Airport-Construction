/* global d3 */
// Lounge map: airports sized by lounge square footage, with a provider filter and a detail panel.
import * as Filters from "./filters.js";
import * as Basemap from "./basemap.js";
import { escapeHtml, getSafeUrl, formatInteger, renderTile, renderFold, isStacked, renderAirportHead, renderSourceLink } from "./shared.js";
import { LAST_YEAR, TODAY_YEAR, GROUPS, airports, byCode, providers, getYear, load as loadLounges, takePending } from "./lounge-shared.js";

const POSITION_ALL = LAST_YEAR + 1;

const saved = Filters.saved("lounges");
const state = {
  position: TODAY_YEAR, providers: new Set(), selected: null, filtersOpen: saved.filtersOpen ?? !isStacked(),
  closedGroups: Filters.set(saved.closedGroups, GROUPS.map(([kind]) => kind), []),
};
let ready = null;
let zoomScale = 1;

const basemap = Basemap.create({
  svg: "#lounge-map", tooltip: "lounge-tooltip", zoomButtons: "lounge-zoom",
  onZoom: (scale) => {
    zoomScale = scale;
    sizeMarks();
  },
  onLayout: placeDots,
});
const dotLayer = basemap.layer();
const labelLayer = basemap.layer();
const panel = document.getElementById("lounge-panel");
const slider = document.getElementById("lounge-year");
slider.value = Number.isInteger(saved.position) ? saved.position : TODAY_YEAR;
state.position = +slider.value;
const radius = d3.scaleSqrt().domain([0, 150000]).range([5, 30]).clamp(true);

const formatSqft = (sqft) => (sqft >= 1e6 ? (sqft / 1e6).toFixed(2) + "M" : sqft >= 10000 ? Math.round(sqft / 1000) + "K" : formatInteger(Math.round(sqft))) + " sq ft";
const getSlug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const isAll = () => state.position === POSITION_ALL;
const getWhenLabel = () => (isAll() ? "All" : String(state.position));
document.getElementById("lounge-year-out").textContent = getWhenLabel();
slider.setAttribute("aria-valuetext", getWhenLabel());

function isVisible(lounge) {
  if (!state.providers.has(lounge.provider)) {
    return false;
  }
  if (isAll()) {
    return true;
  }
  const year = getYear(lounge);
  // An open lounge with no opening year on record is treated as already there.
  if (year == null) {
    return lounge.status === "open";
  }
  return year <= state.position;
}

const getLounges = (airport) => airport.lounges.filter(isVisible);
/** Space a lounge adds. A replacement's published size is its new total, so the space it replaces comes off. */
const getNetSqft = (lounge) => (lounge.sqft ? Math.max(0, lounge.sqft - (lounge.replaces_sqft || 0)) : 0);

/** Creates the marks once the data is in. */
function setup() {
  const names = providers.map((provider) => provider.name);
  state.providers = Filters.set(saved.providers, names, names);
  Filters.register("lounges", () => ({ position: state.position, providers: [...state.providers], filtersOpen: state.filtersOpen, closedGroups: [...state.closedGroups] }));

  dotLayer.selectAll("circle").data(airports, (airport) => airport.iata).join("circle")
    .attr("class", "lounge-dot")
    .on("click", (event, airport) => select(airport.iata))
    .on("pointerenter pointermove", renderTooltip)
    .on("pointerleave", basemap.hideTooltip);
  labelLayer.selectAll("text").data(airports, (airport) => airport.iata).join("text")
    .attr("class", "airport-label").text((airport) => airport.iata);

  document.getElementById("lounge-status").textContent = "";
}

function placeDots() {
  for (const airport of airports) {
    [airport.x, airport.y] = basemap.projection([airport.lon, airport.lat]);
  }
  dotLayer.selectAll("circle").attr("cx", (airport) => airport.x).attr("cy", (airport) => airport.y);
  renderDots();
}

function sizeMarks() {
  const shrink = Math.pow(zoomScale, 0.62) / basemap.markScale;
  dotLayer.selectAll("circle").attr("r", (airport) => (airport.radius = (airport.loungeCount ? radius(airport.sqft) : 0) / shrink));
  const labelLimit = zoomScale >= 3 ? 500 : zoomScale >= 1.6 ? 40 : 14;
  const labeled = new Set(airports.filter((airport) => airport.loungeCount).sort((left, right) => right.sqft - left.sqft).slice(0, labelLimit).map((airport) => airport.iata));
  labelLayer.selectAll("text")
    .attr("display", (airport) => (airport.loungeCount && (labeled.has(airport.iata) || airport.iata === state.selected) ? null : "none"))
    .style("font-size", 10.5 / zoomScale + "px")
    .style("stroke-width", 3 / zoomScale + "px")
    .attr("x", (airport) => airport.x + airport.radius + 2.5 / zoomScale)
    .attr("y", (airport) => airport.y + 3.5 / zoomScale);
}

function renderDots() {
  for (const airport of airports) {
    const visible = getLounges(airport);
    airport.loungeCount = visible.length;
    airport.sqft = d3.sum(visible, getNetSqft);
    airport.future = visible.some((lounge) => lounge.status !== "open");
  }
  dotLayer.selectAll("circle")
    .sort((left, right) => right.sqft - left.sqft)
    .attr("display", (airport) => (airport.loungeCount ? null : "none"))
    .classed("no-size", (airport) => airport.loungeCount > 0 && !airport.sqft)
    .classed("selected", (airport) => airport.iata === state.selected);
  sizeMarks();
}

function renderTooltip(event, airport) {
  const size = airport.sqft ? formatSqft(airport.sqft) : "size not published";
  basemap.showTooltip(event, `
    <strong>${escapeHtml(airport.iata)} · ${escapeHtml(airport.name)}</strong>
    <span>${airport.loungeCount} lounge${airport.loungeCount > 1 ? "s" : ""} · ${size}</span>`);
}

// ---------- panel ----------

function renderProviderCheck(provider) {
  const name = escapeHtml(provider.name);
  const checked = state.providers.has(provider.name) ? " checked" : "";
  return `
    <label>
      <input type="checkbox" id="prov-${getSlug(provider.name)}" data-provider="${name}"${checked}>
      <span>${name}</span>
      <span class="muted num">${provider.count}</span>
    </label>`;
}

function renderFilters() {
  return GROUPS.map(([kind, label]) => {
    const list = providers.filter((provider) => provider.kind === kind);
    if (!list.length) {
      return "";
    }
    const open = !state.closedGroups.has(kind);
    const shown = list.filter((provider) => state.providers.has(provider.name)).length;
    return `
      <fieldset class="checks">
        <legend>
          <button type="button" class="fold-legend" data-group="${kind}" aria-expanded="${open}">${label}</button>
          ${open ? "" : `<span>${shown} of ${list.length} shown</span>`}
        </legend>
        ${open ? list.map(renderProviderCheck).join("") : ""}
      </fieldset>`;
  }).join("");
}

function renderSources() {
  return `
    <div class="sources">
      <p><b>Lounges:</b> a curated snapshot from issuer and airline lounge pages, airport announcements and travel press, gathered December 2026. Each lounge links to its source.</p>
      <p><b>Size:</b> dots add up published square footage only. Lounges with no published size are counted but add nothing to the dot.</p>
      <p><b>Timeline:</b> an open lounge with no opening year on record is shown in every year.</p>
    </div>`;
}

function getOverviewText() {
  if (isAll()) {
    return { heading: "All lounges, open and announced", note: "Every lounge on record, including announced ones with no opening date." };
  }
  return {
    heading: `Airport lounges in ${state.position}`,
    note: state.position > TODAY_YEAR ? "Lounges open today plus those due to open by this year." : "Lounges that were open by this year.",
  };
}

function renderAirportRow(airport) {
  const code = escapeHtml(airport.iata);
  const size = airport.sqft ? `<b>${formatSqft(airport.sqft)}</b>` : `<span class="muted">no size</span>`;
  return `
    <li>
      <button type="button" data-code="${code}">
        <span class="code">${code}</span>
        <span class="name">${escapeHtml(airport.city)} · ${airport.loungeCount} lounge${airport.loungeCount > 1 ? "s" : ""}</span>
        <span class="meter">${size}</span>
      </button>
    </li>`;
}

function renderOverview() {
  const shown = airports.filter((airport) => airport.loungeCount).sort((left, right) => right.sqft - left.sqft || right.loungeCount - left.loungeCount);
  const lounges = shown.flatMap(getLounges);
  const sized = lounges.filter((lounge) => lounge.sqft);
  const text = getOverviewText();
  const filters = `
    <div class="check-actions">
      <button type="button" class="chip" id="prov-all">Select all</button>
      <button type="button" class="chip" id="prov-none">Clear all</button>
    </div>
    ${renderFilters()}`;
  return `
    <h2>${text.heading}</h2>
    <p class="muted">${text.note}</p>
    <div class="tiles">
      ${renderTile(formatInteger(lounges.length), `lounges at ${shown.length} airports`)}
      ${renderTile(formatSqft(d3.sum(sized, getNetSqft)), `published size, from ${sized.length} lounges`)}
    </div>

    ${renderFold("Lounge providers", `${state.providers.size} of ${providers.length} shown`, state.filtersOpen, filters)}

    <h3>Airports by lounge space</h3>
    <ol class="rank">
      ${shown.map(renderAirportRow).join("") || `<li class="muted">No lounges match this year and these providers.</li>`}
    </ol>
    ${renderSources()}`;
}

function renderLoungeFacts(lounge) {
  const year = getYear(lounge);
  const open = lounge.status === "open";
  const facts = [`<span>${escapeHtml(lounge.provider)}</span>`];
  if (lounge.location) {
    facts.push(`<span>${escapeHtml(lounge.location)}</span>`);
  }
  facts.push(lounge.sqft ? `<span>Size <b>${formatInteger(lounge.sqft)} sq ft</b></span>` : `<span>Size not published</span>`);
  if (lounge.replaces_sqft) {
    facts.push(`<span>Replaces <b>${formatInteger(lounge.replaces_sqft)} sq ft</b> listed here</span>`);
  }
  if (year) {
    facts.push(`<span>${open ? "Opened" : "Opens"} <b>${year}</b></span>`);
  } else if (!open) {
    facts.push(`<span>No opening date</span>`);
  }
  return facts.join("");
}

function renderLounge(lounge) {
  const open = lounge.status === "open";
  const url = getSafeUrl(lounge.source);
  return `
    <article class="project">
      <div class="project-head">
        <h4>${escapeHtml(lounge.name)}</h4>
        <span class="pill ${open ? "completed" : "planned"}">${open ? "Open" : "Announced"}</span>
      </div>
      <div class="facts">${renderLoungeFacts(lounge)}</div>
      ${lounge.note ? `<p>${escapeHtml(lounge.note)}</p>` : ""}
      ${url ? renderSourceLink(url, "Source: ") : ""}
    </article>`;
}

function renderDetail(airport) {
  const lounges = getLounges(airport).slice().sort((left, right) => (right.sqft || 0) - (left.sqft || 0));
  const hidden = airport.lounges.length - lounges.length;
  const unsized = lounges.filter((lounge) => !lounge.sqft).length;
  return `
    <button type="button" class="back" id="lounge-back">← All airports</button>
    ${renderAirportHead(airport)}
    <div class="tiles">
      ${renderTile(lounges.length, `lounge${lounges.length === 1 ? "" : "s"} ${isAll() ? "on record" : "in " + state.position}`)}
      ${renderTile(airport.sqft ? formatSqft(airport.sqft) : "n/a", `published size${unsized ? `, ${unsized} not published` : ""}`)}
    </div>

    <h3>Lounges</h3>
    ${lounges.length ? lounges.map(renderLounge).join("") : `<p class="muted">No lounges here for this year and these providers.</p>`}
    ${hidden ? `<p class="muted small">${hidden} other lounge${hidden > 1 ? "s" : ""} at this airport ${hidden > 1 ? "are" : "is"} hidden by the year or the provider filters.</p>` : ""}
    ${renderSources()}`;
}

function renderPanel(keepScroll) {
  const top = panel.scrollTop;
  const airport = state.selected && byCode.get(state.selected);
  panel.innerHTML = airport ? renderDetail(airport) : renderOverview();
  panel.scrollTop = keepScroll ? top : 0;
}

function select(code) {
  const airport = code && byCode.get(code);
  state.selected = airport ? airport.iata : null;
  renderDots();
  renderPanel();
  if (airport) {
    basemap.flyTo(airport);
  }
}

function refresh() {
  renderDots();
  renderPanel(true);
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
  if (button.id === "lounge-back") {
    return select(null);
  }
  if (button.dataset.group) {
    if (!state.closedGroups.delete(button.dataset.group)) {
      state.closedGroups.add(button.dataset.group);
    }
    return renderPanel(true);
  }
  if (button.id === "prov-all") {
    state.providers = new Set(providers.map((provider) => provider.name));
  } else if (button.id === "prov-none") {
    state.providers = new Set();
  } else {
    return;
  }
  refresh();
});
panel.addEventListener("change", (event) => {
  const checkbox = event.target.closest("input[data-provider]");
  if (!checkbox) {
    return;
  }
  if (checkbox.checked) {
    state.providers.add(checkbox.dataset.provider);
  } else {
    state.providers.delete(checkbox.dataset.provider);
  }
  refresh();
});
slider.addEventListener("input", () => {
  state.position = +slider.value;
  document.getElementById("lounge-year-out").textContent = getWhenLabel();
  slider.setAttribute("aria-valuetext", getWhenLabel());
  refresh();
});

/** Loads the data and the base map together; resolves to false when either could not be loaded. */
async function prepare() {
  try {
    const [ok] = await Promise.all([loadLounges(), basemap.load()]);
    if (ok) {
      setup();
    }
    return ok;
  } catch (error) {
    console.error(error);
    return false;
  }
}

/** Called each time the lounge map becomes visible. */
async function show() {
  const first = !ready;
  ready ??= prepare();
  if (!(await ready)) {
    document.getElementById("lounge-status").textContent = "The lounge data could not be loaded.";
    return;
  }
  basemap.layout();
  if (first || !panel.innerHTML) {
    renderPanel();
  }
  const pending = takePending();
  if (pending) {
    select(pending);
  }
}

export { show, select };
