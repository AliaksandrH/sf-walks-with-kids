"""Fetch walkable SF streets + sample elevations to compute per-segment slope.

Run: .venv/bin/python fetch_elevation.py
Output: data/slopes.geojson  (LineStrings with slope_pct property)

Elevation: opentopodata.org, USGS 10m dataset (US-only, free, batch 100, 1 req/s).
Free quota: 1000 calls/day. We batch 100 points/call so a full SF run is well
under that.
"""
from __future__ import annotations

import json
import math
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).parent
DATA = ROOT / "data"
DATA.mkdir(exist_ok=True)

OVERPASS = "https://overpass-api.de/api/interpreter"
ELEV_URL = "https://api.opentopodata.org/v1/ned10m"  # USGS National Elevation Dataset, 10m
SF_BBOX = "37.7045,-122.5150,37.8325,-122.3545"

# Roads (not sidewalks/footways) — slope on the underlying road is the signal
# we need. Sidewalks duplicate the geometry and would 3x our quota usage.
WALKABLE = (
    "residential|tertiary|tertiary_link|secondary|secondary_link|primary|"
    "primary_link|pedestrian|living_street|unclassified"
)

STREETS_Q = f"""
[out:json][timeout:120];
way["highway"~"^({WALKABLE})$"]({SF_BBOX});
out geom;
"""

UA = {"User-Agent": "sf-walks-with-kids/0.1 (local dev)"}


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    R = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(a))


def fetch_streets() -> list[dict]:
    print("Fetching walkable streets from Overpass...")
    r = requests.post(OVERPASS, data={"data": STREETS_Q}, headers=UA, timeout=180)
    r.raise_for_status()
    elements = r.json().get("elements", [])
    # Filter to ways with at least 2 geometry points
    ways = [e for e in elements if e.get("type") == "way" and len(e.get("geometry", [])) >= 2]
    print(f"  {len(ways)} walkable ways")
    return ways


def batch_elevations(points: list[tuple[float, float]]) -> list[float | None]:
    """points: [(lat, lon), ...]. Returns elevations in meters (None on miss)."""
    out: list[float | None] = []
    BATCH = 100
    total_batches = (len(points) + BATCH - 1) // BATCH
    for i in range(0, len(points), BATCH):
        chunk = points[i : i + BATCH]
        loc = "|".join(f"{lat:.6f},{lon:.6f}" for lat, lon in chunk)
        attempts = 0
        while True:
            try:
                r = requests.post(ELEV_URL, data={"locations": loc}, headers=UA, timeout=30)
                if r.status_code == 429:
                    time.sleep(3)
                    attempts += 1
                    if attempts > 8:
                        raise RuntimeError("rate limited too long")
                    continue
                r.raise_for_status()
                data = r.json()
                break
            except requests.RequestException:
                attempts += 1
                if attempts > 3:
                    raise
                time.sleep(2)
        for res in data.get("results", []):
            out.append(res.get("elevation"))
        b_idx = i // BATCH + 1
        if b_idx % 10 == 0 or b_idx == total_batches:
            print(f"  elevation batch {b_idx}/{total_batches}")
        time.sleep(1.1)  # opentopodata: max 1 req/s
    return out


def main() -> int:
    ways = fetch_streets()

    # Pre-filter very short ways before sampling to save quota; compute total
    # length once and reuse below.
    way_lengths: dict[int, float] = {}
    kept = []
    for w in ways:
        geom = w["geometry"]
        total_m = 0.0
        for i in range(len(geom) - 1):
            total_m += haversine_m(geom[i]["lat"], geom[i]["lon"], geom[i + 1]["lat"], geom[i + 1]["lon"])
        if total_m < 20:
            continue
        way_lengths[w["id"]] = total_m
        kept.append(w)
    ways = kept
    print(f"  {len(ways)} after dropping <20m segments")

    # Sample 2 points per way: start, end.
    sample_points: list[tuple[float, float]] = []
    way_indices: list[tuple[int, int, int]] = []  # (way_idx, start_pt_idx, end_pt_idx)
    for wi, w in enumerate(ways):
        geom = w["geometry"]
        a, c = geom[0], geom[-1]
        start_idx = len(sample_points)
        sample_points.extend([(a["lat"], a["lon"]), (c["lat"], c["lon"])])
        way_indices.append((wi, start_idx, start_idx + 2))

    print(f"Sampling {len(sample_points)} elevation points...")
    elevs = batch_elevations(sample_points)
    if len(elevs) != len(sample_points):
        print(f"WARN: got {len(elevs)} elevations for {len(sample_points)} points", file=sys.stderr)

    features = []
    for (wi, s, e), w in zip(way_indices, ways):
        pts_e = elevs[s:e]
        if any(v is None for v in pts_e):
            continue
        e_a, e_c = pts_e
        geom = w["geometry"]
        total_m = way_lengths[w["id"]]
        slope = abs(e_c - e_a) / total_m * 100
        coords = [[p["lon"], p["lat"]] for p in geom]
        tags = w.get("tags", {}) or {}
        features.append({
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": coords},
            "properties": {
                "osm_id": w.get("id"),
                "name": tags.get("name"),
                "highway": tags.get("highway"),
                "slope_pct": round(slope, 1),
                "length_m": round(total_m, 1),
            },
        })

    fc = {"type": "FeatureCollection", "features": features}
    (DATA / "slopes.geojson").write_text(json.dumps(fc))
    print(f"Wrote {len(features)} street segments with slope to data/slopes.geojson")
    return 0


if __name__ == "__main__":
    sys.exit(main())
