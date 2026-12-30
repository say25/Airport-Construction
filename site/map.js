/* global d3 */
// Construction map: airports sized by passengers and colored by project spend, with a detail panel.
window.MapView = (function () {
  "use strict";

  const {
    LAST_YEAR, TODAY_YEAR, STATUS_LABELS, HUB_LABELS, airports, byCode, shares, geo,
    esc, fmtInt, fmtM, fmtPax, fmtPct, fmtMoney, host, pax, safeUrl,
  } = window.Shared;
  // The slider runs past the last year into two extra stops.
  const POS_LATER = LAST_YEAR + 1;
  const POS_ALL = LAST_YEAR + 2;
  const TYPE_LABELS = { terminal: "Terminals", runway: "Runways and airfield", new_airport: "New airports", transit: "Transit links", other: "Other" };

  const { Filters } = window;
  const saved = Filters.saved("construction");
  const state = {
    year: TODAY_YEAR,   // year used for capacity figures
    mode: "year",       // "year" | "later" | "all"
    selected: null,
    types: Filters.set(saved.types, Object.keys(TYPE_LABELS), Object.keys(TYPE_LABELS)),
    onlyProjects: saved.onlyProjects === true,
    list: typeof saved.list === "string" ? saved.list : "airports",
  };

  const CARRIER_COLORS = {
    American: "#e5484d", Delta: "#9a6cf0", United: "#3d85f0", Southwest: "#f0b323", Alaska: "#00a99d",
    JetBlue: "#5cc8ff", Hawaiian: "#e24d9c", Frontier: "#6cc24a", Allegiant: "#f47b20",
  };

  const svg = d3.select("#map");
  const root = svg.append("g");
  const gBase = root.append("g");
  const gAirports = root.append("g");
  const gLabels = root.append("g");
  const tooltip = document.getElementById("tooltip");
  const panel = document.getElementById("panel");
  const projection = d3.geoConicEqualArea().parallels([29.5, 45.5]).rotate([98, 0]).center([0, 38]);
  const path = d3.geoPath(projection);
  const radius = d3.scaleSqrt().domain([0, 110]).range([1.4, 16]);
  const strainColor = d3.scaleLinear()
    .domain([0.6, 0.8, 1.0, 1.2])
    .range(["#37c2b0", "#b9c257", "#f1b445", "#ff5c5c"])
    .clamp(true);
  // Reported project cost in $ millions, on a log scale from $10M to $10B.
  const spendColor = d3.scaleLog()
    .domain([10, 100, 1000, 10000])
    .range(["#3b5fa8", "#37b6c2", "#9bd96a", "#ffe66b"])
    .clamp(true);
  let zoomScale = 1;

  const zoom = d3.zoom().scaleExtent([0.4, 40]).on("zoom", (event) => {
    root.attr("transform", event.transform);
    if (event.transform.k !== zoomScale) {
      zoomScale = event.transform.k;
      sizeMarks();
    }
  });
  svg.call(zoom).on("dblclick.zoom", null);

  // ---------- helpers ----------

  function typedProjects(airport) {
    return (airport.projects || []).filter((project) => state.types.has(project.type in TYPE_LABELS ? project.type : "other"));
  }

  /** No construction start is scheduled within the slider's range. */
  function isUnscheduled(project) {
    if (project.start_year != null) return project.start_year > LAST_YEAR;
    return project.status === "planned";
  }

  /** In a year, a project shows only while it is being built: from its start year through its opening year. */
  function isVisible(project) {
    if (state.mode === "all") return true;
    if (state.mode === "later") return isUnscheduled(project);
    const year = state.year;
    if (project.open_year != null && project.open_year < year) return false;
    if (project.start_year != null) return project.start_year <= year;
    // No start year on record: unscheduled plans wait for the 2035+ stop; work already begun shows until it opens.
    return project.status !== "planned" && project.open_year != null;
  }

  function projectsOf(airport) {
    return typedProjects(airport).filter(isVisible);
  }

  function phaseOf(project) {
    if (state.mode === "all") return project.status;
    return state.mode === "later" ? "planned" : "construction";
  }

  const whenLabel = () => (state.mode === "all" ? "All" : state.mode === "later" ? LAST_YEAR + "+" : String(state.year));

  /** Designed capacity (million annual passengers) in a given year, or null when none is published. */
  function capacityAt(airport, year) {
    if (airport.capFuture != null && airport.capFutureYear != null && year >= airport.capFutureYear) return airport.capFuture;
    return airport.capNow;
  }

  function strainAt(airport, year) {
    const capacity = capacityAt(airport, year);
    return capacity ? pax(airport) / capacity : null;
  }

  /** Reported cost ($M) of the airport's individual projects at the current slider stop. */
  function spendOf(airport) {
    return d3.sum(projectsOf(airport), (project) => (project.program ? 0 : project.cost_usd_m || 0));
  }

  function strainClass(strain) {
    return strain >= 1 ? "strain-crit" : strain >= 0.85 ? "strain-warn" : "strain-ok";
  }

  // ---------- map ----------

  function renderBaseMap() {
    gBase.selectAll("*").remove();
    gBase.append("path").attr("class", "graticule").datum(geo.graticule);
    gBase.selectAll("path.country").data(geo.countries).join("path")
      .attr("class", (country) => "country" + (country.id === "840" ? " us" : ""));
    // The world shapes are coarse along the coast; the finer US outline keeps coastal airports on land.
    gBase.append("path").attr("class", "country us").datum(geo.nation);
    gBase.append("path").attr("class", "states").datum(geo.states);

    gAirports.selectAll("circle").data(airports, (airport) => airport.iata).join("circle")
      .attr("class", "airport")
      .attr("tabindex", -1)
      .on("click", (event, airport) => select(airport.iata))
      .on("pointerenter pointermove", renderTooltip)
      .on("pointerleave", () => { tooltip.hidden = true; });

    gLabels.selectAll("text").data(airports, (airport) => airport.iata).join("text")
      .attr("class", "airport-label")
      .text((airport) => airport.iata);
  }

  function layout() {
    const box = svg.node().getBoundingClientRect();
    if (!box.width || !box.height) return;
    svg.attr("viewBox", `0 0 ${box.width} ${box.height}`);
    // Open on the lower 48; Alaska, Hawaii and the rest of the continent are a zoom-out or pan away.
    const frame = { type: "MultiPoint", coordinates: [[-125, 24], [-66, 24], [-125, 50], [-66, 50]] };
    projection.fitExtent([[24, 24], [box.width - 24, box.height - 24]], frame);
    zoom.translateExtent([[-box.width * 1.5, -box.height * 1.5], [box.width * 2, box.height * 2]]);
    gBase.selectAll("path").attr("d", path);
    for (const airport of airports) [airport.x, airport.y] = projection([airport.lon, airport.lat]);
    gAirports.selectAll("circle").attr("cx", (airport) => airport.x).attr("cy", (airport) => airport.y);
    sizeMarks();
  }

  function labelVisible(airport) {
    if (airport.iata === state.selected) return true;
    if (state.onlyProjects && !projectsOf(airport).length) return false;
    const minZoom = { L: 1.6, M: 3, S: 5.5 }[airport.hub] ?? 9;
    return zoomScale >= minZoom;
  }

  function sizeMarks() {
    const shrink = Math.pow(zoomScale, 0.62);
    gAirports.selectAll("circle").attr("r", (airport) => (airport.radius = radius(pax(airport)) / shrink));
    gLabels.selectAll("text")
      .attr("display", (airport) => (labelVisible(airport) ? null : "none"))
      .style("font-size", 10.5 / zoomScale + "px")
      .style("stroke-width", 3 / zoomScale + "px")
      .attr("x", (airport) => airport.x + airport.radius + 2.5 / zoomScale)
      .attr("y", (airport) => airport.y + 3.5 / zoomScale);
  }

  function renderAirports() {
    gAirports.selectAll("circle").each(function (airport) {
      const spend = spendOf(airport);
      const projects = projectsOf(airport);
      d3.select(this)
        .attr("fill", spend > 0 ? spendColor(spend) : null)
        .classed("unknown", !(spend > 0))
        .classed("has-projects", projects.length > 0)
        .classed("dimmed", state.onlyProjects && !projects.length)
        .classed("selected", airport.iata === state.selected);
    });
    gAirports.selectAll("circle.selected").raise();
    sizeMarks();
  }

  function renderTooltip(event, airport) {
    const spend = spendOf(airport);
    const projectCount = projectsOf(airport).length;
    tooltip.innerHTML = `<strong>${esc(airport.iata)} · ${esc(airport.name)}</strong>
      <span>${fmtM(pax(airport))} passengers in 2025${projectCount ? ` · ${projectCount} project${projectCount > 1 ? "s" : ""}` : ""}${spend > 0 ? ` · ${fmtMoney(spend)}` : ""}</span>`;
    tooltip.hidden = false;
    const wrap = svg.node().getBoundingClientRect();
    const x = event.clientX - wrap.left, y = event.clientY - wrap.top;
    tooltip.style.left = Math.min(x + 14, wrap.width - tooltip.offsetWidth - 8) + "px";
    tooltip.style.top = Math.max(8, y - tooltip.offsetHeight - 10) + "px";
  }

  function flyTo(airport) {
    const box = svg.node().getBoundingClientRect();
    const scale = Math.max(zoomScale, 4);
    const transform = d3.zoomIdentity.translate(box.width / 2 - airport.x * scale, box.height / 2 - airport.y * scale).scale(scale);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    (reduce ? svg : svg.transition().duration(650)).call(zoom.transform, transform);
  }

  // ---------- panel ----------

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
    const tracked = airports.filter((airport) => projectsOf(airport).length);
    const allProjects = tracked.flatMap((airport) => projectsOf(airport)).filter((project) => !project.program);
    const cost = d3.sum(allProjects, (project) => project.cost_usd_m || 0);
    const withCapacity = airports.filter((airport) => strainAt(airport, state.year) != null);
    const over = withCapacity.filter((airport) => strainAt(airport, state.year) >= 1);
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

    const shown = state.onlyProjects ? airports.filter((airport) => projectsOf(airport).length || strainAt(airport, state.year) != null) : airports;
    const byPassengers = shown.slice().sort((left, right) => right.e25 - left.e25);
    const airportRows = `<li class="rank-head" aria-hidden="true"><span></span><span>Airport</span><span>2025 pax</span></li>` +
      byPassengers.map((airport) => `<li><button type="button" data-code="${esc(airport.iata)}">
        <span class="code">${esc(airport.iata)}</span><span class="name">${esc(airport.city)} · ${esc(airport.name)}</span>
        <span class="pax">${fmtPax(pax(airport))}</span>
      </button></li>`).join("");

    const priced = tracked.flatMap((airport) => projectsOf(airport).filter((project) => !project.program).map((project) => ({ airport, project })))
      .sort((left, right) => (right.project.cost_usd_m || 0) - (left.project.cost_usd_m || 0));
    const projectRows = priced.map(({ airport, project }) => `<li><button type="button" data-code="${esc(airport.iata)}">
        <span class="code">${esc(airport.iata)}</span><span class="name">${esc(project.name)}</span>
        <span class="meter">${project.cost_usd_m ? `<b>${fmtMoney(project.cost_usd_m)}</b>` : `<span class="muted">no cost</span>`}<i class="status-dot ${phaseOf(project)}" title="${STATUS_LABELS[phaseOf(project)]}"></i></span>
      </button></li>`).join("");

    const showProjects = state.list === "projects";
    const rows = showProjects ? projectRows : airportRows;

    const chips = Object.entries(TYPE_LABELS).map(([type, label]) =>
      `<button type="button" class="chip" data-type="${type}" aria-pressed="${state.types.has(type)}">${label}</button>`).join("");

    return `
      <h2>${heading}</h2>
      <p class="muted">Where US airports are adding capacity, and which are running past what they were designed for.</p>
      <div class="tiles">
        <div class="tile"><b>${fmtInt(airports.length)}</b><span>commercial airports mapped</span></div>
        <div class="tile"><b>${allProjects.length}</b><span>${countLabel}</span></div>
        <div class="tile"><b>${cost ? fmtMoney(cost) : "n/a"}</b><span>reported cost of those projects</span></div>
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
    const passengers = pax(airport);
    const capacity = capacityAt(airport, state.year);
    if (capacity == null && capFuture == null) {
      return `<div class="capacity"><div class="headline"><b>${fmtM(passengers)}</b><span class="muted">passengers in 2025</span></div>
        <p class="muted small">No published design capacity found for this airport, so strain is not rated.</p></div>`;
    }
    const strain = capacity ? passengers / capacity : null;
    const max = Math.max(passengers, capNow || 0, capFuture || 0) * 1.12;
    const pos = (value) => (value / max * 100).toFixed(1) + "%";
    const futureLabel = capFuture == null ? "" : airport.capFutureYear ? `${fmtM(capFuture)} by ${airport.capFutureYear}` : `${fmtM(capFuture)} planned`;
    return `<div class="capacity">
      <div class="headline">
        <b>${strain != null ? fmtPct(strain) : "n/a"}</b>
        ${strain != null ? `<span class="pill ${strainClass(strain)}">${strain >= 1 ? "Over designed capacity" : strain >= 0.85 ? "Near capacity" : "Room to grow"}</span>` : ""}
      </div>
      <div class="muted small">${fmtM(passengers)} passengers in 2025${capacity ? ` against ${fmtM(capacity)} of designed capacity in ${state.year}` : ""}</div>
      <div class="bullet" role="img" aria-label="Passengers compared with designed capacity">
        <div class="track"></div>
        <div class="fill" style="width:${pos(passengers)};background:${strain != null ? strainColor(strain) : "var(--unknown)"}"></div>
        ${capNow != null ? `<div class="mark now" style="left:${pos(capNow)}"><span>${fmtM(capNow)} today</span></div>` : ""}
        ${capFuture != null ? `<div class="mark future" style="left:${pos(capFuture)}"><span>${futureLabel}</span></div>` : ""}
      </div>
      ${airport.capNote ? `<p class="muted small">${esc(airport.capNote)}${airport.capSource ? ` <a href="${esc(airport.capSource)}" target="_blank" rel="noopener">${esc(host(airport.capSource))}</a>` : ""}</p>` : ""}
    </div>`;
  }

  /** Gates open today plus the gates that projects not yet open will add. Independent of the slider. */
  function renderGates(airport) {
    const coming = airport.projects.filter((project) => !project.program && project.status !== "completed" && project.gates_added > 0)
      .sort((left, right) => (left.open_year ?? 9999) - (right.open_year ?? 9999));
    if (airport.gatesNow == null && !coming.length) return "";
    const added = d3.sum(coming, (project) => project.gates_added);
    return `<h3>Gates</h3>
      <dl class="kv">
        <dt>Gates today${airport.gatesAsOf ? ` <span class="small">(${esc(airport.gatesAsOf)})</span>` : ""}</dt><dd>${airport.gatesNow != null ? fmtInt(airport.gatesNow) : `<span class="muted">not found</span>`}</dd>
        ${coming.map((project) => `<dt>${esc(project.name)}${project.open_year ? ` · ${project.open_year}` : ""}</dt><dd class="up">+${project.gates_added}</dd>`).join("")}
        ${coming.length && airport.gatesNow != null ? `<dt><b>After tracked projects</b></dt><dd><b>${fmtInt(airport.gatesNow + added)}</b></dd>` : ""}
      </dl>
      ${airport.gatesNote || airport.gatesSource ? `<p class="muted small">${esc(airport.gatesNote || "")}${airport.gatesSource ? ` <a href="${esc(airport.gatesSource)}" target="_blank" rel="noopener">${esc(host(airport.gatesSource))}</a>` : ""}</p>` : ""}`;
  }

  function renderChange(now, then) {
    if (!now || !then) return `<span class="muted">n/a</span>`;
    const change = now / then - 1;
    return `<span class="${change >= 0 ? "up" : "down"}">${change >= 0 ? "+" : "−"}${Math.abs(change * 100).toFixed(1)}%</span>`;
  }

  function renderTraffic(airport) {
    return `<h3>Traffic</h3>
      <dl class="kv">
        <dt>Boardings, 2025</dt><dd>${fmtInt(airport.e25)}</dd>
        <dt>Change from 2024</dt><dd>${renderChange(airport.e25, airport.e24)}</dd>
        <dt>Change from 2019</dt><dd>${renderChange(airport.e25, airport.e19)}</dd>
      </dl>`;
  }

  function renderGrants(airport) {
    const grant = airport.grant;
    if (!grant) return "";
    return `<h3>Federal terminal grants</h3>
      <dl class="kv">
        <dt>Airport Terminal Program total</dt><dd>${fmtMoney(grant.atp_total_usd_m)}</dd>
        ${(grant.awards || []).map((award) => `<dt>FY${esc(award.fy)}${award.purpose ? ` · ${esc(award.purpose)}` : ""}</dt><dd>${fmtMoney(award.usd_m)}</dd>`).join("")}
      </dl>`;
  }

  function renderProject(project) {
    const phase = phaseOf(project);
    const facts = [];
    if (project.start_year && project.open_year) facts.push(`<span>Construction <b>${project.start_year}–${project.open_year}</b></span>`);
    else if (project.start_year) facts.push(`<span>Construction from <b>${project.start_year}</b></span>`);
    else if (project.open_year) facts.push(`<span>${project.status === "completed" ? "Opened" : "Opens"} <b>${project.open_year}</b></span>`);
    else if (project.status === "planned") facts.push(`<span>No start date</span>`);
    if (project.cost_usd_m) facts.push(`<span>Cost <b>${fmtMoney(project.cost_usd_m)}</b></span>`);
    if (project.gates_added) facts.push(`<span>Gates <b>+${project.gates_added}</b></span>`);
    let capacity = "";
    if (project.capacity_after_map != null) {
      capacity = `<div class="cap">Designed capacity ${project.capacity_before_map != null ? `${fmtM(project.capacity_before_map)} → ` : "to "}<b>${fmtM(project.capacity_after_map)}</b> passengers a year</div>`;
    }
    const url = safeUrl(project.source);
    return `<article class="project">
      <div class="project-head"><h4>${esc(project.name)}</h4><span class="pill ${phase}">${STATUS_LABELS[phase]}</span></div>
      <div class="facts"><span>${project.program ? "Whole-airport program" : esc(TYPE_LABELS[project.type] || TYPE_LABELS.other)}</span>${facts.join("")}</div>
      ${capacity}
      ${project.summary ? `<p>${esc(project.summary)}</p>` : ""}
      ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Source: ${esc(host(url))}</a>` : ""}
    </article>`;
  }

  function renderShares(airport) {
    const rows = shares.airports[airport.iata];
    if (!rows) return "";
    const top = Math.max(...rows.map((row) => row.share));
    return `<h3>Passenger share by airline</h3>
      <div class="hub-shares">${rows.map((row) => `
        <span class="name">${esc(row.carrier)}</span>
        <span class="bar"><i style="width:${(row.share / top * 100).toFixed(1)}%;background:${CARRIER_COLORS[row.carrier] || "var(--muted)"}"></i></span>
        <span class="num">${row.share.toFixed(1)}%</span>`).join("")}</div>
      <p class="muted small">${esc(shares.period)}, five largest airlines. Regional airlines count toward the airline they fly for where that is known.</p>`;
  }

  function renderDetail(airport) {
    const projects = projectsOf(airport).slice().sort((left, right) => !!left.program - !!right.program || (right.cost_usd_m || 0) - (left.cost_usd_m || 0));
    const others = typedProjects(airport).length - projects.length;
    const title = { year: `Under construction in ${state.year}`, later: `Planned for ${LAST_YEAR} or later`, all: "All projects" }[state.mode];
    return `
      <button type="button" class="back" id="back">← All airports</button>
      <div class="airport-head">
        <span class="iata">${esc(airport.iata)}</span>
        <div><h2>${esc(airport.name)}</h2><div class="meta">${esc(airport.city)}, ${esc(airport.st)} · ${HUB_LABELS[airport.hub] || ""}</div></div>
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

  function select(code, options = {}) {
    const airport = code && byCode.get(code);
    state.selected = airport ? airport.iata : null;
    try { history.replaceState(null, "", airport ? "#" + airport.iata : location.pathname + location.search); } catch { /* sandboxed */ }
    renderPanel();
    renderAirports();
    if (airport && options.fly !== false) flyTo(airport);
  }

  panel.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.code) return select(button.dataset.code);
    if (button.id === "back") return select(null);
    if (button.dataset.list) {
      state.list = button.dataset.list;
    } else if (button.dataset.type) {
      state.types.has(button.dataset.type) ? state.types.delete(button.dataset.type) : state.types.add(button.dataset.type);
    } else if (button.id === "only-projects") {
      state.onlyProjects = !state.onlyProjects;
    } else return;
    renderPanel();
    renderAirports();
  });

  const yearInput = document.getElementById("year");
  function readYear() {
    const pos = +yearInput.value;
    state.mode = pos === POS_ALL ? "all" : pos === POS_LATER ? "later" : "year";
    // Capacity figures need a real year: the last one for 2035+, today for All.
    state.year = state.mode === "all" ? TODAY_YEAR : Math.min(pos, LAST_YEAR);
    document.getElementById("year-out").textContent = whenLabel();
    yearInput.setAttribute("aria-valuetext", whenLabel());
  }
  yearInput.value = Number.isInteger(saved.pos) ? saved.pos : TODAY_YEAR;
  readYear();
  Filters.register("construction", () => ({ pos: +yearInput.value, types: [...state.types], onlyProjects: state.onlyProjects, list: state.list }));
  yearInput.addEventListener("input", () => {
    readYear();
    const top = panel.scrollTop;
    renderPanel();
    panel.scrollTop = top;
    renderAirports();
  });

  document.getElementById("zoom-in").addEventListener("click", () => svg.transition().duration(250).call(zoom.scaleBy, 1.8));
  document.getElementById("zoom-out").addEventListener("click", () => svg.transition().duration(250).call(zoom.scaleBy, 1 / 1.8));
  document.getElementById("zoom-reset").addEventListener("click", () => svg.transition().duration(400).call(zoom.transform, d3.zoomIdentity));

  function start() {
    document.getElementById("map-status").textContent = "";
    renderBaseMap();
    layout();
    new ResizeObserver(layout).observe(svg.node());
    renderPanel();
    renderAirports();
  }

  /** Shows the map with this airport selected, or with nothing selected when the code is not an airport. */
  function show(code) {
    layout();
    const want = byCode.has(code) ? code : null;
    if (want !== state.selected) select(want);
  }

  return { start, show };
})();
