import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEonet, parseFlights, parseNwsAlerts, parseQuakes } from './feeds.js';
import { mergeNewEvents, seedEventFeed } from './event-feed.js';
import { isTypingTarget, shortcutForEvent } from './shortcuts.js';

test('parseFlights drops aircraft without a hex or valid position', () => {
  const items = parseFlights([{ now: 5, ac: [
    { hex: 'AA1', lat: 1, lon: 2, alt_baro: 'ground' },
    { hex: 'AA2', lat: 91, lon: 2 },
    { lat: 1, lon: 2 },
  ] }]);
  assert.equal(items.length, 1);
  assert.equal(items[0].altitudeFt, 0);
});

test('parsers drop records they cannot place', () => {
  assert.equal(parseQuakes({ features: [{ id: 'x', properties: {}, geometry: null }] }).length, 0);
  assert.equal(parseEonet({ events: [{ id: 'e', categories: [{ id: 'wildfires' }], geometry: [] }] }).length, 0);
  assert.equal(parseNwsAlerts({ features: [{ id: 'a', properties: {}, geometry: null }] }).length, 0);
  assert.equal(parseEonet({ events: [{ id: 'e', categories: [{ id: 'severeStorms' }], geometry: [{ date: '2026-01-01T00:00:00Z', type: 'Point', coordinates: [10, 20] }] }] })[0].kind, 'storm');
});

test('event feed seeds once, then only prepends unseen events', () => {
  const layerStates = { quakes: { items: [{ id: 'quake:1', kind: 'quake', title: 'M5', lat: 1, lng: 2, time: 100 }] } };
  const seeded = seedEventFeed(layerStates);
  assert.equal(seeded.length, 1);
  const seen = new Set(seeded.map((e) => e.id));
  const again = mergeNewEvents(seeded, layerStates, seen);
  assert.equal(again.added, 0);
  const withNew = mergeNewEvents(seeded, { quakes: { items: [{ id: 'quake:2', kind: 'quake', title: 'M6', lat: 3, lng: 4, time: 200 }] } }, again.seenIds);
  assert.equal(withNew.added, 1);
  assert.equal(withNew.feed[0].id, 'quake:2');
  assert.equal(withNew.feed[0].isNew, true);
});

test('shortcuts never fire while typing, and map keys to actions', () => {
  const input = { tagName: 'INPUT' };
  assert.equal(isTypingTarget(input), true);
  assert.equal(shortcutForEvent({ key: 'f', target: input }, 11), null);
  assert.deepEqual(shortcutForEvent({ key: '?', target: { tagName: 'BODY' } }, 11), { type: 'help' });
  assert.deepEqual(shortcutForEvent({ key: 'F', target: null }, 11), { type: 'fullscreen' });
  assert.deepEqual(shortcutForEvent({ key: 'r', target: null }, 11), { type: 'reset-view' });
  assert.deepEqual(shortcutForEvent({ key: '3', target: null }, 11), { type: 'toggle-layer', index: 2 });
  assert.equal(shortcutForEvent({ key: '9', target: null }, 4), null);
  assert.equal(shortcutForEvent({ key: 'f', ctrlKey: true, target: null }, 11), null);
});
