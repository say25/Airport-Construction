/* global d3, topojson */
// Lounge views: a map of airports sized by lounge square footage, a timeline, and an airport-by-provider grid.
window.LoungeView = (function () {
  "use strict";

  const FIRST_YEAR = 2013;
  const LAST_YEAR = 2030;
  const POS_ALL = LAST_YEAR + 1;
  const TODAY_YEAR = Math.min(new Date().getFullYear(), LAST_YEAR);
  const GROUPS = [["card", "Card issuers"], ["airline", "Airlines"], ["other", "Other operators"]];
  const ORDER = ["Amex", "Chase", "Capital One", "United", "American", "Delta", "Alaska", "Southwest", "JetBlue", "Hawaiian"];

  const { Filters } = window;
  const saved = Filters.saved("lounges");
  const state = { pos: TODAY_YEAR, providers: new Set(), selected: null };
  let ready = null;
  let airports = [];      // airports that have at least one lounge on record
  let byCode = new Map();
  let providers = [];     // [{ name, kind, count }]
  let geo = null;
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

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const safeUrl = (url) => (typeof url === "string" && /^https?:\/\//i.test(url) ? url : null);
  const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "source"; } };
  const fmtInt = d3.format(",");
  const fmtSqft = (sqft) => (sqft >= 1e6 ? (sqft / 1e6).toFixed(2) + "M" : sqft >= 10000 ? Math.round(sqft / 1000) + "K" : fmtInt(Math.round(sqft))) + " sq ft";
  const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const isAll = () => state.pos === POS_ALL;
  const whenLabel = () => (isAll() ? "All" : String(state.pos));
  document.getElementById("lounge-year-out").textContent = whenLabel();
  slider.setAttribute("aria-valuetext", whenLabel());

  /** The year a lounge counts from. Announced lounges whose date has slipped past count from next year. */
  function yearOf(lounge) {
    if (lounge.status === "open") return lounge.open_year;
    return lounge.open_year == null ? null : Math.max(lounge.open_year, TODAY_YEAR + 1);
  }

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

  async function load() {
    const get = (file) => fetch("data/" + file).then((response) => { if (!response.ok) throw new Error(file + " " + response.status); return response.json(); });
    const [list, lounges, us, world] = await Promise.all([
      get("airports.json"), get("lounges.json"), get("states-10m.json"), get("countries-50m.json"),
    ]);
    const all = new Map(list.map((airport) => [airport.iata, { ...airport, lounges: [] }]));
    const counts = new Map();
    for (const lounge of lounges) {
      const airport = all.get(lounge.iata);
      if (!airport) continue;
      airport.lounges.push(lounge);
      const provider = counts.get(lounge.provider) || { name: lounge.provider, kind: lounge.kind, count: 0 };
      provider.count += 1;
      counts.set(lounge.provider, provider);
    }
    airports = [...all.values()].filter((airport) => airport.lounges.length);
    byCode = new Map(airports.map((airport) => [airport.iata, airport]));
    const rank = (name) => { const index = ORDER.indexOf(name); return index < 0 ? ORDER.length : index; };
    providers = [...counts.values()].sort((left, right) => rank(left.name) - rank(right.name) || right.count - left.count);
    const names = providers.map((provider) => provider.name);
    state.providers = Filters.set(saved.providers, names, names);
    shown = Filters.set(saved.shown, names, names);
    Filters.register("lounges", () => ({
      pos: state.pos, providers: [...state.providers], shown: [...shown],
      group: timeline.group, sort: grid.sort, status: [...grid.status],
    }));

    geo = {
      countries: topojson.feature(world, world.objects.countries).features.filter((feature) => {
        const [lon, lat] = d3.geoCentroid(feature);
        return lon > -170 && lon < -50 && lat > 5;
      }),
      nation: topojson.feature(us, us.objects.nation),
      states: topojson.mesh(us, us.objects.states, (left, right) => left !== right),
      graticule: d3.geoGraticule().extent([[-180, 0], [-40, 85]]).step([10, 10])(),
    };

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
    if (!box.width || !box.height || !geo) return;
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

  // ---------- timeline ----------

  const TL_FIRST = 2013;
  const timeline = { group: Filters.pick(saved.group, ["provider", "airport"], "provider"), focus: null };
  // Providers shown in the timeline and the airport grid; the two views share one selection.
  let shown = new Set();
  const tlRows = document.getElementById("ltl-rows");
  const tlTip = document.getElementById("ltl-tip");
  const dotSize = d3.scaleSqrt().domain([0, 40000]).range([6, 24]).clamp(true);
  let tlItems = [];
  let pendingCode = null;

  /** One row of chips per provider type: the first chip switches the whole type, the rest one provider each. */
  function renderProviderChips() {
    return GROUPS.map(([kind, label]) => {
      const list = providers.filter((provider) => provider.kind === kind);
      if (!list.length) return "";
      const on = list.filter((provider) => shown.has(provider.name)).length;
      return `<span class="chip-break"></span>
        <button type="button" class="chip chip-group" data-kind="${kind}" aria-pressed="${on === list.length ? "true" : on ? "mixed" : "false"}" title="Show or hide all ${label.toLowerCase()}">${label}</button>` +
        list.map((provider) => `<button type="button" class="chip" data-provider="${esc(provider.name)}" aria-pressed="${shown.has(provider.name)}">${esc(provider.name)}</button>`).join("");
    }).join("");
  }

  function toggleProviders(button) {
    if (button.dataset.provider) {
      if (shown.has(button.dataset.provider)) shown.delete(button.dataset.provider); else shown.add(button.dataset.provider);
      return true;
    }
    if (!button.dataset.kind) return false;
    const names = providers.filter((provider) => provider.kind === button.dataset.kind).map((provider) => provider.name);
    const allOn = names.every((name) => shown.has(name));
    for (const name of names) { if (allOn) shown.delete(name); else shown.add(name); }
    return true;
  }

  const bySize = (left, right) => (right.lounge.sqft || 0) - (left.lounge.sqft || 0);

  function renderDot({ airport, lounge, index }) {
    const size = lounge.sqft ? Math.round(dotSize(lounge.sqft)) : 10;
    return `<button type="button" class="ltl-dot ${lounge.status === "open" ? "open" : "planned"}${lounge.sqft ? "" : " no-size"}" data-i="${index}" style="width:${size}px;height:${size}px" aria-label="${esc(`${lounge.provider} ${lounge.name}, ${airport.iata}`)}"></button>`;
  }

  /** Dots in a grid open their airport on the lounge map and show a tooltip on hover. */
  function wireDots(rows, tip, items) {
    rows.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-i]");
      if (!button) return;
      pendingCode = items()[+button.dataset.i].airport.iata;
      location.hash = "lounges";
    });
    rows.addEventListener("pointerover", (event) => {
      const button = event.target.closest("button[data-i]");
      if (!button) { tip.hidden = true; return; }
      const { airport, lounge } = items()[+button.dataset.i];
      const year = yearOf(lounge);
      const open = lounge.status === "open";
      tip.innerHTML = `<strong>${esc(airport.iata)} · ${esc(lounge.name)}</strong>
        <span>${esc(lounge.provider)} · ${esc(airport.name)}<br>${open ? (year ? `Opened ${year}` : "Open, year not known") : (year ? `Announced, opens ${year}` : "Announced, no date yet")}
        · ${lounge.sqft ? fmtInt(lounge.sqft) + " sq ft" : "size not published"}</span>`;
      tip.hidden = false;
      const dotBox = button.getBoundingClientRect();
      tip.style.left = Math.max(8, Math.min(dotBox.right + 8, window.innerWidth - tip.offsetWidth - 8)) + "px";
      tip.style.top = Math.max(8, dotBox.top - tip.offsetHeight - 6) + "px";
    });
    rows.addEventListener("pointerleave", () => { tip.hidden = true; });
  }

  function renderTimeline() {
    document.getElementById("ltl-controls").innerHTML =
      [["provider", "By provider"], ["airport", "By airport"]].map(([group, label]) =>
        `<button type="button" class="chip" data-group="${group}" aria-pressed="${timeline.group === group}">${label}</button>`).join("") +
      (timeline.focus ? `<span class="chip-gap"></span><button type="button" class="chip" data-clear aria-pressed="true" aria-label="Show all airports again">Only ${esc(timeline.focus)} ✕</button>` : "") +
      renderProviderChips();

    const all = airports.flatMap((airport) => airport.lounges.map((lounge) => ({ airport, lounge })));
    const last = Math.max(TODAY_YEAR + 4, d3.max(all, ({ lounge }) => yearOf(lounge) ?? 0));
    const years = d3.range(TL_FIRST, last + 1);
    const columns = ["early", ...years, "tbd"];
    const columnOf = (lounge) => {
      const year = yearOf(lounge);
      if (year == null) return lounge.status === "open" ? "early" : "tbd";
      return year < TL_FIRST ? "early" : year;
    };
    tlItems = all.filter(({ airport, lounge }) => shown.has(lounge.provider) && (!timeline.focus || airport.iata === timeline.focus));
    const byAirport = timeline.group === "airport";
    const groups = d3.groups(tlItems.map((item, index) => ({ ...item, index })), (item) => (byAirport ? item.airport.iata : item.lounge.provider));
    if (byAirport) groups.sort(([leftKey, leftItems], [rightKey, rightItems]) => rightItems.length - leftItems.length || d3.ascending(leftKey, rightKey));
    else {
      const order = providers.map((provider) => provider.name);
      groups.sort(([leftKey], [rightKey]) => order.indexOf(leftKey) - order.indexOf(rightKey));
    }

    const undated = tlItems.filter(({ lounge }) => yearOf(lounge) == null).length;
    document.getElementById("ltl-count").textContent =
      `${tlItems.length} lounges at ${new Set(tlItems.map((item) => item.airport.iata)).size} airports. ${undated} have no year on record: open ones sit in the first column, announced ones in the last.`;

    tlRows.style.setProperty("--ltl-cols", `minmax(96px, 150px) 3fr repeat(${years.length}, minmax(0, 1fr)) 2fr`);
    const columnClass = (column) => (column === TODAY_YEAR ? " now" : "");
    const head = `<div class="ltl-row ltl-head" aria-hidden="true"><span></span>${columns.map((column) =>
      `<span class="${columnClass(column)}">${column === "early" ? `Before ${TL_FIRST} or year not known` : column === "tbd" ? "No date yet" : `<i>${String(column).slice(0, 2)}</i>${String(column).slice(2)}`}</span>`).join("")}</div>`;

    tlRows.innerHTML = head + groups.map(([key, items]) => {
      const cells = d3.group(items, (item) => columnOf(item.lounge));
      const label = byAirport
        ? `<span class="code">${esc(key)}</span><span class="name">${esc(items[0].airport.city || items[0].airport.name)}</span>`
        : `<span class="name">${esc(key)}</span>`;
      return `<div class="ltl-row"><span class="ltl-label">${label}<b>${items.length}</b></span>${columns.map((column) =>
        `<span class="ltl-cell${columnClass(column)}">${(cells.get(column) || []).sort(bySize).map(renderDot).join("")}</span>`).join("")}</div>`;
    }).join("");
  }

  document.getElementById("ltl-controls").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.group) timeline.group = button.dataset.group;
    else if (toggleProviders(button)) { /* selection updated */ }
    else if ("clear" in button.dataset) timeline.focus = null;
    else return;
    renderTimeline();
  });
  wireDots(tlRows, tlTip, () => tlItems);

  // ---------- airports by provider ----------

  // The airport header steps through these in order; "none" keeps the data order, busiest airport first.
  const AIRPORT_SORTS = ["none", "code", "code-desc", "count"];
  const grid = {
    sort: typeof saved.sort === "string" ? saved.sort : "none",
    status: Filters.set(saved.status, ["open", "planned"], ["open", "planned"]),
    focus: null,
  };
  const gridRows = document.getElementById("lgr-rows");
  let gridItems = [];

  function renderGrid() {
    const chip = (attr, key, label, on) => `<button type="button" class="chip" data-${attr}="${key}" aria-pressed="${on}">${label}</button>`;
    document.getElementById("lgr-controls").innerHTML =
      [["open", "Open"], ["planned", "Announced"]].map(([status, label]) => chip("status", status, label, grid.status.has(status))).join("") +
      (grid.focus ? `<span class="chip-gap"></span><button type="button" class="chip" data-clear aria-pressed="true" aria-label="Show all airports again">Only ${esc(grid.focus)} ✕</button>` : "") +
      renderProviderChips();

    const statusOf = (lounge) => (lounge.status === "open" ? "open" : "planned");
    gridItems = airports.flatMap((airport) => airport.lounges.map((lounge) => ({ airport, lounge })))
      .filter(({ airport, lounge }) => shown.has(lounge.provider) && grid.status.has(statusOf(lounge)) && (!grid.focus || airport.iata === grid.focus))
      .map((item, index) => ({ ...item, index }));
    const columns = providers.filter((provider) => shown.has(provider.name));
    const countByProvider = d3.rollup(gridItems, (items) => items.length, (item) => item.lounge.provider);
    const rows = d3.groups(gridItems, (item) => item.airport.iata);
    if (!AIRPORT_SORTS.includes(grid.sort) && !columns.some((provider) => provider.name === grid.sort)) grid.sort = "none";
    // A provider column sorts by that provider's space; lounges with no published size still rank above none.
    const inColumn = ([, items]) => items.filter((item) => item.lounge.provider === grid.sort);
    const space = (row) => d3.sum(inColumn(row), (item) => item.lounge.sqft || 0);
    if (grid.sort === "code") rows.sort((left, right) => d3.ascending(left[0], right[0]));
    else if (grid.sort === "code-desc") rows.sort((left, right) => d3.descending(left[0], right[0]));
    else if (columns.some((provider) => provider.name === grid.sort)) rows.sort((left, right) => space(right) - space(left) || inColumn(right).length - inColumn(left).length || right[1].length - left[1].length || d3.ascending(left[0], right[0]));
    else if (grid.sort === "count") rows.sort((left, right) => right[1].length - left[1].length || d3.ascending(left[0], right[0]));

    const open = gridItems.filter(({ lounge }) => lounge.status === "open").length;
    document.getElementById("lgr-count").textContent =
      `${gridItems.length} lounges at ${rows.length} airports: ${open} open, ${gridItems.length - open} announced.`;

    gridRows.style.setProperty("--ltl-cols", `minmax(96px, 150px) repeat(${columns.length}, minmax(0, 1fr))`);
    const sorted = (on, direction) => (on ? ` aria-sort="${direction}"` : "");
    const next = AIRPORT_SORTS[(Math.max(0, AIRPORT_SORTS.indexOf(grid.sort)) + 1) % AIRPORT_SORTS.length];
    const mark = { code: "Airport ▲", "code-desc": "Airport ▼", count: "Lounges ▼" }[grid.sort] || "Airport";
    const head = `<div class="ltl-row ltl-head lgr-head" role="row">
      <span role="columnheader"${sorted(grid.sort === "code", "ascending")}${sorted(grid.sort === "code-desc" || grid.sort === "count", "descending")}><button type="button" data-sort="${next}" title="${{ code: "Sort by airport code, A to Z", "code-desc": "Sort by airport code, Z to A", count: "Sort by number of lounges", none: "Clear the sort" }[next]}">${mark}</button></span>${columns.map((provider) =>
      `<span role="columnheader"${sorted(grid.sort === provider.name, "descending")}><button type="button" data-sort="${esc(provider.name)}" title="Sort by ${esc(provider.name)} lounge space">${esc(provider.name)}<b>${countByProvider.get(provider.name) || 0}${grid.sort === provider.name ? " ▼" : ""}</b></button></span>`).join("")}</div>`;
    gridRows.innerHTML = head + rows.map(([code, items]) => {
      const cells = d3.group(items, (item) => item.lounge.provider);
      return `<div class="ltl-row"><span class="ltl-label"><span class="code">${esc(code)}</span><span class="name">${esc(items[0].airport.city || items[0].airport.name)}</span><b>${items.length}</b></span>${columns.map((provider) =>
        `<span class="ltl-cell">${(cells.get(provider.name) || []).sort(bySize).map(renderDot).join("")}</span>`).join("")}</div>`;
    }).join("") + (rows.length ? "" : `<p class="muted">No lounges match these filters.</p>`);
  }

  document.getElementById("lgr-controls").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const flip = (set, key) => (set.has(key) ? set.delete(key) : set.add(key));
    if (toggleProviders(button)) { /* selection updated */ }
    else if (button.dataset.status) flip(grid.status, button.dataset.status);
    else if ("clear" in button.dataset) grid.focus = null;
    else return;
    renderGrid();
  });
  gridRows.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-sort]");
    if (!button) return;
    grid.sort = grid.sort === button.dataset.sort ? "none" : button.dataset.sort;
    renderGrid();
  });
  wireDots(gridRows, document.getElementById("lgr-tip"), () => gridItems);

  function ensureLoaded() {
    if (!ready) ready = load().then(() => true, (err) => { console.error(err); return false; });
    return ready;
  }

  return {
    /** Called each time the lounge view becomes visible. */
    show() {
      const first = !ready;
      ensureLoaded().then((ok) => {
        if (!ok) { document.getElementById("lounge-status").textContent = "The lounge data could not be loaded."; return; }
        layout();
        if (first || !panel.innerHTML) renderPanel();
        if (pendingCode) { select(pendingCode); pendingCode = null; }
      });
    },
    has: (code) => byCode.has(code),
    select,
    focusTimeline(code) {
      timeline.focus = code;
      renderTimeline();
    },
    focusGrid(code) {
      grid.focus = code;
      renderGrid();
    },
    showGrid() {
      ensureLoaded().then((ok) => {
        if (ok) renderGrid();
        else gridRows.textContent = "The lounge data could not be loaded.";
      });
    },
    showTimeline() {
      ensureLoaded().then((ok) => {
        if (ok) renderTimeline();
        else tlRows.textContent = "The lounge data could not be loaded.";
      });
    },
  };
})();
