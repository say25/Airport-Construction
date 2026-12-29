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

  const state = { pos: TODAY_YEAR, providers: new Set(), selected: null };
  let ready = null;
  let airports = [];      // airports that have at least one lounge on record
  let byCode = new Map();
  let providers = [];     // [{ name, kind, count }]
  let geo = null;
  let zoomK = 1;

  const svg = d3.select("#lounge-map");
  const root = svg.append("g");
  const gBase = root.append("g");
  const gDots = root.append("g");
  const gLabels = root.append("g");
  const tooltip = document.getElementById("lounge-tooltip");
  const panel = document.getElementById("lounge-panel");
  const slider = document.getElementById("lounge-year");
  slider.value = TODAY_YEAR;
  slider.setAttribute("aria-valuetext", TODAY_YEAR);
  document.getElementById("lounge-year-out").textContent = TODAY_YEAR;
  const projection = d3.geoConicEqualArea().parallels([29.5, 45.5]).rotate([98, 0]).center([0, 38]);
  const path = d3.geoPath(projection);
  const radius = d3.scaleSqrt().domain([0, 150000]).range([5, 30]).clamp(true);

  const zoom = d3.zoom().scaleExtent([0.4, 40]).on("zoom", (ev) => {
    root.attr("transform", ev.transform);
    if (ev.transform.k !== zoomK) { zoomK = ev.transform.k; sizeMarks(); }
  });
  svg.call(zoom).on("dblclick.zoom", null);

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = (u) => (typeof u === "string" && /^https?:\/\//i.test(u) ? u : null);
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "source"; } };
  const fmtInt = d3.format(",");
  const fmtSqft = (v) => (v >= 1e6 ? (v / 1e6).toFixed(2) + "M" : v >= 10000 ? Math.round(v / 1000) + "K" : fmtInt(Math.round(v))) + " sq ft";
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const isAll = () => state.pos === POS_ALL;
  const whenLabel = () => (isAll() ? "All" : String(state.pos));

  /** The year a lounge counts from. Announced lounges whose date has slipped past count from next year. */
  function yearOf(l) {
    if (l.status === "open") return l.open_year;
    return l.open_year == null ? null : Math.max(l.open_year, TODAY_YEAR + 1);
  }

  function isVisible(l) {
    if (!state.providers.has(l.provider)) return false;
    if (isAll()) return true;
    const y = yearOf(l);
    // An open lounge with no opening year on record is treated as already there.
    if (y == null) return l.status === "open";
    return y <= state.pos;
  }

  const loungesOf = (a) => a.lounges.filter(isVisible);
  /** Space a lounge adds. A replacement's published size is its new total, so the space it replaces comes off. */
  const netSqft = (l) => (l.sqft ? Math.max(0, l.sqft - (l.replaces_sqft || 0)) : 0);

  async function load() {
    const get = (f) => fetch("data/" + f).then((r) => { if (!r.ok) throw new Error(f + " " + r.status); return r.json(); });
    const [list, lounges, us, world] = await Promise.all([
      get("airports.json"), get("lounges.json"), get("states-10m.json"), get("countries-50m.json"),
    ]);
    const all = new Map(list.map((a) => [a.iata, { ...a, lounges: [] }]));
    const counts = new Map();
    for (const l of lounges) {
      const a = all.get(l.iata);
      if (!a) continue;
      a.lounges.push(l);
      const p = counts.get(l.provider) || { name: l.provider, kind: l.kind, count: 0 };
      p.count += 1;
      counts.set(l.provider, p);
    }
    airports = [...all.values()].filter((a) => a.lounges.length);
    byCode = new Map(airports.map((a) => [a.iata, a]));
    const rank = (n) => { const i = ORDER.indexOf(n); return i < 0 ? ORDER.length : i; };
    providers = [...counts.values()].sort((x, y) => rank(x.name) - rank(y.name) || y.count - x.count);
    state.providers = new Set(providers.map((p) => p.name));
    shown = new Set(state.providers);

    geo = {
      countries: topojson.feature(world, world.objects.countries).features.filter((f) => {
        const [lon, lat] = d3.geoCentroid(f);
        return lon > -170 && lon < -50 && lat > 5;
      }),
      nation: topojson.feature(us, us.objects.nation),
      states: topojson.mesh(us, us.objects.states, (a, b) => a !== b),
      graticule: d3.geoGraticule().extent([[-180, 0], [-40, 85]]).step([10, 10])(),
    };

    gBase.append("path").attr("class", "graticule").datum(geo.graticule);
    gBase.selectAll("path.country").data(geo.countries).join("path")
      .attr("class", (d) => "country" + (d.id === "840" ? " us" : ""));
    // The world shapes are coarse along the coast; the finer US outline keeps coastal airports on land.
    gBase.append("path").attr("class", "country us").datum(geo.nation);
    gBase.append("path").attr("class", "states").datum(geo.states);
    gDots.selectAll("circle").data(airports, (d) => d.iata).join("circle")
      .attr("class", "lounge-dot")
      .on("click", (ev, d) => select(d.iata))
      .on("pointerenter pointermove", showTip)
      .on("pointerleave", () => { tooltip.hidden = true; });
    gLabels.selectAll("text").data(airports, (d) => d.iata).join("text")
      .attr("class", "airport-label").text((d) => d.iata);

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
    for (const a of airports) [a.x, a.y] = projection([a.lon, a.lat]);
    gDots.selectAll("circle").attr("cx", (d) => d.x).attr("cy", (d) => d.y);
    paint();
  }

  function sizeMarks() {
    const shrink = Math.pow(zoomK, 0.62);
    gDots.selectAll("circle").attr("r", (d) => (d.r = (d.n ? radius(d.sq) : 0) / shrink));
    const labeled = new Set(airports.filter((a) => a.n).sort((x, y) => y.sq - x.sq).slice(0, zoomK >= 3 ? 500 : zoomK >= 1.6 ? 40 : 14).map((a) => a.iata));
    gLabels.selectAll("text")
      .attr("display", (d) => (d.n && (labeled.has(d.iata) || d.iata === state.selected) ? null : "none"))
      .style("font-size", 10.5 / zoomK + "px")
      .style("stroke-width", 3 / zoomK + "px")
      .attr("x", (d) => d.x + d.r + 2.5 / zoomK)
      .attr("y", (d) => d.y + 3.5 / zoomK);
  }

  function paint() {
    for (const a of airports) {
      const ls = loungesOf(a);
      a.n = ls.length;
      a.sq = d3.sum(ls, netSqft);
      a.future = ls.some((l) => l.status !== "open");
    }
    gDots.selectAll("circle")
      .sort((x, y) => y.sq - x.sq)
      .attr("display", (d) => (d.n ? null : "none"))
      .classed("no-size", (d) => d.n > 0 && !d.sq)
      .classed("selected", (d) => d.iata === state.selected);
    sizeMarks();
  }

  function showTip(ev, d) {
    tooltip.innerHTML = `<strong>${esc(d.iata)} · ${esc(d.name)}</strong>
      <span>${d.n} lounge${d.n > 1 ? "s" : ""}${d.sq ? ` · ${fmtSqft(d.sq)}` : " · size not published"}</span>`;
    tooltip.hidden = false;
    const wrap = svg.node().getBoundingClientRect();
    tooltip.style.left = Math.min(ev.clientX - wrap.left + 14, wrap.width - tooltip.offsetWidth - 8) + "px";
    tooltip.style.top = Math.max(8, ev.clientY - wrap.top - tooltip.offsetHeight - 10) + "px";
  }

  // ---------- panel ----------

  function filtersHtml() {
    return GROUPS.map(([kind, label]) => {
      const list = providers.filter((p) => p.kind === kind);
      if (!list.length) return "";
      return `<fieldset class="checks"><legend>${label}</legend>${list.map((p) =>
        `<label><input type="checkbox" id="prov-${slug(p.name)}" data-provider="${esc(p.name)}"${state.providers.has(p.name) ? " checked" : ""}>
          <span>${esc(p.name)}</span><span class="muted num">${p.count}</span></label>`).join("")}</fieldset>`;
    }).join("");
  }

  function sourcesHtml() {
    return `<div class="sources">
      <p><b>Lounges:</b> a curated snapshot from issuer and airline lounge pages, airport announcements and travel press, gathered December 2026. Each lounge links to its source.</p>
      <p><b>Size:</b> dots add up published square footage only. Lounges with no published size are counted but add nothing to the dot.</p>
      <p><b>Timeline:</b> an open lounge with no opening year on record is shown in every year.</p>
    </div>`;
  }

  function overviewHtml() {
    const shown = airports.filter((a) => a.n).sort((x, y) => y.sq - x.sq || y.n - x.n);
    const lounges = shown.flatMap(loungesOf);
    const sized = lounges.filter((l) => l.sqft);
    const rows = shown.map((a) => `<li><button type="button" data-code="${esc(a.iata)}">
        <span class="code">${esc(a.iata)}</span><span class="name">${esc(a.city)} · ${a.n} lounge${a.n > 1 ? "s" : ""}</span>
        <span class="meter">${a.sq ? `<b>${fmtSqft(a.sq)}</b>` : `<span class="muted">no size</span>`}</span>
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
      ${filtersHtml()}
      <h3>Airports by lounge space</h3>
      <ol class="rank">${rows || `<li class="muted">No lounges match this year and these providers.</li>`}</ol>
      ${sourcesHtml()}`;
  }

  function loungeHtml(l) {
    const y = yearOf(l);
    const open = l.status === "open";
    const facts = [`<span>${esc(l.provider)}</span>`];
    if (l.location) facts.push(`<span>${esc(l.location)}</span>`);
    facts.push(l.sqft ? `<span>Size <b>${fmtInt(l.sqft)} sq ft</b></span>` : `<span>Size not published</span>`);
    if (l.replaces_sqft) facts.push(`<span>Replaces <b>${fmtInt(l.replaces_sqft)} sq ft</b> listed here</span>`);
    if (y) facts.push(`<span>${open ? "Opened" : "Opens"} <b>${y}</b></span>`);
    else if (!open) facts.push(`<span>No opening date</span>`);
    const url = safeUrl(l.source);
    return `<article class="project">
      <div class="project-head"><h4>${esc(l.name)}</h4><span class="pill ${open ? "completed" : "planned"}">${open ? "Open" : "Announced"}</span></div>
      <div class="facts">${facts.join("")}</div>
      ${l.note ? `<p>${esc(l.note)}</p>` : ""}
      ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Source: ${esc(host(url))}</a>` : ""}
    </article>`;
  }

  function detailHtml(a) {
    const ls = loungesOf(a).slice().sort((x, y) => (y.sqft || 0) - (x.sqft || 0));
    const hidden = a.lounges.length - ls.length;
    const unsized = ls.filter((l) => !l.sqft).length;
    return `
      <button type="button" class="back" id="lounge-back">← All airports</button>
      <div class="airport-head">
        <span class="iata">${esc(a.iata)}</span>
        <div><h2>${esc(a.name)}</h2><div class="meta">${esc(a.city)}, ${esc(a.st)}</div></div>
      </div>
      <div class="tiles">
        <div class="tile"><b>${ls.length}</b><span>lounge${ls.length === 1 ? "" : "s"} ${isAll() ? "on record" : "in " + state.pos}</span></div>
        <div class="tile"><b>${a.sq ? fmtSqft(a.sq) : "n/a"}</b><span>published size${unsized ? `, ${unsized} not published` : ""}</span></div>
      </div>
      <h3>Lounges</h3>
      ${ls.length ? ls.map(loungeHtml).join("") : `<p class="muted">No lounges here for this year and these providers.</p>`}
      ${hidden ? `<p class="muted small">${hidden} other lounge${hidden > 1 ? "s" : ""} at this airport ${hidden > 1 ? "are" : "is"} hidden by the year or the provider filters.</p>` : ""}
      ${sourcesHtml()}`;
  }

  function renderPanel(keepScroll) {
    const top = panel.scrollTop;
    const a = state.selected && byCode.get(state.selected);
    panel.innerHTML = a ? detailHtml(a) : overviewHtml();
    panel.scrollTop = keepScroll ? top : 0;
  }

  function select(code) {
    const a = code && byCode.get(code);
    state.selected = a ? a.iata : null;
    paint();
    renderPanel();
    if (a) {
      const box = svg.node().getBoundingClientRect();
      const k = Math.max(zoomK, 4);
      const t = d3.zoomIdentity.translate(box.width / 2 - a.x * k, box.height / 2 - a.y * k).scale(k);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      (reduce ? svg : svg.transition().duration(650)).call(zoom.transform, t);
    }
  }

  function refresh() {
    paint();
    renderPanel(true);
  }

  panel.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.code) return select(b.dataset.code);
    if (b.id === "lounge-back") return select(null);
    if (b.id === "prov-all") state.providers = new Set(providers.map((p) => p.name));
    else if (b.id === "prov-none") state.providers = new Set();
    else return;
    refresh();
  });
  panel.addEventListener("change", (ev) => {
    const box = ev.target.closest("input[data-provider]");
    if (!box) return;
    if (box.checked) state.providers.add(box.dataset.provider); else state.providers.delete(box.dataset.provider);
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
  const tl = { group: "provider", focus: null };
  // Providers shown in the timeline and the airport grid; the two views share one selection.
  let shown = new Set();
  const tlRows = document.getElementById("ltl-rows");
  const tlTip = document.getElementById("ltl-tip");
  const dotSize = d3.scaleSqrt().domain([0, 40000]).range([6, 24]).clamp(true);
  let tlItems = [];
  let pendingCode = null;

  /** One row of chips per provider type: the first chip switches the whole type, the rest one provider each. */
  function providerChipsHtml() {
    return GROUPS.map(([kind, label]) => {
      const list = providers.filter((p) => p.kind === kind);
      if (!list.length) return "";
      const on = list.filter((p) => shown.has(p.name)).length;
      return `<span class="chip-break"></span>
        <button type="button" class="chip chip-group" data-kind="${kind}" aria-pressed="${on === list.length ? "true" : on ? "mixed" : "false"}" title="Show or hide all ${label.toLowerCase()}">${label}</button>` +
        list.map((p) => `<button type="button" class="chip" data-provider="${esc(p.name)}" aria-pressed="${shown.has(p.name)}">${esc(p.name)}</button>`).join("");
    }).join("");
  }

  function toggleProviders(b) {
    if (b.dataset.provider) {
      if (shown.has(b.dataset.provider)) shown.delete(b.dataset.provider); else shown.add(b.dataset.provider);
      return true;
    }
    if (!b.dataset.kind) return false;
    const names = providers.filter((p) => p.kind === b.dataset.kind).map((p) => p.name);
    const allOn = names.every((n) => shown.has(n));
    for (const n of names) { if (allOn) shown.delete(n); else shown.add(n); }
    return true;
  }

  const bySize = (x, y) => (y.l.sqft || 0) - (x.l.sqft || 0);

  function dotHtml({ a, l, i }) {
    const d = l.sqft ? Math.round(dotSize(l.sqft)) : 10;
    return `<button type="button" class="ltl-dot ${l.status === "open" ? "open" : "planned"}${l.sqft ? "" : " no-size"}" data-i="${i}" style="width:${d}px;height:${d}px" aria-label="${esc(`${l.provider} ${l.name}, ${a.iata}`)}"></button>`;
  }

  /** Dots in a grid open their airport on the lounge map and show a tooltip on hover. */
  function wireDots(rows, tip, items) {
    rows.addEventListener("click", (ev) => {
      const b = ev.target.closest("button[data-i]");
      if (!b) return;
      pendingCode = items()[+b.dataset.i].a.iata;
      location.hash = "lounges";
    });
    rows.addEventListener("pointerover", (ev) => {
      const b = ev.target.closest("button[data-i]");
      if (!b) { tip.hidden = true; return; }
      const { a, l } = items()[+b.dataset.i];
      const y = yearOf(l);
      const open = l.status === "open";
      tip.innerHTML = `<strong>${esc(a.iata)} · ${esc(l.name)}</strong>
        <span>${esc(l.provider)} · ${esc(a.name)}<br>${open ? (y ? `Opened ${y}` : "Open, year not known") : (y ? `Announced, opens ${y}` : "Announced, no date yet")}
        · ${l.sqft ? fmtInt(l.sqft) + " sq ft" : "size not published"}</span>`;
      tip.hidden = false;
      const r = b.getBoundingClientRect();
      tip.style.left = Math.max(8, Math.min(r.right + 8, window.innerWidth - tip.offsetWidth - 8)) + "px";
      tip.style.top = Math.max(8, r.top - tip.offsetHeight - 6) + "px";
    });
    rows.addEventListener("pointerleave", () => { tip.hidden = true; });
  }

  function renderTimeline() {
    document.getElementById("ltl-controls").innerHTML =
      [["provider", "By provider"], ["airport", "By airport"]].map(([k, label]) =>
        `<button type="button" class="chip" data-group="${k}" aria-pressed="${tl.group === k}">${label}</button>`).join("") +
      (tl.focus ? `<span class="chip-gap"></span><button type="button" class="chip" data-clear aria-pressed="true" aria-label="Show all airports again">Only ${esc(tl.focus)} ✕</button>` : "") +
      providerChipsHtml();

    const all = airports.flatMap((a) => a.lounges.map((l) => ({ a, l })));
    const last = Math.max(TODAY_YEAR + 4, d3.max(all, ({ l }) => yearOf(l) ?? 0));
    const years = d3.range(TL_FIRST, last + 1);
    const cols = ["early", ...years, "tbd"];
    const colOf = (l) => {
      const y = yearOf(l);
      if (y == null) return l.status === "open" ? "early" : "tbd";
      return y < TL_FIRST ? "early" : y;
    };
    tlItems = all.filter(({ a, l }) => shown.has(l.provider) && (!tl.focus || a.iata === tl.focus));
    const byAirport = tl.group === "airport";
    const groups = d3.groups(tlItems.map((x, i) => ({ ...x, i })), (x) => (byAirport ? x.a.iata : x.l.provider));
    if (byAirport) groups.sort((x, y) => y[1].length - x[1].length || d3.ascending(x[0], y[0]));
    else {
      const order = providers.map((p) => p.name);
      groups.sort((x, y) => order.indexOf(x[0]) - order.indexOf(y[0]));
    }

    const undated = tlItems.filter(({ l }) => yearOf(l) == null).length;
    document.getElementById("ltl-count").textContent =
      `${tlItems.length} lounges at ${new Set(tlItems.map((x) => x.a.iata)).size} airports. ${undated} have no year on record: open ones sit in the first column, announced ones in the last.`;

    tlRows.style.setProperty("--ltl-cols", `minmax(96px, 150px) 3fr repeat(${years.length}, minmax(0, 1fr)) 2fr`);
    const colClass = (c) => (c === TODAY_YEAR ? " now" : "");
    const head = `<div class="ltl-row ltl-head" aria-hidden="true"><span></span>${cols.map((c) =>
      `<span class="${colClass(c)}">${c === "early" ? `Before ${TL_FIRST} or year not known` : c === "tbd" ? "No date yet" : `<i>${String(c).slice(0, 2)}</i>${String(c).slice(2)}`}</span>`).join("")}</div>`;

    tlRows.innerHTML = head + groups.map(([key, items]) => {
      const cells = d3.group(items, (x) => colOf(x.l));
      const label = byAirport
        ? `<span class="code">${esc(key)}</span><span class="name">${esc(items[0].a.city || items[0].a.name)}</span>`
        : `<span class="name">${esc(key)}</span>`;
      return `<div class="ltl-row"><span class="ltl-label">${label}<b>${items.length}</b></span>${cols.map((c) =>
        `<span class="ltl-cell${colClass(c)}">${(cells.get(c) || []).sort(bySize).map(dotHtml).join("")}</span>`).join("")}</div>`;
    }).join("");
  }

  document.getElementById("ltl-controls").addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.group) tl.group = b.dataset.group;
    else if (toggleProviders(b)) { /* selection updated */ }
    else if ("clear" in b.dataset) tl.focus = null;
    else return;
    renderTimeline();
  });
  wireDots(tlRows, tlTip, () => tlItems);

  // ---------- airports by provider ----------

  // The airport header steps through these in order; "none" keeps the data order, busiest airport first.
  const AIRPORT_SORTS = ["none", "code", "code-desc", "count"];
  const grid = { sort: "none", status: new Set(["open", "planned"]), focus: null };
  const gridRows = document.getElementById("lgr-rows");
  let gridItems = [];

  function renderGrid() {
    const chip = (attr, key, label, on) => `<button type="button" class="chip" data-${attr}="${key}" aria-pressed="${on}">${label}</button>`;
    document.getElementById("lgr-controls").innerHTML =
      [["open", "Open"], ["planned", "Announced"]].map(([k, label]) => chip("status", k, label, grid.status.has(k))).join("") +
      (grid.focus ? `<span class="chip-gap"></span><button type="button" class="chip" data-clear aria-pressed="true" aria-label="Show all airports again">Only ${esc(grid.focus)} ✕</button>` : "") +
      providerChipsHtml();

    const statusOf = (l) => (l.status === "open" ? "open" : "planned");
    gridItems = airports.flatMap((a) => a.lounges.map((l) => ({ a, l })))
      .filter(({ a, l }) => shown.has(l.provider) && grid.status.has(statusOf(l)) && (!grid.focus || a.iata === grid.focus))
      .map((x, i) => ({ ...x, i }));
    const cols = providers.filter((p) => shown.has(p.name));
    const perCol = d3.rollup(gridItems, (v) => v.length, (x) => x.l.provider);
    const rows = d3.groups(gridItems, (x) => x.a.iata);
    if (!AIRPORT_SORTS.includes(grid.sort) && !cols.some((p) => p.name === grid.sort)) grid.sort = "none";
    // A provider column sorts by that provider's space; lounges with no published size still rank above none.
    const inCol = (r) => r[1].filter((x) => x.l.provider === grid.sort);
    const space = (r) => d3.sum(inCol(r), (x) => x.l.sqft || 0);
    if (grid.sort === "code") rows.sort((x, y) => d3.ascending(x[0], y[0]));
    else if (grid.sort === "code-desc") rows.sort((x, y) => d3.descending(x[0], y[0]));
    else if (cols.some((p) => p.name === grid.sort)) rows.sort((x, y) => space(y) - space(x) || inCol(y).length - inCol(x).length || y[1].length - x[1].length || d3.ascending(x[0], y[0]));
    else if (grid.sort === "count") rows.sort((x, y) => y[1].length - x[1].length || d3.ascending(x[0], y[0]));

    const open = gridItems.filter(({ l }) => l.status === "open").length;
    document.getElementById("lgr-count").textContent =
      `${gridItems.length} lounges at ${rows.length} airports: ${open} open, ${gridItems.length - open} announced.`;

    gridRows.style.setProperty("--ltl-cols", `minmax(96px, 150px) repeat(${cols.length}, minmax(0, 1fr))`);
    const sorted = (on, dir) => (on ? ` aria-sort="${dir}"` : "");
    const next = AIRPORT_SORTS[(Math.max(0, AIRPORT_SORTS.indexOf(grid.sort)) + 1) % AIRPORT_SORTS.length];
    const mark = { code: "Airport ▲", "code-desc": "Airport ▼", count: "Lounges ▼" }[grid.sort] || "Airport";
    const head = `<div class="ltl-row ltl-head lgr-head" role="row">
      <span role="columnheader"${sorted(grid.sort === "code", "ascending")}${sorted(grid.sort === "code-desc" || grid.sort === "count", "descending")}><button type="button" data-sort="${next}" title="${{ code: "Sort by airport code, A to Z", "code-desc": "Sort by airport code, Z to A", count: "Sort by number of lounges", none: "Clear the sort" }[next]}">${mark}</button></span>${cols.map((p) =>
      `<span role="columnheader"${sorted(grid.sort === p.name, "descending")}><button type="button" data-sort="${esc(p.name)}" title="Sort by ${esc(p.name)} lounge space">${esc(p.name)}<b>${perCol.get(p.name) || 0}${grid.sort === p.name ? " ▼" : ""}</b></button></span>`).join("")}</div>`;
    gridRows.innerHTML = head + rows.map(([code, items]) => {
      const cells = d3.group(items, (x) => x.l.provider);
      return `<div class="ltl-row"><span class="ltl-label"><span class="code">${esc(code)}</span><span class="name">${esc(items[0].a.city || items[0].a.name)}</span><b>${items.length}</b></span>${cols.map((p) =>
        `<span class="ltl-cell">${(cells.get(p.name) || []).sort(bySize).map(dotHtml).join("")}</span>`).join("")}</div>`;
    }).join("") + (rows.length ? "" : `<p class="muted">No lounges match these filters.</p>`);
  }

  document.getElementById("lgr-controls").addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    const flip = (set, k) => (set.has(k) ? set.delete(k) : set.add(k));
    if (toggleProviders(b)) { /* selection updated */ }
    else if (b.dataset.status) flip(grid.status, b.dataset.status);
    else if ("clear" in b.dataset) grid.focus = null;
    else return;
    renderGrid();
  });
  gridRows.addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-sort]");
    if (!b) return;
    grid.sort = grid.sort === b.dataset.sort ? "none" : b.dataset.sort;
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
      tl.focus = code;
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
