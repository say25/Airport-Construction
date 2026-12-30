/* global d3 */
// Lounge map: airports sized by lounge square footage, with a provider filter and a detail panel.
window.LoungeMapView = (function () {
  "use strict";

  const { Filters, Lounges } = window;
  const { esc, safeUrl, host, fmtInt } = window.Shared;
  const { LAST_YEAR, TODAY_YEAR, GROUPS, airports, byCode, providers, geo, yearOf } = Lounges;
  const POS_ALL = LAST_YEAR + 1;

  const saved = Filters.saved("lounges");
  const state = { pos: TODAY_YEAR, providers: new Set(), selected: null };
  let ready = null;
  let zoomScale = 1;

  const svg = d3.select("#lounge-map");
  const root = svg.append("g");
  const gBase = root.append("g");
  const gDots = root.append("g");
  const gLabels = root.append("g");
  const tooltip = document.getElementById("lounge-tooltip");
  const panel = document.getElementById("lounge-panel");
  const slider = document.getElementById("lounge-year");
  slider.value = Number.isInteger(saved.pos) ? saved.pos : TODAY_YEAR;
  state.pos = +slider.value;
  const projection = d3.geoConicEqualArea().parallels([29.5, 45.5]).rotate([98, 0]).center([0, 38]);
  const path = d3.geoPath(projection);
  const radius = d3.scaleSqrt().domain([0, 150000]).range([5, 30]).clamp(true);

  const zoom = d3.zoom().scaleExtent([0.4, 40]).on("zoom", (event) => {
    root.attr("transform", event.transform);
    if (event.transform.k !== zoomScale) { zoomScale = event.transform.k; sizeMarks(); }
  });
  svg.call(zoom).on("dblclick.zoom", null);

  const fmtSqft = (sqft) => (sqft >= 1e6 ? (sqft / 1e6).toFixed(2) + "M" : sqft >= 10000 ? Math.round(sqft / 1000) + "K" : fmtInt(Math.round(sqft))) + " sq ft";
  const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const isAll = () => state.pos === POS_ALL;
  const whenLabel = () => (isAll() ? "All" : String(state.pos));
  document.getElementById("lounge-year-out").textContent = whenLabel();
  slider.setAttribute("aria-valuetext", whenLabel());

  function isVisible(lounge) {
    if (!state.providers.has(lounge.provider)) return false;
    if (isAll()) return true;
    const year = yearOf(lounge);
    // An open lounge with no opening year on record is treated as already there.
    if (year == null) return lounge.status === "open";
    return year <= state.pos;
  }

  const loungesOf = (airport) => airport.lounges.filter(isVisible);
  /** Space a lounge adds. A replacement's published size is its new total, so the space it replaces comes off. */
  const netSqft = (lounge) => (lounge.sqft ? Math.max(0, lounge.sqft - (lounge.replaces_sqft || 0)) : 0);

  /** Draws the base map and marks once the data is in. */
  function setup() {
    const names = providers.map((provider) => provider.name);
    state.providers = Filters.set(saved.providers, names, names);
    Filters.register("lounges", () => ({ pos: state.pos, providers: [...state.providers] }));

  gBase.append("path").attr("class", "graticule").datum(geo.graticule);
  gBase.selectAll("path.country").data(geo.countries).join("path")
    .attr("class", (country) => "country" + (country.id === "840" ? " us" : ""));
  // The world shapes are coarse along the coast; the finer US outline keeps coastal airports on land.
  gBase.append("path").attr("class", "country us").datum(geo.nation);
  gBase.append("path").attr("class", "states").datum(geo.states);
  gDots.selectAll("circle").data(airports, (airport) => airport.iata).join("circle")
    .attr("class", "lounge-dot")
    .on("click", (event, airport) => select(airport.iata))
    .on("pointerenter pointermove", renderTooltip)
    .on("pointerleave", () => { tooltip.hidden = true; });
  gLabels.selectAll("text").data(airports, (airport) => airport.iata).join("text")
    .attr("class", "airport-label").text((airport) => airport.iata);

  new ResizeObserver(layout).observe(svg.node());
  document.getElementById("lounge-status").textContent = "";
  }

  function layout() {
    const box = svg.node().getBoundingClientRect();
    if (!box.width || !box.height || !geo.nation) return;
    svg.attr("viewBox", `0 0 ${box.width} ${box.height}`);
    const frame = { type: "MultiPoint", coordinates: [[-125, 24], [-66, 24], [-125, 50], [-66, 50]] };
    projection.fitExtent([[24, 24], [box.width - 24, box.height - 24]], frame);
    zoom.translateExtent([[-box.width * 1.5, -box.height * 1.5], [box.width * 2, box.height * 2]]);
    gBase.selectAll("path").attr("d", path);
    for (const airport of airports) [airport.x, airport.y] = projection([airport.lon, airport.lat]);
    gDots.selectAll("circle").attr("cx", (airport) => airport.x).attr("cy", (airport) => airport.y);
    renderDots();
  }

  function sizeMarks() {
    const shrink = Math.pow(zoomScale, 0.62);
    gDots.selectAll("circle").attr("r", (airport) => (airport.radius = (airport.loungeCount ? radius(airport.sqft) : 0) / shrink));
    const labelLimit = zoomScale >= 3 ? 500 : zoomScale >= 1.6 ? 40 : 14;
    const labeled = new Set(airports.filter((airport) => airport.loungeCount).sort((left, right) => right.sqft - left.sqft).slice(0, labelLimit).map((airport) => airport.iata));
    gLabels.selectAll("text")
      .attr("display", (airport) => (airport.loungeCount && (labeled.has(airport.iata) || airport.iata === state.selected) ? null : "none"))
      .style("font-size", 10.5 / zoomScale + "px")
      .style("stroke-width", 3 / zoomScale + "px")
      .attr("x", (airport) => airport.x + airport.radius + 2.5 / zoomScale)
      .attr("y", (airport) => airport.y + 3.5 / zoomScale);
  }

  function renderDots() {
    for (const airport of airports) {
      const visible = loungesOf(airport);
      airport.loungeCount = visible.length;
      airport.sqft = d3.sum(visible, netSqft);
      airport.future = visible.some((lounge) => lounge.status !== "open");
    }
    gDots.selectAll("circle")
      .sort((left, right) => right.sqft - left.sqft)
      .attr("display", (airport) => (airport.loungeCount ? null : "none"))
      .classed("no-size", (airport) => airport.loungeCount > 0 && !airport.sqft)
      .classed("selected", (airport) => airport.iata === state.selected);
    sizeMarks();
  }

  function renderTooltip(event, airport) {
    tooltip.innerHTML = `<strong>${esc(airport.iata)} · ${esc(airport.name)}</strong>
      <span>${airport.loungeCount} lounge${airport.loungeCount > 1 ? "s" : ""}${airport.sqft ? ` · ${fmtSqft(airport.sqft)}` : " · size not published"}</span>`;
    tooltip.hidden = false;
    const wrap = svg.node().getBoundingClientRect();
    tooltip.style.left = Math.min(event.clientX - wrap.left + 14, wrap.width - tooltip.offsetWidth - 8) + "px";
    tooltip.style.top = Math.max(8, event.clientY - wrap.top - tooltip.offsetHeight - 10) + "px";
  }

  // ---------- panel ----------

  function renderFilters() {
    return GROUPS.map(([kind, label]) => {
      const list = providers.filter((provider) => provider.kind === kind);
      if (!list.length) return "";
      return `<fieldset class="checks"><legend>${label}</legend>${list.map((provider) =>
        `<label><input type="checkbox" id="prov-${slug(provider.name)}" data-provider="${esc(provider.name)}"${state.providers.has(provider.name) ? " checked" : ""}>
          <span>${esc(provider.name)}</span><span class="muted num">${provider.count}</span></label>`).join("")}</fieldset>`;
    }).join("");
  }

  function renderSources() {
    return `<div class="sources">
      <p><b>Lounges:</b> a curated snapshot from issuer and airline lounge pages, airport announcements and travel press, gathered December 2026. Each lounge links to its source.</p>
      <p><b>Size:</b> dots add up published square footage only. Lounges with no published size are counted but add nothing to the dot.</p>
      <p><b>Timeline:</b> an open lounge with no opening year on record is shown in every year.</p>
    </div>`;
  }

  function renderOverview() {
    const shown = airports.filter((airport) => airport.loungeCount).sort((left, right) => right.sqft - left.sqft || right.loungeCount - left.loungeCount);
    const lounges = shown.flatMap(loungesOf);
    const sized = lounges.filter((lounge) => lounge.sqft);
    const rows = shown.map((airport) => `<li><button type="button" data-code="${esc(airport.iata)}">
        <span class="code">${esc(airport.iata)}</span><span class="name">${esc(airport.city)} · ${airport.loungeCount} lounge${airport.loungeCount > 1 ? "s" : ""}</span>
        <span class="meter">${airport.sqft ? `<b>${fmtSqft(airport.sqft)}</b>` : `<span class="muted">no size</span>`}</span>
      </button></li>`).join("");
    return `
      <h2>${isAll() ? "All lounges, open and announced" : `Airport lounges in ${state.pos}`}</h2>
      <p class="muted">${isAll() ? "Every lounge on record, including announced ones with no opening date." : state.pos > TODAY_YEAR ? "Lounges open today plus those due to open by this year." : "Lounges that were open by this year."}</p>
      <div class="tiles">
        <div class="tile"><b>${fmtInt(lounges.length)}</b><span>lounges at ${shown.length} airports</span></div>
        <div class="tile"><b>${fmtSqft(d3.sum(sized, netSqft))}</b><span>published size, from ${sized.length} lounges</span></div>
      </div>
      <h3>Lounge providers</h3>
      <div class="check-actions"><button type="button" class="chip" id="prov-all">Select all</button><button type="button" class="chip" id="prov-none">Clear all</button></div>
      ${renderFilters()}
      <h3>Airports by lounge space</h3>
      <ol class="rank">${rows || `<li class="muted">No lounges match this year and these providers.</li>`}</ol>
      ${renderSources()}`;
  }

  function renderLounge(lounge) {
    const year = yearOf(lounge);
    const open = lounge.status === "open";
    const facts = [`<span>${esc(lounge.provider)}</span>`];
    if (lounge.location) facts.push(`<span>${esc(lounge.location)}</span>`);
    facts.push(lounge.sqft ? `<span>Size <b>${fmtInt(lounge.sqft)} sq ft</b></span>` : `<span>Size not published</span>`);
    if (lounge.replaces_sqft) facts.push(`<span>Replaces <b>${fmtInt(lounge.replaces_sqft)} sq ft</b> listed here</span>`);
    if (year) facts.push(`<span>${open ? "Opened" : "Opens"} <b>${year}</b></span>`);
    else if (!open) facts.push(`<span>No opening date</span>`);
    const url = safeUrl(lounge.source);
    return `<article class="project">
      <div class="project-head"><h4>${esc(lounge.name)}</h4><span class="pill ${open ? "completed" : "planned"}">${open ? "Open" : "Announced"}</span></div>
      <div class="facts">${facts.join("")}</div>
      ${lounge.note ? `<p>${esc(lounge.note)}</p>` : ""}
      ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Source: ${esc(host(url))}</a>` : ""}
    </article>`;
  }

  function renderDetail(airport) {
    const lounges = loungesOf(airport).slice().sort((left, right) => (right.sqft || 0) - (left.sqft || 0));
    const hidden = airport.lounges.length - lounges.length;
    const unsized = lounges.filter((lounge) => !lounge.sqft).length;
    return `
      <button type="button" class="back" id="lounge-back">← All airports</button>
      <div class="airport-head">
        <span class="iata">${esc(airport.iata)}</span>
        <div><h2>${esc(airport.name)}</h2><div class="meta">${esc(airport.city)}, ${esc(airport.st)}</div></div>
      </div>
      <div class="tiles">
        <div class="tile"><b>${lounges.length}</b><span>lounge${lounges.length === 1 ? "" : "s"} ${isAll() ? "on record" : "in " + state.pos}</span></div>
        <div class="tile"><b>${airport.sqft ? fmtSqft(airport.sqft) : "n/a"}</b><span>published size${unsized ? `, ${unsized} not published` : ""}</span></div>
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
      const box = svg.node().getBoundingClientRect();
      const scale = Math.max(zoomScale, 4);
      const transform = d3.zoomIdentity.translate(box.width / 2 - airport.x * scale, box.height / 2 - airport.y * scale).scale(scale);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      (reduce ? svg : svg.transition().duration(650)).call(zoom.transform, transform);
    }
  }

  function refresh() {
    renderDots();
    renderPanel(true);
  }

  panel.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.code) return select(button.dataset.code);
    if (button.id === "lounge-back") return select(null);
    if (button.id === "prov-all") state.providers = new Set(providers.map((provider) => provider.name));
    else if (button.id === "prov-none") state.providers = new Set();
    else return;
    refresh();
  });
  panel.addEventListener("change", (event) => {
    const checkbox = event.target.closest("input[data-provider]");
    if (!checkbox) return;
    if (checkbox.checked) state.providers.add(checkbox.dataset.provider); else state.providers.delete(checkbox.dataset.provider);
    refresh();
  });
  slider.addEventListener("input", () => {
    state.pos = +slider.value;
    document.getElementById("lounge-year-out").textContent = whenLabel();
    slider.setAttribute("aria-valuetext", whenLabel());
    refresh();
  });
  document.getElementById("lounge-zoom-in").addEventListener("click", () => svg.transition().duration(250).call(zoom.scaleBy, 1.8));
  document.getElementById("lounge-zoom-out").addEventListener("click", () => svg.transition().duration(250).call(zoom.scaleBy, 1 / 1.8));
  document.getElementById("lounge-zoom-reset").addEventListener("click", () => svg.transition().duration(400).call(zoom.transform, d3.zoomIdentity));

  return {
    /** Called each time the lounge map becomes visible. */
    show() {
      const first = !ready;
      if (!ready) ready = Lounges.load().then((ok) => { if (ok) setup(); return ok; });
      ready.then((ok) => {
        if (!ok) { document.getElementById("lounge-status").textContent = "The lounge data could not be loaded."; return; }
        layout();
        if (first || !panel.innerHTML) renderPanel();
        const pending = Lounges.takePending();
        if (pending) select(pending);
      });
    },
    select,
  };
})();
