import React from 'react';
import { X } from 'lucide-react';
import { SHORTCUT_HELP } from '@/lib/shortcuts';

export default function HelpOverlay({ open, onClose }) {
  if (!open) return null;
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
      <div className="w-full max-w-sm rounded-xl border border-cyan-400/25 bg-[#050a12]/95 p-5 font-mono shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-widest text-cyan-50">KEYBOARD SHORTCUTS</h2>
          <button type="button" onClick={onClose} className="text-cyan-100/60 hover:text-cyan-50" aria-label="Close help"><X className="h-4 w-4" /></button>
        </div>
        <ul className="space-y-2">
          {SHORTCUT_HELP.map(({ keys, action }) => (
            <li key={keys} className="flex items-center justify-between gap-4 text-xs">
              <kbd className="rounded border border-cyan-400/30 bg-cyan-400/10 px-2 py-0.5 text-cyan-100">{keys}</kbd>
              <span className="text-right text-cyan-100/70">{action}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[10px] leading-relaxed text-cyan-100/40">Shortcuts never fire while typing in search. Every layer uses real data only; each layer lists its source and last-updated time in the Layers panel.</p>
      </div>
    </div>
  );
}
