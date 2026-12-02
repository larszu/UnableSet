import type { ViewTab } from './store.js';

/** Hauptnavigation; einzelne Tabs lassen sich in den Settings deaktivieren. */
export const TABS: { id: ViewTab; label: string }[] = [
  { id: 'performance', label: 'Performance' },
  { id: 'setlist', label: 'Setlist' },
  { id: 'sheets', label: 'Sheets' },
  { id: 'lyrics', label: 'Lyrics' },
  { id: 'mixer', label: 'Mixer' },
  { id: 'canvas', label: 'Canvas' },
  { id: 'settings', label: 'Settings' },
];
