/* global d3 */
// Construction map state: the slider position and filters, and what they make of each airport's projects.
import * as Filters from "./filters.js";
import { LAST_YEAR, TODAY_YEAR } from "./constants.js";
import { getPassengers } from "./shared.js";

// The slider runs past the last year into two extra stops.
const POSITION_LATER = LAST_YEAR + 1;
const POSITION_ALL = LAST_YEAR + 2;
const TYPE_LABELS = { terminal: "Terminals", runway: "Runways and airfield", new_airport: "New airports", transit: "Transit links", other: "Other" };

const saved = Filters.saved("construction");
const state = {
  year: TODAY_YEAR,   // year used for capacity figures
  mode: "year",       // "year" | "later" | "all"
  selected: null,
  types: Filters.set(saved.types, Object.keys(TYPE_LABELS), Object.keys(TYPE_LABELS)),
  onlyProjects: saved.onlyProjects === true,
  list: typeof saved.list === "string" ? saved.list : "airports",
};

function getTypedProjects(airport) {
  return (airport.projects || []).filter((project) => state.types.has(project.type in TYPE_LABELS ? project.type : "other"));
}

/** No construction start is scheduled within the slider's range. */
function isUnscheduled(project) {
  if (project.start_year != null) {
    return project.start_year > LAST_YEAR;
  }
  return project.status === "planned";
}

/** In a year, a project shows only while it is being built: from its start year through its opening year. */
function isVisible(project) {
  if (state.mode === "all") {
    return true;
  }
  if (state.mode === "later") {
    return isUnscheduled(project);
  }
  const year = state.year;
  if (project.open_year != null && project.open_year < year) {
    return false;
  }
  if (project.start_year != null) {
    return project.start_year <= year;
  }
  // No start year on record: unscheduled plans wait for the 2035+ stop; work already begun shows until it opens.
  return project.status !== "planned" && project.open_year != null;
}

function getProjects(airport) {
  return getTypedProjects(airport).filter(isVisible);
}

function getPhase(project) {
  if (state.mode === "all") {
    return project.status;
  }
  return state.mode === "later" ? "planned" : "construction";
}

const getWhenLabel = () => (state.mode === "all" ? "All" : state.mode === "later" ? LAST_YEAR + "+" : String(state.year));

/** Designed capacity (million annual passengers) in a given year, or null when none is published. */
function getCapacityAt(airport, year) {
  if (airport.capFuture != null && airport.capFutureYear != null && year >= airport.capFutureYear) {
    return airport.capFuture;
  }
  return airport.capNow;
}

function getStrainAt(airport, year) {
  const capacity = getCapacityAt(airport, year);
  return capacity ? getPassengers(airport) / capacity : null;
}

/** Reported cost ($M) of the airport's individual projects at the current slider stop. */
function getSpend(airport) {
  return d3.sum(getProjects(airport), (project) => (project.program ? 0 : project.cost_usd_m || 0));
}

function getStrainClass(strain) {
  return strain >= 1 ? "strain-crit" : strain >= 0.85 ? "strain-warn" : "strain-ok";
}

export {
  POSITION_LATER, POSITION_ALL, TYPE_LABELS, saved, state,
  getTypedProjects, getProjects, getPhase, getWhenLabel, getCapacityAt, getStrainAt, getSpend, getStrainClass,
};
