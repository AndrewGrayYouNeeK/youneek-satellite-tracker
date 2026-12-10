import React, { useState } from 'react';
import { AlertCircle, ChevronDown, ChevronUp, Loader2, Search } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { SATELLITE_GROUPS } from '@/lib/satellite-data';
import { FEED_LAYERS, formatUpdated } from '@/lib/feed-client';
import { FEED_SOURCES } from '@/lib/feeds';

function LayerRow({ index, label, color, active, count, loading, error, source, fetchedAt, note, onToggle, onRetry }) {
  return (
    <div className="rounded-lg px-3 py-2.5 hover:bg-secondary/50">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <span className="w-2.5 shrink-0 text-center font-mono text-[10px] text-muted-foreground">{index + 1}</span>
          <div className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: active ? color : 'transparent', border: `2px solid ${color}`, boxShadow: active ? `0 0 8px ${color}40` : 'none' }} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-medium text-foreground">{label}</span>
              {loading && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
              {error && <AlertCircle className="h-3 w-3 shrink-0 text-destructive" />}
            </div>
            <span className="block truncate font-mono text-[10px] text-muted-foreground">
              {error ? 'Feed unavailable' : loading ? 'Loading…' : count != null ? `${count.toLocaleString()} plotted` : 'Off'}
            </span>
          </div>
        </div>
        <Switch checked={active} onCheckedChange={onToggle} className="scale-75 shrink-0" aria-label={`Toggle ${label}`} />
      </div>
      {active && (
        <div className="ml-9 mt-1 font-mono text-[10px] leading-relaxed text-muted-foreground">
          <div>Source: {source}</div>
          <div>Updated: {fetchedAt ? `${formatUpdated(fetchedAt)} UTC` : '—'}</div>
          {note && <div className="text-cyan-100/40">{note}</div>}
          {error && (
            <div className="flex items-center gap-2 text-destructive">
              <span>{error}</span>
              {onRetry && <button type="button" onClick={onRetry} className="font-semibold text-primary hover:underline">Retry</button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function LayerRail({
  activeGroups, onToggleGroup, satelliteCounts, loading, loadErrors, totalCount,
  searchQuery, onSearchChange, searchResults, onSelectSearchResult, onRetryGroup,
  feedState, onToggleFeed, onRetryFeed, satelliteFetchedAt,
}) {
  const [open, setOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 640);
  let index = -1;
  const nextIndex = () => { index += 1; return index; };

  return (
    <div data-view-obstruction="panel" className="absolute left-3 top-14 z-20 flex max-h-[calc(100vh-9rem)] w-[calc(100vw-1.5rem)] flex-col sm:w-72">
      <button type="button" onClick={() => setOpen((v) => !v)} className="pointer-events-auto mb-2 flex items-center justify-between rounded-xl border border-cyan-400/20 bg-[#050a12]/90 px-4 py-2.5 font-mono text-[11px] tracking-widest text-cyan-50 shadow-2xl backdrop-blur-xl sm:hidden">
        LAYERS {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>
      <div className={`${open ? 'flex' : 'hidden'} min-h-0 flex-col gap-2 overflow-y-auto sm:flex`}>
        <div className="rounded-xl border border-border/50 bg-card/85 p-3 shadow-2xl backdrop-blur-xl">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input type="text" placeholder="Search satellites…" value={searchQuery} onChange={(e) => onSearchChange(e.target.value)} className="w-full rounded-lg border border-border/50 bg-secondary/50 py-2 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50" />
          </div>
          {searchResults.length > 0 && (
            <div className="mt-2 max-h-40 space-y-0.5 overflow-y-auto">
              {searchResults.map((sat, i) => (
                <button key={`${sat.name}-${sat.group}-${i}`} onClick={() => onSelectSearchResult(sat)} className="w-full rounded-md px-2 py-1.5 text-left hover:bg-secondary/60">
                  <span className="block truncate text-xs font-medium text-foreground">{sat.name}</span>
                  <span className="text-[10px] text-muted-foreground">{SATELLITE_GROUPS[sat.group]?.label || sat.group}</span>
                </button>
              ))}
            </div>
          )}
          <p className="mt-2 font-mono text-[10px] text-primary">{totalCount.toLocaleString()} satellites tracked · CelesTrak TLE via Worker</p>
        </div>

        <div className="rounded-xl border border-border/50 bg-card/85 p-2 shadow-2xl backdrop-blur-xl">
          <p className="px-2 pb-1 pt-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">Layers · press 1–9</p>
          {Object.entries(SATELLITE_GROUPS).map(([key, group]) => (
            <LayerRow key={key} index={nextIndex()} label={group.label} color={group.color} active={activeGroups.includes(key)} count={activeGroups.includes(key) ? (satelliteCounts[key] || 0) : null} loading={loading[key]} error={loadErrors[key]} source="CelesTrak (via /api/tle)" fetchedAt={satelliteFetchedAt?.[key] || null} note={null} onToggle={() => onToggleGroup(key)} onRetry={() => onRetryGroup?.(key)} />
          ))}
          {Object.entries(FEED_LAYERS).map(([key, layer]) => {
            const state = feedState[key] || {};
            return (
              <LayerRow key={key} index={nextIndex()} label={layer.label} color={layer.color} active={Boolean(state.enabled)} count={state.enabled ? (state.items?.length ?? 0) : null} loading={state.loading} error={state.error} source={FEED_SOURCES[key].source} fetchedAt={state.fetchedAt} note={state.note} onToggle={() => onToggleFeed(key)} onRetry={() => onRetryFeed?.(key)} />
            );
          })}
        </div>
      </div>
    </div>
  );
}
