// Filter choices last for the browser session. Each view registers a snapshot of its own filters;
// a view whose data has not loaded yet returns null and keeps what was saved before.
window.Filters = (function () {
  "use strict";
  const KEY = "airport-filters";
  const snapshots = {};
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch { /* storage blocked */ }

  function save() {
    for (const [name, snapshot] of Object.entries(snapshots)) saved[name] = snapshot() ?? saved[name];
    try { sessionStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* storage blocked */ }
  }
  // View handlers run on the elements themselves, so by the time an event reaches the document the state is current.
  for (const type of ["click", "change", "input"]) document.addEventListener(type, save);

  return {
    saved: (name) => saved[name] || {},
    register: (name, snapshot) => { snapshots[name] = snapshot; },
    /** A saved list as a Set, keeping only values that still exist; the fallback when nothing was saved. */
    set: (list, known, fallback) => (Array.isArray(list) ? new Set(list.filter((value) => known.includes(value))) : new Set(fallback)),
    pick: (value, options, fallback) => (options.includes(value) ? value : fallback),
  };
})();
