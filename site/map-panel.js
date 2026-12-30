/* global d3 */
// Construction map side panel: the overview with ranked lists, and one airport's details.
import { LAST_YEAR, STATUS_LABELS, HUB_LABELS } from "./constants.js";
import {
  airports, byCode, shares, escapeHtml, formatInteger, formatMillions, formatPassengers, formatPercent, formatMoney,
  getPassengers, getSafeUrl, renderChip, renderTile, renderAirportHead, renderSourceLink, renderShareBars,
} from "./shared.js";
import { TYPE_LABELS, state, getTypedProjects, getProjects, getPhase, getCapacityAt, getStrainAt, getStrainClass } from "./map-state.js";

const panel = document.getElementById("panel");
const strainColor = d3.scaleLinear()
  .domain([0.6, 0.8, 1.0, 1.2])
  .range(["#37c2b0", "#b9c257", "#f1b445", "#ff5c5c"])
  .clamp(true);

function renderPanel() {
  const airport = state.selected && byCode.get(state.selected);
  panel.innerHTML = airport ? renderDetail(airport) : renderOverview();
  panel.scrollTop = 0;
}

function renderSources() {
  return `
    <div class="sources">
      <p><b>Passengers:</b> FAA commercial service enplanements for calendar years 2019, 2024 and 2025. Total passengers are estimated as twice boardings.</p>
      <p><b>Capacity and projects:</b> a curated snapshot from airport authorities, master plans and news reports, gathered December 2026. Each project links to its source. Airports without a published design capacity are shown in gray.</p>
      <p><b>Grants:</b> FAA Airport Terminal Program award announcements.</p>
      <p><b>Locations:</b> OurAirports. <b>Map shapes:</b> US Census Bureau and Natural Earth.</p>
    </div>`;
}

/** The overview's wording for the slider's three modes: one year, later, or everything. */
function getOverviewText() {
  return {
    year: {
      heading: `The build out in ${state.year}`,
      countLabel: `projects under construction in ${state.year}`,
      listNote: `Projects under construction in ${state.year}, by reported cost. A project appears from the year work starts through the year it opens.`,
    },
    later: {
      heading: `Planned for ${LAST_YEAR} or later`,
      countLabel: "projects with no construction start date",
      listNote: `Planned projects with no construction start date, or one after ${LAST_YEAR}, by reported cost.`,
    },
    all: {
      heading: "All tracked projects",
      countLabel: "projects tracked, at any stage",
      listNote: "Every tracked project, by reported cost. The dot shows status today: open, under construction, or planned.",
    },
  }[state.mode];
}

function renderAirportRow(airport) {
  const code = escapeHtml(airport.iata);
  return `
    <li>
      <button type="button" data-code="${code}">
        <span class="code">${code}</span>
        <span class="name">${escapeHtml(airport.city)} · ${escapeHtml(airport.name)}</span>
        <span class="pax">${formatPassengers(getPassengers(airport))}</span>
      </button>
    </li>`;
}

function renderAirportRows() {
  const shown = state.onlyProjects ? airports.filter((airport) => getProjects(airport).length || getStrainAt(airport, state.year) != null) : airports;
  const rows = shown.slice().sort((left, right) => right.e25 - left.e25).map(renderAirportRow).join("");
  return `
    <li class="rank-head" aria-hidden="true">
      <span></span>
      <span>Airport</span>
      <span>2025 pax</span>
    </li>
    ${rows}`;
}

function renderProjectRow({ airport, project }) {
  const code = escapeHtml(airport.iata);
  const phase = getPhase(project);
  const cost = project.cost_usd_m ? `<b>${formatMoney(project.cost_usd_m)}</b>` : `<span class="muted">no cost</span>`;
  return `
    <li>
      <button type="button" data-code="${code}">
        <span class="code">${code}</span>
        <span class="name">${escapeHtml(project.name)}</span>
        <span class="meter">
          ${cost}
          <i class="status-dot ${phase}" title="${STATUS_LABELS[phase]}"></i>
        </span>
      </button>
    </li>`;
}

