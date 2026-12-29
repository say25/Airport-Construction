"""Merges the lounge research files into site/data/lounges.json.

Usage: python3 -I build_lounges.py   (run from the scripts/ folder)
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RESEARCH = os.path.join(ROOT, "research", "lounges")
DATA = os.path.join(ROOT, "site", "data")

# Entries set aside on purpose (renovations of lounges already listed, spaces that are not lounges).
EXCLUDED = "excluded.json"
CARD = {"Amex", "Chase", "Capital One"}
AIRLINE = {"United", "American", "Delta", "Alaska", "Southwest", "JetBlue", "Hawaiian"}
PROVIDER_NAMES = {
    "american express": "Amex", "amex": "Amex", "chase": "Chase", "capital one": "Capital One",
    "united": "United", "united airlines": "United", "american": "American", "american airlines": "American",
    "delta": "Delta", "delta air lines": "Delta", "alaska": "Alaska", "alaska airlines": "Alaska",
    "southwest": "Southwest", "southwest airlines": "Southwest", "jetblue": "JetBlue",
    "hawaiian": "Hawaiian", "hawaiian airlines": "Hawaiian",
}
CODE_ALIASES = {"PBI": "DJT", "BFM": "MOB"}
FOREIGN_AIRLINES = {"Lufthansa", "Qatar Airways", "Korean Air", "Turkish Airlines", "Air France", "Virgin Atlantic", "Air India"}
UNNAMED = {"Common-use", "Other"}
# Files whose lounges share one checkbox on the site, whatever operator each record names.
FILE_PROVIDER = {
    "foreign_airlines.json": "Foreign airlines",
    "other_independents.json": "Other independents",
}

# Upcoming lounges that replace or enlarge one already listed. Their published size is the new total,
# so the existing lounge's size is subtracted when both are on the map: (airport, provider, name text) -> sq ft.
REPLACES = {
    ("IAH", "Amex", "Centurion"): 8500,
    ("PHL", "Amex", "Centurion"): 6000,
    ("DFW", "Amex", "Centurion"): 12000,
    ("BNA", "American", "Admirals"): 7000,
}


def num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 else None


def norm(text):
    return re.sub(r"[^a-z0-9]+", " ", str(text or "").lower()).strip()


def main():
    known = {}
    for a in json.load(open(os.path.join(DATA, "airports.json"), encoding="utf-8")):
        known[a["id"]] = a["iata"]
        known[a["iata"]] = a["iata"]
    for old, new in CODE_ALIASES.items():
        if new in known:
            known[old] = known[new]

    out, seen, skipped, dupes = [], {}, [], []
    for name in sorted(f for f in os.listdir(RESEARCH) if f.endswith(".json") and f != EXCLUDED):
        path = os.path.join(RESEARCH, name)
        for rec in json.load(open(path, encoding="utf-8")):
            code = known.get(str(rec.get("iata", "")).upper())
            if not code or not rec.get("name"):
                skipped.append((rec.get("iata"), rec.get("name")))
                continue
            provider = PROVIDER_NAMES.get(norm(rec.get("provider")), str(rec.get("provider") or "Other").strip())
            # Escape Lounges are run by MAG as Amex partners, so they get their own checkbox.
            if str(rec.get("brand") or rec["name"]).startswith("Escape"):
                provider = "Escape"
            if provider in FOREIGN_AIRLINES:
                provider = "Foreign airlines"
            if provider in UNNAMED:
                provider = "Operator not named"
            provider = FILE_PROVIDER.get(name, provider)
            kind = "card" if provider in CARD else "airline" if provider in AIRLINE or provider == "Foreign airlines" else "other"
            lounge = {
                "iata": code,
                "provider": provider,
                "kind": kind,
                "name": rec["name"],
                "location": rec.get("location") or None,
                "sqft": int(rec["sqft"]) if num(rec.get("sqft")) else None,
                "open_year": int(rec["open_year"]) if num(rec.get("open_year")) else None,
                # A lounge closed for works still counts as existing space.
                "status": "open" if rec.get("status") in ("open", "temporarily_closed") else "planned",
                "source": rec.get("source") or None,
                "note": rec.get("note") or None,
            }
            if lounge["status"] == "planned":
                for (c, prov, text), sqft in REPLACES.items():
                    if code == c and provider == prov and text.lower() in rec["name"].lower():
                        lounge["replaces_sqft"] = sqft
            # The same lounge can be listed twice, once as announced and again once it has opened.
            key = (code, provider, norm(rec.get("brand") or rec["name"]), norm(lounge["location"]))
            if key in seen:
                first = seen[key]
                for field in ("sqft", "open_year", "source", "note"):
                    if first[field] is None:
                        first[field] = lounge[field]
                dupes.append(key)
                continue
            seen[key] = lounge
            out.append(lounge)

    with open(os.path.join(DATA, "lounges.json"), "w", encoding="utf-8") as f:
        f.write("[\n" + ",\n".join(json.dumps(r, separators=(",", ":"), ensure_ascii=False) for r in out) + "\n]\n")
    by_provider = {}
    for r in out:
        by_provider[r["provider"]] = by_provider.get(r["provider"], 0) + 1
    print(f"lounges.json: {len(out)} lounges at {len({r['iata'] for r in out})} airports; "
          f"{sum(1 for r in out if r['sqft'])} with size; {sum(1 for r in out if r['status'] != 'open')} announced")
    print("by provider:", dict(sorted(by_provider.items(), key=lambda kv: -kv[1])))
    print("replacements:", sum(1 for r in out if r.get("replaces_sqft")))
    print("merged duplicates:", len(dupes), "| skipped (not a mapped US airport):", skipped)


if __name__ == "__main__":
    main()
