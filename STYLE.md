# Coding style guide

How code in this repository is written. Follow it for new code, and bring older code in line
when you are already changing it. The last section lists any places that do not follow it yet.

## Ground rules

- **No build step.** The site is plain HTML, CSS, and JavaScript served as files. Do not add a
  bundler, a framework, a package manager, or a compile step without agreeing on it first.
- **No new dependencies by default.** The page loads D3 and topojson from a CDN and nothing
  else. The Python scripts use the standard library only.
- **ESLint is the one development tool.** `package.json` exists only to run it; nothing it
  installs is shipped or loaded by the page. Run `npm install` once, then `npm run lint`. The
  rules in `eslint.config.js` mirror this guide, so change both together.
- **US English** in code, comments, documentation, identifiers, and commit messages: color,
  center, gray, initialize, canceled.
- **Generated files are never edited by hand.** Everything in `site/data/` is written by a
  script in `scripts/` from the files in `research/`. Change the research file or the script,
  then rebuild.

## Naming

### Functions start with a verb

A function name says what the function does, so it starts with a verb. A bare noun is a value,
not a function.

| Prefix | Use for | Examples |
|---|---|---|
| `get` | looking something up or working it out from arguments | `getAirlineColor(name)`, `getJson(file)` |
| `render` | building an HTML string, or writing one into the page | `renderPanel()`, `renderProject(project)` |
| `load` | fetching data, once | `load()`, `loadShapes()` |
| `create` | making DOM or SVG nodes once | `createMarks()` |
| `place`, `size` | positioning or sizing marks that already exist | `placeAirports()`, `sizeMarks()` |
| `is`, `has` | a yes or no answer | `isVisible(project)`, `has(code)` |
| `compare` | a sort callback | `compareBySize(left, right)` |
| `format` | turning a value into display text | `formatMoney(millions)`, `formatShare(value)` |

Event handlers are named for what they do (`select`, `toggleProviders`), not for the event
(`onClick`). Callbacks passed in as options are the exception: `onZoom`, `onLayout`.

### Whole words

Spell names out: `airport`, `button`, `event`, `error`, `index`, `position`, `passengers`, not
`a`, `btn`, `ev`, `err`, `i`, `pos`, `pax`. Sort callbacks take `left` and `right`. The only
short names are the ones the domain already uses (`iata`, `sqft`) and field names that come
from the data files (`e25`).

### Case

| Kind | Case | Example |
|---|---|---|
| Variables and functions | `camelCase` | `zoomScale`, `renderDetail` |
| Constants fixed at load time | `UPPER_SNAKE_CASE` | `LAST_YEAR`, `AIRLINE_COLORS` |
| Module namespaces on import | `PascalCase` | `import * as Filters from "./filters.js"` |
| JavaScript and CSS files | `kebab-case` | `lounge-map.js` |
| Python files and names | `snake_case` | `build_hubs.py`, `by_brand` |
| CSS classes | `kebab-case`, prefixed by view | `.hub-badge`, `.ltl-row` |
| JSON keys | `snake_case` | `open_year`, `cost_usd_m` |

Put the unit in the name when a number has one: `cost_usd_m`, `passengers_k`, `sqft`.

## JavaScript

### Modules

- Every file is an ES module. `index.html` loads `app.js`; everything else is imported.
- One view per file, named for its hash route: `#timeline` is `timeline.js`. When a view
  outgrows one file, split it by job and keep the prefix: `map.js`, `map-panel.js`,
  `map-state.js`. Code shared by a group of views goes in `<group>-shared.js`.
- Nothing is attached to `window`. If two files need the same thing, one exports it.
- Named exports only, in a single `export { ... }` list at the bottom of the file. A file that
  is nothing but declarations (`constants.js`) may export each one inline.
- Imports go at the top, in this order: `filters.js`, `basemap.js`, `constants.js`,
  `shared.js`, then the view's own files. Import a module as a namespace (`import * as`) when
  callers read better with the prefix (`Filters.saved`, `Basemap.create`), by name otherwise.
