import { FEED_SOURCES } from './feeds.js';

export const FEED_LAYERS = {
  flights: { label: FEED_SOURCES.flights.label, color: FEED_SOURCES.flights.color, endpoint: '/api/flights', refreshMs: 60000, kindLabel: 'Aircraft' },
  quakes: { label: FEED_SOURCES.quakes.label, color: FEED_SOURCES.quakes.color, endpoint: '/api/quakes', refreshMs: 120000, kindLabel: 'Earthquake' },
  fires: { label: FEED_SOURCES.fires.label, color: FEED_SOURCES.fires.color, endpoint: '/api/fires', refreshMs: 300000, kindLabel: 'Wildfire' },
  events: { label: FEED_SOURCES.events.label, color: FEED_SOURCES.events.color, endpoint: '/api/events', refreshMs: 300000, kindLabel: 'Natural event' },
  alerts: { label: FEED_SOURCES.alerts.label, color: FEED_SOURCES.alerts.color, endpoint: '/api/alerts', refreshMs: 180000, kindLabel: 'Weather alert' },
};

export async function fetchFeed(feedKey, options = {}) {
  const layer = FEED_LAYERS[feedKey];
  if (!layer) throw new Error(`Unknown feed: ${feedKey}`);
  const response = await fetch(layer.endpoint, { cache: 'no-store', signal: options.signal });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(payload?.error || `Could not load data from ${FEED_SOURCES[feedKey].source}`);
  }
  if (!payload || !Array.isArray(payload.items)) {
    throw new Error(`Unexpected response from ${FEED_SOURCES[feedKey].source}`);
  }
  return payload;
}

export function formatUpdated(iso) {
  if (!iso) return 'never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'never';
  return `${date.toISOString().slice(11, 19)}Z`;
}
