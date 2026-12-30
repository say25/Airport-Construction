/* global d3 */
// Airline hub map: one badge per airline at each airport it uses as a hub or focus city.
window.HubView = (function () {
  "use strict";

  // Badges carry the airline code, so the color only has to help the eye, not identify the airline alone.
  // Brand colors, lightened where needed to hold up on the dark map.
  const COLORS = { AA: "#e5484d", DL: "#9a6cf0", UA: "#3d85f0", WN: "#f0b323", AS: "#00a99d", B6: "#5cc8ff", HA: "#e24d9c", F9: "#6cc24a", G4: "#f47b20" };
  const BADGE = { width: 20, height: 13, gap: 2 };

  const PIE_RADIUS = 13;
  const { Filters } = window;
  const saved = Filters.saved("hubs");
  const state = { airlines: new Set(), selected: null, pies: saved.pies === true };
  document.getElementById("hub-pies").checked = state.pies;
  let ready = null;
  let airlines = [];   // [{ airline, code, note, hubs }]
  let airports = [];   // airports with at least one hub entry, each with entries: [{ code, airline, role, label, note }]
  let byCode = new Map();
  let shares = { period: "", source: "", airports: {} };
  let zoomScale = 1;

  const basemap = window.Basemap.create({
    svg: "#hub-map", tooltip: "hub-tooltip", zoomButtons: "hub-zoom",
    onZoom: (scale) => { zoomScale = scale; place(); },
    onLayout: placeMarks,
  });
  const gMarks = basemap.layer();
  const panel = document.getElementById("hub-panel");

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const fmtPax = (airport) => (airport.e25 ? (2 * airport.e25 / 1e6).toFixed(1) + "M" : "n/a");
  const shownAt = (airport) => airport.entries.filter((entry) => state.airlines.has(entry.code));
  const renderBadge = (entry) => `<span class="hub-badge${entry.role === "hub" ? "" : " focus"}" style="--c:${COLORS[entry.code]}">${esc(entry.code)}</span>`;

  const pct = (value) => value.toFixed(1) + "%";
  /** The airline's share of the airport's passengers, as short text, or "" where the source has none. */
  function shareText(entry) {
    if (entry.share != null) return pct(entry.share);
    if (entry.share_below != null) return "under " + pct(entry.share_below);
    return "";
  }

  async function load() {
    const get = (file) => fetch("data/" + file).then((response) => { if (!response.ok) throw new Error(file + " " + response.status); return response.json(); });
    const [list, hubs, shareData] = await Promise.all([
      get("airports.json"), get("hubs.json"), get("shares.json"), basemap.load(),
    ]);
    const all = new Map(list.map((airport) => [airport.iata, { ...airport, entries: [] }]));
    airlines = hubs;
    shares = shareData;
    for (const airline of airlines) {
      for (const hub of airline.hubs) {
        const airport = all.get(hub.iata);
        if (airport) airport.entries.push({ ...hub, code: airline.code, airline: airline.airline });
      }
    }
    airports = [...all.values()].filter((airport) => airport.entries.length);
    // The projection is centered on the contiguous US, so an airport across the date line (Guam) is listed but not drawn.
    for (const airport of airports) airport.offMap = airport.lon > 0;
    byCode = new Map(airports.map((airport) => [airport.iata, airport]));
    const codes = airlines.map((airline) => airline.code);
    state.airlines = Filters.set(saved.airlines, codes, codes);
    Filters.register("hubs", () => ({ airlines: [...state.airlines], pies: state.pies }));

    gMarks.selectAll("g").data(airports.filter((airport) => !airport.offMap), (airport) => airport.iata).join("g")
      .attr("class", "hub-mark")
      .on("click", (event, airport) => select(airport.iata))
      .on("pointerenter pointermove", renderTooltip)
      .on("pointerleave", basemap.hideTooltip);

    document.getElementById("hub-status").textContent = "";
  }

  function placeMarks() {
    for (const airport of airports) [airport.x, airport.y] = basemap.projection([airport.lon, airport.lat]);
    renderMarks();
  }

  // Candidate offsets for a crowded mark, nearest first, in units of its own width and height.
  const SLOTS = d3.cross(d3.range(-3, 4), d3.range(-4, 5))
    .sort((left, right) => Math.hypot(left[0], left[1] * 0.7) - Math.hypot(right[0], right[1] * 0.7));

  const MARK_TOP = -BADGE.height / 2 - 14;
  const pieArc = d3.arc().innerRadius(0).outerRadius(PIE_RADIUS);
  const pieSlices = d3.pie().sort(null).value((row) => row.share);
  function sliceColor(carrier) {
    if (carrier === "Other") return "#2b3650";
    const airline = airlines.find((candidate) => candidate.airline === carrier);
    return airline ? COLORS[airline.code] : "#8793ab";
  }

  /**
   * Marks keep a near-constant screen size, so zooming in pulls neighboring airports apart.
   * Where they would still overlap, the smaller airport's mark moves to the nearest free spot
   * and a leader line ties it back to the airport.
   */
  function place() {
    const scale = 1 / Math.pow(zoomScale, 0.85);
    const taken = [];
    const free = (rect) => taken.every((other) =>
      rect.x + rect.width <= other.x || other.x + other.width <= rect.x || rect.y + rect.height <= other.y || other.y + other.height <= rect.y);
    const marks = gMarks.selectAll("g.hub-mark").filter((airport) => shownAt(airport).length);
    for (const airport of marks.data().sort((left, right) => (right.e25 || 0) - (left.e25 || 0))) {
      const width = (airport.markWidth + 8) * scale;
      const height = (BADGE.height + 18 + airport.pieHeight) * scale;
      const top = MARK_TOP - airport.pieHeight;
      let spot = null;
      for (const [column, row] of SLOTS) {
        const rect = { x: airport.x - width / 2 + column * width * 0.55, y: airport.y + top * scale + row * height, width, height, column, row };
        if (free(rect)) { spot = rect; break; }
      }
      spot = spot || { x: airport.x - width / 2, y: airport.y + top * scale, width, height, column: 0, row: 0 };
      taken.push(spot);
      airport.offsetX = spot.column * width * 0.55;
      airport.offsetY = spot.row * height;
    }
    const isMoved = (airport) => airport.offsetX || airport.offsetY;
    marks.attr("transform", (airport) => `translate(${airport.x + airport.offsetX},${airport.y + airport.offsetY}) scale(${scale})`);
    marks.select(".hub-leader")
      .attr("display", (airport) => (isMoved(airport) ? null : "none"))
      .attr("x1", (airport) => -airport.offsetX / scale).attr("y1", (airport) => -airport.offsetY / scale)
      .attr("y2", (airport) => (airport.offsetY < 0 ? BADGE.height / 2 : airport.offsetY > 0 ? MARK_TOP - airport.pieHeight : 0));
    marks.select(".hub-anchor")
      .attr("display", (airport) => (isMoved(airport) ? null : "none"))
      .attr("cx", (airport) => -airport.offsetX / scale).attr("cy", (airport) => -airport.offsetY / scale);
  }

  function renderMarks() {
    gMarks.selectAll("g.hub-mark")
      .sort((left, right) => (left.e25 || 0) - (right.e25 || 0))
      .attr("display", (airport) => (shownAt(airport).length ? null : "none"))
      .classed("selected", (airport) => airport.iata === state.selected)
      .each(function (airport) {
        const entries = shownAt(airport);
        const badgesWidth = entries.length * BADGE.width + (entries.length - 1) * BADGE.gap;
        const rows = state.pies ? shares.airports[airport.iata] : null;
        const mark = d3.select(this);
        mark.selectAll("*").remove();
        airport.pieHeight = rows ? PIE_RADIUS * 2 + 4 : 0;
        airport.markWidth = rows ? Math.max(badgesWidth, PIE_RADIUS * 2) : badgesWidth;
        mark.append("line").attr("class", "hub-leader").attr("x2", 0);
        mark.append("circle").attr("class", "hub-anchor").attr("r", 2.2);
        mark.append("rect").attr("class", "hub-hit")
          .attr("x", -airport.markWidth / 2 - 3).attr("y", MARK_TOP - airport.pieHeight)
          .attr("width", airport.markWidth + 6).attr("height", BADGE.height + 17 + airport.pieHeight).attr("rx", 4);
        if (rows) {
          mark.append("g").attr("class", "hub-pie").attr("transform", `translate(0,${MARK_TOP - PIE_RADIUS - 2})`)
            .selectAll("path").data(pieSlices(rows)).join("path")
            .attr("d", pieArc).attr("fill", (slice) => sliceColor(slice.data.carrier));
        }
        mark.append("text").attr("class", "hub-code").attr("y", -BADGE.height / 2 - 4).attr("text-anchor", "middle").text(airport.iata);
        entries.forEach((entry, index) => {
          const x = -badgesWidth / 2 + index * (BADGE.width + BADGE.gap);
          mark.append("rect").attr("class", "hub-badge-rect" + (entry.role === "hub" ? "" : " focus"))
            .attr("x", x).attr("y", -BADGE.height / 2).attr("width", BADGE.width).attr("height", BADGE.height).attr("rx", 3)
            .style("--c", COLORS[entry.code]);
          mark.append("text").attr("class", "hub-badge-text" + (entry.role === "hub" ? "" : " focus"))
            .attr("x", x + BADGE.width / 2).attr("y", 3.2).attr("text-anchor", "middle").text(entry.code);
        });
      });
    place();
  }

  function renderTooltip(event, airport) {
    basemap.showTooltip(event, `<strong>${esc(airport.iata)} · ${esc(airport.name)}</strong>
      <span>${state.pies && shares.airports[airport.iata]
        ? shares.airports[airport.iata].map((row) => `${esc(row.carrier)}: ${pct(row.share)}`).join("<br>")
        : shownAt(airport).map((entry) => `${esc(entry.airline)}: ${esc(entry.label.toLowerCase())}${shareText(entry) ? ` · ${shareText(entry)} of passengers` : ""}`).join("<br>")}</span>`);
  }

  // ---------- panel ----------

  function renderSources() {
    return `<div class="sources">
      <p><b>Hubs:</b> a curated list from each airline's own description of its network, as of 2026. Airlines add and drop hubs, so treat it as a snapshot.</p>
      <p><b>Terms:</b> a filled badge is a hub or main base; an outlined badge is a secondary focus city. Southwest and JetBlue do not use the word hub, so operating bases (Southwest, Frontier, Allegiant) and JetBlue's focus cities are shown as hubs.</p>
      <p><b>Passenger share:</b> each carrier's share of the airport's passengers on US flights, ${esc(shares.period)}, from the Bureau of Transportation Statistics. It lists the five largest carriers at each airport. Regional airlines count toward the airline they fly for: Envoy to American, Endeavor to Delta, Horizon to Alaska, Mesa to United. SkyWest flies for several airlines and the source does not split it, so it is assigned to Delta at Detroit, Minneapolis and Salt Lake City, to United at Denver and San Francisco, and to American at Phoenix, and left separate at other airports.</p>
      <p><b>Not covered:</b> Spirit, Sun Country, Breeze, Avelo and regional carriers.</p>
    </div>`;
  }

  function renderOverview() {
    const shown = airports.filter((airport) => shownAt(airport).length);
    const shared = shown.filter((airport) => shownAt(airport).length > 1).length;
    const lists = airlines.filter((airline) => state.airlines.has(airline.code)).map((airline) => `
      <div class="hub-airline">
        <div class="hub-airline-head">${renderBadge({ code: airline.code, role: "hub" })}<b>${esc(airline.airline)}</b><span class="muted num">${airline.hubs.length}</span></div>
        ${airline.note ? `<p class="muted small">${esc(airline.note)}</p>` : ""}
        <div class="chips">${airline.hubs.map((hub) =>
          `<button type="button" class="chip${hub.role === "hub" ? "" : " dashed"}" data-code="${esc(hub.iata)}" title="${esc(hub.label)}">${esc(hub.iata)}${hub.share != null ? ` <span class="hub-share">${Math.round(hub.share)}%</span>` : ""}</button>`).join("")}</div>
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
      <fieldset class="checks hub-checks"><legend class="visually-hidden">Airlines shown</legend>${airlines.map((airline) =>
        `<label><input type="checkbox" data-airline="${esc(airline.code)}"${state.airlines.has(airline.code) ? " checked" : ""}>
          ${renderBadge({ code: airline.code, role: "hub" })}<span>${esc(airline.airline)}</span></label>`).join("")}</fieldset>
      <h3>Hubs by airline</h3>
      ${lists || `<p class="muted">No airline selected.</p>`}
      ${renderSources()}`;
  }

  function renderCarriers(airport) {
    const rows = shares.airports[airport.iata];
    if (!rows) return "";
    const top = Math.max(...rows.map((row) => row.share));
    const color = (name) => { const airline = airlines.find((candidate) => candidate.airline === name); return airline ? COLORS[airline.code] : "var(--muted)"; };
    return `<h3>Passenger share by carrier</h3>
      <div class="hub-shares">${rows.map((row) => `
        <span class="name">${esc(row.carrier)}</span>
        <span class="bar"><i style="width:${(row.share / top * 100).toFixed(1)}%;background:${color(row.carrier)}"></i></span>
        <span class="num">${pct(row.share)}</span>`).join("")}</div>
      <p class="muted small">${esc(shares.period)}. Regional airlines count toward the airline they fly for. SkyWest flies for several, so it is assigned to the hub airline where one dominates and shown under its own name elsewhere.</p>`;
  }

  function renderDetail(airport) {
    const entries = shownAt(airport);
    const hidden = airport.entries.length - entries.length;
    return `
      <button type="button" class="back" id="hub-back">← All hubs</button>
      <div class="airport-head">
        <span class="iata">${esc(airport.iata)}</span>
        <div><h2>${esc(airport.name)}</h2><div class="meta">${esc(airport.city)}, ${esc(airport.st)}</div></div>
      </div>
      <div class="tiles">
        <div class="tile"><b>${entries.length}</b><span>airline${entries.length === 1 ? "" : "s"} based here</span></div>
        <div class="tile"><b>${fmtPax(airport)}</b><span>passengers in 2025</span></div>
      </div>
      <h3>Airlines</h3>
      ${entries.map((entry) => `<article class="project">
        <div class="project-head"><h4>${renderBadge(entry)} ${esc(entry.airline)}</h4><span class="pill">${esc(entry.label)}</span></div>
        ${shareText(entry) ? `<div class="facts"><span>Passenger share <b>${shareText(entry)}</b></span>${entry.regional ? `<span>including ${entry.regional.map((regional) => `<b>${pct(regional.share)}</b> on ${esc(regional.carrier)}${regional.assumed ? " (assigned)" : ""}`).join(", ")}</span>` : ""}</div>` : ""}
        ${entry.note ? `<p>${esc(entry.note)}</p>` : ""}
      </article>`).join("") || `<p class="muted">No selected airline has a hub here.</p>`}
      ${hidden ? `<p class="muted small">${hidden} other airline${hidden > 1 ? "s are" : " is"} hidden by the airline filter.</p>` : ""}
      ${airport.offMap ? `<p class="muted small">This airport is outside the area the map covers.</p>` : ""}
      ${renderCarriers(airport)}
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
    renderMarks();
    renderPanel();
    if (airport && !airport.offMap) basemap.flyTo(airport);
  }

  panel.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.code) return select(button.dataset.code);
    if (button.id === "hub-back") return select(null);
    if (button.id === "hub-all") state.airlines = new Set(airlines.map((airline) => airline.code));
    else if (button.id === "hub-none") state.airlines = new Set();
    else return;
    renderMarks();
    renderPanel(true);
  });
  panel.addEventListener("change", (event) => {
    const checkbox = event.target.closest("input[data-airline]");
    if (!checkbox) return;
    if (checkbox.checked) state.airlines.add(checkbox.dataset.airline); else state.airlines.delete(checkbox.dataset.airline);
    renderMarks();
    renderPanel(true);
  });
  document.getElementById("hub-pies").addEventListener("change", (event) => {
    state.pies = event.currentTarget.checked;
    renderMarks();
  });

  return {
    /** Called each time the hub view becomes visible. */
    show() {
      const first = !ready;
      if (!ready) ready = load().then(() => true, (err) => { console.error(err); return false; });
      ready.then((ok) => {
        if (!ok) { document.getElementById("hub-status").textContent = "The hub data could not be loaded."; return; }
        basemap.layout();
        if (first || !panel.innerHTML) renderPanel();
      });
    },
    has: (code) => byCode.has(code),
    select,
  };
})();
