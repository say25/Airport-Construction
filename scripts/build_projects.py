"""Merges the curated research files into site/data/projects.json and site/data/grants.json.

Usage: python3 -I build_projects.py   (run from the scripts/ folder)
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RESEARCH = os.path.join(ROOT, "research")
DATA = os.path.join(ROOT, "site", "data")

TYPES = {"terminal", "runway", "new_airport", "transit", "other"}
STATUSES = {"completed", "construction", "planned"}
# Codes that sources still use for airports the FAA now lists under a different id.
# Editorial corrections to airport-level capacity fields after reviewing the research notes.
CAPACITY_ADJUSTMENTS = {
    # 90 MAP is the final build-out around 2080-2090, far outside the map's time range.
    "IAD": {"airport_capacity_future_map": None},
    # 71.1 MAP is what the existing runways can serve today, so it is a current limit.
    "SFO": {"airport_capacity_now_map": 71.1, "airport_capacity_future_map": None},
    # The expanded main terminal is fully open in 2026.
    "PDX": {"airport_capacity_future_year": 2026},
}
# Whole-airport programs and long-range plans. Their cost overlaps the individual projects
# listed beside them, so the site keeps them out of cost rankings and totals.
PROGRAMS = {
    "IAD": ["Dulles master plan build-out"],
    "JFK": ["JFK redevelopment program"],
    "DFW": ["DFW Forward capital plan"],
    "MIA": ["MIA capital improvement program"],
    "ORD": ["ORDNext / Terminal Area Plan"],
    "LGA": ["LaGuardia redevelopment program"],
    "SLC": ["The New SLC redevelopment program"],
    "BNA": ["New Horizon program"],
    "PHL": ["Transform PHL capital program", "Airport Master Plan Update"],
    "SMF": ["SMForward capital program"],
    "ELP": ["FY2025-2030 Capital Improvement Plan"],
    "DTW": ["FY2024-2028 Capital Improvement Plan"],
    "MSP": ["2040 Long-Term Plan"],
    "SFO": ["Recommended Airport Development Plan (Boarding Area H)"],
    "OKC": ["Cleared for Takeoff long-range terminal plan"],
}
CODE_ALIASES = {"PBI": "DJT", "BFM": "MOB"}


def num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def write_lines(path, records):
    with open(path, "w", encoding="utf-8") as f:
        f.write("[\n" + ",\n".join(json.dumps(r, separators=(",", ":"), ensure_ascii=False) for r in records) + "\n]\n")


def shorten(text, limit=120):
    text = " ".join(str(text or "").split())
    if len(text) <= limit:
        return text
    return text[:limit].rsplit(" ", 1)[0].rstrip(",.;") + "…"


def main():
    # Research files may use either the FAA location id or the IATA code; the site keys on IATA.
    known = {}
    for a in json.load(open(os.path.join(DATA, "airports.json"), encoding="utf-8")):
        known[a["id"]] = a["iata"]
        known[a["iata"]] = a["iata"]
    for old, new in CODE_ALIASES.items():
        if new in known:
            known[old] = known[new]

    # Construction start years are researched separately and keyed by airport and project name.
    starts = {}
    for name in ("large.json", "medium.json", "small.json"):
        path = os.path.join(RESEARCH, "start_years", name)
        if not os.path.exists(path):
            print("missing", name)
            continue
        for rec in json.load(open(path, encoding="utf-8")):
            code = known.get(str(rec.get("iata", "")).upper())
            if code and num(rec.get("start_year")):
                starts[(code, rec.get("name"))] = int(rec["start_year"])

    merged, unknown = {}, []
    for name in ("large.json", "medium.json", "small.json", "overrides.json"):
        path = os.path.join(RESEARCH, "construction", name)
        if not os.path.exists(path):
            print("missing", name)
            continue
        for rec in json.load(open(path, encoding="utf-8")):
            code = str(rec.get("iata", "")).upper()
            if code not in known:
                unknown.append(code)
                continue
            code = known[code]
            projects = []
            for p in rec.get("projects") or []:
                if not p.get("name"):
                    continue
                projects.append({
                    "name": p["name"],
                    "type": p.get("type") if p.get("type") in TYPES else "other",
                    "status": p.get("status") if p.get("status") in STATUSES else "planned",
                    "start_year": starts.get((code, p["name"])),
                    "open_year": int(p["open_year"]) if num(p.get("open_year")) else None,
                    "cost_usd_m": num(p.get("cost_usd_m")),
                    "capacity_before_map": num(p.get("capacity_before_map")),
                    "capacity_after_map": num(p.get("capacity_after_map")),
                    "gates_added": num(p.get("gates_added")),
                    "summary": p.get("summary") or "",
                    "source": p.get("source") or None,
                })
            out = {
                "iata": code,
                "airport_capacity_now_map": num(rec.get("airport_capacity_now_map")),
                "airport_capacity_future_map": num(rec.get("airport_capacity_future_map")),
                "capacity_note": rec.get("capacity_note") or None,
                "capacity_source": rec.get("capacity_source") or None,
                "projects": projects,
            }
            if num(rec.get("airport_capacity_future_year")):
                out["airport_capacity_future_year"] = int(rec["airport_capacity_future_year"])
            if projects or out["airport_capacity_now_map"] or out["airport_capacity_future_map"]:
                merged[code] = out  # later files override earlier ones

    n_start = sum(1 for r in merged.values() for q in r["projects"] if q["start_year"])
    matched = {(c, q["name"]) for c, r in merged.items() for q in r["projects"]}
    print(f"start years: {n_start} projects; unmatched start records: {sorted(set(starts) - matched)}")

    # Current gate counts are researched separately, one record per airport.
    n_gates = 0
    for name in ("large.json", "medium.json", "small.json"):
        path = os.path.join(RESEARCH, "gates", name)
        if not os.path.exists(path):
            print("missing", name)
            continue
        for rec in json.load(open(path, encoding="utf-8")):
            code = known.get(str(rec.get("iata", "")).upper())
            if code in merged and num(rec.get("gates_now")):
                merged[code].update({
                    "gates_now": int(rec["gates_now"]),
                    "gates_as_of": str(rec["as_of"]) if rec.get("as_of") else None,
                    "gates_source": rec.get("source") or None,
                    "gates_note": rec.get("note") or None,
                })
                n_gates += 1
    print(f"gate counts: {n_gates} airports")

    flagged = 0
    for code, names in PROGRAMS.items():
        for proj in merged.get(code, {}).get("projects", []):
            if proj["name"] in names:
                proj["program"] = True
                flagged += 1
    expected = sum(len(v) for v in PROGRAMS.values())
    print(f"programs flagged: {flagged} of {expected}")

    for code, fields in CAPACITY_ADJUSTMENTS.items():
        if code in merged:
            merged[code].update(fields)

    write_lines(os.path.join(DATA, "projects.json"), list(merged.values()))
    n_proj = sum(len(r["projects"]) for r in merged.values())
    n_cap = sum(1 for r in merged.values() if r["airport_capacity_now_map"])
    print(f"projects.json: {len(merged)} airports, {n_proj} projects, {n_cap} with airport capacity; unknown codes: {unknown}")

    grants = []
    gpath = os.path.join(RESEARCH, "grants", "grants.json")
    if os.path.exists(gpath):
        for g in json.load(open(gpath, encoding="utf-8")):
            code = str(g.get("iata", "")).upper()
            if code not in known or not num(g.get("atp_total_usd_m")):
                continue
            grants.append({
                "iata": known[code],
                "atp_total_usd_m": round(g["atp_total_usd_m"], 2),
                "awards": [{"fy": w["fy"], "usd_m": round(w["usd_m"], 2), "purpose": shorten(w.get("purpose"))}
                           for w in g.get("awards") or [] if num(w.get("usd_m"))],
            })
    write_lines(os.path.join(DATA, "grants.json"), grants)
    print(f"grants.json: {len(grants)} airports")


if __name__ == "__main__":
    main()
