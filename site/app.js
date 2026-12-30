/* global d3, topojson */
// Filter choices last for the browser session. Each view registers a snapshot of its own filters;
// a view whose data has not loaded yet returns null and keeps what was saved before.
window.Filters = (function () {
  "use strict";
  const KEY = "airport-filters";
  const snapshots = {};
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch { /* storage blocked */ }

  function save() {
    for (const [name, snapshot] of Object.entries(snapshots)) saved[name] = snapshot() ?? saved[name];
    try { sessionStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* storage blocked */ }
  }
  // View handlers run on the elements themselves, so by the time an event reaches the document the state is current.
  for (const type of ["click", "change", "input"]) document.addEventListener(type, save);

  return {
    saved: (name) => saved[name] || {},
    register: (name, snapshot) => { snapshots[name] = snapshot; },
    /** A saved list as a Set, keeping only values that still exist; the fallback when nothing was saved. */
    set: (list, known, fallback) => (Array.isArray(list) ? new Set(list.filter((value) => known.includes(value))) : new Set(fallback)),
    pick: (value, options, fallback) => (options.includes(value) ? value : fallback),
  };
})();

(function () {
  "use strict";

  const LAST_YEAR = 2035;
  const NOW = new Date();
  const TODAY_YEAR = Math.min(NOW.getFullYear(), LAST_YEAR);
  // Position of today on a year axis, e.g. 2026.5 for the start of July.
  const TODAY_POS = Math.min(LAST_YEAR + 1, TODAY_YEAR + (NOW - new Date(TODAY_YEAR, 0, 1)) / (new Date(TODAY_YEAR + 1, 0, 1) - new Date(TODAY_YEAR, 0, 1)));
  // The slider runs past the last year into two extra stops.
  const POS_LATER = LAST_YEAR + 1;
  const POS_ALL = LAST_YEAR + 2;
  const TYPE_LABELS = { terminal: "Terminals", runway: "Runways and airfield", new_airport: "New airports", transit: "Transit links", other: "Other" };
  const STATUS_LABELS = { completed: "Open", construction: "Under construction", planned: "Planned" };
  const HUB_LABELS = { L: "Large hub", M: "Medium hub", S: "Small hub", N: "Nonhub", CS: "Commercial service" };

  const { Filters } = window;
  const saved = Filters.saved("construction");
  const TL_STATUSES = ["completed", "construction", "planned"];
  const state = {
    year: TODAY_YEAR,   // year used for capacity figures
    mode: "year",       // "year" | "later" | "all"
    selected: null,
    types: Filters.set(saved.types, Object.keys(TYPE_LABELS), Object.keys(TYPE_LABELS)),
    onlyProjects: saved.onlyProjects === true,
    list: typeof saved.list === "string" ? saved.list : "airports",
    hub: typeof saved.hub === "string" ? saved.hub : "all",
    scale: typeof saved.scale === "string" ? saved.scale : "linear",
    tlSort: typeof saved.tlSort === "string" ? saved.tlSort : "start",
    tlStatus: Filters.set(saved.tlStatus, TL_STATUSES, TL_STATUSES),
    tlFocus: null,
    chartFocus: null,
    view: "map",
  };

  let airports = [];
  let shares = { period: "", airports: {} };
  const CARRIER_COLORS = {
    American: "#e5484d", Delta: "#9a6cf0", United: "#3d85f0", Southwest: "#f0b323", Alaska: "#00a99d",
    JetBlue: "#5cc8ff", Hawaiian: "#e24d9c", Frontier: "#6cc24a", Allegiant: "#f47b20",
  };
  let byCode = new Map();
  let geo = null;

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

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const safeUrl = (url) => (typeof url === "string" && /^https?:\/\//i.test(url) ? url : null);
  const fmtInt = d3.format(",");
  const fmtM = (millions) => (millions >= 100 ? millions.toFixed(0) : millions.toFixed(1).replace(/\.0$/, "")) + "M";
  const fmtPax = (millions) => (millions >= 1000 ? (millions / 1000).toFixed(millions % 1000 ? 2 : 0) + "B" : millions >= 1 ? fmtM(millions) : millions >= 0.001 ? Math.round(millions * 1000) + "K" : "<1K");
  const fmtPct = (ratio) => Math.round(ratio * 100) + "%";
  const fmtMoney = (millions) => (millions >= 1000 ? "$" + (millions / 1000).toFixed(millions >= 10000 ? 0 : 1) + "B" : "$" + fmtInt(Math.round(millions)) + "M");
  const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "source"; } };

  /** Annual passengers in millions. FAA counts boardings, so total passengers are about twice that. */
  const pax = (airport) => (airport.e25 * 2) / 1e6;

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

  // ---------- data ----------

  async function load() {
    const get = (file) => fetch("data/" + file).then((response) => { if (!response.ok) throw new Error(file + " " + response.status); return response.json(); });
    const [list, projects, grants, us, world, shareDoc] = await Promise.all([
      get("airports.json"), get("projects.json"), get("grants.json"), get("states-10m.json"), get("countries-50m.json"),
      get("shares.json").catch(() => null),
    ]);
    if (shareDoc) shares = shareDoc;

    const projectsByCode = new Map(projects.map((entry) => [entry.iata, entry]));
    const grantByCode = new Map(grants.map((grant) => [grant.iata, grant]));
    airports = list.map((airport) => {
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
        capSource: safeUrl(entry.capacity_source),
        gatesNow: entry.gates_now ?? null,
        gatesAsOf: entry.gates_as_of || null,
        gatesSource: safeUrl(entry.gates_source),
        gatesNote: entry.gates_note || null,
        grant: grantByCode.get(airport.iata) || grantByCode.get(airport.id) || null,
      };
    }).filter((airport) => airport.e25 > 0);
    airports.sort((left, right) => right.e25 - left.e25);
    byCode = new Map(airports.map((airport) => [airport.iata, airport]));

    const countries = topojson.feature(world, world.objects.countries).features.filter((feature) => {
      const [lon, lat] = d3.geoCentroid(feature);
      return lon > -170 && lon < -50 && lat > 5;
    });
    geo = {
      countries,
      nation: topojson.feature(us, us.objects.nation),
      states: topojson.mesh(us, us.objects.states, (left, right) => left !== right),
      graticule: d3.geoGraticule().extent([[-180, 0], [-40, 85]]).step([10, 10])(),
    };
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

  // ---------- interaction ----------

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
  Filters.register("construction", () => ({
    pos: +yearInput.value, types: [...state.types], onlyProjects: state.onlyProjects, list: state.list,
    hub: state.hub, scale: state.scale, tlSort: state.tlSort, tlStatus: [...state.tlStatus],
  }));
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

  const search = document.getElementById("airport-search");
  const results = document.getElementById("search-results");
  function runSearch() {
    const query = search.value.trim().toLowerCase();
    if (!query) { results.hidden = true; return; }
    const lounge = state.view.startsWith("lounge");
    const pool = state.view === "hubs" ? airports.filter((airport) => window.HubView && window.HubView.has(airport.iata))
      : lounge ? airports.filter((airport) => window.LoungeView && window.LoungeView.has(airport.iata))
      : state.view === "timeline" ? airports.filter((airport) => airport.projects.some(onTimeline))
      : airports;
    const hits = pool.filter((airport) =>
      airport.iata.toLowerCase().startsWith(query) || airport.name.toLowerCase().includes(query) || airport.city.toLowerCase().includes(query))
      .sort((left, right) => (right.iata.toLowerCase() === query) - (left.iata.toLowerCase() === query))
      .slice(0, 8);
    results.innerHTML = hits.length
      ? hits.map((airport) => `<li><button type="button" data-code="${esc(airport.iata)}"><span class="code">${esc(airport.iata)}</span><span>${esc(airport.name)}, ${esc(airport.st)}</span></button></li>`).join("")
      : `<li class="muted" style="padding:6px 8px">${state.view === "hubs" ? "No hub airport found" : lounge ? "No airport with lounges found" : state.view === "timeline" ? "No airport with dated projects found" : "No airport found"}</li>`;
    results.hidden = false;
  }
  search.addEventListener("input", runSearch);
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { const first = results.querySelector("button"); if (first) first.click(); }
    if (event.key === "Escape") results.hidden = true;
  });
  results.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-code]");
    if (!button) return;
    results.hidden = true;
    search.value = "";
    const code = button.dataset.code;
    if (state.view === "hubs") window.HubView.select(code);
    else if (state.view === "lounges") window.LoungeView.select(code);
    else if (state.view === "lounge-timeline") window.LoungeView.focusTimeline(code);
    else if (state.view === "lounge-airports") window.LoungeView.focusGrid(code);
    else if (state.view === "timeline") { state.tlFocus = code; renderTimeline(); }
    else if (state.view === "passengers") { state.chartFocus = code; renderChart(); }
    else location.hash = code;
  });
  document.addEventListener("click", (event) => { if (!event.target.closest(".search")) results.hidden = true; });

  // ---------- passenger chart view ----------

  const HUB_FILTERS = [["all", "All airports"], ["L", "Large hubs"], ["M", "Medium hubs"], ["S", "Small hubs"], ["other", "Nonhub and other"]];
  const bars = document.getElementById("bars");
  const chartTip = document.getElementById("chart-tip");
  let chartRows = [];
  let chartX = null;

  function renderChart() {
    document.getElementById("hub-filter").innerHTML =
      HUB_FILTERS.map(([hub, label]) =>
        `<button type="button" class="chip" data-hub="${hub}" aria-pressed="${state.hub === hub}">${label}</button>`).join("") +
      `<span class="chip-gap"></span>` +
      [["linear", "Linear scale"], ["log", "Log scale"]].map(([scale, label]) =>
        `<button type="button" class="chip" data-scale="${scale}" aria-pressed="${state.scale === scale}">${label}</button>`).join("") +
      (state.chartFocus ? `<span class="chip-gap"></span><button type="button" class="chip" data-clear aria-pressed="true" aria-label="Clear highlight of ${esc(state.chartFocus)}">${esc(state.chartFocus)} ✕</button>` : "");

    const inHub = (airport) => state.hub === "all" || (state.hub === "other" ? !"LMS".includes(airport.hub) : airport.hub === state.hub);
    if (state.chartFocus && !inHub(byCode.get(state.chartFocus))) { state.hub = "all"; return renderChart(); }
    const rows = chartRows = airports.filter(inHub);
    const total = d3.sum(rows, pax);
    document.getElementById("chart-count").textContent =
      `${fmtInt(rows.length)} airports, ${total >= 1000 ? (total / 1000).toFixed(2) + " billion" : fmtPax(total)} passengers in total.` +
      (state.scale === "log" ? " On a log scale each gridline is ten times the one below." : "");

    const width = Math.max(320, bars.clientWidth);
    const height = Math.max(340, Math.min(620, window.innerHeight - 300));
    const margin = { top: 14, right: 10, bottom: 46, left: 54 };
    const count = rows.length;
    const xScale = chartX = d3.scaleBand().domain(d3.range(count)).range([margin.left, width - margin.right]).paddingInner(count <= 90 ? 0.22 : 0);
    const top = d3.max(rows, pax) || 1;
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
      <text class="tick" x="${margin.left - 8}" y="${yScale(tick) + 3.5}" text-anchor="end">${tick === 0 ? "0" : fmtPax(tick)}</text>`).join("");
    const marks = rows.map((airport, index) => {
      const barTop = yScale(Math.max(pax(airport), log ? floor : 0));
      const barHeight = Math.max(1, base - barTop);
      return `<rect class="vbar${airport.iata === state.chartFocus ? " found" : ""}" data-i="${index}" x="${xScale(index)}" y="${base - barHeight}" width="${barWidth}" height="${barHeight}" rx="${Math.min(cornerRadius, barHeight)}"></rect>`;
    }).join("");
    let xLabels;
    if (xScale.step() >= 22) {
      xLabels = rows.map((airport, index) => `<text class="tick" x="${xScale(index) + barWidth / 2}" y="${base + 15}" text-anchor="middle">${esc(airport.iata)}</text>`).join("");
    } else {
      const every = count > 300 ? 100 : count > 120 ? 50 : 25;
      const labeled = [0].concat(d3.range(every - 1, count, every));
      xLabels = labeled.map((index) => `<text class="tick" x="${xScale(index) + barWidth / 2}" y="${base + 15}" text-anchor="${index === 0 ? "start" : "middle"}">#${index + 1}</text>`).join("");
    }
    const focusIndex = rows.findIndex((airport) => airport.iata === state.chartFocus);
    let found = "";
    if (focusIndex >= 0) {
      const airport = rows[focusIndex];
      const centerX = xScale(focusIndex) + barWidth / 2;
      const anchor = centerX > width - 170 ? "end" : centerX < margin.left + 90 ? "start" : "middle";
      found = `<line class="found-line" x1="${centerX}" x2="${centerX}" y1="${margin.top + 16}" y2="${base}"></line>
        <text class="found-label" x="${centerX}" y="${margin.top + 11}" text-anchor="${anchor}">#${focusIndex + 1} · ${esc(airport.iata)} · ${fmtPax(pax(airport))} passengers</text>`;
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

  function barAt(event) {
    if (!chartX || !chartRows.length) return -1;
    const box = bars.querySelector("svg").getBoundingClientRect();
    const index = Math.floor((event.clientX - box.left - chartX.range()[0]) / chartX.step());
    return index >= 0 && index < chartRows.length ? index : -1;
  }

  document.getElementById("hub-filter").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.hub) state.hub = button.dataset.hub;
    else if (button.dataset.scale) state.scale = button.dataset.scale;
    else if ("clear" in button.dataset) state.chartFocus = null;
    else return;
    renderChart();
  });
  bars.addEventListener("click", (event) => {
    const index = barAt(event);
    if (index >= 0) location.hash = chartRows[index].iata;
  });
  bars.addEventListener("pointermove", (event) => {
    const index = barAt(event);
    bars.querySelectorAll(".vbar.on").forEach((bar) => bar.classList.remove("on"));
    if (index < 0) { chartTip.hidden = true; return; }
    const airport = chartRows[index];
    bars.querySelector(`.vbar[data-i="${index}"]`).classList.add("on");
    const yearOverYear = airport.e24 ? (airport.e25 / airport.e24 - 1) * 100 : null;
    chartTip.innerHTML = `<strong>#${index + 1} · ${esc(airport.iata)} · ${esc(airport.name)}</strong>
      <span>${esc(airport.city)}, ${esc(airport.st)} · ${HUB_LABELS[airport.hub] || ""}<br>${fmtInt(airport.e25 * 2)} passengers in 2025 (${fmtInt(airport.e25)} boardings)${yearOverYear == null ? "" : `<br>${yearOverYear >= 0 ? "+" : "−"}${Math.abs(yearOverYear).toFixed(1)}% from 2024`}</span>`;
    chartTip.hidden = false;
    chartTip.style.left = Math.max(8, Math.min(event.clientX + 14, window.innerWidth - chartTip.offsetWidth - 8)) + "px";
    chartTip.style.top = Math.max(8, event.clientY - chartTip.offsetHeight - 10) + "px";
  });
  bars.addEventListener("pointerleave", () => {
    chartTip.hidden = true;
    bars.querySelectorAll(".vbar.on").forEach((bar) => bar.classList.remove("on"));
  });
  let chartWidth = 0;
  new ResizeObserver(() => {
    if (bars.clientWidth && bars.clientWidth !== chartWidth) { chartWidth = bars.clientWidth; renderChart(); }
  }).observe(bars);

  // ---------- construction timeline view ----------

  const TL_END = 2036;
  const TL_SORTS = [["start", "By start year"], ["cost", "By cost"], ["airport", "By airport"]];
  const tlRows = document.getElementById("tl-rows");
  const tlTip = document.getElementById("tl-tip");
  let tlItems = [];

  const onTimeline = (project) => !project.program && (project.start_year != null || project.open_year != null);

  function renderTimeline() {
    document.getElementById("tl-controls").innerHTML =
      TL_SORTS.map(([sort, label]) =>
        `<button type="button" class="chip" data-sort="${sort}" aria-pressed="${state.tlSort === sort}">${label}</button>`).join("") +
      `<span class="chip-gap"></span>` +
      Object.entries(STATUS_LABELS).map(([status, label]) =>
        `<button type="button" class="chip" data-status="${status}" aria-pressed="${state.tlStatus.has(status)}">${label}</button>`).join("") +
      (state.tlFocus ? `<span class="chip-gap"></span><button type="button" class="chip" data-clear aria-pressed="true" aria-label="Show all airports again">Only ${esc(state.tlFocus)} ✕</button>` : "");

    const all = airports.flatMap((airport) => airport.projects.filter((project) => !project.program).map((project) => ({ airport, project })));
    const dated = all.filter(({ project }) => project.start_year != null || project.open_year != null);
    const firstYearOf = ({ project }) => project.start_year ?? project.open_year;
    const items = dated.filter(({ airport, project }) => state.tlStatus.has(project.status) && (!state.tlFocus || airport.iata === state.tlFocus));
    const sorters = {
      start: (left, right) => firstYearOf(left) - firstYearOf(right) || (left.project.open_year ?? 9999) - (right.project.open_year ?? 9999),
      cost: (left, right) => (right.project.cost_usd_m || 0) - (left.project.cost_usd_m || 0),
      airport: (left, right) => right.airport.e25 - left.airport.e25 || firstYearOf(left) - firstYearOf(right),
    };
    items.sort(sorters[state.tlSort]);
    tlItems = items;

    const axisStart = Math.min(2020, d3.min(dated, firstYearOf) ?? 2020);
    const pos = (year) => ((Math.min(Math.max(year, axisStart), TL_END) - axisStart) / (TL_END - axisStart)) * 100;
    const years = d3.range(axisStart, TL_END + 1);
    const grid = years.map((year) => `<i style="left:${pos(year)}%"></i>`).join("") +
      `<i class="today" style="left:${pos(TODAY_POS)}%"></i>`;
    document.getElementById("tl-count").textContent =
      `${items.length} projects shown. ${all.length - dated.length} tracked projects have no start or opening year and are left out, as are whole-airport programs.`;

    const axis = `<div class="tl-row tl-axis" aria-hidden="true"><span></span><span></span>
      <div class="tl-track">${years.filter((year) => year % 2 === 0 && year < TL_END).map((year) => `<b style="left:${pos(year)}%">${year}</b>`).join("")}
        <b class="today-label" style="left:${pos(TODAY_POS)}%">Today</b></div><span></span></div>`;
    tlRows.innerHTML = axis + items.map(({ airport, project }, index) => {
      const from = project.start_year ?? project.open_year;
      const done = project.status === "completed";
      const to = project.open_year != null ? project.open_year + 1 : done ? Math.max(from + 1, TODAY_POS) : TL_END;
      const barClass = `tl-bar ${project.status}${project.open_year == null && !done ? " open-ended" : ""}${project.start_year == null ? " no-start" : ""}`;
      return `<button type="button" class="tl-row" data-i="${index}">
        <span class="code">${esc(airport.iata)}</span><span class="name">${esc(project.name)}</span>
        <span class="tl-track">${grid}<span class="${barClass}" style="left:${pos(from)}%;width:${Math.max(0.6, pos(to) - pos(from))}%"></span></span>
        <span class="val">${project.cost_usd_m ? fmtMoney(project.cost_usd_m) : ""}</span>
      </button>`;
    }).join("");
  }

  document.getElementById("tl-controls").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.sort) state.tlSort = button.dataset.sort;
    else if (button.dataset.status) {
      state.tlStatus.has(button.dataset.status) ? state.tlStatus.delete(button.dataset.status) : state.tlStatus.add(button.dataset.status);
    } else if ("clear" in button.dataset) state.tlFocus = null;
    else return;
    renderTimeline();
  });
  tlRows.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-i]");
    if (button) location.hash = tlItems[+button.dataset.i].airport.iata;
  });
  tlRows.addEventListener("pointermove", (event) => {
    const button = event.target.closest("button[data-i]");
    if (!button) { tlTip.hidden = true; return; }
    const { airport, project } = tlItems[+button.dataset.i];
    const span = project.start_year && project.open_year ? `${project.start_year}–${project.open_year}`
      : project.start_year ? `from ${project.start_year}, ${project.status === "completed" ? "opening year not known" : "no opening year yet"}`
      : `opens ${project.open_year}, start year not known`;
    tlTip.innerHTML = `<strong>${esc(airport.iata)} · ${esc(project.name)}</strong>
      <span>${esc(airport.name)}<br>${STATUS_LABELS[project.status]} · construction ${span}${project.cost_usd_m ? `<br>${fmtMoney(project.cost_usd_m)}` : ""}${project.gates_added ? ` · +${project.gates_added} gates` : ""}</span>`;
    tlTip.hidden = false;
    tlTip.style.left = Math.max(8, Math.min(event.clientX + 14, window.innerWidth - tlTip.offsetWidth - 8)) + "px";
    tlTip.style.top = Math.max(8, event.clientY - tlTip.offsetHeight - 10) + "px";
  });
  tlRows.addEventListener("pointerleave", () => { tlTip.hidden = true; });

  // ---------- menu ----------

  const menuButton = document.getElementById("menu-button");
  const siteMenu = document.getElementById("site-menu");
  function setMenu(open) {
    siteMenu.hidden = !open;
    menuButton.setAttribute("aria-expanded", String(open));
  }
  menuButton.addEventListener("click", () => setMenu(siteMenu.hidden));
  siteMenu.addEventListener("click", (event) => { if (event.target.closest("a")) setMenu(false); });
  document.addEventListener("click", (event) => { if (!event.target.closest(".menu-wrap")) setMenu(false); });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !siteMenu.hidden) { setMenu(false); menuButton.focus(); }
  });

  // ---------- views ----------

  const SITE_TITLE = "US Airports";
  const SUBTITLES = {
    map: "Capacity, construction and funding at every US commercial airport",
    timeline: "Every dated construction project, from start to opening",
    passengers: "Every US commercial airport by 2025 passengers",
    hubs: "Where the largest US airlines base their networks",
    lounges: "Airport lounges by provider, size and opening year",
    "lounge-timeline": "When each airport lounge opened or is due to open",
    "lounge-airports": "Which providers have lounges at each airport",
  };

  /** The hash names the view: "passengers" or "lounges", otherwise the map with an optional airport code. */
  function route() {
    const hash = location.hash.slice(1);
    const named = hash.toLowerCase();
    const view = state.view = ["passengers", "lounges", "timeline", "lounge-timeline", "lounge-airports", "hubs"].includes(named) ? named : "map";
    for (const name of ["map", "passengers", "lounges", "timeline", "lounge-timeline", "lounge-airports", "hubs"]) document.getElementById("view-" + name).hidden = name !== view;
    document.querySelectorAll(".menu a").forEach((link) => {
      if (link.dataset.view === view) { link.setAttribute("aria-current", "page"); document.title = `${SITE_TITLE} - ${link.textContent}`; }
      else link.removeAttribute("aria-current");
    });
    document.getElementById("page-title").textContent = document.title;
    document.getElementById("page-subtitle").textContent = SUBTITLES[view];
    if (view === "passengers") { renderChart(); return; }
    if (view === "timeline") { renderTimeline(); return; }
    if (view === "lounge-airports") { if (window.LoungeView) window.LoungeView.showGrid(); return; }
    if (view === "lounge-timeline") { if (window.LoungeView) window.LoungeView.showTimeline(); return; }
    if (view === "hubs") { if (window.HubView) window.HubView.show(); return; }
    if (view === "lounges") { if (window.LoungeView) window.LoungeView.show(); return; }
    layout();
    const code = hash.toUpperCase();
    const want = byCode.has(code) ? code : null;
    if (want !== state.selected) select(want);
  }
  window.addEventListener("hashchange", route);

  // ---------- start ----------

  load().then(() => {
    document.getElementById("map-status").textContent = "";
    renderBaseMap();
    layout();
    new ResizeObserver(layout).observe(svg.node());
    renderPanel();
    renderAirports();
    route();
  }).catch((err) => {
    document.getElementById("map-status").textContent =
      "The map data could not be loaded. If you opened this file directly, serve the folder with a local web server instead.";
    console.error(err);
  });
})();
