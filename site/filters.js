// Filter choices last for the browser session. Each view registers a snapshot of its own filters;
// a view whose data has not loaded yet returns null and keeps what was saved before.
const KEY = "airport-filters";
const snapshots = {};
let store = {};
try {
  store = JSON.parse(sessionStorage.getItem(KEY)) || {};
} catch { /* storage blocked */ }

function save() {
  for (const [name, snapshot] of Object.entries(snapshots)) {
    store[name] = snapshot() ?? store[name];
  }
  try {
    sessionStorage.setItem(KEY, JSON.stringify(store));
  } catch { /* storage blocked */ }
}
// View handlers run on the elements themselves, so by the time an event reaches the document the state is current.
for (const type of ["click", "change", "input"]) {
  document.addEventListener(type, save);
}

/** What a view saved earlier in this session, or an empty object. */
const saved = (name) => store[name] || {};

function register(name, snapshot) {
  snapshots[name] = snapshot;
}

/** A saved list as a Set, keeping only values that still exist; the fallback when nothing was saved. */
const set = (list, known, fallback) => (Array.isArray(list) ? new Set(list.filter((value) => known.includes(value))) : new Set(fallback));

const pick = (value, options, fallback) => (options.includes(value) ? value : fallback);

export { saved, register, set, pick };