function renderProjectRows(tracked) {
  return tracked.flatMap((airport) => getProjects(airport).filter((project) => !project.program).map((project) => ({ airport, project })))
    .sort((left, right) => (right.project.cost_usd_m || 0) - (left.project.cost_usd_m || 0))
    .map(renderProjectRow).join("");
}

function renderOverviewTiles(tracked, text) {
  const projects = tracked.flatMap((airport) => getProjects(airport)).filter((project) => !project.program);
  const cost = d3.sum(projects, (project) => project.cost_usd_m || 0);
  const withCapacity = airports.filter((airport) => getStrainAt(airport, state.year) != null);
  const over = withCapacity.filter((airport) => getStrainAt(airport, state.year) >= 1);
  return `
    <div class="tiles">
      ${renderTile(formatInteger(airports.length), "commercial airports mapped")}
      ${renderTile(projects.length, text.countLabel)}
      ${renderTile(cost ? formatMoney(cost) : "n/a", "reported cost of those projects")}
      <div class="tile ${over.length ? "alert" : ""}">
        <b>${over.length} <small class="muted">of ${withCapacity.length}</small></b>
        <span>at or over designed capacity</span>
      </div>
    </div>`;
}

function renderRankedLists(tracked, text) {
  const showProjects = state.list === "projects";
  const rows = showProjects ? renderProjectRows(tracked) : renderAirportRows();
  const note = showProjects
    ? `${text.listNote} Whole-airport programs and long-range plans are left out because they overlap these projects; they still appear on each airport's page.`
    : "2025 passengers, largest first, estimated as twice FAA boardings. Select an airport for details.";
  return `
    <h3>Ranked lists</h3>
    <div class="tabs" role="group" aria-label="Choose a list">
      <button type="button" class="tab" data-list="airports" aria-pressed="${!showProjects}">Airports by passengers</button>
      <button type="button" class="tab" data-list="projects" aria-pressed="${showProjects}">Projects by cost</button>
    </div>
    <p class="muted small">${note}</p>
    <ol class="rank">
      ${rows || `<li class="muted">Nothing matches these filters.</li>`}
    </ol>`;
}

function renderOverview() {
  const tracked = airports.filter((airport) => getProjects(airport).length);
  const text = getOverviewText();
  const typeChips = Object.entries(TYPE_LABELS).map(([type, label]) => renderChip("type", type, label, state.types.has(type))).join("");
  return `
    <h2>${text.heading}</h2>
    <p class="muted">Where US airports are adding capacity, and which are running past what they were designed for.</p>
    ${renderOverviewTiles(tracked, text)}

    <h3>Project types</h3>
    <div class="chips">
      ${typeChips}
      <button type="button" class="chip" id="only-projects" aria-pressed="${state.onlyProjects}">Hide airports without projects</button>
    </div>

    ${renderRankedLists(tracked, text)}
    ${renderSources()}`;
}

function renderStrainPill(strain) {
  const label = strain >= 1 ? "Over designed capacity" : strain >= 0.85 ? "Near capacity" : "Room to grow";
  return `<span class="pill ${getStrainClass(strain)}">${label}</span>`;
}

const renderNote = (note, source) =>
  `<p class="muted small">${escapeHtml(note || "")}${source ? ` ${renderSourceLink(source)}` : ""}</p>`;

/** Passengers as a bar against markers for today's and the planned designed capacity. */
function renderBullet(airport, passengers, strain) {
  const { capNow, capFuture } = airport;
  const max = Math.max(passengers, capNow || 0, capFuture || 0) * 1.12;
  const getOffset = (value) => (value / max * 100).toFixed(1) + "%";
  const renderMark = (kind, value, label) => `<div class="mark ${kind}" style="left:${getOffset(value)}"><span>${label}</span></div>`;
  const futureLabel = capFuture == null ? "" : airport.capFutureYear ? `${formatMillions(capFuture)} by ${airport.capFutureYear}` : `${formatMillions(capFuture)} planned`;
  const color = strain != null ? strainColor(strain) : "var(--unknown)";
  return `
    <div class="bullet" role="img" aria-label="Passengers compared with designed capacity">
      <div class="track"></div>
      <div class="fill" style="width:${getOffset(passengers)};background:${color}"></div>
      ${capNow != null ? renderMark("now", capNow, `${formatMillions(capNow)} today`) : ""}
      ${capFuture != null ? renderMark("future", capFuture, futureLabel) : ""}
    </div>`;
}

