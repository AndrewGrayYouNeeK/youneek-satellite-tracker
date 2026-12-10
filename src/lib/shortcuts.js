// Keyboard shortcuts. Pure so they can be unit-tested, and guarded so they
// never fire while the user is typing in search or any other text field.

export function isTypingTarget(target) {
  if (!target) return false;
  const tag = typeof target.tagName === 'string' ? target.tagName.toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return target.isContentEditable === true;
}

export const SHORTCUT_HELP = [
  { keys: '?', action: 'Show / hide this help' },
  { keys: 'F', action: 'Toggle fullscreen' },
  { keys: 'R', action: 'Reset the globe / map view' },
  { keys: 'V', action: 'Toggle 3D globe / 2D map' },
  { keys: 'E', action: 'Toggle the live event feed' },
  { keys: '1–9', action: 'Toggle layers in the order shown in the Layers panel' },
  { keys: 'Esc', action: 'Close panels / exit AR' },
];

// layerCount is the number of toggleable layers, in panel order.
export function shortcutForEvent(event, layerCount = 0) {
  if (!event || typeof event.key !== 'string') return null;
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  if (isTypingTarget(event.target)) return null;

  if (event.key === '?') return { type: 'help' };
  switch (event.key.toLowerCase()) {
    case 'f': return { type: 'fullscreen' };
    case 'r': return { type: 'reset-view' };
    case 'v': return { type: 'toggle-view' };
    case 'e': return { type: 'toggle-events' };
    case 'escape': return { type: 'escape' };
    default: break;
  }
  if (/^[1-9]$/.test(event.key)) {
    const index = Number(event.key) - 1;
    if (index < layerCount) return { type: 'toggle-layer', index };
  }
  return null;
}
