# US airport buildout map

An interactive site tracking development at every US commercial airport: construction
projects and their cost, gate counts, capacity, federal terminal grants, traffic, and
airport lounges.

## Views

The hamburger menu switches between seven views. Each has its own URL hash, so a view can be
linked directly.

| View | Hash | What it shows |
|---|---|---|
| Airline hub map | `#hubs` | One badge per airline at each airport it uses as a hub, main base, or focus city, with airline checkboxes. Covers American, Delta, United, Southwest, Alaska, JetBlue, Hawaiian, Frontier, and Allegiant. |
| Construction map | `#map` (or an airport code such as `#RSW`) | Airports sized by 2025 passengers and colored by project spend. Select an airport for its gates, capacity, projects, grants, and traffic. |
| Construction timeline | `#timeline` | One bar per project from construction start to opening. Sort by start year, cost, or airport; filter by status. |
| Lounge map | `#lounges` | Airports sized by total lounge square footage, with provider checkboxes and a year slider. |
| Lounge timeline | `#lounge-timeline` | One dot per lounge in the year it opened or is due to open, grouped by provider or airport. Filter by provider type or by single provider. |
| Lounges by airport | `#lounge-airports` | One row per airport and one column per lounge provider, with a dot per lounge. Select a column header to sort: the airport column steps through code A to Z, code Z to A, most lounges, and unsorted (busiest airport first), and a provider column sorts by that provider's lounge space; filter by provider type, single provider, and status. The provider selection is shared with the lounge timeline. |
| Passenger chart | `#passengers` | Every airport as a bar by 2025 passengers, on a linear or log scale, with hub-size filters and each bar split by airline. |

### Construction map year slider

- 2020–2035: a project is shown only from its start year through its opening year.
- 2035+: projects with no construction start scheduled.
- All: every project.

Whole-airport programs (for example a multi-terminal redevelopment) are listed on the
airport but left out of cost totals and rankings, because their parts are tracked as
separate projects.

## Layout

- `site/` — the page itself. Plain HTML, CSS, and JavaScript; no build step. The scripts are
  ES modules: `index.html` loads `app.js`, which imports the rest.
  - `index.html`, `styles.css`
  - `app.js` — search, menu, and routing between the views
  - `constants.js` — constants more than one view uses, including airline brand colors
  - `shared.js` — formatters, the data-file loader, and the airport data the views share
  - `filters.js` — keeps filter choices for the browser session
  - `basemap.js` — the map the three map views draw on: shapes, zoom, zoom buttons, and tooltip
  - `map.js` — construction map: marks, year slider, and selection
  - `map-panel.js` — the construction map's side panel: overview lists and airport details
  - `map-state.js` — the construction map's filters and the project calculations both use
  - `timeline.js` — construction timeline
  - `passengers.js` — passenger chart
  - `lounge-shared.js` — lounge data and the pieces the three lounge views share
  - `lounge-map.js` — lounge map and its airport panel
  - `lounge-timeline.js` — lounge timeline
  - `lounge-airports.js` — lounges by airport
  - `hubs.js` — airline hub map
  - `hubs-panel.js` — the hub map's side panel
  - `hubs-state.js` — hub data and airline filter state
  - `data/airports.json` — 516 airports with coordinates and FAA boardings (2019, 2024, 2025)
  - `data/projects.json` — projects, start and opening years, costs, gate counts, and
    design-capacity figures per airport
  - `data/grants.json` — FAA Airport Terminal Program awards per airport
  - `data/hubs.json` — hubs, main bases, and focus cities for nine airlines, with each airline's
    passenger share at the airport where known
  - `data/shares.json` — the five largest airlines by passenger share at each airport, shown in the construction map airport panel and on the hub map
  - `data/lounges.json` — 426 lounges with provider, size, opening year, and status
  - `data/states-10m.json`, `data/countries-50m.json` — map shapes
- `research/` — the curated research files that feed the data files. Add or correct entries here.
  - `construction/` — projects by hub size (`large.json`, `medium.json`, `small.json`). An
    optional `overrides.json` here wins over the other three.
  - `start_years/` — construction start years, by hub size
  - `gates/` — current gate counts, by hub size
  - `grants/` — FAA Airport Terminal Program awards
  - `lounges/` — one file per lounge provider (`amex.json`, `united.json`, `delta.json`, …),
    holding both open and announced lounges. `foreign_airlines.json` and `other_independents.json`
    each cover many operators that share one checkbox on the site. Every `.json` file in the folder is read, so a
    new provider only needs a new file. `excluded.json` keeps entries set aside on purpose
    (renovations of lounges already listed, spaces that are not lounges) and is not read.
- `scripts/` — Python 3 scripts (standard library only) that rebuild the data files.
- `raw/` — downloaded source files (FAA spreadsheets, OurAirports CSV, map shapes).

## Run locally

The page loads its data with `fetch`, so it needs a web server:

```bash
python3 -m http.server 8765 --bind 127.0.0.1 --directory site
```

Then open http://127.0.0.1:8765.

In VS Code, the "Serve site" launch profile (Run and Debug, or F5) starts the same server on port
8766 and opens the site in your browser.

The `site/` folder is fully static, so it can also be served as is by GitHub Pages or any
static host.

## Contributing

[STYLE.md](STYLE.md) is the coding style guide: naming, how the modules are organized, where
shared code goes, and what to check before finishing a change.

ESLint enforces the parts of the guide a tool can check. It is a development tool only; the
site still has no build step and loads nothing from `node_modules`.

```sh
npm install     # once
npm run lint
npm run lint:fix
```

The `Lint` workflow runs the same check on every pull request. The deploy workflow runs it too
on every push to `main`, and does not deploy if it fails.

## Rebuild the data

```bash
cd scripts && python3 -I build_airports.py && python3 -I build_projects.py && python3 -I build_lounges.py && python3 -I build_hubs.py
```

Airline passenger shares come from the Bureau of Transportation Statistics. To download them
for airports that do not have them yet (add `--refresh` to download every airport again), run
this before `build_hubs.py`:

```bash
cd scripts && python3 -I fetch_shares.py
```

## Version

The footer shows a date and time version (`YYYY.MM.DD.HH.MM`) from `site/version.js`. The deploy workflow
(`.github/workflows/deploy.yml`) stamps it with the deploy date and time (US Central time) on every push
to `main`, so the committed copy only matters for local previews. To stamp it by hand:

```bash
cd scripts && python3 -I stamp_version.py
```

## How the numbers are calculated

- **Passengers.** The FAA reports boardings, so total passengers are estimated as twice
  boardings.
- **Project spend.** Map color is the summed reported cost of the projects shown at the
  current slider stop, excluding whole-airport programs.
- **Capacity strain.** 2025 passengers divided by the airport's published design capacity
  (million annual passengers). Only airports with a published design capacity are rated.
- **Gates.** Current gate count plus the gates added by tracked projects.
- **Lounge space.** The sum of published lounge sizes at an airport. When a lounge replaces
  an existing one, only the net added space counts. Lounges with no published size are
  counted but add no area.
- **Lounge years.** An announced lounge whose published date has already passed is shown
  as opening next year.

## Sources

- FAA passenger boarding (enplanement) data, calendar years 2019, 2024, 2025
- FAA Airport Terminal Program grant announcements
- OurAirports (airport coordinates, public domain)
- US Census Bureau via us-atlas, Natural Earth via world-atlas (map shapes)
- Airport authorities, master plans, and news reports (linked per project)
- Lounge operators, airline and card issuer announcements, and travel news sites (linked per lounge)
