"""Fetch SF playgrounds + parks from OSM Overpass API and write GeoJSON.

Run: .venv/bin/python fetch_osm.py
Outputs: data/playgrounds.geojson, data/parks.geojson

SF bbox is hardcoded (south, west, north, east). Refresh whenever OSM changes
materially — this is static data in the app's repo, not fetched at runtime.
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import osm2geojson
import requests

ROOT = Path(__file__).parent
DATA = ROOT / "data"
DATA.mkdir(exist_ok=True)

OVERPASS = "https://overpass-api.de/api/interpreter"
SF_BBOX = "37.7045,-122.5150,37.8325,-122.3545"  # south,west,north,east

PLAYGROUNDS_Q = f"""
[out:json][timeout:90];
(
  node["leisure"="playground"]({SF_BBOX});
  way["leisure"="playground"]({SF_BBOX});
  relation["leisure"="playground"]({SF_BBOX});
);
out geom;
"""

PARKS_Q = f"""
[out:json][timeout:90];
(
  way["leisure"="park"]({SF_BBOX});
  relation["leisure"="park"]({SF_BBOX});
  way["leisure"="garden"]({SF_BBOX});
  relation["leisure"="garden"]({SF_BBOX});
);
out geom;
"""

# Street-level signals that matter for strollers. We deliberately don't pull
# every street in SF (too dense), only ways that are notably bad/good:
#   - highway=steps          → stairs, hard stop for strollers
#   - rough surface paths    → bumpy, often impassable
#   - wheelchair=no anywhere → flagged inaccessible
#   - sidewalk=no on roads   → walking in street with kids
HARD_SURFACES = "asphalt|concrete|paved|paving_stones"
SOFT_SURFACES = "unpaved|gravel|dirt|sand|cobblestone|sett|ground|grass|earth|wood|pebblestone|fine_gravel|compacted"

STROLLER_Q = f"""
[out:json][timeout:90];
(
  way["highway"="steps"]({SF_BBOX});
  way["highway"~"^(path|footway|track|pedestrian|cycleway)$"]["surface"~"^({SOFT_SURFACES})$"]({SF_BBOX});
  way["highway"]["wheelchair"="no"]({SF_BBOX});
  way["highway"]["sidewalk"="no"]({SF_BBOX});
);
out geom;
"""

# Destinations beyond playgrounds: viewpoints (Twin Peaks, Tank Hill, Coit
# Tower etc.), named peaks, tourist attractions, beaches.
DESTINATIONS_Q = f"""
[out:json][timeout:90];
(
  node["tourism"="viewpoint"]({SF_BBOX});
  way["tourism"="viewpoint"]({SF_BBOX});
  node["natural"="peak"]({SF_BBOX});
  way["natural"="peak"]({SF_BBOX});
  node["tourism"="attraction"]({SF_BBOX});
  way["tourism"="attraction"]({SF_BBOX});
  node["natural"="beach"]({SF_BBOX});
  way["natural"="beach"]({SF_BBOX});
);
out center;
"""

# Shopping + cafes: useful as walk waypoints / coffee stops, not search targets.
SHOPS_Q = f"""
[out:json][timeout:90];
(
  node["shop"~"^(supermarket|convenience|bakery|deli|greengrocer|mall|department_store|farm)$"]({SF_BBOX});
  way["shop"~"^(supermarket|convenience|bakery|deli|greengrocer|mall|department_store|farm)$"]({SF_BBOX});
  node["amenity"="cafe"]({SF_BBOX});
  way["amenity"="cafe"]({SF_BBOX});
  node["amenity"="ice_cream"]({SF_BBOX});
);
out center;
"""


def fetch(query: str) -> dict:
    r = requests.post(
        OVERPASS,
        data={"data": query},
        headers={"User-Agent": "sf-walks-with-kids/0.1 (local dev)"},
        timeout=120,
    )
    r.raise_for_status()
    return r.json()


def to_geojson(osm: dict) -> dict:
    return osm2geojson.json2geojson(osm)


def slim_feature(f: dict, keep_tags: list[str]) -> dict:
    tags = f.get("properties", {}).get("tags", {}) or {}
    props = {k: tags[k] for k in keep_tags if k in tags}
    props["osm_id"] = f.get("properties", {}).get("id")
    return {"type": "Feature", "geometry": f["geometry"], "properties": props}


def main() -> int:
    print("Fetching playgrounds...")
    pg = to_geojson(fetch(PLAYGROUNDS_Q))
    pg_slim = {
        "type": "FeatureCollection",
        "features": [
            slim_feature(f, ["name", "access", "wheelchair", "surface", "fenced", "fee", "opening_hours"])
            for f in pg["features"]
        ],
    }
    (DATA / "playgrounds.geojson").write_text(json.dumps(pg_slim))
    print(f"  {len(pg_slim['features'])} playgrounds")

    time.sleep(2)  # courtesy pause for Overpass

    print("Fetching parks...")
    pk = to_geojson(fetch(PARKS_Q))
    pk_slim = {
        "type": "FeatureCollection",
        "features": [
            slim_feature(f, ["name", "leisure", "access", "wheelchair"])
            for f in pk["features"]
        ],
    }
    (DATA / "parks.geojson").write_text(json.dumps(pk_slim))
    print(f"  {len(pk_slim['features'])} parks")

    time.sleep(2)

    print("Fetching stroller-relevant streets...")
    st = to_geojson(fetch(STROLLER_Q))
    st_slim = {
        "type": "FeatureCollection",
        "features": [
            slim_feature(f, ["name", "highway", "surface", "sidewalk", "wheelchair", "smoothness"])
            for f in st["features"]
        ],
    }
    (DATA / "streets.geojson").write_text(json.dumps(st_slim))
    print(f"  {len(st_slim['features'])} street segments")

    time.sleep(2)

    print("Fetching scenic destinations...")
    dst = to_geojson(fetch(DESTINATIONS_Q))
    dst_slim = {
        "type": "FeatureCollection",
        "features": [
            slim_feature(f, ["name", "tourism", "natural", "ele", "wikipedia", "description"])
            for f in dst["features"]
        ],
    }
    (DATA / "destinations.geojson").write_text(json.dumps(dst_slim))
    print(f"  {len(dst_slim['features'])} destinations")

    time.sleep(2)

    print("Fetching shops + cafes...")
    sh = to_geojson(fetch(SHOPS_Q))
    sh_slim = {
        "type": "FeatureCollection",
        "features": [
            slim_feature(f, ["name", "shop", "amenity", "cuisine", "opening_hours"])
            for f in sh["features"]
        ],
    }
    (DATA / "shops.geojson").write_text(json.dumps(sh_slim))
    print(f"  {len(sh_slim['features'])} shops/cafes")

    return 0


if __name__ == "__main__":
    sys.exit(main())
