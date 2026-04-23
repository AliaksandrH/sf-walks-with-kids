// SF Walks with Kids — MVP
// - OpenStreetMap base layer (Leaflet)
// - Parks + playgrounds from static GeoJSON (pre-fetched from Overpass)
// - Current weather + UV from Open-Meteo (no API key)

// 583 Corbett Ave (Castro / Twin Peaks) — geocoded via Nominatim
const HOME_DEFAULT = [37.7572683, -122.4434636];
const SF_ZOOM = 14;
// Walking pace pushing a stroller, with kids underfoot. Adult solo would be
// ~80–85 m/min; we slow it down for realism.
const WALK_SPEED_M_PER_MIN = 70;

const map = L.map('map', { zoomControl: true }).setView(HOME_DEFAULT, SF_ZOOM);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

// ---------- Parks layer ----------
const parksLayer = L.geoJSON(null, {
    style: {
        color: '#16a34a',
        weight: 1,
        fillColor: '#86efac',
        fillOpacity: 0.35,
    },
    onEachFeature: (feature, layer) => {
        const name = feature.properties.name || '(unnamed park)';
        layer.on('click', () => showDetails('park', feature));
        layer.bindTooltip(name, { sticky: true });
    },
}).addTo(map);

fetch('data/parks.geojson')
    .then(r => r.json())
    .then(gj => parksLayer.addData(gj))
    .catch(err => console.error('parks load failed', err));

// ---------- Streets layer (stroller hazards) ----------
function streetStyle(feature) {
    const p = feature.properties;
    if (p.highway === 'steps') {
        return { color: '#dc2626', weight: 3, dashArray: '5,4', opacity: 0.85 };
    }
    if (p.wheelchair === 'no') {
        return { color: '#dc2626', weight: 3, opacity: 0.7 };
    }
    if (p.surface) {
        return { color: '#ea580c', weight: 2.5, opacity: 0.65 };
    }
    if (p.sidewalk === 'no') {
        return { color: '#a16207', weight: 2, opacity: 0.5 };
    }
    return { color: '#737373', weight: 1.5, opacity: 0.4 };
}

const streetsLayer = L.geoJSON(null, {
    style: streetStyle,
    onEachFeature: (f, layer) => {
        const p = f.properties;
        const tags = [];
        if (p.highway === 'steps') tags.push('🪜 <b>Stairs</b> — no stroller');
        if (p.wheelchair === 'no') tags.push('Wheelchair: no');
        if (p.sidewalk === 'no') tags.push('No sidewalk');
        if (p.surface) tags.push(`Surface: ${p.surface}`);
        if (p.smoothness) tags.push(`Smoothness: ${p.smoothness}`);
        const name = p.name ? `<b>${p.name}</b><br>` : '';
        layer.bindTooltip(name + tags.join('<br>'), { sticky: true, direction: 'top' });
    },
}).addTo(map);

fetch('data/streets.geojson')
    .then(r => r.json())
    .then(gj => streetsLayer.addData(gj))
    .catch(err => console.error('streets load failed', err));

document.getElementById('streets-toggle').addEventListener('change', e => {
    if (e.target.checked) map.addLayer(streetsLayer);
    else map.removeLayer(streetsLayer);
});

// ---------- Slope layer ----------
function slopeColor(pct) {
    if (pct < 3) return '#16a34a';
    if (pct < 6) return '#84cc16';
    if (pct < 10) return '#facc15';
    if (pct < 15) return '#f97316';
    return '#b91c1c';
}

const slopesLayer = L.geoJSON(null, {
    style: feature => {
        const s = feature.properties.slope_pct;
        return { color: slopeColor(s), weight: s >= 10 ? 4 : 3, opacity: 0.7 };
    },
    onEachFeature: (f, layer) => {
        const p = f.properties;
        const name = p.name || '(unnamed)';
        const arrows = p.slope_pct >= 15 ? '⛰️⛰️' : p.slope_pct >= 10 ? '⛰️' : p.slope_pct >= 6 ? '↗' : '';
        layer.bindTooltip(
            `<b>${name}</b><br>${arrows} ${p.slope_pct}% grade · ${Math.round(p.length_m)}m`,
            { sticky: true, direction: 'top' }
        );
    },
}).addTo(map);

