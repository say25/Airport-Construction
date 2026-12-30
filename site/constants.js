// Constants that more than one view uses.

const NOW = new Date();
export const LAST_YEAR = 2035;
export const TODAY_YEAR = Math.min(NOW.getFullYear(), LAST_YEAR);
// Position of today on a year axis, e.g. 2026.5 for the start of July.
export const TODAY_POSITION = Math.min(LAST_YEAR + 1, TODAY_YEAR + (NOW - new Date(TODAY_YEAR, 0, 1)) / (new Date(TODAY_YEAR + 1, 0, 1) - new Date(TODAY_YEAR, 0, 1)));
export const STATUS_LABELS = { completed: "Open", construction: "Under construction", planned: "Planned" };
export const HUB_LABELS = { L: "Large hub", M: "Medium hub", S: "Small hub", N: "Nonhub", CS: "Commercial service" };

// Brand colors by airline code, lightened where needed to hold up on the dark map.
export const AIRLINE_COLORS = { AA: "#e5484d", DL: "#9a6cf0", UA: "#3d85f0", WN: "#f0b323", AS: "#00a99d", B6: "#5cc8ff", HA: "#e24d9c", F9: "#6cc24a", G4: "#f47b20" };
export const AIRLINE_CODES = { American: "AA", Delta: "DL", United: "UA", Southwest: "WN", Alaska: "AS", JetBlue: "B6", Hawaiian: "HA", Frontier: "F9", Allegiant: "G4" };

/** The brand color for an airline name as the share data spells it, or undefined for any other carrier. */
export const getAirlineColor = (name) => AIRLINE_COLORS[AIRLINE_CODES[name]];
