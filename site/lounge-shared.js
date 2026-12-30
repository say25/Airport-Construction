/* global d3, topojson */
// Lounge data and the pieces the lounge map, lounge timeline and lounges-by-airport views share.
window.Lounges = (function () {
  "use strict";

  const LAST_YEAR = 2030;
  const TODAY_YEAR = Math.min(new Date().getFullYear(), LAST_YEAR);
  const GROUPS = [["card", "Card issuers"], ["airline", "Airlines"], ["other", "Other operators"]];
  const ORDER = ["Amex", "Chase", "Capital One", "United", "American", "Delta", "Alaska", "Southwest", "JetBlue", "Hawaiian"];

  const { Filters } = window;
  const { esc, fmtInt } = window.Shared;
  // Filled in place by load(), so views can hold on to these from the start.
  const airports = [];    // airports that have at least one lounge on record
  const byCode = new Map();
  const providers = [];   // [{ name, kind, count }]
  const geo = {};
  // Providers shown in the timeline and the airport grid; the two views share one selection.
  const shown = new Set();
  let ready = null;
  let pendingCode = null;

  /** The year a lounge counts from. Announced lounges whose date has slipped past count from next year. */
  function yearOf(lounge) {
    if (lounge.status === "open") return lounge.open_year;
    return lounge.open_year == null ? null : Math.max(lounge.open_year, TODAY_YEAR + 1);
  }

  async function fetchAll() {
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
    airports.push(...[...all.values()].filter((airport) => airport.lounges.length));
    for (const airport of airports) byCode.set(airport.iata, airport);
    const rank = (name) => { const index = ORDER.indexOf(name); return index < 0 ? ORDER.length : index; };
    providers.push(...[...counts.values()].sort((left, right) => rank(left.name) - rank(right.name) || right.count - left.count));
    const names = providers.map((provider) => provider.name);
    for (const name of Filters.set(Filters.saved("lounge-providers").shown, names, names)) shown.add(name);
    Filters.register("lounge-providers", () => ({ shown: [...shown] }));

    Object.assign(geo, {
      countries: topojson.feature(world, world.objects.countries).features.filter((feature) => {
        const [lon, lat] = d3.geoCentroid(feature);
        return lon > -170 && lon < -50 && lat > 5;
      }),
      nation: topojson.feature(us, us.objects.nation),
      states: topojson.mesh(us, us.objects.states, (left, right) => left !== right),
      graticule: d3.geoGraticule().extent([[-180, 0], [-40, 85]]).step([10, 10])(),
    });
  }

  /** Loads the data once; resolves to false when it could not be loaded. */
  function load() {
    if (!ready) ready = fetchAll().then(() => true, (err) => { console.error(err); return false; });
    return ready;
  }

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

  const dotSize = d3.scaleSqrt().domain([0, 40000]).range([6, 24]).clamp(true);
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

  return {
    LAST_YEAR, TODAY_YEAR, GROUPS, airports, byCode, providers, geo, shown, load, yearOf,
    renderProviderChips, toggleProviders, bySize, renderDot, wireDots,
    has: (code) => byCode.has(code),
    /** The airport a dot click asked the lounge map to open, handed over once. */
    takePending() { const code = pendingCode; pendingCode = null; return code; },
  };
})();
