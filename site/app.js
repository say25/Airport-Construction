// Site shell: search, menu and routing between the views.
import { airports, escapeHtml, load } from "./shared.js";
import * as MapView from "./map.js";
import * as PassengerView from "./passengers.js";
import * as TimelineView from "./timeline.js";
import * as Lounges from "./lounge-shared.js";
import * as LoungeMapView from "./lounge-map.js";
import * as LoungeTimelineView from "./lounge-timeline.js";
import * as LoungeAirportsView from "./lounge-airports.js";
import * as HubView from "./hubs.js";

let view = "map";

// ---------- search ----------

const topbar = document.querySelector(".topbar");
const search = document.getElementById("airport-search");
const searchToggle = document.getElementById("search-toggle");
const results = document.getElementById("search-results");

/** On narrow screens the search field is collapsed behind its icon until this opens it. */
function setSearchOpen(open) {
  topbar.classList.toggle("searching", open);
  searchToggle.setAttribute("aria-expanded", String(open));
  if (open) {
    search.focus();
  } else {
    results.hidden = true;
    search.value = "";
  }
}
searchToggle.addEventListener("click", () => setSearchOpen(!topbar.classList.contains("searching")));

for (const toggle of document.querySelectorAll(".filter-toggle")) {
  toggle.addEventListener("click", () => {
    toggle.setAttribute("aria-expanded", String(toggle.getAttribute("aria-expanded") !== "true"));
  });
}

function renderHit(airport) {
  const code = escapeHtml(airport.iata);
  return `
    <li>
      <button type="button" data-code="${code}">
        <span class="code">${code}</span>
        <span>${escapeHtml(airport.name)}, ${escapeHtml(airport.st)}</span>
      </button>
    </li>`;
}

function getNoResultsText() {
  if (view === "hubs") {
    return "No hub airport found";
  }
  if (view.startsWith("lounge")) {
    return "No airport with lounges found";
  }
  return view === "timeline" ? "No airport with dated projects found" : "No airport found";
}

function runSearch() {
  const query = search.value.trim().toLowerCase();
  if (!query) {
    results.hidden = true;
    return;
  }
  const lounge = view.startsWith("lounge");
  const pool = view === "hubs" ? airports.filter((airport) => HubView.has(airport.iata))
    : lounge ? airports.filter((airport) => Lounges.has(airport.iata))
    : view === "timeline" ? airports.filter((airport) => TimelineView.has(airport.iata))
    : airports;
  const hits = pool.filter((airport) =>
    airport.iata.toLowerCase().startsWith(query) || airport.name.toLowerCase().includes(query) || airport.city.toLowerCase().includes(query))
    .sort((left, right) => (right.iata.toLowerCase() === query) - (left.iata.toLowerCase() === query))
    .slice(0, 8);
  results.innerHTML = hits.length
    ? hits.map(renderHit).join("")
    : `<li class="muted" style="padding:6px 8px">${getNoResultsText()}</li>`;
  results.hidden = false;
}
search.addEventListener("input", runSearch);
search.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    const first = results.querySelector("button");
    if (first) {
      first.click();
    }
  }
  if (event.key === "Escape") {
    const collapsible = searchToggle.offsetParent !== null;
    setSearchOpen(false);
    if (collapsible) {
      searchToggle.focus();
    }
  }
});
results.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-code]");
  if (!button) {
    return;
  }
  setSearchOpen(false);
  const code = button.dataset.code;
  if (view === "hubs") {
    HubView.select(code);
  } else if (view === "lounges") {
    LoungeMapView.select(code);
  } else if (view === "lounge-timeline") {
    LoungeTimelineView.focus(code);
  } else if (view === "lounge-airports") {
    LoungeAirportsView.focus(code);
  } else if (view === "timeline") {
    TimelineView.focus(code);
  } else if (view === "passengers") {
    PassengerView.focus(code);
  } else {
    location.hash = code;
  }
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".search")) {
    results.hidden = true;
    if (!search.value) {
      setSearchOpen(false);
    }
  }
});

// ---------- menu ----------

const menuButton = document.getElementById("menu-button");
const siteMenu = document.getElementById("site-menu");
function setMenu(open) {
  siteMenu.hidden = !open;
  menuButton.setAttribute("aria-expanded", String(open));
}
menuButton.addEventListener("click", () => setMenu(siteMenu.hidden));
siteMenu.addEventListener("click", (event) => {
  if (event.target.closest("a")) {
    setMenu(false);
  }
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".menu-wrap")) {
    setMenu(false);
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !siteMenu.hidden) {
    setMenu(false);
    menuButton.focus();
  }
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
  view = ["passengers", "lounges", "timeline", "lounge-timeline", "lounge-airports", "hubs"].includes(named) ? named : "map";
  for (const name of ["map", "passengers", "lounges", "timeline", "lounge-timeline", "lounge-airports", "hubs"]) {
    document.getElementById("view-" + name).hidden = name !== view;
  }
  document.querySelectorAll(".menu a").forEach((link) => {
    if (link.dataset.view === view) {
      link.setAttribute("aria-current", "page");
      document.title = `${SITE_TITLE} - ${link.textContent}`;
    } else {
      link.removeAttribute("aria-current");
    }
  });
  document.getElementById("page-title").textContent = document.title;
  document.getElementById("page-subtitle").textContent = SUBTITLES[view];
  if (view === "passengers") {
    PassengerView.show();
  } else if (view === "timeline") {
    TimelineView.show();
  } else if (view === "lounge-airports") {
    LoungeAirportsView.show();
  } else if (view === "lounge-timeline") {
    LoungeTimelineView.show();
  } else if (view === "hubs") {
    HubView.show();
  } else if (view === "lounges") {
    LoungeMapView.show();
  } else {
    MapView.show(hash.toUpperCase());
  }
}
window.addEventListener("hashchange", route);

// ---------- start ----------

try {
  await load();
  await MapView.start();
  route();
} catch (error) {
  document.getElementById("map-status").textContent =
    "The map data could not be loaded. If you opened this file directly, serve the folder with a local web server instead.";
  console.error(error);
}
