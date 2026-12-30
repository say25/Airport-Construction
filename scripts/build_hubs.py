"""Checks the airline hub research files and writes site/data/hubs.json and shares.json.

Usage: python3 -I build_hubs.py   (run from the scripts/ folder, after build_airports.py)
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = os.path.join(ROOT, "research", "airlines", "hubs.json")
DATA = os.path.join(ROOT, "site", "data")
SHARES = os.path.join(ROOT, "research", "airlines", "shares.json")
ROLES = {"hub", "focus"}
# Regional carriers owned by an airline; the share source reports them under their own names.
OWNED_REGIONALS = {
    "American": ["Envoy Air", "PSA", "Piedmont"],
    "Delta": ["Endeavor"],
    "Alaska": ["Horizon Air"],
}


def add_share(airline, hub, carriers):
    """Attaches the airline's passenger share at this airport, where the source lists it."""
    by_name = {c["carrier"]: c["share"] for c in carriers}
    if airline in by_name:
        hub["share"] = by_name[airline]
    elif "Other" in by_name:
        # Only the five largest carriers are listed, so an unlisted airline is smaller than the fifth.
        hub["share_below"] = min(v for k, v in by_name.items() if k != "Other")
    regionals = [name for name in OWNED_REGIONALS.get(airline, []) if name in by_name]
    if regionals:
        hub["regional"] = {"carriers": regionals, "share": round(sum(by_name[n] for n in regionals), 2)}


def main():
    with open(os.path.join(DATA, "airports.json"), encoding="utf-8") as f:
        known = {a["iata"] for a in json.load(f)}
    with open(SOURCE, encoding="utf-8") as f:
        airlines = json.load(f)
    with open(SHARES, encoding="utf-8") as f:
        shares = json.load(f)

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
            if code in shares["airports"]:
                add_share(airline["airline"], hub, shares["airports"][code])

    with open(os.path.join(DATA, "hubs.json"), "w", encoding="utf-8") as f:
        f.write("[\n" + ",\n".join(json.dumps(a, separators=(",", ":"), ensure_ascii=False) for a in airlines) + "\n]\n")
    with open(os.path.join(DATA, "shares.json"), "w", encoding="utf-8") as f:
        json.dump({k: shares[k] for k in ("source", "period", "airports")}, f, separators=(",", ":"))
    codes = {h["iata"] for a in airlines for h in a["hubs"]}
    print(f"hubs.json: {len(airlines)} airlines, {sum(len(a['hubs']) for a in airlines)} hubs at {len(codes)} airports; "
          f"{sum(1 for a in airlines for h in a['hubs'] if 'share' in h)} with a passenger share")


if __name__ == "__main__":
    main()
