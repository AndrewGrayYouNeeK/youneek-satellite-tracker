// Pure parsers for every non-satellite feed. Shared by the Worker (which
// proxies and caches the upstreams) and by unit tests. Nothing here invents
// data: records without a usable position or id are dropped, never guessed.

export const FEED_SOURCES = {
  flights: {
    label: 'Live Flights',
    source: 'adsb.lol (ADS-B, keyless public API)',
    sourceUrl: 'https://api.adsb.lol/v2',
    color: '#ffb020',
  },
  quakes: {
    label: 'Earthquakes',
    source: 'USGS Earthquake Hazards Program',
    sourceUrl: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson',
    color: '#ff5252',
  },
  fires: {
    label: 'Wildfires',
    source: 'NASA EONET (wildfires category)',
    sourceUrl: 'https://eonet.gsfc.nasa.gov/api/v3/categories/wildfires',
    color: '#ff7a1a',
  },
  events: {
    label: 'Natural Events',
    source: 'NASA EONET (storms, volcanoes, floods, ice)',
    sourceUrl: 'https://eonet.gsfc.nasa.gov/api/v3/events',
    color: '#c86bff',
  },
  alerts: {
    label: 'Severe Weather Alerts (US)',
    source: 'NOAA / National Weather Service',
    sourceUrl: 'https://api.weather.gov/alerts/active',
    color: '#ffe14d',
  },
};

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function validLatLng(lat, lng) {
  return isFiniteNumber(lat) && isFiniteNumber(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function centroidOfGeometry(geometry) {
  if (!geometry) return null;
  if (geometry.type === 'Point') {
    const [lng, lat, depth] = geometry.coordinates || [];
    return validLatLng(lat, lng) ? { lat, lng, depthKm: isFiniteNumber(depth) ? depth : null } : null;
  }
  const rings = [];
  if (geometry.type === 'Polygon') rings.push(geometry.coordinates?.[0]);
  if (geometry.type === 'MultiPolygon') (geometry.coordinates || []).forEach((poly) => rings.push(poly?.[0]));
  let latSum = 0;
  let lngSum = 0;
  let count = 0;
  rings.forEach((ring) => {
    (ring || []).forEach(([lng, lat]) => {
      if (validLatLng(lat, lng)) { latSum += lat; lngSum += lng; count += 1; }
    });
  });
  return count ? { lat: latSum / count, lng: lngSum / count, depthKm: null } : null;
}

export function parseFlights(payloads, limit = 8000) {
  const byHex = new Map();
  for (const payload of payloads || []) {
    const aircraft = Array.isArray(payload?.ac) ? payload.ac : [];
    for (const ac of aircraft) {
      const hex = typeof ac?.hex === 'string' ? ac.hex.trim().toLowerCase() : '';
      if (!hex || !validLatLng(ac.lat, ac.lon)) continue;
      const callsign = typeof ac.flight === 'string' ? ac.flight.trim() : '';
      const item = {
        id: `flight:${hex}`,
        kind: 'flight',
        title: callsign || ac.r || hex.toUpperCase(),
        lat: ac.lat,
        lng: ac.lon,
        time: isFiniteNumber(payload.now) ? payload.now : null,
        callsign: callsign || null,
        registration: ac.r || null,
        aircraftType: ac.t || null,
        altitudeFt: isFiniteNumber(ac.alt_baro) ? ac.alt_baro : (ac.alt_baro === 'ground' ? 0 : null),
        groundSpeedKt: isFiniteNumber(ac.gs) ? ac.gs : null,
        headingDeg: isFiniteNumber(ac.track) ? ac.track : null,
        verticalRateFpm: isFiniteNumber(ac.baro_rate) ? ac.baro_rate : null,
        squawk: ac.squawk || null,
        source: FEED_SOURCES.flights.source,
      };
      byHex.set(hex, item);
      if (byHex.size >= limit) break;
    }
    if (byHex.size >= limit) break;
  }
  return [...byHex.values()];
}

export function parseQuakes(geojson, limit = 2000) {
  const features = Array.isArray(geojson?.features) ? geojson.features : [];
  const items = [];
  for (const feature of features) {
    const props = feature?.properties || {};
    const point = centroidOfGeometry(feature?.geometry);
    if (!feature?.id || !point) continue;
    items.push({
      id: `quake:${feature.id}`,
      kind: 'quake',
      title: props.place || 'Earthquake',
      lat: point.lat,
      lng: point.lng,
      depthKm: point.depthKm,
      magnitude: isFiniteNumber(props.mag) ? props.mag : null,
      time: isFiniteNumber(props.time) ? props.time : null,
      detailUrl: props.url || null,
      source: FEED_SOURCES.quakes.source,
    });
    if (items.length >= limit) break;
  }
  return items.sort((a, b) => (b.time || 0) - (a.time || 0));
}

const EVENT_CATEGORY_KINDS = {
  wildfires: 'fire',
  severeStorms: 'storm',
  volcanoes: 'volcano',
  floods: 'flood',
  seaLakeIce: 'ice',
  drought: 'drought',
  dustHaze: 'dust',
  landslides: 'landslide',
  snow: 'snow',
  tempExtremes: 'temperature',
  waterColor: 'water',
  manmade: 'manmade',
};

export function eonetKind(categoryId) {
  return EVENT_CATEGORY_KINDS[categoryId] || 'event';
}

export function parseEonet(payload, { kinds = null, limit = 1000 } = {}) {
  const events = Array.isArray(payload?.events) ? payload.events : [];
  const items = [];
  for (const event of events) {
    if (!event?.id) continue;
    const categories = Array.isArray(event.categories) ? event.categories : [];
    const category = categories[0]?.id || 'event';
    const kind = eonetKind(category);
    if (kinds && !kinds.includes(kind)) continue;
    const geometries = Array.isArray(event.geometry) ? event.geometry : [];
    let point = null;
    let time = null;
    for (let i = geometries.length - 1; i >= 0; i -= 1) {
      point = centroidOfGeometry(geometries[i]);
      if (point) { time = Date.parse(geometries[i].date) || null; break; }
    }
    if (!point) continue;
    items.push({
      id: `eonet:${event.id}`,
      kind,
      category,
      title: event.title || 'Natural event',
      lat: point.lat,
      lng: point.lng,
      time,
      closed: event.closed || null,
      detailUrl: event.link || null,
      sourceNames: (event.sources || []).map((s) => s.id).filter(Boolean),
      magnitudeValue: geometries[geometries.length - 1]?.magnitudeValue ?? null,
      magnitudeUnit: geometries[geometries.length - 1]?.magnitudeUnit ?? null,
      source: category === 'wildfires' ? FEED_SOURCES.fires.source : FEED_SOURCES.events.source,
    });
    if (items.length >= limit) break;
  }
  return items.sort((a, b) => (b.time || 0) - (a.time || 0));
}

export function parseNwsAlerts(geojson, limit = 1000) {
  const features = Array.isArray(geojson?.features) ? geojson.features : [];
  // Alerts without a polygon (common: county-based alerts) cannot be plotted
  // honestly, so they are dropped here. The Worker reports how many were
  // dropped so the UI count never implies they are on the map.
  const items = [];
  for (const feature of features) {
    const props = feature?.properties || {};
    const id = feature?.id || props.id;
    const point = centroidOfGeometry(feature?.geometry);
    if (!id || !point) continue;
    items.push({
      id: `alert:${id}`,
      kind: 'alert',
      title: props.event || 'Weather alert',
      headline: props.headline || null,
      area: props.areaDesc || null,
      severity: props.severity || null,
      certainty: props.certainty || null,
      urgency: props.urgency || null,
      lat: point.lat,
      lng: point.lng,
      time: Date.parse(props.onset || props.effective || '') || null,
      expires: Date.parse(props.expires || props.ends || '') || null,
      detailUrl: props.id || null,
      source: FEED_SOURCES.alerts.source,
    });
    if (items.length >= limit) break;
  }
  return items.sort((a, b) => (b.time || 0) - (a.time || 0));
}
