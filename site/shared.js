/* global d3, topojson */
// Constants, formatters and the airport data that the construction map, passenger chart and timeline share.
window.Shared = (function () {
  "use strict";

  const LAST_YEAR = 2035;
  const NOW = new Date();
  const TODAY_YEAR = Math.min(NOW.getFullYear(), LAST_YEAR);
  // Position of today on a year axis, e.g. 2026.5 for the start of July.
  const TODAY_POS = Math.min(LAST_YEAR + 1, TODAY_YEAR + (NOW - new Date(TODAY_YEAR, 0, 1)) / (new Date(TODAY_YEAR + 1, 0, 1) - new Date(TODAY_YEAR, 0, 1)));
  const STATUS_LABELS = { completed: "Open", construction: "Under construction", planned: "Planned" };
  const HUB_LABELS = { L: "Large hub", M: "Medium hub", S: "Small hub", N: "Nonhub", CS: "Commercial service" };

  // Filled in place by load(), so views can hold on to these from the start.
  const airports = [];   // busiest first
  const byCode = new Map();
  const shares = { period: "", airports: {} };
  const geo = {};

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

  async function load() {
    const get = (file) => fetch("data/" + file).then((response) => { if (!response.ok) throw new Error(file + " " + response.status); return response.json(); });
    const [list, projects, grants, us, world, shareDoc] = await Promise.all([
      get("airports.json"), get("projects.json"), get("grants.json"), get("states-10m.json"), get("countries-50m.json"),
      get("shares.json").catch(() => null),
    ]);
    if (shareDoc) Object.assign(shares, shareDoc);

    const projectsByCode = new Map(projects.map((entry) => [entry.iata, entry]));
    const grantByCode = new Map(grants.map((grant) => [grant.iata, grant]));
    const loaded = list.map((airport) => {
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
    loaded.sort((left, right) => right.e25 - left.e25);
    airports.push(...loaded);
    for (const airport of airports) byCode.set(airport.iata, airport);

    const countries = topojson.feature(world, world.objects.countries).features.filter((feature) => {
      const [lon, lat] = d3.geoCentroid(feature);
      return lon > -170 && lon < -50 && lat > 5;
    });
    Object.assign(geo, {
      countries,
      nation: topojson.feature(us, us.objects.nation),
      states: topojson.mesh(us, us.objects.states, (left, right) => left !== right),
      graticule: d3.geoGraticule().extent([[-180, 0], [-40, 85]]).step([10, 10])(),
    });
  }

  return {
    LAST_YEAR, TODAY_YEAR, TODAY_POS, STATUS_LABELS, HUB_LABELS,
    airports, byCode, shares, geo, load,
    esc, safeUrl, fmtInt, fmtM, fmtPax, fmtPct, fmtMoney, host, pax,
  };
})();