- Imports never form a cycle. If two files need each other, move what they share into a third.

### Where things go

| What | Where |
|---|---|
| A constant used by more than one view | `constants.js` |
| A constant used by one view | at the top of that view's file |
| Formatters, escaping, small shared HTML pieces, the data-file loader, shared airport data | `shared.js` |
| Map setup, zoom, tooltip | `basemap.js` |
| Saving and restoring filters | `filters.js` |
| Search, menu, routing | `app.js` |

Before writing a helper or a constant, search for one that already exists. If the same value
or function would appear in a second file, move it to the shared place instead of copying it.

### A view's public face

A view exports only the functions the shell calls. Use these names so `app.js` can treat views
alike:

- `show()` — the view became visible; load data if needed and render.
- `select(code)` — open one airport's details.
- `focus(code)` — narrow a list or chart to one airport.
- `has(code)` — whether this view has anything for the airport (drives search results).

### State and filters

- Each view keeps its own state in one `state` object at the top of the file. Render functions
  read it; event handlers change it and then call the render function.
- Anything the user would call a filter is saved for the session through `filters.js`: read it
  with `Filters.saved("<view>")` when building `state`, and register a snapshot with
  `Filters.register("<view>", ...)`. Validate what comes back with `Filters.set` and
  `Filters.pick`, since saved values can be stale. The selected airport, search focus, and
  zoom are navigation, not filters, and are not saved.
- Storage can be missing or throw. Only `filters.js` touches it, inside `try`/`catch`.
- Data arrays and maps that are filled after loading are created empty and filled in place, so
  importers can hold a reference from the start. Never reassign an exported binding.

### Rendering

- HTML is built as template strings and assigned with `innerHTML`. A `render` function returns
  a string unless its job is to update one element.
- Keep each template to one level. When a template would hold a `.map(...)` with its own
  markup, or a conditional that is more than a short phrase, move that piece into its own
  `render` function and call it: `${entries.map(renderEntry).join("")}`.
- Lay a template out like an HTML file. Start it on the line after the opening backtick, put
  each element on its own line, and indent children two spaces under their parent:

  ```js
  return `
    <article class="project">
      <div class="project-head">
        <h4>${escapeHtml(project.name)}</h4>
        <span class="pill ${phase}">${STATUS_LABELS[phase]}</span>
      </div>
      ${renderCapacityChange(project)}
    </article>`;
  ```

  An element whose content is only text or short inline markup stays on one line. Keep
  markup on one line where a space between elements would show, such as inside running text.
  When an attribute value or a piece of text needs logic, work it out in a `const` above the
  template instead of inside it.
- Reuse the shared pieces in `shared.js` before writing markup again: `renderChip`,
  `renderClearChip`, `renderTile`, `renderFold`, `renderAirportHead`, `renderSourceLink`, `renderShareBars`.
- **Escape every value that comes from data** with the escaping helper before it goes into
  HTML, including attributes. Pass links through the URL check and skip the link if it fails.
- Listen on a container and find the target with `event.target.closest(...)`. Carry what the
  handler needs in `data-` attributes. No inline `onclick`.
- Maps are built with `Basemap.create`; the view adds layers with `basemap.layer()` and
  positions its marks in `onLayout`. Do not set up a projection or zoom in a view.
- D3 is for scales, geography, and SVG marks. Lists, panels, and controls are HTML.

### Asynchronous code

- Use `async` functions and `await`. Do not chain `.then()` or `.catch()`; handle failures
  with `try`/`catch`.
- Run independent requests together with `await Promise.all([...])`.
- To load something only once, store the promise and hand the same one to every caller:
  `ready ??= fetchAll(); return ready;`. The function that makes the promise is still `async`.
- A function that can fail in a way the caller should show, not crash on, resolves to `false`
  and logs the error (`tryLoad`). The caller checks the result and writes the message.
- `app.js` may use top-level `await`; other modules must not, since it would delay every
  module that imports them.

### Formatting

