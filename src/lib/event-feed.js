// Builds the live event feed from real layer snapshots. The first snapshot
// seeds the feed with the most recent real events; later polls only prepend
// events whose ids have never been seen, so the feed is an honest stream of
// newly observed events — not a regenerated list.

export function eventFromItem(item, layerLabel) {
  return {
    id: item.id,
    kind: item.kind,
    layer: item.layer || null,
    layerLabel: layerLabel || item.layerLabel || item.layer || '',
    title: item.title,
    lat: item.lat,
    lng: item.lng,
    time: item.time || null,
    magnitude: item.magnitude ?? null,
    severity: item.severity ?? null,
    item,
  };
}

export function seedEventFeed(layerStates, cap = 60) {
  const events = [];
  for (const [layerKey, state] of Object.entries(layerStates || {})) {
    if (!state?.items) continue;
    for (const item of state.items) events.push({ ...eventFromItem(item), layer: layerKey });
  }
  events.sort((a, b) => (b.time || 0) - (a.time || 0));
  return events.slice(0, cap);
}

export function mergeNewEvents(previousFeed, layerStates, seenIds, cap = 60) {
  const fresh = [];
  const nextSeen = new Set(seenIds);
  for (const [layerKey, state] of Object.entries(layerStates || {})) {
    if (!state?.items) continue;
    for (const item of state.items) {
      if (nextSeen.has(item.id)) continue;
      nextSeen.add(item.id);
      fresh.push({ ...eventFromItem(item), layer: layerKey, isNew: true });
    }
  }
  if (fresh.length === 0) return { feed: previousFeed, seenIds: nextSeen, added: 0 };
  fresh.sort((a, b) => (b.time || 0) - (a.time || 0));
  const feed = [...fresh, ...(previousFeed || []).map((event) => ({ ...event, isNew: false }))].slice(0, cap);
  return { feed, seenIds: nextSeen, added: fresh.length };
}