function renderCapacity(airport) {
  const passengers = getPassengers(airport);
  const capacity = getCapacityAt(airport, state.year);
  if (capacity == null && airport.capFuture == null) {
    return `
      <div class="capacity">
        <div class="headline">
          <b>${formatMillions(passengers)}</b>
          <span class="muted">passengers in 2025</span>
        </div>
        <p class="muted small">No published design capacity found for this airport, so strain is not rated.</p>
      </div>`;
  }
  const strain = capacity ? passengers / capacity : null;
  const against = capacity ? ` against ${formatMillions(capacity)} of designed capacity in ${state.year}` : "";
  return `
    <div class="capacity">
      <div class="headline">
        <b>${strain != null ? formatPercent(strain) : "n/a"}</b>
        ${strain != null ? renderStrainPill(strain) : ""}
      </div>
      <div class="muted small">${formatMillions(passengers)} passengers in 2025${against}</div>
      ${renderBullet(airport, passengers, strain)}
      ${airport.capNote ? renderNote(airport.capNote, airport.capSource) : ""}
    </div>`;
}

const renderGateRow = (project) => `
  <dt>${escapeHtml(project.name)}${project.open_year ? ` · ${project.open_year}` : ""}</dt>
  <dd class="up">+${project.gates_added}</dd>`;

/** Gates open today plus the gates that projects not yet open will add. Independent of the slider. */
function renderGates(airport) {
  const coming = airport.projects.filter((project) => !project.program && project.status !== "completed" && project.gates_added > 0)
    .sort((left, right) => (left.open_year ?? 9999) - (right.open_year ?? 9999));
  if (airport.gatesNow == null && !coming.length) {
    return "";
  }
  const asOf = airport.gatesAsOf ? ` <span class="small">(${escapeHtml(airport.gatesAsOf)})</span>` : "";
  const today = airport.gatesNow != null ? formatInteger(airport.gatesNow) : `<span class="muted">not found</span>`;
  const after = airport.gatesNow + d3.sum(coming, (project) => project.gates_added);
  const total = coming.length && airport.gatesNow != null ? `
      <dt><b>After tracked projects</b></dt>
      <dd><b>${formatInteger(after)}</b></dd>` : "";
  return `
    <h3>Gates</h3>
    <dl class="kv">
      <dt>Gates today${asOf}</dt>
      <dd>${today}</dd>
      ${coming.map(renderGateRow).join("")}
      ${total}
    </dl>
    ${airport.gatesNote || airport.gatesSource ? renderNote(airport.gatesNote, airport.gatesSource) : ""}`;
}

function renderChange(now, then) {
  if (!now || !then) {
    return `<span class="muted">n/a</span>`;
  }
  const change = now / then - 1;
  return `<span class="${change >= 0 ? "up" : "down"}">${change >= 0 ? "+" : "−"}${Math.abs(change * 100).toFixed(1)}%</span>`;
}

function renderTraffic(airport) {
  return `
    <h3>Traffic</h3>
    <dl class="kv">
      <dt>Boardings, 2025</dt>
      <dd>${formatInteger(airport.e25)}</dd>
      <dt>Change from 2024</dt>
      <dd>${renderChange(airport.e25, airport.e24)}</dd>
      <dt>Change from 2019</dt>
      <dd>${renderChange(airport.e25, airport.e19)}</dd>
    </dl>`;
}

const renderAward = (award) => `
  <dt>FY${escapeHtml(award.fy)}${award.purpose ? ` · ${escapeHtml(award.purpose)}` : ""}</dt>
  <dd>${formatMoney(award.usd_m)}</dd>`;