fetch('data/slopes.geojson')
    .then(r => r.json())
    .then(gj => {
        slopesLayer.addData(gj);
        // Keep stroller hazards drawn on top of slope coloring so steps stay visible
        if (map.hasLayer(streetsLayer)) streetsLayer.bringToFront();
    })
    .catch(err => console.error('slopes load failed', err));

document.getElementById('slopes-toggle').addEventListener('change', e => {
    if (e.target.checked) map.addLayer(slopesLayer);
    else map.removeLayer(slopesLayer);
});

// ---------- Playgrounds layer ----------
const playgroundIcon = L.divIcon({
    className: 'pg-marker',
    iconSize: [12, 12],
});

// For polygon playgrounds we still render as a small marker at the centroid,
// because at SF zoom levels the polygons are tiny and we want them visibly clickable.
function featureCentroid(feature) {
    const g = feature.geometry;
    if (g.type === 'Point') return [g.coordinates[1], g.coordinates[0]];
    // For polygons/multipolygons: naive centroid of first ring's vertices
    const firstRing =
        g.type === 'Polygon' ? g.coordinates[0] :
        g.type === 'MultiPolygon' ? g.coordinates[0][0] : null;
    if (!firstRing) return null;
    let sx = 0, sy = 0;
    for (const [lon, lat] of firstRing) { sx += lon; sy += lat; }
    return [sy / firstRing.length, sx / firstRing.length];
}

const playgroundsLayer = L.layerGroup().addTo(map);
const allPlaygrounds = []; // {marker, latlng} — used by radius filter

fetch('data/playgrounds.geojson')
    .then(r => r.json())
    .then(gj => {
        for (const f of gj.features) {
            const c = featureCentroid(f);
            if (!c) continue;
            const m = L.marker(c, { icon: playgroundIcon });
            const name = f.properties.name || 'Playground';
            m.bindTooltip(name, { sticky: true });
            m.on('click', () => showDetails('playground', f));
            m.addTo(playgroundsLayer);
            allPlaygrounds.push({
                marker: m,
                latlng: L.latLng(c[0], c[1]),
                name,
                feature: f,
            });
        }
        refreshRadiusFilter();
    })
    .catch(err => console.error('playgrounds load failed', err));

// ---------- Scenic destinations layer (viewpoints, peaks, attractions) ----------
const destIcon = L.divIcon({ className: 'dest-marker', iconSize: [13, 13] });
const destinationsLayer = L.layerGroup().addTo(map);
const allDestinations = [];

fetch('data/destinations.geojson')
    .then(r => r.json())
    .then(gj => {
        for (const f of gj.features) {
            const c = featureCentroid(f);
            if (!c) continue;
            const p = f.properties;
            if (!p.name) continue; // skip unnamed — too noisy
            const m = L.marker(c, { icon: destIcon });
            const kindLabel = p.tourism === 'viewpoint' ? 'viewpoint'
                : p.natural === 'peak' ? 'peak'
                : p.natural === 'beach' ? 'beach'
                : p.tourism === 'attraction' ? 'attraction'
                : 'spot';
            m.bindTooltip(`<b>${p.name}</b><br>${kindLabel}${p.ele ? ' · ' + p.ele + 'm' : ''}`, { sticky: true });
            m.on('click', () => showDetails(kindLabel, f));
            m.addTo(destinationsLayer);
            allDestinations.push({
                name: p.name,
                latlng: L.latLng(c[0], c[1]),
                feature: f,
                kind: kindLabel,
            });
        }
    })
    .catch(err => console.error('destinations load failed', err));

// ---------- Shops + cafes layer (info only, off by default) ----------
const shopIcon = L.divIcon({ className: 'shop-marker', iconSize: [7, 7] });
const shopsLayer = L.layerGroup();
const allShops = []; // for nearest-shop annotations on results

fetch('data/shops.geojson')
    .then(r => r.json())
    .then(gj => {
        for (const f of gj.features) {
            const c = featureCentroid(f);
            if (!c) continue;
            const p = f.properties;
            const m = L.marker(c, { icon: shopIcon });
            const kind = p.shop || p.amenity || 'shop';
            const name = p.name || `(${kind})`;
            m.bindTooltip(`<b>${name}</b><br>${kind}`, { sticky: true });
            m.addTo(shopsLayer);
            allShops.push({
                name: p.name || null,
                kind,
                latlng: L.latLng(c[0], c[1]),
            });
        }
    })
    .catch(err => console.error('shops load failed', err));

