/* global d3, topojson */
// Airline hub map: one badge per airline at each airport it uses as a hub or focus city.
window.HubView = (function () {
  "use strict";

  // Badges carry the airline code, so the color only has to help the eye, not identify the airline alone.
  // Brand colors, lightened where needed to hold up on the dark map.
  const COLORS = { AA: "#e5484d", DL: "#9a6cf0", UA: "#3d85f0", WN: "#f0b323", AS: "#00a99d", B6: "#5cc8ff", HA: "#e24d9c", F9: "#6cc24a", G4: "#f47b20" };
  const BADGE = { w: 20, h: 13, gap: 2 };

  const PIE_R = 13;
  const state = { airlines: new Set(), selected: null, pies: false };
  let ready = null;
  let airlines = [];   // [{ airline, code, note, hubs }]
  let airports = [];   // airports with at least one hub entry, each with entries: [{ code, airline, role, label, note }]
  let byCode = new Map();
  let shares = { period: "", source: "", airports: {} };
  let geo = null;
  let zoomK = 1;

  const svg = d3.select("#hub-map");
  const root = svg.append("g");
  const gBase = root.append("g");
  const gMarks = root.append("g");
  const tooltip = document.getElementById("hub-tooltip");
  const panel = document.getElementById("hub-panel");
  const projection = d3.geoConicEqualArea().parallels([29.5, 45.5]).rotate([98, 0]).center([0, 38]);
  const path = d3.geoPath(projection);

  const zoom = d3.zoom().scaleExtent([0.4, 40]).on("zoom", (ev) => {
    root.attr("transform", ev.transform);
    if (ev.transform.k !== zoomK) { zoomK = ev.transform.k; place(); }
  });
  svg.call(zoom).on("dblclick.zoom", null);

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtPax = (a) => (a.e25 ? (2 * a.e25 / 1e6).toFixed(1) + "M" : "n/a");
  const shownAt = (a) => a.entries.filter((e) => state.airlines.has(e.code));
  const badgeHtml = (e) => `<span class="hub-badge${e.role === "hub" ? "" : " focus"}" style="--c:${COLORS[e.code]}">${esc(e.code)}</span>`;

  const pct = (v) => v.toFixed(1) + "%";
  /** The airline's share of the airport's passengers, as short text, or "" where the source has none. */
  function shareText(e) {
    if (e.share != null) return pct(e.share);
    if (e.share_below != null) return "under " + pct(e.share_below);
    return "";
  }

  async function load() {
    const get = (f) => fetch("data/" + f).then((r) => { if (!r.ok) throw new Error(f + " " + r.status); return r.json(); });
    const [list, hubs, shareData, us, world] = await Promise.all([
      get("airports.json"), get("hubs.json"), get("shares.json"), get("states-10m.json"), get("countries-50m.json"),
    ]);
    const all = new Map(list.map((a) => [a.iata, { ...a, entries: [] }]));
    airlines = hubs;
    shares = shareData;
    for (const al of airlines) {
      for (const h of al.hubs) {
        const a = all.get(h.iata);
        if (a) a.entries.push({ ...h, code: al.code, airline: al.airline });
      }
    }
    airports = [...all.values()].filter((a) => a.entries.length);
    // The projection is centered on the contiguous US, so an airport across the date line (Guam) is listed but not drawn.
    for (const a of airports) a.offMap = a.lon > 0;
    byCode = new Map(airports.map((a) => [a.iata, a]));
    state.airlines = new Set(airlines.map((al) => al.code));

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
    gBase.append("path").attr("class", "country us").datum(geo.nation);
    gBase.append("path").attr("class", "states").datum(geo.states);

    gMarks.selectAll("g").data(airports.filter((a) => !a.offMap), (d) => d.iata).join("g")
      .attr("class", "hub-mark")
      .on("click", (ev, d) => select(d.iata))
      .on("pointerenter pointermove", showTip)
      .on("pointerleave", () => { tooltip.hidden = true; });

    new ResizeObserver(layout).observe(svg.node());
    document.getElementById("hub-status").textContent = "";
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
    paint();
  }

  // Candidate offsets for a crowded mark, nearest first, in units of its own width and height.
  const SLOTS = d3.cross(d3.range(-3, 4), d3.range(-4, 5))
    .sort((p, q) => Math.hypot(p[0], p[1] * 0.7) - Math.hypot(q[0], q[1] * 0.7));

  /**
   * Marks keep a near-constant screen size, so zooming in pulls neighboring airports apart.
   * Where they would still overlap, the smaller airport's mark moves to the nearest free spot
   * and a leader line ties it back to the airport.
   */
  const MARK_TOP = -BADGE.h / 2 - 14;
  const pieArc = d3.arc().innerRadius(0).outerRadius(PIE_R);
  const pieSlices = d3.pie().sort(null).value((r) => r.share);
  function sliceColor(carrier) {
    if (carrier === "Other") return "#2b3650";
    const al = airlines.find((x) => x.airline === carrier);
    return al ? COLORS[al.code] : "#8793ab";
  }

  function place() {
    const s = 1 / Math.pow(zoomK, 0.85);
    const taken = [];
    const free = (r) => taken.every((t) => r.x + r.w <= t.x || t.x + t.w <= r.x || r.y + r.h <= t.y || t.y + t.h <= r.y);
    const marks = gMarks.selectAll("g.hub-mark").filter((d) => shownAt(d).length);
    for (const d of marks.data().sort((x, y) => (y.e25 || 0) - (x.e25 || 0))) {
      const w = (d.w + 8) * s;
      const h = (BADGE.h + 18 + d.pie) * s;
      const top = MARK_TOP - d.pie;
      let spot = null;
      for (const [i, j] of SLOTS) {
        const r = { x: d.x - w / 2 + i * w * 0.55, y: d.y + top * s + j * h, w, h, i, j };
        if (free(r)) { spot = r; break; }
      }
      spot = spot || { x: d.x - w / 2, y: d.y + top * s, w, h, i: 0, j: 0 };
      taken.push(spot);
      d.ox = spot.i * w * 0.55;
      d.oy = spot.j * h;
    }
    marks.attr("transform", (d) => `translate(${d.x + d.ox},${d.y + d.oy}) scale(${s})`);
    marks.select(".hub-leader")
      .attr("display", (d) => (d.ox || d.oy ? null : "none"))
      .attr("x1", (d) => -d.ox / s).attr("y1", (d) => -d.oy / s)
      .attr("y2", (d) => (d.oy < 0 ? BADGE.h / 2 : d.oy > 0 ? MARK_TOP - d.pie : 0));
    marks.select(".hub-anchor")
      .attr("display", (d) => (d.ox || d.oy ? null : "none"))
      .attr("cx", (d) => -d.ox / s).attr("cy", (d) => -d.oy / s);
  }

  function paint() {
    gMarks.selectAll("g.hub-mark")
      .sort((x, y) => (x.e25 || 0) - (y.e25 || 0))
      .attr("display", (d) => (shownAt(d).length ? null : "none"))
      .classed("selected", (d) => d.iata === state.selected)
      .each(function (d) {
        const list = shownAt(d);
        const width = list.length * BADGE.w + (list.length - 1) * BADGE.gap;
        const rows = state.pies ? shares.airports[d.iata] : null;
        const g = d3.select(this);
        g.selectAll("*").remove();
        d.pie = rows ? PIE_R * 2 + 4 : 0;
        d.w = rows ? Math.max(width, PIE_R * 2) : width;
        g.append("line").attr("class", "hub-leader").attr("x2", 0);
        g.append("circle").attr("class", "hub-anchor").attr("r", 2.2);
        g.append("rect").attr("class", "hub-hit")
          .attr("x", -d.w / 2 - 3).attr("y", MARK_TOP - d.pie).attr("width", d.w + 6).attr("height", BADGE.h + 17 + d.pie).attr("rx", 4);
        if (rows) {
          g.append("g").attr("class", "hub-pie").attr("transform", `translate(0,${MARK_TOP - PIE_R - 2})`)
            .selectAll("path").data(pieSlices(rows)).join("path")
            .attr("d", pieArc).attr("fill", (sl) => sliceColor(sl.data.carrier));
        }
        g.append("text").attr("class", "hub-code").attr("y", -BADGE.h / 2 - 4).attr("text-anchor", "middle").text(d.iata);
        list.forEach((e, i) => {
          const x = -width / 2 + i * (BADGE.w + BADGE.gap);
          g.append("rect").attr("class", "hub-badge-rect" + (e.role === "hub" ? "" : " focus"))
            .attr("x", x).attr("y", -BADGE.h / 2).attr("width", BADGE.w).attr("height", BADGE.h).attr("rx", 3)
            .style("--c", COLORS[e.code]);
          g.append("text").attr("class", "hub-badge-text" + (e.role === "hub" ? "" : " focus"))
            .attr("x", x + BADGE.w / 2).attr("y", 3.2).attr("text-anchor", "middle").text(e.code);
        });
      });
    place();
  }

  function showTip(ev, d) {
    tooltip.innerHTML = `<strong>${esc(d.iata)} · ${esc(d.name)}</strong>
      <span>${state.pies && shares.airports[d.iata]
        ? shares.airports[d.iata].map((r) => `${esc(r.carrier)}: ${pct(r.share)}`).join("<br>")
        : shownAt(d).map((e) => `${esc(e.airline)}: ${esc(e.label.toLowerCase())}${shareText(e) ? ` · ${shareText(e)} of passengers` : ""}`).join("<br>")}</span>`;
    tooltip.hidden = false;
    const wrap = svg.node().getBoundingClientRect();
    tooltip.style.left = Math.min(ev.clientX - wrap.left + 14, wrap.width - tooltip.offsetWidth - 8) + "px";
    tooltip.style.top = Math.max(8, ev.clientY - wrap.top - tooltip.offsetHeight - 10) + "px";
  }

  // ---------- panel ----------

  function sourcesHtml() {
    return `<div class="sources">
      <p><b>Hubs:</b> a curated list from each airline's own description of its network, as of 2026. Airlines add and drop hubs, so treat it as a snapshot.</p>
      <p><b>Terms:</b> a filled badge is a hub or main base; an outlined badge is a secondary focus city. Southwest and JetBlue do not use the word hub, so operating bases (Southwest, Frontier, Allegiant) and JetBlue's focus cities are shown as hubs.</p>
      <p><b>Passenger share:</b> each carrier's share of the airport's passengers on US flights, ${esc(shares.period)}, from the Bureau of Transportation Statistics. It lists the five largest carriers at each airport. Regional airlines count toward the airline they fly for: Envoy to American, Endeavor to Delta, Horizon to Alaska, Mesa to United. SkyWest flies for several airlines and the source does not split it, so it is assigned to Delta at Detroit, Minneapolis and Salt Lake City, to United at Denver and San Francisco, and to American at Phoenix, and left separate at other airports.</p>
      <p><b>Not covered:</b> Spirit, Sun Country, Breeze, Avelo and regional carriers.</p>
    </div>`;
  }

  function overviewHtml() {
    const shown = airports.filter((a) => shownAt(a).length);
    const shared = shown.filter((a) => shownAt(a).length > 1).length;
    const lists = airlines.filter((al) => state.airlines.has(al.code)).map((al) => `
      <div class="hub-airline">
        <div class="hub-airline-head">${badgeHtml({ code: al.code, role: "hub" })}<b>${esc(al.airline)}</b><span class="muted num">${al.hubs.length}</span></div>
        ${al.note ? `<p class="muted small">${esc(al.note)}</p>` : ""}
        <div class="chips">${al.hubs.map((h) =>
          `<button type="button" class="chip${h.role === "hub" ? "" : " dashed"}" data-code="${esc(h.iata)}" title="${esc(h.label)}">${esc(h.iata)}${h.share != null ? ` <span class="hub-share">${Math.round(h.share)}%</span>` : ""}</button>`).join("")}</div>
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
      <fieldset class="checks hub-checks"><legend class="visually-hidden">Airlines shown</legend>${airlines.map((al) =>
        `<label><input type="checkbox" data-airline="${esc(al.code)}"${state.airlines.has(al.code) ? " checked" : ""}>
          ${badgeHtml({ code: al.code, role: "hub" })}<span>${esc(al.airline)}</span></label>`).join("")}</fieldset>
      <h3>Hubs by airline</h3>
      ${lists || `<p class="muted">No airline selected.</p>`}
      ${sourcesHtml()}`;
  }

  function carriersHtml(a) {
    const rows = shares.airports[a.iata];
    if (!rows) return "";
    const top = Math.max(...rows.map((r) => r.share));
    const color = (name) => { const al = airlines.find((x) => x.airline === name); return al ? COLORS[al.code] : "var(--muted)"; };
    return `<h3>Passenger share by carrier</h3>
      <div class="hub-shares">${rows.map((r) => `
        <span class="name">${esc(r.carrier)}</span>
        <span class="bar"><i style="width:${(r.share / top * 100).toFixed(1)}%;background:${color(r.carrier)}"></i></span>
        <span class="num">${pct(r.share)}</span>`).join("")}</div>
      <p class="muted small">${esc(shares.period)}. Regional airlines count toward the airline they fly for. SkyWest flies for several, so it is assigned to the hub airline where one dominates and shown under its own name elsewhere.</p>`;
  }

  function detailHtml(a) {
    const list = shownAt(a);
    const hidden = a.entries.length - list.length;
    return `
      <button type="button" class="back" id="hub-back">← All hubs</button>
      <div class="airport-head">
        <span class="iata">${esc(a.iata)}</span>
        <div><h2>${esc(a.name)}</h2><div class="meta">${esc(a.city)}, ${esc(a.st)}</div></div>
      </div>
      <div class="tiles">
        <div class="tile"><b>${list.length}</b><span>airline${list.length === 1 ? "" : "s"} based here</span></div>
        <div class="tile"><b>${fmtPax(a)}</b><span>passengers in 2025</span></div>
      </div>
      <h3>Airlines</h3>
      ${list.map((e) => `<article class="project">
        <div class="project-head"><h4>${badgeHtml(e)} ${esc(e.airline)}</h4><span class="pill">${esc(e.label)}</span></div>
        ${shareText(e) ? `<div class="facts"><span>Passenger share <b>${shareText(e)}</b></span>${e.regional ? `<span>including ${e.regional.map((r) => `<b>${pct(r.share)}</b> on ${esc(r.carrier)}${r.assumed ? " (assigned)" : ""}`).join(", ")}</span>` : ""}</div>` : ""}
        ${e.note ? `<p>${esc(e.note)}</p>` : ""}
      </article>`).join("") || `<p class="muted">No selected airline has a hub here.</p>`}
      ${hidden ? `<p class="muted small">${hidden} other airline${hidden > 1 ? "s are" : " is"} hidden by the airline filter.</p>` : ""}
      ${a.offMap ? `<p class="muted small">This airport is outside the area the map covers.</p>` : ""}
      ${carriersHtml(a)}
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
    if (a && !a.offMap) {
      const box = svg.node().getBoundingClientRect();
      const k = Math.max(zoomK, 4);
      const t = d3.zoomIdentity.translate(box.width / 2 - a.x * k, box.height / 2 - a.y * k).scale(k);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      (reduce ? svg : svg.transition().duration(650)).call(zoom.transform, t);
    }
  }

  panel.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.code) return select(b.dataset.code);
    if (b.id === "hub-back") return select(null);
    if (b.id === "hub-all") state.airlines = new Set(airlines.map((al) => al.code));
    else if (b.id === "hub-none") state.airlines = new Set();
    else return;
    paint();
    renderPanel(true);
  });
  panel.addEventListener("change", (ev) => {
    const box = ev.target.closest("input[data-airline]");
    if (!box) return;
    if (box.checked) state.airlines.add(box.dataset.airline); else state.airlines.delete(box.dataset.airline);
    paint();
    renderPanel(true);
  });
  document.getElementById("hub-pies").addEventListener("change", (ev) => {
    state.pies = ev.currentTarget.checked;
    paint();
  });
  document.getElementById("hub-zoom-in").addEventListener("click", () => svg.transition().duration(250).call(zoom.scaleBy, 1.8));
  document.getElementById("hub-zoom-out").addEventListener("click", () => svg.transition().duration(250).call(zoom.scaleBy, 1 / 1.8));
  document.getElementById("hub-zoom-reset").addEventListener("click", () => svg.transition().duration(400).call(zoom.transform, d3.zoomIdentity));

  return {
    /** Called each time the hub view becomes visible. */
    show() {
      const first = !ready;
      if (!ready) ready = load().then(() => true, (err) => { console.error(err); return false; });
      ready.then((ok) => {
        if (!ok) { document.getElementById("hub-status").textContent = "The hub data could not be loaded."; return; }
        layout();
        if (first || !panel.innerHTML) renderPanel();
      });
    },
    has: (code) => byCode.has(code),
    select,
  };
})();
