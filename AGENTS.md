# Airport-Construction

Read [STYLE.md](STYLE.md) before changing code and follow it; update it when a new convention
is agreed. [README.md](README.md) covers the layout, the data pipeline, and how to run the site.

- Preview: `python3 -m http.server 8765 --bind 127.0.0.1 --directory site`
- Rebuild data from `scripts/` with `python3 -I <script>.py`; never edit `site/data/` by hand.
- Lint: `npm install` once, then `npm run lint` (`npm run lint:fix` for formatting). It must
  pass before a change is done.
- The site has no build step and no tests; check changes by loading the affected views and
  confirming the browser console is clean.