- Two-space indent, double quotes, semicolons, trailing commas in multi-line lists.
- `const` by default, `let` only when the value is reassigned, never `var`.
- Arrow functions for one-liners and callbacks; `function` declarations for anything longer.
- Always use braces for `if`, `else`, `for`, and `while`, even when the body is one statement,
  and put the body on its own line. `else` goes on the same line as the closing brace.
- One statement per line. A block is never written on a single line; the only one-line bodies
  are arrow functions that return an expression.
- Long lines are fine for a single template or expression. Do not wrap a line just to hit a
  width.
- Start each file with a `/* global d3 */` line if it uses D3, then one comment line saying
  what the file is for.

## Comments

- Default to none. Names and code should carry the meaning.
- Write a comment only for the why: a decision, a constraint, or a trap. Never restate the
  next line.
- A one-line `/** ... */` above a function is welcome when its contract is not obvious from
  the name (what a number's unit is, what `null` means, when it is called).
- No comments about what the code used to be or how it was migrated. That belongs in the
  commit message.

## CSS

- Colors, fonts, and surfaces come from the custom properties in `:root`. Do not write a new
  hex color in a rule when a token fits. Data colors (airline brands, spend and strain scales)
  live in JavaScript next to the scale that uses them.
- Prefix classes by view: `hub-` hub map, `ltl-` lounge timeline, `lgr-` lounges by airport,
  `tl-` construction timeline. Unprefixed classes (`chip`, `tile`, `panel`, `pill`) are shared
  components; reuse them before adding new ones.
- State is expressed through attributes the page already sets (`aria-pressed`, `hidden`,
  `aria-current`), not through extra state classes where an attribute exists.
- Every view has to work from a 320px-wide phone up to a desktop. The side panel stacks under
  the map at 860px; at 700px the search collapses to an icon and long filter lists and notes fold behind
  a `fold-toggle` button. Size with `clamp()`, `%`, and
  `dvh` before adding a breakpoint, and check that the page never scrolls sideways.
- Small-screen and touch overrides (`max-width: 480px`, `pointer: coarse`) stay in the last
  section of `styles.css` so they win over the rules above them. Touch targets are at least
  40px there.

## Accessibility

- Anything clickable is a `<button>` or an `<a>`. Toggles carry `aria-pressed`; sorted column
  headers carry `aria-sort`.
- Never rely on color alone: marks that differ by status also differ by fill, outline, or
  label.
- Honor `prefers-reduced-motion` for animated map moves.
- Text follows sentence case, and labels say what a control does.

## Python scripts

- Standard library only, run from `scripts/` with `python3 -I`.
- Start each script with a docstring: one line on what it does, then a `Usage:` line.
- Paths are built from the script's own location, never the working directory.
- One `main()` behind `if __name__ == "__main__":`.
- Validate inputs and stop with `raise SystemExit("<what is wrong and where>")`. A build that
  writes bad data quietly is worse than one that stops.
- End by printing one line that says what was written and how much.
- Network scripts keep what they already fetched, save as they go, and report what failed.

## Data

- Research files are sorted so they read well and diff cleanly (airports by code).
- Every curated fact carries its `source` URL.
- Record a missing value as missing (`null` or an absent key). Do not guess, and do not use
  `0` or an empty string to mean "unknown".
- When a figure is an estimate or an assumption, the data says so (`"assumed": true`) and the
  page shows it.

## Before you finish a change

1. Run `npm run lint` and fix what it reports (`npm run lint:fix` handles formatting).
2. Run the scripts you touched and read their summary line.
3. Load every view you touched in the local preview and check the browser console is clean.
4. Check that filters still survive a reload if you changed any state.
5. Update `README.md` when files are added, removed, or change purpose.
6. Keep this guide current when a new convention is agreed.

The linter checks braces, indentation, quotes, semicolons, trailing commas, `const`/`let`,
banned abbreviations, promise chains, inline exports, `window` globals, storage access outside
`filters.js`, and top-level `await` outside `app.js`. It cannot check verb-first function
names, where code belongs, import order, escaping, or comments; those are still on you.

## Known gaps

None at present. When code that breaks a rule here has to stay for now, list it in this section
so it is not copied.
