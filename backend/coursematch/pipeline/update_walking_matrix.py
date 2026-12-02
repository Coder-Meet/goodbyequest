"""
Refresh bundled walking times via Google Maps Distance Matrix API (walking mode).

Writes: walking_times.json at repository root (same file Docker copies to /app).

Requires GOOGLE_MAPS_API_KEY (see settings / .env).

Usage (from repo root):
    python -m coursematch.pipeline.update_walking_matrix
    python -m coursematch.pipeline.update_walking_matrix --resume   # continue partial file
"""

from __future__ import annotations

import argparse
import json
import logging
import time
from pathlib import Path

import requests

from coursematch.config.settings import settings
from coursematch.database.campus_graph import BUILDING_NAMES

log = logging.getLogger(__name__)

# Repository root — must match Dockerfile COPY and campus_graph.WALKING_TIMES_JSON_PATH
WALKING_JSON = Path(__file__).resolve().parent.parent.parent / "walking_times.json"

# Matches scripts/fetch_walking_times.py — reduces ambiguous geocoding
_ADDRESS_SUFFIX = ", University of Waterloo, 200 University Ave W, Waterloo, ON"


def update_walking_matrix(*, force_refresh: bool = True) -> None:
    if not force_refresh and WALKING_JSON.exists():
        with open(WALKING_JSON, encoding="utf-8") as f:
            matrix: dict[str, dict[str, int | float]] = json.load(f)
    else:
        matrix = {}

    codes = sorted(BUILDING_NAMES.keys())
    names = {code: f"{BUILDING_NAMES[code]}{_ADDRESS_SUFFIX}" for code in codes}

    api_key = settings.google_maps_api_key
    if not api_key:
        log.error("GOOGLE_MAPS_API_KEY not set — cannot fetch walking matrix.")
        print("Error: GOOGLE_MAPS_API_KEY not found in settings / environment.")
        return

    WALKING_JSON.parent.mkdir(parents=True, exist_ok=True)

    print(f"Writing matrix to {WALKING_JSON}")
    print(f"Generating walking times for {len(codes)} buildings via Google Maps...")

    for i, src in enumerate(codes):
        if src not in matrix:
            matrix[src] = {}

        dest_codes: list[str] = []
        for j in range(i + 1, len(codes)):
            dst = codes[j]
            if dst not in matrix.get(src, {}):
                dest_codes.append(dst)

        if not dest_codes:
            continue

        print(f"[{i + 1}/{len(codes)}] {src} → {len(dest_codes)} destinations...")

        for k in range(0, len(dest_codes), 25):
            batch = dest_codes[k : k + 25]
            origin = names[src]
            destinations = "|".join(names[d] for d in batch)

            url = "https://maps.googleapis.com/maps/api/distancematrix/json"
            params = {
                "origins": origin,
                "destinations": destinations,
                "mode": "walking",
                "key": api_key,
            }

            try:
                resp = requests.get(url, params=params, timeout=30)
                data = resp.json()
            except Exception as exc:
                print(f"  HTTP error for {src}: {exc}")
                continue

            status = data.get("status")
            if status != "OK":
                print(f"  API status {status}: {data.get('error_message', '')}")
                continue

            results = data["rows"][0]["elements"]
            for idx, element in enumerate(results):
                dst = batch[idx]
                el_status = element.get("status")
                if el_status == "OK":
                    seconds = int(element["duration"]["value"])
                    matrix.setdefault(src, {})[dst] = seconds
                    matrix.setdefault(dst, {})[src] = seconds
                else:
                    print(f"  FAILED {src} to {dst}: {el_status}")

            time.sleep(0.12)

        # Persist after each origin so a crash does not lose everything
        with open(WALKING_JSON, "w", encoding="utf-8") as f:
            json.dump(matrix, f, indent=2)

    # Diagonal zeros (helps tools that read raw matrix)
    for c in codes:
        matrix.setdefault(c, {})[c] = 0

    with open(WALKING_JSON, "w", encoding="utf-8") as f:
        json.dump(matrix, f, indent=2)

    print("Success! Bundled walking matrix updated.")


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    p = argparse.ArgumentParser(description="Fetch UW building walking matrix (Google Maps).")
    p.add_argument(
        "--resume",
        action="store_true",
        help="Continue from existing repo-root walking_times.json instead of wiping it.",
    )
    args = p.parse_args()
    update_walking_matrix(force_refresh=not args.resume)


if __name__ == "__main__":
    main()
