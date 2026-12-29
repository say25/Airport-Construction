"""Builds site/data/airports.json from the FAA enplanement spreadsheets and OurAirports coordinates.

Usage: python3 -I build_airports.py   (run from the scripts/ folder)
"""
import csv
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from xlsx_rows import rows  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "raw")
OUT = os.path.join(ROOT, "site", "data", "airports.json")

US_COUNTRIES = {"US", "PR", "GU", "VI", "AS", "MP"}
TYPE_RANK = {"large_airport": 0, "medium_airport": 1, "small_airport": 2, "seaplane_base": 3, "heliport": 4}


def load_coordinates():
    by_code = {}
    with open(os.path.join(RAW, "airports.csv"), newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if r["iso_country"] not in US_COUNTRIES or r["type"] == "closed":
                continue
            rank = TYPE_RANK.get(r["type"], 9)
            entry = (rank, float(r["latitude_deg"]), float(r["longitude_deg"]), r["iata_code"])
            # FAA location ids match local_code first; iata_code is the fallback.
            for priority, code in ((0, r["local_code"]), (1, r["iata_code"])):
                if not code:
                    continue
                key = (priority, rank)
                if code not in by_code or key < by_code[code][0]:
                    by_code[code] = (key, entry)
    return {k: v[1] for k, v in by_code.items()}


def to_int(s):
    try:
        return int(float(s))
    except (TypeError, ValueError):
        return None


# The FAA lists the municipality an airport sits in (or, for a few, the airport's own name).
# These are the cities travelers know the airports by.
SERVED_CITY = {
    "DFW": "Dallas-Fort Worth",
    "SFO": "San Francisco",
    "MSP": "Minneapolis-St. Paul",
    "IAD": "Washington",
    "DCA": "Washington",
    "BWI": "Baltimore",
    "RDU": "Raleigh-Durham",
    "MSY": "New Orleans",
    "SNA": "Orange County",
    "CVG": "Cincinnati",
    "BDL": "Hartford",
    "RIC": "Richmond",
    "PVD": "Providence",
    "KOA": "Kona",
    "TUS": "Tucson",
    "TYS": "Knoxville",
    "GSP": "Greenville-Spartanburg",
    "PIE": "St. Petersburg-Clearwater",
    "XNA": "Northwest Arkansas",
    "VPS": "Destin-Fort Walton Beach",
    "GUM": "Guam",
    "JAC": "Jackson Hole",
}


def main():
    coords = load_coordinates()
    e19 = {}
    for r in list(rows(os.path.join(RAW, "enpl-cy2019.xlsx")))[1:]:
        if len(r) > 8 and r[3] and r[6]:
            e19[r[3]] = to_int(r[8])

    airports, missing = [], []
    for r in list(rows(os.path.join(RAW, "enpl-cy2025.xlsx")))[1:]:
        if len(r) < 10 or not r[6]:
            continue
        locid = r[3]
        c = coords.get(locid)
        if not c:
            missing.append(locid)
            continue
        airports.append({
            "id": locid,
            "iata": c[3] or locid,
            "name": r[5],
            "city": SERVED_CITY.get(locid, r[4]),
            "st": r[2],
            "hub": r[7] if r[6] == "P" else "CS",
            "e25": to_int(r[8]),
            "e24": to_int(r[9]),
            "e19": e19.get(locid),
            "lat": round(c[1], 4),
            "lon": round(c[2], 4),
        })

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("[\n" + ",\n".join(json.dumps(a, separators=(",", ":")) for a in airports) + "\n]\n")
    print(f"wrote {len(airports)} airports; no coordinates for {len(missing)}: {missing}")


if __name__ == "__main__":
    main()