document.getElementById('shops-toggle').addEventListener('change', e => {
    if (e.target.checked) map.addLayer(shopsLayer);
    else map.removeLayer(shopsLayer);
});

// ---------- Home pin + radius slider ----------
const homeIcon = L.divIcon({ className: 'home-marker', iconSize: [18, 18] });
const homeMarker = L.marker(HOME_DEFAULT, { icon: homeIcon, draggable: true })
    .bindTooltip('Home — drag to move', { direction: 'top', offset: [0, -8] })
    .addTo(map);

const radiusCircle = L.circle(HOME_DEFAULT, {
    radius: 15 * WALK_SPEED_M_PER_MIN,
    color: '#2563eb',
    weight: 2,
    fillColor: '#3b82f6',
    fillOpacity: 0.06,
    interactive: false,
}).addTo(map);

let currentRadiusMin = 15;

function refreshRadiusFilter() {
    const meters = currentRadiusMin * WALK_SPEED_M_PER_MIN;
    const home = homeMarker.getLatLng();
    let inRange = 0;
    for (const p of allPlaygrounds) {
        if (home.distanceTo(p.latlng) <= meters) {
            p.marker.setOpacity(1.0);
            inRange++;
        } else {
            p.marker.setOpacity(0.2);
        }
    }
    document.getElementById('playground-count').textContent = inRange;
}

const slider = document.getElementById('radius-slider');
const radiusLabel = document.getElementById('radius-min');
slider.addEventListener('input', e => {
    currentRadiusMin = parseInt(e.target.value, 10);
    radiusLabel.textContent = currentRadiusMin;
    radiusCircle.setRadius(currentRadiusMin * WALK_SPEED_M_PER_MIN);
    refreshRadiusFilter();
});

homeMarker.on('drag', () => {
    radiusCircle.setLatLng(homeMarker.getLatLng());
});
homeMarker.on('dragend', refreshRadiusFilter);

// ---------- Weather + UV ----------
const WEATHER_CODES = {
    0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast',
    45: 'Fog', 48: 'Fog',
    51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle',
    61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
    71: 'Light snow', 73: 'Snow', 75: 'Heavy snow',
    80: 'Rain showers', 81: 'Rain showers', 82: 'Violent showers',
    95: 'Thunderstorm', 96: 'Thunderstorm + hail', 99: 'Thunderstorm + hail',
};

function uvCategory(uv) {
    if (uv < 3) return { label: 'Low', cls: 'uv-low', badgeCls: 'ok', note: 'Safe for all ages' };
    if (uv < 6) return { label: 'Moderate', cls: 'uv-mod', badgeCls: 'warn', note: 'Shade for newborns' };
    if (uv < 8) return { label: 'High', cls: 'uv-high', badgeCls: 'alert', note: 'Keep newborns out of direct sun' };
    if (uv < 11) return { label: 'Very high', cls: 'uv-high', badgeCls: 'alert', note: 'Avoid direct sun' };
    return { label: 'Extreme', cls: 'uv-extreme', badgeCls: 'alert', note: 'Stay in shade' };
}

