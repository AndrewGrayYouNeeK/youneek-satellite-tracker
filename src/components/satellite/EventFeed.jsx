import React from 'react';
import { RadioTower, X } from 'lucide-react';

function formatTime(time) {
  if (!time) return '--:--Z';
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? '--:--Z' : `${date.toISOString().slice(11, 16)}Z`;
}

export default function EventFeed({ events, open, onToggle, onSelect }) {
  return (
    <aside className="absolute bottom-24 right-3 z-20 flex max-h-[46vh] w-[calc(100vw-1.5rem)] flex-col sm:bottom-28 sm:w-80" aria-label="Live event feed">
      <button type="button" onClick={onToggle} className="mb-2 flex items-center justify-between rounded-xl border border-cyan-400/20 bg-[#050a12]/90 px-4 py-2.5 font-mono text-[11px] tracking-widest text-cyan-50 shadow-2xl backdrop-blur-xl">
        <span className="flex items-center gap-2"><RadioTower className="h-4 w-4 text-cyan-300" /> LIVE EVENTS {events.length > 0 && <span className="text-cyan-100/50">({events.length})</span>}</span>
        <span className="text-cyan-100/50">{open ? 'HIDE' : 'SHOW'} · E</span>
      </button>
      {open && (
        <div className="min-h-0 overflow-y-auto rounded-xl border border-border/50 bg-card/85 p-2 shadow-2xl backdrop-blur-xl">
          {events.length === 0 ? (
            <p className="px-2 py-3 font-mono text-[11px] leading-relaxed text-muted-foreground">No events yet from the enabled feeds. New real events appear here as feeds update — nothing is simulated.</p>
          ) : events.map((event) => (
            <button key={event.id} type="button" onClick={() => onSelect(event)} className="flex w-full gap-2 rounded-lg px-2 py-2 text-left hover:bg-secondary/60">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: event.item?.color || '#22d3ee' }} />
              <span className="min-w-0">
                <span className="block truncate text-xs font-medium text-foreground">{event.isNew ? '● ' : ''}{event.title}</span>
                <span className="block font-mono text-[10px] text-muted-foreground">{formatTime(event.time)} · {event.layerLabel || event.layer || event.kind}{event.magnitude != null ? ` · M${event.magnitude}` : ''}{event.severity ? ` · ${event.severity}` : ''}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}

export function EntityInfoPanel({ entity, onClose }) {
  if (!entity) return null;
  const rows = [
    ['Type', entity.kindLabel || entity.kind],
    ['Latitude', entity.lat != null ? `${entity.lat.toFixed(3)}°` : null],
    ['Longitude', entity.lng != null ? `${entity.lng.toFixed(3)}°` : null],
    ['Callsign', entity.callsign],
    ['Registration', entity.registration],
    ['Aircraft type', entity.aircraftType],
    ['Altitude', entity.altitudeFt != null ? `${Math.round(entity.altitudeFt).toLocaleString()} ft` : null],
    ['Ground speed', entity.groundSpeedKt != null ? `${Math.round(entity.groundSpeedKt)} kt` : null],
    ['Heading', entity.headingDeg != null ? `${Math.round(entity.headingDeg)}°` : null],
    ['Vertical rate', entity.verticalRateFpm != null ? `${Math.round(entity.verticalRateFpm)} ft/min` : null],
    ['Magnitude', entity.magnitude != null ? String(entity.magnitude) : null],
    ['Depth', entity.depthKm != null ? `${entity.depthKm} km` : null],
    ['Severity', entity.severity],
    ['Area', entity.area],
    ['Headline', entity.headline],
    ['Category', entity.category],
    ['Reported by', Array.isArray(entity.sourceNames) && entity.sourceNames.length ? entity.sourceNames.join(', ') : null],
    ['Source', entity.source],
  ].filter(([, value]) => value != null && value !== '');
  return (
    <div className="absolute bottom-40 right-3 z-30 max-h-[calc(100vh-13rem)] w-72 overflow-y-auto rounded-xl border border-border/50 bg-card/90 shadow-2xl backdrop-blur-xl sm:right-16">
      <div className="flex items-start justify-between gap-2 border-b border-border/40 px-4 py-3">
        <h2 className="text-sm font-semibold leading-tight text-foreground">{entity.title || 'Entity'}</h2>
        <button type="button" onClick={onClose} className="text-muted-foreground hover:text-foreground" aria-label="Close details"><X className="h-4 w-4" /></button>
      </div>
      <dl className="space-y-2 px-4 py-3">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 text-xs"><dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="text-right font-mono text-foreground">{String(value)}</dd></div>
        ))}
      </dl>
      {entity.detailUrl && <a href={entity.detailUrl} target="_blank" rel="noreferrer" className="block px-4 pb-4 font-mono text-[11px] text-primary hover:underline">Open source record ↗</a>}
    </div>
  );
}
