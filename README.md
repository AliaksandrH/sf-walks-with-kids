# SF Walks with Kids

An interactive map for parents in San Francisco, built to answer one question:

> *"Where should we walk today?"*

…given that today might be hot, or UV is dangerous for the newborn, or you have a toddler who needs a playground, or a stroller that can't handle stairs, or you want a 3-mile loop with a coffee stop. SF's hills and brutal sun make this harder than it sounds.

Built as a static site — open `index.html` in any browser, no build step.

![Map screenshot placeholder](docs/screenshot.png)

## What it shows

**Live weather + UV badge** (top-right) — current temperature, "feels like", UV index with newborn-safety category ("Safe for all ages" → "Keep newborns out of direct sun"), wind, humidity, and a quick stroller hint based on temp. Auto-refreshes every 10 minutes. Powered by [Open-Meteo](https://open-meteo.com) — no API key.

**Walk planner** (top-center) — type a freeform query and get ranked options:

- *"3 mile walk with playground"* — distance is round-trip; finds destinations within ~1.5 mi
- *"5 mile urban hike no playground"* — long scenic walks toward viewpoints/peaks
- *"flat stroller walk with playground"* — filters out routes crossing stairs, ranks by fewest steep blocks
- *"scenic walk to lookout"* — viewpoints, peaks, and named parks

Each result row shows distance, walking time (one-way + round-trip), and the **nearest cafe or shop** within 250 m of the destination so you can plan a coffee stop without searching for it.

**Map layers** (toggle in the legend):

- **Playgrounds** (orange dots) — 316 in SF from OSM
- **Parks & gardens** (green polygons) — 1,980 named green spaces
- **Scenic destinations** (purple diamonds) — 215 named viewpoints, peaks, attractions, beaches
- **Shops & cafes** (cyan dots) — 1,534 supermarkets, bakeries, cafes, ice-cream shops
- **Stroller hazards** — stairs (red dashed), unpaved paths (orange), no-sidewalk streets (brown), `wheelchair=no` segments (red)
- **Street slopes** — every walkable street in SF colored by % grade (USGS 10m DEM):
  - 🟢 flat (<3%)
  - 🟢 gentle (3–6%)
  - 🟡 moderate (6–10%)
  - 🟠 steep (10–15%)
  - 🔴 very steep (15%+)

**Home pin + radius slider** (bottom-center) — drag the blue pin to your starting point; slider sets your max walking radius (5–30 minutes at stroller pace, 70 m/min). Out-of-range playgrounds dim out; in-range count updates live. Default is 583 Corbett Ave.

## Stroller filtering, in detail

The `stroller` keyword does two things to each candidate destination:

1. **Hard filter** — drops the result if the straight-line path from home crosses any segment tagged `highway=steps` or `wheelchair=no`. SF has 2,500+ stairway segments mapped — many "obvious" routes are stairway shortcuts that strollers can't use.
2. **Soft penalty** — counts crossings of unpaved surfaces or `sidewalk=no` blocks, used to rank the surviving results.

Combine with `flat` to additionally rank by fewest steep (≥10%) blocks crossed. From a hilltop address like Corbett, the difference between "find me a playground" and "find me a *flat stroller walk* to a playground" is dramatic.

> Caveat: this is a straight-line proxy, not real route generation. A future version with OSRM/GraphHopper would route around hazards instead of just penalizing them.

## Stack

- **Map**: [Leaflet](https://leafletjs.com) + OpenStreetMap tiles
- **Weather**: [Open-Meteo](https://open-meteo.com) — free, no key, includes UV index
- **Geographic data**: [OpenStreetMap](https://www.openstreetmap.org) via [Overpass API](https://overpass-api.de) — playgrounds, parks, viewpoints, shops, street geometry/tags
- **Elevation**: [USGS National Elevation Dataset (10m)](https://www.usgs.gov/3d-elevation-program) via [opentopodata.org](https://www.opentopodata.org)
- **Frontend**: vanilla HTML/CSS/JS — no framework, no bundler

## Data refresh

OSM data and elevations are fetched once and committed as static GeoJSON in `data/`. To refresh:

```bash
python3 -m venv .venv
.venv/bin/pip install requests osm2geojson
.venv/bin/python fetch_osm.py        # ~30 seconds
.venv/bin/python fetch_elevation.py  # ~5 minutes (rate-limited to 1 req/s)
```

Both scripts target a hardcoded SF bounding box (`37.7045,-122.5150,37.8325,-122.3545`). Elevation fetch uses USGS NED 10m via opentopodata.org's public API (free, 1000 calls/day) and stays well under quota by sampling endpoints only.

## Run locally

```bash
cd "SF Walks with kids"
python3 -m http.server 8765
open http://localhost:8765/
```

(`fetch()` requires HTTP, not `file://`, so a local server is needed.)

## Project layout

```
.
├── index.html              # single page, three info cards + map container
├── app.js                  # ~500 lines: layers, weather, planner, parsing, filters
├── styles.css              # all UI styling
├── fetch_osm.py            # Overpass queries → playgrounds/parks/streets/destinations/shops
├── fetch_elevation.py      # USGS DEM sampling → per-segment slope %
└── data/
    ├── playgrounds.geojson
    ├── parks.geojson
    ├── streets.geojson      # stroller-relevant only (stairs, unpaved, no-sidewalk)
    ├── destinations.geojson # viewpoints, peaks, attractions, beaches
    ├── shops.geojson        # shops + cafes for context annotations
    └── slopes.geojson       # ~12k walkable streets with % grade
```

## Roadmap ideas

- Real route generation (OSRM or GraphHopper) so "flat" and "stroller" route *around* hazards instead of penalizing straight-line crossings
- Time-of-day shade modeling using building heights + sun position
- Saved favorite walks
- Bathroom/water-fountain layer
- Public transit integration for one-way walks (walk to a viewpoint, bus back)
