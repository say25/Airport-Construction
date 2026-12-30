// Airline hub data and the filter state shared by the hub map and its panel.
import * as Filters from "./filters.js";
import { formatShare, getJson, isStacked } from "./shared.js";

const saved = Filters.saved("hubs");
const state = {
  airlines: new Set(), selected: null, pies: saved.pies === true, filtersOpen: saved.filtersOpen ?? !isStacked(),
  closedAirlines: new Set(),
};
const airlines = [];   // [{ airline, code, note, hubs }]
const airports = [];   // airports with at least one hub entry, each with entries: [{ code, airline, role, label, note }]
const byCode = new Map();
const shares = { period: "", source: "", airports: {} };

const getShownEntries = (airport) => airport.entries.filter((entry) => state.airlines.has(entry.code));

/** The airline's share of the airport's passengers, as short text, or "" where the source has none. */
function getShareText(entry) {
  if (entry.share != null) {
    return formatShare(entry.share);
  }
  if (entry.share_below != null) {
    return "under " + formatShare(entry.share_below);
  }
  return "";
}

async function load() {
  const [list, hubs, shareData] = await Promise.all([
    getJson("airports.json"), getJson("hubs.json"), getJson("shares.json"),
  ]);
  const all = new Map(list.map((airport) => [airport.iata, { ...airport, entries: [] }]));
  airlines.push(...hubs);
  Object.assign(shares, shareData);
  for (const airline of airlines) {
    for (const hub of airline.hubs) {
      const airport = all.get(hub.iata);
      if (airport) {
        airport.entries.push({ ...hub, code: airline.code, airline: airline.airline });
      }
    }
  }
  airports.push(...[...all.values()].filter((airport) => airport.entries.length));
  // The projection is centered on the contiguous US, so an airport across the date line (Guam) is listed but not drawn.
  for (const airport of airports) {
    airport.offMap = airport.lon > 0;
    byCode.set(airport.iata, airport);
  }
  const codes = airlines.map((airline) => airline.code);
  state.airlines = Filters.set(saved.airlines, codes, codes);
  state.closedAirlines = Filters.set(saved.closedAirlines, codes, codes);
  Filters.register("hubs", () => ({ airlines: [...state.airlines], pies: state.pies, filtersOpen: state.filtersOpen, closedAirlines: [...state.closedAirlines] }));
}

export { state, airlines, airports, byCode, shares, load, getShownEntries, getShareText };