async function loadWeather() {
    const url = 'https://api.open-meteo.com/v1/forecast'
        + '?latitude=37.7749&longitude=-122.4194'
        + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,uv_index,weather_code,wind_speed_10m'
        + '&temperature_unit=fahrenheit&wind_speed_unit=mph';

    const card = document.getElementById('weather-card');
    try {
        const res = await fetch(url);
        const data = await res.json();
        const c = data.current;
        const uv = uvCategory(c.uv_index);
        const desc = WEATHER_CODES[c.weather_code] || '—';

        card.innerHTML = `
            <div class="weather-temp">
                ${Math.round(c.temperature_2m)}°F
                <span class="feels">feels ${Math.round(c.apparent_temperature)}°F</span>
            </div>
            <div class="weather-desc">${desc}</div>
            <div class="weather-meta">
                <div>
                    <div class="k">UV Index</div>
                    <div class="v ${uv.cls}">${c.uv_index.toFixed(1)} · ${uv.label}</div>
                </div>
                <div>
                    <div class="k">Humidity</div>
                    <div class="v">${Math.round(c.relative_humidity_2m)}%</div>
                </div>
                <div>
                    <div class="k">Wind</div>
                    <div class="v">${Math.round(c.wind_speed_10m)} mph</div>
                </div>
                <div>
                    <div class="k">Stroller</div>
                    <div class="v">${c.temperature_2m < 55 ? 'Bundle up' : c.temperature_2m > 78 ? 'Shade + water' : 'Comfortable'}</div>
                </div>
            </div>
            <div class="uv-badge ${uv.badgeCls}">${uv.note}</div>
        `;
    } catch (err) {
        console.error('weather load failed', err);
        card.innerHTML = '<div class="weather-loading">Weather unavailable</div>';
    }
}

loadWeather();
// Refresh weather every 10 minutes
setInterval(loadWeather, 10 * 60 * 1000);

// ---------- Details panel ----------
function showDetails(kind, feature) {
    const panel = document.getElementById('details');
    const title = document.getElementById('details-title');
    const body = document.getElementById('details-body');

    const p = feature.properties || {};
    const name = p.name || (kind === 'park' ? '(unnamed park)' : 'Playground');
    title.textContent = name;

    const rows = [];
    const show = (label, val) => { if (val) rows.push(`<dt>${label}</dt><dd>${val}</dd>`); };
    show('Type', kind === 'park' ? (p.leisure || 'park') : 'playground');
    show('Access', p.access);
    show('Wheelchair / stroller', p.wheelchair);
    show('Surface', p.surface);
    show('Fenced', p.fenced);
    show('Fee', p.fee);
    show('Hours', p.opening_hours);

    body.innerHTML = rows.length ? `<dl>${rows.join('')}</dl>` : '<em>No additional info in OSM.</em>';
    panel.classList.remove('hidden');
}

function closeDetails() {
    document.getElementById('details').classList.add('hidden');
}
window.closeDetails = closeDetails;

// ---------- Walk planner ----------
// Freeform parser: distance / duration / qualitative / target type / constraints.
// Round-trip assumption: a "5 mile walk" means destination ≤ 2.5 miles from home.
function parseQuery(q) {
    const lower = q.toLowerCase();
    const milesMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:mile|mi)\b/);
    const minMatch = lower.match(/(\d+)\s*(?:min|minute)/);
    let maxMeters = null;
    if (milesMatch) maxMeters = parseFloat(milesMatch[1]) * 1609 / 2;
    else if (minMatch) maxMeters = parseInt(minMatch[1], 10) * WALK_SPEED_M_PER_MIN;
    if (maxMeters === null) {
        if (/\b(short|quick)\b/.test(lower)) maxMeters = 800;
        else if (/\blong\b/.test(lower)) maxMeters = 4000;
        else maxMeters = 1600; // default ~1 mi destination
    }
    const wantPlayground = /\bplayground\b/.test(lower);
    const noPlayground = /\bno\s+playground|without\s+playground|skip\s+playground/.test(lower);
    return {
        maxMeters,
        wantPlayground: wantPlayground && !noPlayground,
        noPlayground,
        wantPark: /\bpark\b/.test(lower) && !wantPlayground,
        wantScenic: /\bscenic|\bview(point)?|\bvista|\blookout|\bpeak\b/.test(lower),
        wantHike: /\bhike|\btrail/.test(lower),
        wantFlat: /\bflat\b|no.{0,4}stair|no.{0,4}hill/.test(lower),
        wantStroller: /\bstroller\b|\bnewborn\b|\bbaby\b|\bpram\b/.test(lower),
        named: lower.match(/at\s+([a-z\s]+)/)?.[1]?.trim() || null,
    };
}

// Nearest open-ish shop/cafe to a destination, for the result row annotation.
function nearestShop(latlng, maxMeters = 250) {
    let best = null;
    let bestD = Infinity;
    for (const s of allShops) {
        const d = latlng.distanceTo(s.latlng);
        if (d < bestD) { bestD = d; best = s; }
    }
    if (!best || bestD > maxMeters) return null;
    return { ...best, dist: bestD };
}

