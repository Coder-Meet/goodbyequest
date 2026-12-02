"""Rebuild walking_times.json from OpenStreetMap: building positions, then a foot-routing table.

    python scripts/build_walking_matrix.py            # writes walking_times.json at the repository root
    python scripts/build_walking_matrix.py --check    # prints a few walks and writes nothing

Why not Google: the old matrix geocoded each building's *name* through the Distance Matrix API,
and several landed in the wrong place (74 zero-second walks between different buildings, Physics
24.5 min from MC, one value repeated across a dozen pairs), and the renamed Pearl Sullivan
Engineering Building (PSE, formerly E7) was missing. Here every building is the centre of the
OpenStreetMap building that carries its UW code (`ref`), plus the overrides below for buildings
OSM names but does not code. Walks are routing.openstreetmap.de's foot profile (OSRM) between
those points, plus BUILDING_SECONDS for leaving one building and entering the next. Over the
1,978 building pairs where the old Google values were plausible, that matched them with a
median ratio of 0.99.

Both services are free, public and take no key; nothing about any user is sent. Values are
seconds, as before; campus_graph serves them as minutes. Buildings with no known position are
left out, so their walks read "? min" rather than a guess.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import requests

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
FOOT_TABLE_URL = "https://routing.openstreetmap.de/routed-foot/table/v1/driving/"
USER_AGENT = "campus-walk-matrix/1.0"
BBOX = "43.455,-80.565,43.485,-80.525"   # main campus, the research park and the colleges
BUILDING_SECONDS = 60
OUT = Path(__file__).resolve().parent.parent / "walking_times.json"

# Buildings OSM names but does not code, by their OSM name; and codes that share a building.
BY_NAME = {
    "M3": "Mathematics 3",
    "RAC": "Research Advancement Centre",
    "RA2": "Research Advancement Centre 2",
    "BRH": "Brubacher House",
    "BSC": "Bright Starts Co-operative Early Learning Centre",
    "TJB": "Toby Jenkins Applied Health Research Building",
    "AVR": "Autonomous Vehicle Research and Intelligence Lab",
    "SJ2": "St. Jerome's Academic Centre SJ2",
    "CLV": "Columbia Lake Village Community Centre",
}
SAME_AS = {"SJ1": "STJ", "EXP": "AHS", "E7": "PSE"}   # E7 was renamed Pearl Sullivan Engineering (PSE)
NOT_TEACHING = {"BAU", "LSI"}                          # warehouses and the like: no classes


def _overpass(query: str) -> list[dict]:
    response = requests.post(OVERPASS_URL, data={"data": query}, headers={"User-Agent": USER_AGENT}, timeout=120)
    response.raise_for_status()
    return response.json()["elements"]


def building_positions() -> dict[str, tuple[float, float]]:
    elements = _overpass(
        f'[out:json][timeout:90];(way["building"]["name"]({BBOX});relation["building"]["name"]({BBOX});'
        f'way["building"]["ref"]({BBOX});relation["building"]["ref"]({BBOX}););out center tags;'
    )
    by_code: dict[str, tuple[float, float]] = {}
    by_name: dict[str, tuple[float, float]] = {}
    for element in elements:
        tags, centre = element.get("tags", {}), element.get("center")
        if not centre:
            continue
        point = (centre["lat"], centre["lon"])
        code = (tags.get("ref") or "").strip()
        if code and " " not in code and code not in NOT_TEACHING:
            by_code.setdefault(code, point)
        if tags.get("name"):
            by_name.setdefault(tags["name"], point)
    for code, name in BY_NAME.items():
        if name in by_name:
            by_code[code] = by_name[name]
    for code, other in SAME_AS.items():
        if other in by_code:
            by_code[code] = by_code[other]
    return dict(sorted(by_code.items()))


def foot_seconds(positions: dict[str, tuple[float, float]]) -> dict[str, dict[str, int]]:
    codes = list(positions)
    points = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in positions.values())
    response = requests.get(f"{FOOT_TABLE_URL}{points}", params={"annotations": "duration"},
                            headers={"User-Agent": USER_AGENT}, timeout=120)
    response.raise_for_status()
    table = response.json()
    if table.get("code") != "Ok":
        raise SystemExit(f"foot routing refused: {table.get('code')} {table.get('message')}")
    matrix: dict[str, dict[str, int]] = {}
    for i, a in enumerate(codes):
        row = {}
        for j, b in enumerate(codes):
            duration = table["durations"][i][j]
            if a != b and duration is not None:
                same_place = positions[a] == positions[b]
                row[b] = 0 if same_place else round(duration) + BUILDING_SECONDS
        matrix[a] = row
    return matrix


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="print a few walks, write nothing")
    args = parser.parse_args()

    positions = building_positions()
    matrix = foot_seconds(positions)
    print(f"{len(matrix)} buildings, {sum(len(r) for r in matrix.values())} walks")
    for a, b in [("MC", "PHY"), ("MC", "DC"), ("MC", "PSE"), ("MC", "EV3"), ("DC", "E5"), ("SLC", "PAC")]:
        if a in matrix and b in matrix[a]:
            print(f"  {a} → {b}: {matrix[a][b] / 60:.1f} min")
    if not args.check:
        OUT.write_text(json.dumps(matrix, indent=4, sort_keys=True) + "\n", encoding="utf-8")
        print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
