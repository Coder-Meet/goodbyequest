"""
Legacy CLI — prefer: python -m coursematch.pipeline.update_walking_matrix
(same Google Distance Matrix logic, writes bundled JSON under coursematch/database/).
"""
import os
import sys
import json
import time
import requests
from pathlib import Path
from dotenv import load_dotenv

# Repo root on path for local runs
_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

load_dotenv()

from coursematch.database.campus_graph import BUILDING_NAMES  # noqa: E402

API_KEY = os.getenv("GOOGLE_MAPS_API_KEY")
BASE_URL = "https://maps.googleapis.com/maps/api/distancematrix/json"

def get_walking_times(origins, destinations):
    """
    Fetch walking times for multiple origins and destinations.
    Using full names and address to ensure distinct geocoding.
    """
    params = {
        "origins": "|".join(origins),
        "destinations": "|".join(destinations),
        "mode": "walking",
        "key": API_KEY
    }
    response = requests.get(BASE_URL, params=params)
    data = response.json()
    if data.get("status") == "REQUEST_DENIED":
        print(f"  CRITICAL ERROR: {data.get('error_message')}")
    return data

def main():
    if not API_KEY:
        print("Error: GOOGLE_MAPS_API_KEY not found in .env")
        return

    codes = sorted(BUILDING_NAMES.keys())
    address_suffix = ", University of Waterloo, 200 University Ave W, Waterloo, ON"

    walking_graph: dict[str, dict[str, int]] = {}

    for i, origin_code in enumerate(codes):
        origin_full = BUILDING_NAMES[origin_code]
        origin_query = f"{origin_full}{address_suffix}"
        walking_graph[origin_code] = {}
        
        print(f"Fetching times for {origin_code} ({origin_full}) [{i+1}/{len(codes)}]...")
        
        # Batch destinations in sets of 25
        for j in range(0, len(codes), 25):
            batch_codes = codes[j:j+25]
            batch_queries = [f"{BUILDING_NAMES[c]}{address_suffix}" for c in batch_codes]
            
            data = get_walking_times([origin_query], batch_queries)
            
            if data.get("status") == "OK":
                row = data["rows"][0]["elements"]
                for k, element in enumerate(row):
                    dest_code = batch_codes[k]
                    if element.get("status") == "OK":
                        duration = element["duration"]["value"]
                        walking_graph[origin_code][dest_code] = duration
                    elif origin_code == dest_code:
                        walking_graph[origin_code][dest_code] = 0
                    else:
                        print(f"  Warning: {origin_code} to {dest_code} status: {element.get('status')}")
            else:
                print(f"  Error fetching batch for {origin_code}: {data.get('status')}")
                if data.get("status") == "REQUEST_DENIED":
                    return
            
            time.sleep(0.1)

    out = _ROOT / "walking_times.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(walking_graph, f, indent=2)

    print(f"Graph saved to {out} (commit this file for production deploys)")

if __name__ == "__main__":
    main()