// Walks the streetsLayer (stroller hazards) for any segment whose bbox sits
// near the straight-line home→dest path. Hard-fail on stairs / wheelchair=no;
// soft-penalize unpaved or no-sidewalk crossings.
function strollerCheck(home, dest) {
    const lineBounds = L.latLngBounds(home, dest).pad(0.0008);
    let hardFail = false;
    let softPenalty = 0;
    streetsLayer.eachLayer(l => {
        if (hardFail) return;
        const p = l.feature.properties;
        const b = l.getBounds();
        if (!lineBounds.intersects(b)) return;
        const c = b.getCenter();
        if (pointToLineMeters(c, home, dest) > 80) return;
        if (p.highway === 'steps' || p.wheelchair === 'no') {
            hardFail = true;
        } else if (p.surface || p.sidewalk === 'no') {
            softPenalty++;
        }
    });
    return { hardFail, softPenalty };
}

let resultLine = null;

function runPlanner(q) {
    const intent = parseQuery(q);
    const home = homeMarker.getLatLng();

    // Build candidate pool by intent. Default (no destination keyword) =
    // playgrounds + scenic destinations + named parks, mixed.
    const playgrounds = allPlaygrounds.map(p => ({
        name: p.name, latlng: p.latlng, feature: p.feature, kind: 'playground',
    }));
    const destinations = allDestinations.map(d => ({
        name: d.name, latlng: d.latlng, feature: d.feature, kind: d.kind,
    }));
    const parks = parkCandidates();

    let pool = [];
    const explicit = intent.wantPlayground || intent.wantPark || intent.wantScenic || intent.wantHike;
    if (intent.wantPlayground) pool = pool.concat(playgrounds);
    if (intent.wantPark) pool = pool.concat(parks);
    if (intent.wantScenic || intent.wantHike) pool = pool.concat(destinations);
    if (!explicit) {
        pool = playgrounds.concat(destinations).concat(parks);
    }
    if (intent.noPlayground) {
        pool = pool.filter(p => p.kind !== 'playground');
        if (!pool.length) pool = destinations.concat(parks);
    }

    let candidates = pool
        .map(p => ({ ...p, dist: home.distanceTo(p.latlng) }))
        .filter(p => p.dist <= intent.maxMeters);

    if (intent.wantStroller) {
        candidates = candidates
            .map(c => ({ ...c, stroller: strollerCheck(home, c.latlng) }))
            .filter(c => !c.stroller.hardFail);
    }
    if (intent.wantFlat) {
        candidates = candidates.map(c => ({
            ...c,
            steepCount: countSteepCrossings(home, c.latlng),
        }));
    }
    candidates.sort((a, b) => {
        if (intent.wantFlat && intent.wantStroller) {
            const aw = a.steepCount + a.stroller.softPenalty;
            const bw = b.steepCount + b.stroller.softPenalty;
            if (aw !== bw) return aw - bw;
        } else if (intent.wantFlat) {
            if (a.steepCount !== b.steepCount) return a.steepCount - b.steepCount;
        } else if (intent.wantStroller) {
            if (a.stroller.softPenalty !== b.stroller.softPenalty) {
                return a.stroller.softPenalty - b.stroller.softPenalty;
            }
        }
        return a.dist - b.dist;
    });

    if (intent.named) {
        const nameTerm = intent.named.toLowerCase();
        const matched = candidates.filter(c => (c.name || '').toLowerCase().includes(nameTerm));
        if (matched.length) candidates = matched;
    }

    renderResults(candidates.slice(0, 25), intent);
}

function parkCandidates() {
    const out = [];
    parksLayer.eachLayer(layer => {
        const f = layer.feature;
        if (!f.properties.name) return; // unnamed parks are noise
        const c = featureCentroid(f);
        if (!c) return;
        out.push({
            name: f.properties.name,
            latlng: L.latLng(c[0], c[1]),
            feature: f,
            kind: 'park',
        });
    });
    return out;
}

