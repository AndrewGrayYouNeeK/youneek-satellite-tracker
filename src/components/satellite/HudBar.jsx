import React, { useEffect, useState } from 'react';
import { Activity, HelpCircle, Layers, Satellite, Wifi, WifiOff } from 'lucide-react';

export default function HudBar({ activeLayerCount, entityCount, connection, viewMode, onToggleView, onShowHelp }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const online = connection === 'online';
  return (
    <header className="absolute inset-x-0 top-0 z-30 flex h-11 items-center gap-3 border-b border-cyan-400/20 bg-[#04070d]/90 px-3 font-mono text-[11px] text-cyan-100/80 backdrop-blur-xl">
      <div className="flex min-w-0 items-center gap-2">
        <Satellite className="h-4 w-4 shrink-0 text-cyan-300" />
        <span className="truncate font-semibold tracking-widest text-cyan-50">STARLIT TRACKER™</span>
        <span className="hidden text-cyan-100/40 lg:inline">by YouNeeK™</span>
      </div>
      <div className="mx-auto flex items-center gap-3 sm:gap-4">
        <span title="Coordinated Universal Time (Zulu)">{now.toISOString().slice(11, 19)}Z</span>
        <span className={`hidden items-center gap-1.5 sm:flex ${online ? 'text-emerald-300' : 'text-red-300'}`}>
          {online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
          {online ? 'LINK UP' : 'OFFLINE'}
        </span>
        <span className="hidden items-center gap-1.5 md:flex" title="Active layers">
          <Layers className="h-3.5 w-3.5 text-cyan-300" /> {activeLayerCount} LAYERS
        </span>
        <span className="flex items-center gap-1.5" title="Entities currently plotted">
          <Activity className="h-3.5 w-3.5 text-cyan-300" /> {entityCount.toLocaleString()} ENT
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <div className="flex overflow-hidden rounded border border-cyan-400/30" role="group" aria-label="View mode">
          <button type="button" onClick={() => viewMode !== 'globe' && onToggleView()} className={`px-2 py-1 ${viewMode === 'globe' ? 'bg-cyan-400/20 text-cyan-50' : 'text-cyan-100/60'}`} aria-pressed={viewMode === 'globe'}>3D</button>
          <button type="button" onClick={() => viewMode !== 'map' && onToggleView()} className={`px-2 py-1 ${viewMode === 'map' ? 'bg-cyan-400/20 text-cyan-50' : 'text-cyan-100/60'}`} aria-pressed={viewMode === 'map'}>2D</button>
        </div>
        <button type="button" onClick={onShowHelp} className="rounded border border-cyan-400/30 p-1.5 text-cyan-100/70 hover:bg-cyan-400/10" aria-label="Keyboard shortcuts (?)" title="Keyboard shortcuts (?)">
          <HelpCircle className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