function renderGrants(airport) {
  const grant = airport.grant;
  if (!grant) {
    return "";
  }
  return `
    <h3>Federal terminal grants</h3>
    <dl class="kv">
      <dt>Airport Terminal Program total</dt>
      <dd>${formatMoney(grant.atp_total_usd_m)}</dd>
      ${(grant.awards || []).map(renderAward).join("")}
    </dl>`;
}

function renderProjectFacts(project) {
  const facts = [`<span>${project.program ? "Whole-airport program" : escapeHtml(TYPE_LABELS[project.type] || TYPE_LABELS.other)}</span>`];
  if (project.start_year && project.open_year) {
    facts.push(`<span>Construction <b>${project.start_year}–${project.open_year}</b></span>`);
  } else if (project.start_year) {
    facts.push(`<span>Construction from <b>${project.start_year}</b></span>`);
  } else if (project.open_year) {
    facts.push(`<span>${project.status === "completed" ? "Opened" : "Opens"} <b>${project.open_year}</b></span>`);
  } else if (project.status === "planned") {
    facts.push(`<span>No start date</span>`);
  }
  if (project.cost_usd_m) {
    facts.push(`<span>Cost <b>${formatMoney(project.cost_usd_m)}</b></span>`);
  }
  if (project.gates_added) {
    facts.push(`<span>Gates <b>+${project.gates_added}</b></span>`);
  }
  return facts.join("");
}

function renderCapacityChange(project) {
  if (project.capacity_after_map == null) {
    return "";
  }
  const before = project.capacity_before_map != null ? `${formatMillions(project.capacity_before_map)} → ` : "to ";
  return `<div class="cap">Designed capacity ${before}<b>${formatMillions(project.capacity_after_map)}</b> passengers a year</div>`;
}

function renderProject(project) {
  const phase = getPhase(project);
  const url = getSafeUrl(project.source);
  return `
    <article class="project">
      <div class="project-head">
        <h4>${escapeHtml(project.name)}</h4>
        <span class="pill ${phase}">${STATUS_LABELS[phase]}</span>
      </div>
      <div class="facts">${renderProjectFacts(project)}</div>
      ${renderCapacityChange(project)}
      ${project.summary ? `<p>${escapeHtml(project.summary)}</p>` : ""}
      ${url ? renderSourceLink(url, "Source: ") : ""}
    </article>`;
}

function renderShares(airport) {
  const rows = shares.airports[airport.iata];
  if (!rows) {
    return "";
  }
  return `
    <h3>Passenger share by airline</h3>
    ${renderShareBars(rows)}
    <p class="muted small">${escapeHtml(shares.period)}, five largest airlines. Regional airlines count toward the airline they fly for where that is known.</p>`;
}

function renderProjects(airport) {
  const projects = getProjects(airport).slice().sort((left, right) => !!left.program - !!right.program || (right.cost_usd_m || 0) - (left.cost_usd_m || 0));
  if (projects.length) {
    return projects.map(renderProject).join("");
  }
  return `<p class="muted">${airport.projects.length ? "Nothing here for this slider position and these project types." : "No major projects tracked at this airport yet."}</p>`;
}

function renderDetail(airport) {
  const others = getTypedProjects(airport).length - getProjects(airport).length;
  const title = { year: `Under construction in ${state.year}`, later: `Planned for ${LAST_YEAR} or later`, all: "All projects" }[state.mode];
  return `
    <button type="button" class="back" id="back">← All airports</button>
    ${renderAirportHead(airport, ` · ${HUB_LABELS[airport.hub] || ""}`)}

    <h3>Capacity strain</h3>
    ${renderCapacity(airport)}

    ${renderTraffic(airport)}

    ${renderShares(airport)}

    ${renderGates(airport)}

    ${renderGrants(airport)}

    <h3>${title}</h3>
    ${renderProjects(airport)}
    ${others ? `<p class="muted small">${others} other project${others > 1 ? "s" : ""} at this airport fall${others > 1 ? "" : "s"} outside this slider position. Move the slider to All to see every project.</p>` : ""}
    ${renderSources()}`;
}

export { panel, renderPanel };
