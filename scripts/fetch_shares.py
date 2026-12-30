"""Downloads carrier passenger shares for every airport from the BTS airport snapshots.

Writes research/airlines/shares.json. Airports already in that file are kept, so an interrupted
run can be restarted; pass --refresh to fetch everything again (for example after changing PERIOD_END).

Usage: python3 -I fetch_shares.py [--refresh]   (run from the scripts/ folder, after build_airports.py)
"""
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AIRPORTS = os.path.join(ROOT, "site", "data", "airports.json")
OUT = os.path.join(ROOT, "research", "airlines", "shares.json")
URL = "https://www.transtats.bts.gov/airports.asp?20=E"
# Last month of the 12-month window the shares cover.
PERIOD_END = (2026, 9)
MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]


def month_token(year, month):
    """The site's form value for a month: year * 12 + month, with each digit shifted to a letter."""
    return "".join(chr(ord("D") + int(d)) for d in str(year * 12 + month))


def airport_token(code):
    """The site's form value for an airport: ROT13, with letters that wrap written in lowercase."""
    return "".join(chr(ord(c) + 13) if c < "N" else chr(ord(c) - 13).lower() for c in code)


def period_label():
    year, month = PERIOD_END
    start_year, start_month = (year - 1, month + 1) if month < 12 else (year, 1)
    return f"{MONTHS[start_month - 1]} {start_year} - {MONTHS[month - 1]} {year}"


def fetch(code):
    body = urllib.parse.urlencode({"End_YearMonth": month_token(*PERIOD_END), "Airport": airport_token(code)}).encode()
    request = urllib.request.Request(URL, data=body, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            html = response.read().decode("latin-1")
    except OSError as err:
        return code, None, str(err)
    if f"({code})" not in html:
        return code, None, "airport not found"
    names = re.search(r'var sCategory = "([^"]*)"', html)
    values = re.search(r'var sData = "([^"]*)"', html)
    if not names or not values or not values.group(1).strip():
        return code, [], None
    carriers = [n.strip().rstrip(",") for n in names.group(1).split(";")]
    passengers = [float(v) for v in values.group(1).split(";")]
    total = sum(passengers)
    if not total:
        return code, [], None
    rows = [{"carrier": c, "passengers_k": round(p), "share": round(p / total * 100, 2)}
            for c, p in zip(carriers, passengers) if c and p > 0]
    return code, rows, None


def save(doc):
    head = ",\n".join(f"  {json.dumps(k)}: {json.dumps(v)}" for k, v in doc.items() if k != "airports")
    airports = ",\n".join(
        f"    {json.dumps(code)}: [\n" + ",\n".join("      " + json.dumps(r) for r in rows) + "\n    ]"
        for code, rows in sorted(doc["airports"].items()))
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("{\n" + head + ',\n  "airports": {\n' + airports + "\n  }\n}\n")


def main():
    refresh = "--refresh" in sys.argv
    with open(AIRPORTS, encoding="utf-8") as f:
        codes = [a["iata"] for a in json.load(f)]
    with open(OUT, encoding="utf-8") as f:
        doc = json.load(f)
    # Rows entered by hand from another source are never overwritten.
    manual = set(doc.get("airport_sources", {}))
    if refresh:
        doc["airports"] = {k: v for k, v in doc["airports"].items() if k in manual}
    doc["period"] = period_label()
    todo = [c for c in codes if c not in doc["airports"] and c not in manual]
    print(f"fetching {len(todo)} of {len(codes)} airports for {doc['period']}", flush=True)

    empty, failed = [], []
    with ThreadPoolExecutor(max_workers=3) as pool:
        for done, (code, rows, error) in enumerate(pool.map(fetch, todo), 1):
            if error:
                failed.append(f"{code} ({error})")
            elif rows:
                doc["airports"][code] = rows
            else:
                empty.append(code)
            if done % 25 == 0:
                save(doc)
                print(f"  {done}/{len(todo)}", flush=True)
    order = {c: i for i, c in enumerate(codes)}
    doc["airports"] = dict(sorted(doc["airports"].items(), key=lambda kv: order.get(kv[0], len(order))))
    save(doc)
    print(f"shares.json: {len(doc['airports'])} airports with carrier shares")
    print(f"no carrier table for {len(empty)}: {' '.join(empty)}")
    print(f"failed {len(failed)}: {'; '.join(failed)}")


if __name__ == "__main__":
    main()