// Cheap "is this straight line steep?" check: count slope segments within
// 50m of the line whose grade is >= 10%. Not a real route, but a useful
// signal for ranking candidates when user wants flat.
function countSteepCrossings(homeLatLng, destLatLng) {
    let count = 0;
    const homeLL = homeLatLng;
    const destLL = destLatLng;
    slopesLayer.eachLayer(l => {
        const p = l.feature.properties;
        if (p.slope_pct < 10) return;
        const b = l.getBounds();
        // Coarse: only consider segments whose bbox intersects the line bbox
        const lineBounds = L.latLngBounds(homeLL, destLL).pad(0.0005);
        if (!lineBounds.intersects(b)) return;
        // If center of segment is within ~80m of straight line, count it
        const c = b.getCenter();
        const d = pointToLineMeters(c, homeLL, destLL);
        if (d <= 80) count++;
    });
    return count;
}

function pointToLineMeters(p, a, b) {
    // Project p onto line a-b in flat lat/lon (good enough at SF scale)
    const ax = a.lng, ay = a.lat, bx = b.lng, by = b.lat;
    const px = p.lng, py = p.lat;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const projLat = ay + t * dy;
    const projLng = ax + t * dx;
    return p.distanceTo(L.latLng(projLat, projLng));
}

function renderResults(items, intent) {
    const div = document.getElementById('planner-results');
    if (!items.length) {
        div.innerHTML = '<div class="result-empty">No matches within range. Try a longer walk.</div>';
        return;
    }
    const rows = items.map((p, i) => {
        const mi = (p.dist / 1609).toFixed(2);
        const oneWayMin = Math.round(p.dist / WALK_SPEED_M_PER_MIN);
        const flat = intent.wantFlat ? ` · ${p.steepCount === 0 ? 'flat ✓' : p.steepCount + ' steep'}` : '';
        const stroller = intent.wantStroller
            ? ` · ${p.stroller.softPenalty === 0 ? 'stroller ✓' : p.stroller.softPenalty + ' rough'}`
            : '';
        const shop = nearestShop(p.latlng);
        const shopLine = shop
            ? `<div class="result-shop">☕ ${escapeHtml(shop.name || shop.kind)} · ${Math.round(shop.dist)}m away</div>`
            : '';
        return `
            <div class="result-row" data-idx="${i}">
                <div class="result-name">${escapeHtml(p.name)} <span style="color:#9ca3af;font-weight:400;">· ${p.kind}</span></div>
                <div class="result-meta">${mi} mi · ${oneWayMin} min one-way (${oneWayMin * 2} round-trip)${flat}${stroller}</div>
                ${shopLine}
            </div>
        `;
    }).join('');
    div.innerHTML = rows;
    div.querySelectorAll('.result-row').forEach((el, idx) => {
        el.addEventListener('click', () => focusOnResult(items[idx], el));
    });
}

function escapeHtml(s) {
    return (s || '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
}

function focusOnResult(p, rowEl) {
    if (resultLine) map.removeLayer(resultLine);
    const home = homeMarker.getLatLng();
    resultLine = L.polyline([home, p.latlng], {
        color: '#7c3aed', weight: 3, dashArray: '6,5', opacity: 0.85,
    }).addTo(map);
    map.fitBounds(resultLine.getBounds(), { padding: [80, 80] });
    showDetails(p.kind, p.feature);
    document.querySelectorAll('.result-row.active').forEach(e => e.classList.remove('active'));
    rowEl.classList.add('active');
}

function clearPlanner() {
    document.getElementById('planner-results').innerHTML = '';
    if (resultLine) {
        map.removeLayer(resultLine);
        resultLine = null;
    }
    closeDetails();
}

document.getElementById('planner-go').addEventListener('click', () => {
    runPlanner(document.getElementById('planner-query').value);
});
document.getElementById('planner-clear').addEventListener('click', clearPlanner);
document.getElementById('planner-query').addEventListener('keydown', e => {
    if (e.key === 'Enter') runPlanner(e.target.value);
    if (e.key === 'Escape') clearPlanner();
});
document.querySelectorAll('.chip').forEach(b => {
    b.addEventListener('click', () => {
        const q = b.dataset.q;
        document.getElementById('planner-query').value = q;
        runPlanner(q);
    });
});

// Stale results when home/radius change — auto-clear so user isn't looking
// at a destination that no longer matches their filter.
homeMarker.on('dragend', clearPlanner);
slider.addEventListener('change', clearPlanner);
