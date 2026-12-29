/* global d3, topojson */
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

  const state = {
    year: TODAY_YEAR,   // year used for capacity figures
    mode: "year",       // "year" | "later" | "all"
    selected: null,
    types: new Set(Object.keys(TYPE_LABELS)),
    onlyProjects: false,
    list: "airports",
    hub: "all",
    scale: "linear",
    tlSort: "start",
    tlStatus: new Set(["completed", "construction", "planned"]),
    tlFocus: null,
    chartFocus: null,
    view: "map",
  };

  let airports = [];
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
  let zoomK = 1;

  const zoom = d3.zoom().scaleExtent([0.4, 40]).on("zoom", (ev) => {
    root.attr("transform", ev.transform);
    if (ev.transform.k !== zoomK) {
      zoomK = ev.transform.k;
      sizeMarks();
    }
  });
  svg.call(zoom).on("dblclick.zoom", null);

  // ---------- helpers ----------

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = (u) => (typeof u === "string" && /^https?:\/\//i.test(u) ? u : null);
  const fmtInt = d3.format(",");
  const fmtM = (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, "")) + "M";
  const fmtPax = (v) => (v >= 1000 ? (v / 1000).toFixed(v % 1000 ? 2 : 0) + "B" : v >= 1 ? fmtM(v) : v >= 0.001 ? Math.round(v * 1000) + "K" : "<1K");
  const fmtPct = (v) => Math.round(v * 100) + "%";
  const fmtMoney = (m) => (m >= 1000 ? "$" + (m / 1000).toFixed(m >= 10000 ? 0 : 1) + "B" : "$" + fmtInt(Math.round(m)) + "M");
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "source"; } };

  /** Annual passengers in millions. FAA counts boardings, so total passengers are about twice that. */
  const pax = (a) => (a.e25 * 2) / 1e6;

  function typedProjects(a) {
    return (a.projects || []).filter((p) => state.types.has(p.type in TYPE_LABELS ? p.type : "other"));
  }

  /** No construction start is scheduled within the slider's range. */
  function isUnscheduled(p) {
    if (p.start_year != null) return p.start_year > LAST_YEAR;
    return p.status === "planned";
  }

  /** In a year, a project shows only while it is being built: from its start year through its opening year. */
  function isVisible(p) {
    if (state.mode === "all") return true;
    if (state.mode === "later") return isUnscheduled(p);
    const y = state.year;
    if (p.open_year != null && p.open_year < y) return false;
    if (p.start_year != null) return p.start_year <= y;
    // No start year on record: unscheduled plans wait for the 2035+ stop; work already begun shows until it opens.
    return p.status !== "planned" && p.open_year != null;
  }

  function projectsOf(a) {
    return typedProjects(a).filter(isVisible);
  }

  function phaseOf(p) {
    if (state.mode === "all") return p.status;
    return state.mode === "later" ? "planned" : "construction";
  }

  const whenLabel = () => (state.mode === "all" ? "All" : state.mode === "later" ? LAST_YEAR + "+" : String(state.year));

  /** Designed capacity (million annual passengers) in a given year, or null when none is published. */
  function capacityAt(a, year) {
    if (a.capFuture != null && a.capFutureYear != null && year >= a.capFutureYear) return a.capFuture;
    return a.capNow;
  }

  function strainAt(a, year) {
    const cap = capacityAt(a, year);
    return cap ? pax(a) / cap : null;
  }

  /** Reported cost ($M) of the airport's individual projects at the current slider stop. */
  function spendOf(a) {
    return d3.sum(projectsOf(a), (p) => (p.program ? 0 : p.cost_usd_m || 0));
  }

  function strainClass(s) {
    return s >= 1 ? "strain-crit" : s >= 0.85 ? "strain-warn" : "strain-ok";
  }

  // ---------- data ----------

  async function load() {
    const get = (f) => fetch("data/" + f).then((r) => { if (!r.ok) throw new Error(f + " " + r.status); return r.json(); });
    const [list, projects, grants, us, world] = await Promise.all([
      get("airports.json"), get("projects.json"), get("grants.json"), get("states-10m.json"), get("countries-50m.json"),
    ]);

    const projByCode = new Map(projects.map((p) => [p.iata, p]));
    const grantByCode = new Map(grants.map((g) => [g.iata, g]));
    airports = list.map((a) => {
      const pr = projByCode.get(a.iata) || projByCode.get(a.id) || {};
      const plist = pr.projects || [];
      const upcoming = plist.filter((p) => p.status !== "completed" && p.open_year != null).map((p) => p.open_year);
      return {
        ...a,
        projects: plist,
        capNow: pr.airport_capacity_now_map ?? null,
        capFuture: pr.airport_capacity_future_map ?? null,
        capFutureYear: pr.airport_capacity_future_year ?? (upcoming.length ? Math.max(...upcoming) : null),
        capNote: pr.capacity_note || null,
        capSource: safeUrl(pr.capacity_source),
        gatesNow: pr.gates_now ?? null,
        gatesAsOf: pr.gates_as_of || null,
        gatesSource: safeUrl(pr.gates_source),
        gatesNote: pr.gates_note || null,
        grant: grantByCode.get(a.iata) || grantByCode.get(a.id) || null,
      };
    }).filter((a) => a.e25 > 0);
    airports.sort((x, y) => y.e25 - x.e25);
    byCode = new Map(airports.map((a) => [a.iata, a]));

    const countries = topojson.feature(world, world.objects.countries).features.filter((f) => {
      const [lon, lat] = d3.geoCentroid(f);
      return lon > -170 && lon < -50 && lat > 5;
    });
    geo = {
      countries,
      nation: topojson.feature(us, us.objects.nation),
      states: topojson.mesh(us, us.objects.states, (a, b) => a !== b),
      graticule: d3.geoGraticule().extent([[-180, 0], [-40, 85]]).step([10, 10])(),
    };
  }

  // ---------- map ----------

  function drawBase() {
    gBase.selectAll("*").remove();
    gBase.append("path").attr("class", "graticule").datum(geo.graticule);
    gBase.selectAll("path.country").data(geo.countries).join("path")
      .attr("class", (d) => "country" + (d.id === "840" ? " us" : ""));
    // The world shapes are coarse along the coast; the finer US outline keeps coastal airports on land.
    gBase.append("path").attr("class", "country us").datum(geo.nation);
    gBase.append("path").attr("class", "states").datum(geo.states);

    gAirports.selectAll("circle").data(airports, (d) => d.iata).join("circle")
      .attr("class", "airport")
      .attr("tabindex", -1)
      .on("click", (ev, d) => select(d.iata))
      .on("pointerenter pointermove", showTip)
      .on("pointerleave", () => { tooltip.hidden = true; });

    gLabels.selectAll("text").data(airports, (d) => d.iata).join("text")
      .attr("class", "airport-label")
      .text((d) => d.iata);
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
    for (const a of airports) [a.x, a.y] = projection([a.lon, a.lat]);
    gAirports.selectAll("circle").attr("cx", (d) => d.x).attr("cy", (d) => d.y);
    sizeMarks();
  }

  function labelVisible(d) {
    if (d.iata === state.selected) return true;
    if (state.onlyProjects && !projectsOf(d).length) return false;
    const need = { L: 1.6, M: 3, S: 5.5 }[d.hub] ?? 9;
    return zoomK >= need;
  }

  function sizeMarks() {
    const shrink = Math.pow(zoomK, 0.62);
    gAirports.selectAll("circle").attr("r", (d) => (d.r = radius(pax(d)) / shrink));
    gLabels.selectAll("text")
      .attr("display", (d) => (labelVisible(d) ? null : "none"))
      .style("font-size", 10.5 / zoomK + "px")
      .style("stroke-width", 3 / zoomK + "px")
      .attr("x", (d) => d.x + d.r + 2.5 / zoomK)
      .attr("y", (d) => d.y + 3.5 / zoomK);
  }

  function paint() {
    gAirports.selectAll("circle").each(function (d) {
      const spend = spendOf(d);
      const projects = projectsOf(d);
      const el = d3.select(this);
      el.attr("fill", spend > 0 ? spendColor(spend) : null)
        .classed("unknown", !(spend > 0))
        .classed("has-projects", projects.length > 0)
        .classed("dimmed", state.onlyProjects && !projects.length)
        .classed("selected", d.iata === state.selected);
    });
    gAirports.selectAll("circle.selected").raise();
    sizeMarks();
  }

  function showTip(ev, d) {
    const spend = spendOf(d);
    const n = projectsOf(d).length;
    tooltip.innerHTML = `<strong>${esc(d.iata)} · ${esc(d.name)}</strong>
      <span>${fmtM(pax(d))} passengers in 2025${n ? ` · ${n} project${n > 1 ? "s" : ""}` : ""}${spend > 0 ? ` · ${fmtMoney(spend)}` : ""}</span>`;
    tooltip.hidden = false;
    const wrap = svg.node().getBoundingClientRect();
    const x = ev.clientX - wrap.left, y = ev.clientY - wrap.top;
    tooltip.style.left = Math.min(x + 14, wrap.width - tooltip.offsetWidth - 8) + "px";
    tooltip.style.top = Math.max(8, y - tooltip.offsetHeight - 10) + "px";
  }

  function flyTo(a) {
    const box = svg.node().getBoundingClientRect();
    const k = Math.max(zoomK, 4);
    const t = d3.zoomIdentity.translate(box.width / 2 - a.x * k, box.height / 2 - a.y * k).scale(k);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    (reduce ? svg : svg.transition().duration(650)).call(zoom.transform, t);
  }

  // ---------- panel ----------

  function renderPanel() {
    const a = state.selected && byCode.get(state.selected);
    panel.innerHTML = a ? detailHtml(a) : overviewHtml();
    panel.scrollTop = 0;
  }

  function sourcesHtml() {
    return `<div class="sources">
      <p><b>Passengers:</b> FAA commercial service enplanements for calendar years 2019, 2024 and 2025. Total passengers are estimated as twice boardings.</p>
      <p><b>Capacity and projects:</b> a curated snapshot from airport authorities, master plans and news reports, gathered December 2026. Each project links to its source. Airports without a published design capacity are shown in gray.</p>
      <p><b>Grants:</b> FAA Airport Terminal Program award announcements.</p>
      <p><b>Locations:</b> OurAirports. <b>Map shapes:</b> US Census Bureau and Natural Earth.</p>
    </div>`;
  }

  function overviewHtml() {
    const tracked = airports.filter((a) => projectsOf(a).length);
    const allProjects = tracked.flatMap((a) => projectsOf(a)).filter((p) => !p.program);
    const cost = d3.sum(allProjects, (p) => p.cost_usd_m || 0);
    const withCap = airports.filter((a) => strainAt(a, state.year) != null);
    const over = withCap.filter((a) => strainAt(a, state.year) >= 1);
    const heading = { year: `The buildout in ${state.year}`, later: `Planned for ${LAST_YEAR} or later`, all: "All tracked projects" }[state.mode];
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

    const shown = state.onlyProjects ? airports.filter((a) => projectsOf(a).length || strainAt(a, state.year) != null) : airports;
    const byPassengers = shown.slice().sort((x, y) => y.e25 - x.e25);
    const airportRows = `<li class="rank-head" aria-hidden="true"><span></span><span>Airport</span><span>2025 pax</span></li>` +
      byPassengers.map((a) => `<li><button type="button" data-code="${esc(a.iata)}">
        <span class="code">${esc(a.iata)}</span><span class="name">${esc(a.city)} · ${esc(a.name)}</span>
        <span class="pax">${fmtPax(pax(a))}</span>
      </button></li>`).join("");

    const priced = tracked.flatMap((a) => projectsOf(a).filter((p) => !p.program).map((p) => ({ a, p }))).sort((x, y) => (y.p.cost_usd_m || 0) - (x.p.cost_usd_m || 0));
    const projectRows = priced.map(({ a, p }) => `<li><button type="button" data-code="${esc(a.iata)}">
        <span class="code">${esc(a.iata)}</span><span class="name">${esc(p.name)}</span>
        <span class="meter">${p.cost_usd_m ? `<b>${fmtMoney(p.cost_usd_m)}</b>` : `<span class="muted">no cost</span>`}<i class="status-dot ${phaseOf(p)}" title="${STATUS_LABELS[phaseOf(p)]}"></i></span>
      </button></li>`).join("");

    const showProjects = state.list === "projects";
    const rows = showProjects ? projectRows : airportRows;

    const chips = Object.entries(TYPE_LABELS).map(([k, label]) =>
      `<button type="button" class="chip" data-type="${k}" aria-pressed="${state.types.has(k)}">${label}</button>`).join("");

    return `
      <h2>${heading}</h2>
      <p class="muted">Where US airports are adding capacity, and which are running past what they were designed for.</p>
      <div class="tiles">
        <div class="tile"><b>${fmtInt(airports.length)}</b><span>commercial airports mapped</span></div>
        <div class="tile"><b>${allProjects.length}</b><span>${countLabel}</span></div>
        <div class="tile"><b>${cost ? fmtMoney(cost) : "n/a"}</b><span>reported cost of those projects</span></div>
        <div class="tile ${over.length ? "alert" : ""}"><b>${over.length} <small class="muted">of ${withCap.length}</small></b><span>at or over designed capacity</span></div>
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
      ${sourcesHtml()}`;
  }

  function capacityHtml(a) {
    const capNow = a.capNow, capFuture = a.capFuture, p = pax(a);
    const cap = capacityAt(a, state.year);
    if (cap == null && capFuture == null) {
      return `<div class="capacity"><div class="headline"><b>${fmtM(p)}</b><span class="muted">passengers in 2025</span></div>
        <p class="muted small">No published design capacity found for this airport, so strain is not rated.</p></div>`;
    }
    const s = cap ? p / cap : null;
    const max = Math.max(p, capNow || 0, capFuture || 0) * 1.12;
    const pos = (v) => (v / max * 100).toFixed(1) + "%";
    const futureLabel = capFuture == null ? "" : a.capFutureYear ? `${fmtM(capFuture)} by ${a.capFutureYear}` : `${fmtM(capFuture)} planned`;
    return `<div class="capacity">
      <div class="headline">
        <b>${s != null ? fmtPct(s) : "n/a"}</b>
        ${s != null ? `<span class="pill ${strainClass(s)}">${s >= 1 ? "Over designed capacity" : s >= 0.85 ? "Near capacity" : "Room to grow"}</span>` : ""}
      </div>
      <div class="muted small">${fmtM(p)} passengers in 2025${cap ? ` against ${fmtM(cap)} of designed capacity in ${state.year}` : ""}</div>
      <div class="bullet" role="img" aria-label="Passengers compared with designed capacity">
        <div class="track"></div>
        <div class="fill" style="width:${pos(p)};background:${s != null ? strainColor(s) : "var(--unknown)"}"></div>
        ${capNow != null ? `<div class="mark now" style="left:${pos(capNow)}"><span>${fmtM(capNow)} today</span></div>` : ""}
        ${capFuture != null ? `<div class="mark future" style="left:${pos(capFuture)}"><span>${futureLabel}</span></div>` : ""}
      </div>
      ${a.capNote ? `<p class="muted small">${esc(a.capNote)}${a.capSource ? ` <a href="${esc(a.capSource)}" target="_blank" rel="noopener">${esc(host(a.capSource))}</a>` : ""}</p>` : ""}
    </div>`;
  }

  /** Gates open today plus the gates that projects not yet open will add. Independent of the slider. */
  function gatesHtml(a) {
    const coming = a.projects.filter((p) => !p.program && p.status !== "completed" && p.gates_added > 0)
      .sort((x, y) => (x.open_year ?? 9999) - (y.open_year ?? 9999));
    if (a.gatesNow == null && !coming.length) return "";
    const added = d3.sum(coming, (p) => p.gates_added);
    return `<h3>Gates</h3>
      <dl class="kv">
        <dt>Gates today${a.gatesAsOf ? ` <span class="small">(${esc(a.gatesAsOf)})</span>` : ""}</dt><dd>${a.gatesNow != null ? fmtInt(a.gatesNow) : `<span class="muted">not found</span>`}</dd>
        ${coming.map((p) => `<dt>${esc(p.name)}${p.open_year ? ` · ${p.open_year}` : ""}</dt><dd class="up">+${p.gates_added}</dd>`).join("")}
        ${coming.length && a.gatesNow != null ? `<dt><b>After tracked projects</b></dt><dd><b>${fmtInt(a.gatesNow + added)}</b></dd>` : ""}
      </dl>
      ${a.gatesNote || a.gatesSource ? `<p class="muted small">${esc(a.gatesNote || "")}${a.gatesSource ? ` <a href="${esc(a.gatesSource)}" target="_blank" rel="noopener">${esc(host(a.gatesSource))}</a>` : ""}</p>` : ""}`;
  }

  function change(now, then) {
    if (!now || !then) return `<span class="muted">n/a</span>`;
    const c = now / then - 1;
    return `<span class="${c >= 0 ? "up" : "down"}">${c >= 0 ? "+" : "−"}${Math.abs(c * 100).toFixed(1)}%</span>`;
  }

  function projectHtml(p) {
    const st = phaseOf(p);
    const facts = [];
    if (p.start_year && p.open_year) facts.push(`<span>Construction <b>${p.start_year}–${p.open_year}</b></span>`);
    else if (p.start_year) facts.push(`<span>Construction from <b>${p.start_year}</b></span>`);
    else if (p.open_year) facts.push(`<span>${p.status === "completed" ? "Opened" : "Opens"} <b>${p.open_year}</b></span>`);
    else if (p.status === "planned") facts.push(`<span>No start date</span>`);
    if (p.cost_usd_m) facts.push(`<span>Cost <b>${fmtMoney(p.cost_usd_m)}</b></span>`);
    if (p.gates_added) facts.push(`<span>Gates <b>+${p.gates_added}</b></span>`);
    let cap = "";
    if (p.capacity_after_map != null) {
      cap = `<div class="cap">Designed capacity ${p.capacity_before_map != null ? `${fmtM(p.capacity_before_map)} → ` : "to "}<b>${fmtM(p.capacity_after_map)}</b> passengers a year</div>`;
    }
    const url = safeUrl(p.source);
    return `<article class="project">
      <div class="project-head"><h4>${esc(p.name)}</h4><span class="pill ${st}">${STATUS_LABELS[st]}</span></div>
      <div class="facts"><span>${p.program ? "Whole-airport program" : esc(TYPE_LABELS[p.type] || TYPE_LABELS.other)}</span>${facts.join("")}</div>
      ${cap}
      ${p.summary ? `<p>${esc(p.summary)}</p>` : ""}
      ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Source: ${esc(host(url))}</a>` : ""}
    </article>`;
  }

  function detailHtml(a) {
    const projects = projectsOf(a).slice().sort((x, y) => !!x.program - !!y.program || (y.cost_usd_m || 0) - (x.cost_usd_m || 0));
    const others = typedProjects(a).length - projects.length;
    const title = { year: `Under construction in ${state.year}`, later: `Planned for ${LAST_YEAR} or later`, all: "All projects" }[state.mode];
    const g = a.grant;
    return `
      <button type="button" class="back" id="back">← All airports</button>
      <div class="airport-head">
        <span class="iata">${esc(a.iata)}</span>
        <div><h2>${esc(a.name)}</h2><div class="meta">${esc(a.city)}, ${esc(a.st)} · ${HUB_LABELS[a.hub] || ""}</div></div>
      </div>

      <h3>Capacity strain</h3>
      ${capacityHtml(a)}

      ${gatesHtml(a)}

      <h3>Traffic</h3>
      <dl class="kv">
        <dt>Boardings, 2025</dt><dd>${fmtInt(a.e25)}</dd>
        <dt>Change from 2024</dt><dd>${change(a.e25, a.e24)}</dd>
        <dt>Change from 2019</dt><dd>${change(a.e25, a.e19)}</dd>
      </dl>

      ${g ? `<h3>Federal terminal grants</h3>
      <dl class="kv">
        <dt>Airport Terminal Program total</dt><dd>${fmtMoney(g.atp_total_usd_m)}</dd>
        ${(g.awards || []).map((w) => `<dt>FY${esc(w.fy)}${w.purpose ? ` · ${esc(w.purpose)}` : ""}</dt><dd>${fmtMoney(w.usd_m)}</dd>`).join("")}
      </dl>` : ""}

      <h3>${title}</h3>
      ${projects.length ? projects.map(projectHtml).join("") : `<p class="muted">${a.projects.length ? "Nothing here for this slider position and these project types." : "No major projects tracked at this airport yet."}</p>`}
      ${others ? `<p class="muted small">${others} other project${others > 1 ? "s" : ""} at this airport fall${others > 1 ? "" : "s"} outside this slider position. Move the slider to All to see every project.</p>` : ""}
      ${sourcesHtml()}`;
  }

  // ---------- interaction ----------

  function select(code, opts = {}) {
    const a = code && byCode.get(code);
    state.selected = a ? a.iata : null;
    try { history.replaceState(null, "", a ? "#" + a.iata : location.pathname + location.search); } catch { /* sandboxed */ }
    renderPanel();
    paint();
    if (a && opts.fly !== false) flyTo(a);
  }

  panel.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.code) return select(b.dataset.code);
    if (b.id === "back") return select(null);
    if (b.dataset.list) {
      state.list = b.dataset.list;
    } else if (b.dataset.type) {
      state.types.has(b.dataset.type) ? state.types.delete(b.dataset.type) : state.types.add(b.dataset.type);
    } else if (b.id === "only-projects") {
      state.onlyProjects = !state.onlyProjects;
    } else return;
    renderPanel();
    paint();
  });

  const yearInput = document.getElementById("year");
  yearInput.value = TODAY_YEAR;
  yearInput.setAttribute("aria-valuetext", TODAY_YEAR);
  document.getElementById("year-out").textContent = TODAY_YEAR;
  yearInput.addEventListener("input", () => {
    const pos = +yearInput.value;
    state.mode = pos === POS_ALL ? "all" : pos === POS_LATER ? "later" : "year";
    // Capacity figures need a real year: the last one for 2035+, today for All.
    state.year = state.mode === "all" ? TODAY_YEAR : Math.min(pos, LAST_YEAR);
    document.getElementById("year-out").textContent = whenLabel();
    yearInput.setAttribute("aria-valuetext", whenLabel());
    const top = panel.scrollTop;
    renderPanel();
    panel.scrollTop = top;
    paint();
  });

  document.getElementById("zoom-in").addEventListener("click", () => svg.transition().duration(250).call(zoom.scaleBy, 1.8));
  document.getElementById("zoom-out").addEventListener("click", () => svg.transition().duration(250).call(zoom.scaleBy, 1 / 1.8));
  document.getElementById("zoom-reset").addEventListener("click", () => svg.transition().duration(400).call(zoom.transform, d3.zoomIdentity));

  const search = document.getElementById("airport-search");
  const results = document.getElementById("search-results");
  function runSearch() {
    const q = search.value.trim().toLowerCase();
    if (!q) { results.hidden = true; return; }
    const lounge = state.view.startsWith("lounge");
    const pool = state.view === "hubs" ? airports.filter((a) => window.HubView && window.HubView.has(a.iata))
      : lounge ? airports.filter((a) => window.LoungeView && window.LoungeView.has(a.iata))
      : state.view === "timeline" ? airports.filter((a) => a.projects.some(onTimeline))
      : airports;
    const hits = pool.filter((a) =>
      a.iata.toLowerCase().startsWith(q) || a.name.toLowerCase().includes(q) || a.city.toLowerCase().includes(q))
      .sort((x, y) => (y.iata.toLowerCase() === q) - (x.iata.toLowerCase() === q))
      .slice(0, 8);
    results.innerHTML = hits.length
      ? hits.map((a) => `<li><button type="button" data-code="${esc(a.iata)}"><span class="code">${esc(a.iata)}</span><span>${esc(a.name)}, ${esc(a.st)}</span></button></li>`).join("")
      : `<li class="muted" style="padding:6px 8px">${state.view === "hubs" ? "No hub airport found" : lounge ? "No airport with lounges found" : state.view === "timeline" ? "No airport with dated projects found" : "No airport found"}</li>`;
    results.hidden = false;
  }
  search.addEventListener("input", runSearch);
  search.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") { const first = results.querySelector("button"); if (first) first.click(); }
    if (ev.key === "Escape") results.hidden = true;
  });
  results.addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-code]");
    if (!b) return;
    results.hidden = true;
    search.value = "";
    const code = b.dataset.code;
    if (state.view === "hubs") window.HubView.select(code);
    else if (state.view === "lounges") window.LoungeView.select(code);
    else if (state.view === "lounge-timeline") window.LoungeView.focusTimeline(code);
    else if (state.view === "lounge-airports") window.LoungeView.focusGrid(code);
    else if (state.view === "timeline") { state.tlFocus = code; renderTimeline(); }
    else if (state.view === "passengers") { state.chartFocus = code; renderChart(); }
    else location.hash = code;
  });
  document.addEventListener("click", (ev) => { if (!ev.target.closest(".search")) results.hidden = true; });

  // ---------- passenger chart view ----------

  const HUB_FILTERS = [["all", "All airports"], ["L", "Large hubs"], ["M", "Medium hubs"], ["S", "Small hubs"], ["other", "Nonhub and other"]];
  const bars = document.getElementById("bars");
  const chartTip = document.getElementById("chart-tip");
  let chartRows = [];
  let chartX = null;

  function renderChart() {
    document.getElementById("hub-filter").innerHTML =
      HUB_FILTERS.map(([k, label]) =>
        `<button type="button" class="chip" data-hub="${k}" aria-pressed="${state.hub === k}">${label}</button>`).join("") +
      `<span class="chip-gap"></span>` +
      [["linear", "Linear scale"], ["log", "Log scale"]].map(([k, label]) =>
        `<button type="button" class="chip" data-scale="${k}" aria-pressed="${state.scale === k}">${label}</button>`).join("") +
      (state.chartFocus ? `<span class="chip-gap"></span><button type="button" class="chip" data-clear aria-pressed="true" aria-label="Clear highlight of ${esc(state.chartFocus)}">${esc(state.chartFocus)} ✕</button>` : "");

    const inHub = (a) => state.hub === "all" || (state.hub === "other" ? !"LMS".includes(a.hub) : a.hub === state.hub);
    if (state.chartFocus && !inHub(byCode.get(state.chartFocus))) { state.hub = "all"; return renderChart(); }
    const rows = chartRows = airports.filter((a) => state.hub === "all" || (state.hub === "other" ? !"LMS".includes(a.hub) : a.hub === state.hub));
    const total = d3.sum(rows, pax);
    document.getElementById("chart-count").textContent =
      `${fmtInt(rows.length)} airports, ${total >= 1000 ? (total / 1000).toFixed(2) + " billion" : fmtPax(total)} passengers in total.` +
      (state.scale === "log" ? " On a log scale each gridline is ten times the one below." : "");

    const W = Math.max(320, bars.clientWidth);
    const H = Math.max(340, Math.min(620, window.innerHeight - 300));
    const m = { t: 14, r: 10, b: 46, l: 54 };
    const n = rows.length;
    const x = chartX = d3.scaleBand().domain(d3.range(n)).range([m.l, W - m.r]).paddingInner(n <= 90 ? 0.22 : 0);
    const top = d3.max(rows, pax) || 1;
    const log = state.scale === "log";
    // The log axis starts at 1,000 passengers; the few airports below that sit on the baseline.
    const floor = 0.001;
    const y = log
      ? d3.scaleLog().domain([floor, top]).range([H - m.b, m.t]).nice().clamp(true)
      : d3.scaleLinear().domain([0, top]).range([H - m.b, m.t]).nice(5);
    const ticks = log
      ? d3.range(Math.round(Math.log10(y.domain()[0])), Math.round(Math.log10(y.domain()[1])) + 1).map((e) => Math.pow(10, e))
      : y.ticks(5);
    const base = y.range()[0];
    const bw = Math.max(1, x.bandwidth());
    const rx = bw >= 8 ? 3 : 0;

    const grid = ticks.map((t) => `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}"></line>
      <text class="tick" x="${m.l - 8}" y="${y(t) + 3.5}" text-anchor="end">${t === 0 ? "0" : fmtPax(t)}</text>`).join("");
    const marks = rows.map((a, i) => {
      const yy = y(Math.max(pax(a), log ? floor : 0));
      const h = Math.max(1, base - yy);
      return `<rect class="vbar${a.iata === state.chartFocus ? " found" : ""}" data-i="${i}" x="${x(i)}" y="${base - h}" width="${bw}" height="${h}" rx="${Math.min(rx, h)}"></rect>`;
    }).join("");
    let xLabels;
    if (x.step() >= 22) {
      xLabels = rows.map((a, i) => `<text class="tick" x="${x(i) + bw / 2}" y="${base + 15}" text-anchor="middle">${esc(a.iata)}</text>`).join("");
    } else {
      const every = n > 300 ? 100 : n > 120 ? 50 : 25;
      const marksAt = [0].concat(d3.range(every - 1, n, every));
      xLabels = marksAt.map((i) => `<text class="tick" x="${x(i) + bw / 2}" y="${base + 15}" text-anchor="${i === 0 ? "start" : "middle"}">#${i + 1}</text>`).join("");
    }
    const fi = rows.findIndex((a) => a.iata === state.chartFocus);
    let found = "";
    if (fi >= 0) {
      const a = rows[fi];
      const cx = x(fi) + bw / 2;
      const anchor = cx > W - 170 ? "end" : cx < m.l + 90 ? "start" : "middle";
      found = `<line class="found-line" x1="${cx}" x2="${cx}" y1="${m.t + 16}" y2="${base}"></line>
        <text class="found-label" x="${cx}" y="${m.t + 11}" text-anchor="${anchor}">#${fi + 1} · ${esc(a.iata)} · ${fmtPax(pax(a))} passengers</text>`;
    }
    bars.innerHTML = `<svg class="vchart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img"
        aria-label="Bar chart of ${n} airports ranked by 2025 passengers, ${log ? "log" : "linear"} scale">
      ${grid}${found}${marks}
      <line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${base}" y2="${base}"></line>
      ${xLabels}
      <text class="axis-title" x="${(m.l + W - m.r) / 2}" y="${H - 6}" text-anchor="middle">Airports ranked by 2025 passengers, largest first</text>
      <rect class="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${base - m.t + 20}"></rect>
    </svg>`;
  }

  function barAt(ev) {
    if (!chartX || !chartRows.length) return -1;
    const box = bars.querySelector("svg").getBoundingClientRect();
    const i = Math.floor((ev.clientX - box.left - chartX.range()[0]) / chartX.step());
    return i >= 0 && i < chartRows.length ? i : -1;
  }

  document.getElementById("hub-filter").addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.hub) state.hub = b.dataset.hub;
    else if (b.dataset.scale) state.scale = b.dataset.scale;
    else if ("clear" in b.dataset) state.chartFocus = null;
    else return;
    renderChart();
  });
  bars.addEventListener("click", (ev) => {
    const i = barAt(ev);
    if (i >= 0) location.hash = chartRows[i].iata;
  });
  bars.addEventListener("pointermove", (ev) => {
    const i = barAt(ev);
    bars.querySelectorAll(".vbar.on").forEach((el) => el.classList.remove("on"));
    if (i < 0) { chartTip.hidden = true; return; }
    const a = chartRows[i];
    bars.querySelector(`.vbar[data-i="${i}"]`).classList.add("on");
    const yoy = a.e24 ? (a.e25 / a.e24 - 1) * 100 : null;
    chartTip.innerHTML = `<strong>#${i + 1} · ${esc(a.iata)} · ${esc(a.name)}</strong>
      <span>${esc(a.city)}, ${esc(a.st)} · ${HUB_LABELS[a.hub] || ""}<br>${fmtInt(a.e25 * 2)} passengers in 2025 (${fmtInt(a.e25)} boardings)${yoy == null ? "" : `<br>${yoy >= 0 ? "+" : "−"}${Math.abs(yoy).toFixed(1)}% from 2024`}</span>`;
    chartTip.hidden = false;
    chartTip.style.left = Math.max(8, Math.min(ev.clientX + 14, window.innerWidth - chartTip.offsetWidth - 8)) + "px";
    chartTip.style.top = Math.max(8, ev.clientY - chartTip.offsetHeight - 10) + "px";
  });
  bars.addEventListener("pointerleave", () => {
    chartTip.hidden = true;
    bars.querySelectorAll(".vbar.on").forEach((el) => el.classList.remove("on"));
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

  const onTimeline = (p) => !p.program && (p.start_year != null || p.open_year != null);

  function renderTimeline() {
    document.getElementById("tl-controls").innerHTML =
      TL_SORTS.map(([k, label]) =>
        `<button type="button" class="chip" data-sort="${k}" aria-pressed="${state.tlSort === k}">${label}</button>`).join("") +
      `<span class="chip-gap"></span>` +
      Object.entries(STATUS_LABELS).map(([k, label]) =>
        `<button type="button" class="chip" data-status="${k}" aria-pressed="${state.tlStatus.has(k)}">${label}</button>`).join("") +
      (state.tlFocus ? `<span class="chip-gap"></span><button type="button" class="chip" data-clear aria-pressed="true" aria-label="Show all airports again">Only ${esc(state.tlFocus)} ✕</button>` : "");

    const all = airports.flatMap((a) => a.projects.filter((p) => !p.program).map((p) => ({ a, p })));
    const dated = all.filter(({ p }) => p.start_year != null || p.open_year != null);
    const first = ({ p }) => p.start_year ?? p.open_year;
    const items = dated.filter(({ a, p }) => state.tlStatus.has(p.status) && (!state.tlFocus || a.iata === state.tlFocus));
    const sorters = {
      start: (x, y) => first(x) - first(y) || (x.p.open_year ?? 9999) - (y.p.open_year ?? 9999),
      cost: (x, y) => (y.p.cost_usd_m || 0) - (x.p.cost_usd_m || 0),
      airport: (x, y) => y.a.e25 - x.a.e25 || first(x) - first(y),
    };
    items.sort(sorters[state.tlSort]);
    tlItems = items;

    const y0 = Math.min(2020, d3.min(dated, first) ?? 2020);
    const pos = (y) => ((Math.min(Math.max(y, y0), TL_END) - y0) / (TL_END - y0)) * 100;
    const years = d3.range(y0, TL_END + 1);
    const grid = years.map((y) => `<i style="left:${pos(y)}%"></i>`).join("") +
      `<i class="today" style="left:${pos(TODAY_POS)}%"></i>`;
    document.getElementById("tl-count").textContent =
      `${items.length} projects shown. ${all.length - dated.length} tracked projects have no start or opening year and are left out, as are whole-airport programs.`;

    const axis = `<div class="tl-row tl-axis" aria-hidden="true"><span></span><span></span>
      <div class="tl-track">${years.filter((y) => y % 2 === 0 && y < TL_END).map((y) => `<b style="left:${pos(y)}%">${y}</b>`).join("")}
        <b class="today-label" style="left:${pos(TODAY_POS)}%">Today</b></div><span></span></div>`;
    tlRows.innerHTML = axis + items.map(({ a, p }, i) => {
      const from = p.start_year ?? p.open_year;
      const done = p.status === "completed";
      const to = p.open_year != null ? p.open_year + 1 : done ? Math.max(from + 1, TODAY_POS) : TL_END;
      const cls = `tl-bar ${p.status}${p.open_year == null && !done ? " open-ended" : ""}${p.start_year == null ? " no-start" : ""}`;
      return `<button type="button" class="tl-row" data-i="${i}">
        <span class="code">${esc(a.iata)}</span><span class="name">${esc(p.name)}</span>
        <span class="tl-track">${grid}<span class="${cls}" style="left:${pos(from)}%;width:${Math.max(0.6, pos(to) - pos(from))}%"></span></span>
        <span class="val">${p.cost_usd_m ? fmtMoney(p.cost_usd_m) : ""}</span>
      </button>`;
    }).join("");
  }

  document.getElementById("tl-controls").addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.sort) state.tlSort = b.dataset.sort;
    else if (b.dataset.status) {
      state.tlStatus.has(b.dataset.status) ? state.tlStatus.delete(b.dataset.status) : state.tlStatus.add(b.dataset.status);
    } else if ("clear" in b.dataset) state.tlFocus = null;
    else return;
    renderTimeline();
  });
  tlRows.addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-i]");
    if (b) location.hash = tlItems[+b.dataset.i].a.iata;
  });
  tlRows.addEventListener("pointermove", (ev) => {
    const b = ev.target.closest("button[data-i]");
    if (!b) { tlTip.hidden = true; return; }
    const { a, p } = tlItems[+b.dataset.i];
    const span = p.start_year && p.open_year ? `${p.start_year}–${p.open_year}`
      : p.start_year ? `from ${p.start_year}, ${p.status === "completed" ? "opening year not known" : "no opening year yet"}`
      : `opens ${p.open_year}, start year not known`;
    tlTip.innerHTML = `<strong>${esc(a.iata)} · ${esc(p.name)}</strong>
      <span>${esc(a.name)}<br>${STATUS_LABELS[p.status]} · construction ${span}${p.cost_usd_m ? `<br>${fmtMoney(p.cost_usd_m)}` : ""}${p.gates_added ? ` · +${p.gates_added} gates` : ""}</span>`;
    tlTip.hidden = false;
    tlTip.style.left = Math.max(8, Math.min(ev.clientX + 14, window.innerWidth - tlTip.offsetWidth - 8)) + "px";
    tlTip.style.top = Math.max(8, ev.clientY - tlTip.offsetHeight - 10) + "px";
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
  siteMenu.addEventListener("click", (ev) => { if (ev.target.closest("a")) setMenu(false); });
  document.addEventListener("click", (ev) => { if (!ev.target.closest(".menu-wrap")) setMenu(false); });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !siteMenu.hidden) { setMenu(false); menuButton.focus(); }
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
    for (const v of ["map", "passengers", "lounges", "timeline", "lounge-timeline", "lounge-airports", "hubs"]) document.getElementById("view-" + v).hidden = v !== view;
    document.querySelectorAll(".menu a").forEach((el) => {
      if (el.dataset.view === view) { el.setAttribute("aria-current", "page"); document.title = `${SITE_TITLE} - ${el.textContent}`; }
      else el.removeAttribute("aria-current");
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
    drawBase();
    layout();
    new ResizeObserver(layout).observe(svg.node());
    renderPanel();
    paint();
    route();
  }).catch((err) => {
    document.getElementById("map-status").textContent =
      "The map data could not be loaded. If you opened this file directly, serve the folder with a local web server instead.";
    console.error(err);
  });
})();
