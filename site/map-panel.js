/* global d3 */
// Construction map side panel: the overview with ranked lists, and one airport's details.
import { LAST_YEAR, STATUS_LABELS, HUB_LABELS, getAirlineColor } from "./constants.js";
import { airports, byCode, shares, escapeHtml, formatInteger, formatMillions, formatPassengers, formatPercent, formatMoney, getHost, getPassengers, getSafeUrl } from "./shared.js";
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
  return `<div class="sources">
    <p><b>Passengers:</b> FAA commercial service enplanements for calendar years 2019, 2024 and 2025. Total passengers are estimated as twice boardings.</p>
    <p><b>Capacity and projects:</b> a curated snapshot from airport authorities, master plans and news reports, gathered December 2026. Each project links to its source. Airports without a published design capacity are shown in gray.</p>
    <p><b>Grants:</b> FAA Airport Terminal Program award announcements.</p>
    <p><b>Locations:</b> OurAirports. <b>Map shapes:</b> US Census Bureau and Natural Earth.</p>
  </div>`;
}

function renderOverview() {
  const tracked = airports.filter((airport) => getProjects(airport).length);
  const allProjects = tracked.flatMap((airport) => getProjects(airport)).filter((project) => !project.program);
  const cost = d3.sum(allProjects, (project) => project.cost_usd_m || 0);
  const withCapacity = airports.filter((airport) => getStrainAt(airport, state.year) != null);
  const over = withCapacity.filter((airport) => getStrainAt(airport, state.year) >= 1);
  const heading = { year: `The build out in ${state.year}`, later: `Planned for ${LAST_YEAR} or later`, all: "All tracked projects" }[state.mode];
  const countLabel = {
    year: `projects under construction in ${state.year}`,
    later: "projects with no construction start date",
    all: "projects tracked, at any stage",
  }[state.mode];
  const listNote = {
    year: `Projects under construction in ${state.year}, by reported cost. A project appears from the year work starts through the year it opens.`,
    later: `Planned projects with no construction start date, or one after ${LAST_YEAR}, by reported cost.`,
    all: "Every tracked project, by reported cost. The dot shows status today: open, under construction, or planned.",
  }[state.mode];

  const shown = state.onlyProjects ? airports.filter((airport) => getProjects(airport).length || getStrainAt(airport, state.year) != null) : airports;
  const byPassengers = shown.slice().sort((left, right) => right.e25 - left.e25);
  const airportRows = `<li class="rank-head" aria-hidden="true"><span></span><span>Airport</span><span>2025 pax</span></li>` +
    byPassengers.map((airport) => `<li><button type="button" data-code="${escapeHtml(airport.iata)}">
      <span class="code">${escapeHtml(airport.iata)}</span><span class="name">${escapeHtml(airport.city)} · ${escapeHtml(airport.name)}</span>
      <span class="pax">${formatPassengers(getPassengers(airport))}</span>
    </button></li>`).join("");

  const priced = tracked.flatMap((airport) => getProjects(airport).filter((project) => !project.program).map((project) => ({ airport, project })))
    .sort((left, right) => (right.project.cost_usd_m || 0) - (left.project.cost_usd_m || 0));
  const projectRows = priced.map(({ airport, project }) => `<li><button type="button" data-code="${escapeHtml(airport.iata)}">
      <span class="code">${escapeHtml(airport.iata)}</span><span class="name">${escapeHtml(project.name)}</span>
      <span class="meter">${project.cost_usd_m ? `<b>${formatMoney(project.cost_usd_m)}</b>` : `<span class="muted">no cost</span>`}<i class="status-dot ${getPhase(project)}" title="${STATUS_LABELS[getPhase(project)]}"></i></span>
    </button></li>`).join("");

  const showProjects = state.list === "projects";
  const rows = showProjects ? projectRows : airportRows;

  const chips = Object.entries(TYPE_LABELS).map(([type, label]) =>
    `<button type="button" class="chip" data-type="${type}" aria-pressed="${state.types.has(type)}">${label}</button>`).join("");

  return `
    <h2>${heading}</h2>
    <p class="muted">Where US airports are adding capacity, and which are running past what they were designed for.</p>
    <div class="tiles">
      <div class="tile"><b>${formatInteger(airports.length)}</b><span>commercial airports mapped</span></div>
      <div class="tile"><b>${allProjects.length}</b><span>${countLabel}</span></div>
      <div class="tile"><b>${cost ? formatMoney(cost) : "n/a"}</b><span>reported cost of those projects</span></div>
      <div class="tile ${over.length ? "alert" : ""}"><b>${over.length} <small class="muted">of ${withCapacity.length}</small></b><span>at or over designed capacity</span></div>
    </div>

    <h3>Project types</h3>
    <div class="chips">${chips}
      <button type="button" class="chip" id="only-projects" aria-pressed="${state.onlyProjects}">Hide airports without projects</button>
    </div>

    <h3>Ranked lists</h3>
    <div class="tabs" role="group" aria-label="Choose a list">
      <button type="button" class="tab" data-list="airports" aria-pressed="${!showProjects}">Airports by passengers</button>
      <button type="button" class="tab" data-list="projects" aria-pressed="${showProjects}">Projects by cost</button>
    </div>
    <p class="muted small">${showProjects
      ? `${listNote} Whole-airport programs and long-range plans are left out because they overlap these projects; they still appear on each airport's page.`
      : `2025 passengers, largest first, estimated as twice FAA boardings. Select an airport for details.`}</p>
    <ol class="rank">${rows || `<li class="muted">Nothing matches these filters.</li>`}</ol>
    ${renderSources()}`;
}

function renderCapacity(airport) {
  const { capNow, capFuture } = airport;
  const passengers = getPassengers(airport);
  const capacity = getCapacityAt(airport, state.year);
  if (capacity == null && capFuture == null) {
    return `<div class="capacity"><div class="headline"><b>${formatMillions(passengers)}</b><span class="muted">passengers in 2025</span></div>
      <p class="muted small">No published design capacity found for this airport, so strain is not rated.</p></div>`;
  }
  const strain = capacity ? passengers / capacity : null;
  const max = Math.max(passengers, capNow || 0, capFuture || 0) * 1.12;
  const getOffset = (value) => (value / max * 100).toFixed(1) + "%";
  const futureLabel = capFuture == null ? "" : airport.capFutureYear ? `${formatMillions(capFuture)} by ${airport.capFutureYear}` : `${formatMillions(capFuture)} planned`;
  return `<div class="capacity">
    <div class="headline">
      <b>${strain != null ? formatPercent(strain) : "n/a"}</b>
      ${strain != null ? `<span class="pill ${getStrainClass(strain)}">${strain >= 1 ? "Over designed capacity" : strain >= 0.85 ? "Near capacity" : "Room to grow"}</span>` : ""}
    </div>
    <div class="muted small">${formatMillions(passengers)} passengers in 2025${capacity ? ` against ${formatMillions(capacity)} of designed capacity in ${state.year}` : ""}</div>
    <div class="bullet" role="img" aria-label="Passengers compared with designed capacity">
      <div class="track"></div>
      <div class="fill" style="width:${getOffset(passengers)};background:${strain != null ? strainColor(strain) : "var(--unknown)"}"></div>
      ${capNow != null ? `<div class="mark now" style="left:${getOffset(capNow)}"><span>${formatMillions(capNow)} today</span></div>` : ""}
      ${capFuture != null ? `<div class="mark future" style="left:${getOffset(capFuture)}"><span>${futureLabel}</span></div>` : ""}
    </div>
    ${airport.capNote ? `<p class="muted small">${escapeHtml(airport.capNote)}${airport.capSource ? ` <a href="${escapeHtml(airport.capSource)}" target="_blank" rel="noopener">${escapeHtml(getHost(airport.capSource))}</a>` : ""}</p>` : ""}
  </div>`;
}

/** Gates open today plus the gates that projects not yet open will add. Independent of the slider. */
function renderGates(airport) {
  const coming = airport.projects.filter((project) => !project.program && project.status !== "completed" && project.gates_added > 0)
    .sort((left, right) => (left.open_year ?? 9999) - (right.open_year ?? 9999));
    if (airport.gatesNow == null && !coming.length) {
      return "";
    }
  const added = d3.sum(coming, (project) => project.gates_added);
  return `<h3>Gates</h3>
    <dl class="kv">
      <dt>Gates today${airport.gatesAsOf ? ` <span class="small">(${escapeHtml(airport.gatesAsOf)})</span>` : ""}</dt><dd>${airport.gatesNow != null ? formatInteger(airport.gatesNow) : `<span class="muted">not found</span>`}</dd>
      ${coming.map((project) => `<dt>${escapeHtml(project.name)}${project.open_year ? ` · ${project.open_year}` : ""}</dt><dd class="up">+${project.gates_added}</dd>`).join("")}
      ${coming.length && airport.gatesNow != null ? `<dt><b>After tracked projects</b></dt><dd><b>${formatInteger(airport.gatesNow + added)}</b></dd>` : ""}
    </dl>
    ${airport.gatesNote || airport.gatesSource ? `<p class="muted small">${escapeHtml(airport.gatesNote || "")}${airport.gatesSource ? ` <a href="${escapeHtml(airport.gatesSource)}" target="_blank" rel="noopener">${escapeHtml(getHost(airport.gatesSource))}</a>` : ""}</p>` : ""}`;
}

function renderChange(now, then) {
  if (!now || !then) {
    return `<span class="muted">n/a</span>`;
  }
  const change = now / then - 1;
  return `<span class="${change >= 0 ? "up" : "down"}">${change >= 0 ? "+" : "−"}${Math.abs(change * 100).toFixed(1)}%</span>`;
}

function renderTraffic(airport) {
  return `<h3>Traffic</h3>
    <dl class="kv">
      <dt>Boardings, 2025</dt><dd>${formatInteger(airport.e25)}</dd>
      <dt>Change from 2024</dt><dd>${renderChange(airport.e25, airport.e24)}</dd>
      <dt>Change from 2019</dt><dd>${renderChange(airport.e25, airport.e19)}</dd>
    </dl>`;
}

function renderGrants(airport) {
  const grant = airport.grant;
  if (!grant) {
    return "";
  }
  return `<h3>Federal terminal grants</h3>
    <dl class="kv">
      <dt>Airport Terminal Program total</dt><dd>${formatMoney(grant.atp_total_usd_m)}</dd>
      ${(grant.awards || []).map((award) => `<dt>FY${escapeHtml(award.fy)}${award.purpose ? ` · ${escapeHtml(award.purpose)}` : ""}</dt><dd>${formatMoney(award.usd_m)}</dd>`).join("")}
    </dl>`;
}

function renderProject(project) {
  const phase = getPhase(project);
  const facts = [];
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
  let capacity = "";
  if (project.capacity_after_map != null) {
    capacity = `<div class="cap">Designed capacity ${project.capacity_before_map != null ? `${formatMillions(project.capacity_before_map)} → ` : "to "}<b>${formatMillions(project.capacity_after_map)}</b> passengers a year</div>`;
  }
  const url = getSafeUrl(project.source);
  return `<article class="project">
    <div class="project-head"><h4>${escapeHtml(project.name)}</h4><span class="pill ${phase}">${STATUS_LABELS[phase]}</span></div>
    <div class="facts"><span>${project.program ? "Whole-airport program" : escapeHtml(TYPE_LABELS[project.type] || TYPE_LABELS.other)}</span>${facts.join("")}</div>
    ${capacity}
    ${project.summary ? `<p>${escapeHtml(project.summary)}</p>` : ""}
    ${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">Source: ${escapeHtml(getHost(url))}</a>` : ""}
  </article>`;
}

function renderShares(airport) {
  const rows = shares.airports[airport.iata];
  if (!rows) {
    return "";
  }
  const top = Math.max(...rows.map((row) => row.share));
  return `<h3>Passenger share by airline</h3>
    <div class="hub-shares">${rows.map((row) => `
      <span class="name">${escapeHtml(row.carrier)}</span>
      <span class="bar"><i style="width:${(row.share / top * 100).toFixed(1)}%;background:${getAirlineColor(row.carrier) || "var(--muted)"}"></i></span>
      <span class="num">${row.share.toFixed(1)}%</span>`).join("")}</div>
    <p class="muted small">${escapeHtml(shares.period)}, five largest airlines. Regional airlines count toward the airline they fly for where that is known.</p>`;
}

function renderDetail(airport) {
  const projects = getProjects(airport).slice().sort((left, right) => !!left.program - !!right.program || (right.cost_usd_m || 0) - (left.cost_usd_m || 0));
  const others = getTypedProjects(airport).length - projects.length;
  const title = { year: `Under construction in ${state.year}`, later: `Planned for ${LAST_YEAR} or later`, all: "All projects" }[state.mode];
  return `
    <button type="button" class="back" id="back">← All airports</button>
    <div class="airport-head">
      <span class="iata">${escapeHtml(airport.iata)}</span>
      <div><h2>${escapeHtml(airport.name)}</h2><div class="meta">${escapeHtml(airport.city)}, ${escapeHtml(airport.st)} · ${HUB_LABELS[airport.hub] || ""}</div></div>
    </div>

    <h3>Capacity strain</h3>
    ${renderCapacity(airport)}

    ${renderTraffic(airport)}

    ${renderShares(airport)}

    ${renderGates(airport)}

    ${renderGrants(airport)}

    <h3>${title}</h3>
    ${projects.length ? projects.map(renderProject).join("") : `<p class="muted">${airport.projects.length ? "Nothing here for this slider position and these project types." : "No major projects tracked at this airport yet."}</p>`}
    ${others ? `<p class="muted small">${others} other project${others > 1 ? "s" : ""} at this airport fall${others > 1 ? "" : "s"} outside this slider position. Move the slider to All to see every project.</p>` : ""}
    ${renderSources()}`;
}

export { panel, renderPanel };
