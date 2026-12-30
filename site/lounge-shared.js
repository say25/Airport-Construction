/* global d3 */
// Lounge data and the pieces the lounge map, lounge timeline and lounges-by-airport views share.
import { AIRLINE_CODES } from "./constants.js";
import * as Filters from "./filters.js";
import { escapeHtml, formatInteger, getJson, renderChip } from "./shared.js";

const LAST_YEAR = 2030;
const TODAY_YEAR = Math.min(new Date().getFullYear(), LAST_YEAR);
const GROUPS = [["card", "Card issuers"], ["airline", "Airlines"], ["other", "Other operators"]];
const ORDER = ["Amex", "Chase", "Capital One", "United", "American", "Delta", "Alaska", "Southwest", "JetBlue", "Hawaiian"];
// Column headings for narrow screens: airlines use their IATA code, everyone else a short name.
const SHORT_NAMES = {
  ...AIRLINE_CODES, "Capital One": "Cap1", "Foreign airlines": "Intl", Escape: "Esc", "Other independents": "Indie",
  "The Club": "Club", "Operator not named": "Other", "Plaza Premium": "Plaza",
};
const getShortName = (name) => SHORT_NAMES[name] || name;

// Filled in place by load(), so views can hold on to these from the start.
const airports = [];    // airports that have at least one lounge on record
const byCode = new Map();
const providers = [];   // [{ name, kind, count }]
// Providers shown in the timeline and the airport grid; the two views share one selection.
const shown = new Set();
let ready = null;
let pendingCode = null;

/** The year a lounge counts from. Announced lounges whose date has slipped past count from next year. */
function getYear(lounge) {
  if (lounge.status === "open") {
    return lounge.open_year;
  }
  return lounge.open_year == null ? null : Math.max(lounge.open_year, TODAY_YEAR + 1);
}

async function fetchAll() {
  const [list, lounges] = await Promise.all([
    getJson("airports.json"), getJson("lounges.json"),
  ]);
  const all = new Map(list.map((airport) => [airport.iata, { ...airport, lounges: [] }]));
  const counts = new Map();
  for (const lounge of lounges) {
    const airport = all.get(lounge.iata);
    if (!airport) {
      continue;
    }
    airport.lounges.push(lounge);
    const provider = counts.get(lounge.provider) || { name: lounge.provider, kind: lounge.kind, count: 0 };
    provider.count += 1;
    counts.set(lounge.provider, provider);
  }
  airports.push(...[...all.values()].filter((airport) => airport.lounges.length));
  for (const airport of airports) {
    byCode.set(airport.iata, airport);
  }
  const rank = (name) => {
    const index = ORDER.indexOf(name);
    return index < 0 ? ORDER.length : index;
  };
  providers.push(...[...counts.values()].sort((left, right) => rank(left.name) - rank(right.name) || right.count - left.count));
  const names = providers.map((provider) => provider.name);
  for (const name of Filters.set(Filters.saved("lounge-providers").shown, names, names)) {
    shown.add(name);
  }
  Filters.register("lounge-providers", () => ({ shown: [...shown] }));

}

async function tryFetchAll() {
  try {
    await fetchAll();
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

/** Loads the data once; resolves to false when it could not be loaded. */
function load() {
  ready ??= tryFetchAll();
  return ready;
}

function renderProviderGroup([kind, label]) {
  const list = providers.filter((provider) => provider.kind === kind);
  if (!list.length) {
    return "";
  }
  const on = list.filter((provider) => shown.has(provider.name)).length;
  const pressed = on === list.length ? "true" : on ? "mixed" : "false";
  const chips = list.map((provider) => renderChip("provider", escapeHtml(provider.name), escapeHtml(provider.name), shown.has(provider.name)));
  return `
    <span class="chip-break"></span>
    <button type="button" class="chip chip-group" data-kind="${kind}" aria-pressed="${pressed}" title="Show or hide all ${label.toLowerCase()}">${label}</button>
    ${chips.join("")}`;
}

/** One row of chips per provider type: the first chip switches the whole type, the rest one provider each. */
const renderProviderChips = () => GROUPS.map(renderProviderGroup).join("");

function toggleProviders(button) {
  if (button.dataset.provider) {
    if (shown.has(button.dataset.provider)) {
      shown.delete(button.dataset.provider);
    } else {
      shown.add(button.dataset.provider);
    }
    return true;
  }
  if (!button.dataset.kind) {
    return false;
  }
  const names = providers.filter((provider) => provider.kind === button.dataset.kind).map((provider) => provider.name);
  const allOn = names.every((name) => shown.has(name));
  for (const name of names) {
    if (allOn) {
      shown.delete(name);
    } else {
      shown.add(name);
    }
  }
  return true;
}

const dotSize = d3.scaleSqrt().domain([0, 40000]).range([6, 24]).clamp(true);
const compareBySize = (left, right) => (right.lounge.sqft || 0) - (left.lounge.sqft || 0);

function renderDot({ airport, lounge, index }) {
  const size = lounge.sqft ? Math.round(dotSize(lounge.sqft)) : 10;
  const classes = `ltl-dot ${lounge.status === "open" ? "open" : "planned"}${lounge.sqft ? "" : " no-size"}`;
  const label = escapeHtml(`${lounge.provider} ${lounge.name}, ${airport.iata}`);
  return `<button type="button" class="${classes}" data-i="${index}" style="width:${size}px;height:${size}px" aria-label="${label}"></button>`;
}

/** One grid cell: its lounges as dots, largest first. */
const renderCell = (items = [], className = "") =>
  `<span class="ltl-cell${className}">${items.sort(compareBySize).map(renderDot).join("")}</span>`;

/** Dots in a grid open their airport on the lounge map and show a tooltip on hover. */
function wireDots(rows, tooltip, items) {
  rows.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-i]");
    if (!button) {
      return;
    }
    pendingCode = items()[+button.dataset.i].airport.iata;
    location.hash = "lounges";
  });
  rows.addEventListener("pointerover", (event) => {
    const button = event.target.closest("button[data-i]");
    if (!button) {
      tooltip.hidden = true;
      return;
    }
    const { airport, lounge } = items()[+button.dataset.i];
    const year = getYear(lounge);
    const open = lounge.status === "open";
    tooltip.innerHTML = `<strong>${escapeHtml(airport.iata)} · ${escapeHtml(lounge.name)}</strong>
      <span>${escapeHtml(lounge.provider)} · ${escapeHtml(airport.name)}<br>${open ? (year ? `Opened ${year}` : "Open, year not known") : (year ? `Announced, opens ${year}` : "Announced, no date yet")}
      · ${lounge.sqft ? formatInteger(lounge.sqft) + " sq ft" : "size not published"}</span>`;
    tooltip.hidden = false;
    const dotBox = button.getBoundingClientRect();
    tooltip.style.left = Math.max(8, Math.min(dotBox.right + 8, window.innerWidth - tooltip.offsetWidth - 8)) + "px";
    tooltip.style.top = Math.max(8, dotBox.top - tooltip.offsetHeight - 6) + "px";
  });
  rows.addEventListener("pointerleave", () => {
    tooltip.hidden = true;
  });
}

const has = (code) => byCode.has(code);

/** The airport a dot click asked the lounge map to open, handed over once. */
function takePending() {
  const code = pendingCode;
  pendingCode = null;
  return code;
}

export {
  LAST_YEAR, TODAY_YEAR, GROUPS, airports, byCode, providers, shown, load, getYear, getShortName,
  renderProviderChips, toggleProviders, renderCell, wireDots, has, takePending,
};
