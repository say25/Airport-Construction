"""Checks the airline hub research file and writes site/data/hubs.json.

Usage: python3 -I build_hubs.py   (run from the scripts/ folder, after build_airports.py)
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = os.path.join(ROOT, "research", "airlines", "hubs.json")
DATA = os.path.join(ROOT, "site", "data")
ROLES = {"hub", "focus"}


def main():
    with open(os.path.join(DATA, "airports.json"), encoding="utf-8") as f:
        known = {a["iata"] for a in json.load(f)}
    with open(SOURCE, encoding="utf-8") as f:
        airlines = json.load(f)

    for airline in airlines:
        seen = set()
        for hub in airline["hubs"]:
            code = hub["iata"]
            if code not in known:
                raise SystemExit(f"{airline['airline']}: {code} is not in airports.json")
            if code in seen:
                raise SystemExit(f"{airline['airline']}: {code} is listed twice")
            if hub["role"] not in ROLES:
                raise SystemExit(f"{airline['airline']} {code}: role must be one of {sorted(ROLES)}")
            seen.add(code)

    with open(os.path.join(DATA, "hubs.json"), "w", encoding="utf-8") as f:
        f.write("[\n" + ",\n".join(json.dumps(a, separators=(",", ":"), ensure_ascii=False) for a in airlines) + "\n]\n")
    codes = {h["iata"] for a in airlines for h in a["hubs"]}
    print(f"hubs.json: {len(airlines)} airlines, {sum(len(a['hubs']) for a in airlines)} hubs at {len(codes)} airports")


if __name__ == "__main__":
    main()
