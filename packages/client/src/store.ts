import { create } from 'zustand';
import {
  INITIAL_ENGINE,
  INITIAL_MIDI,
  INITIAL_TRANSPORT,
  isProgramEntry,
  isSongEntry,
  songWithOverrides,
  type BridgeStatus,
  type ClockRule,
  type EngineState,
  type MidiState,
  type MirrorTargetStatus,
  type ProjectFileInfo,
  type ServerMessage,
  type Setlist,
  type SetlistEntry,
  type SongSetlistEntry,
  type SheetFile,
  type Song,
  type TrackInfo,
  type TransportState,
} from '@unableset/shared';

export type ConnectionState = 'connecting' | 'open' | 'closed';
export type ViewTab =
  | 'performance'
  | 'setlist'
  | 'sheets'
  | 'lyrics'
  | 'mixer'
  | 'canvas'
  | 'settings';

/** Pro Gerät gespeicherte, unkritische Präferenzen (localStorage). */
interface LocalPrefs {
  view: ViewTab;
  locked: boolean;
  ttsEnabled: boolean;
  /** Setlist neben/unter der Performance-Ansicht (Standard: an). */
  performanceSetlist: boolean;
  /** Probemodus: Notizen in der Performance-Ansicht per Klick bearbeiten. */
  rehearsalMode: boolean;
}

const DEFAULT_PREFS: LocalPrefs = {
  view: 'performance',
  locked: false,
  ttsEnabled: false,
  performanceSetlist: true,
  rehearsalMode: false,
};

const PREFS_KEY = 'unableset-prefs';

function loadPrefs(): LocalPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<LocalPrefs>) };
  } catch {
    // localStorage kann fehlen (Private Mode) — Defaults reichen
  }
  return { ...DEFAULT_PREFS };
}

function savePrefs(prefs: LocalPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // unkritisch
  }
}

interface AppState {
  connection: ConnectionState;
  latencyMs: number | null;
  serverVersion: string | null;
  bridge: BridgeStatus | null;
  transport: TransportState;
  /** performance.now() when the last transport update arrived (for extrapolation). */
  transportAt: number;
  songs: Song[];
  setlists: Setlist[];
  activeSetlistId: string;
  engine: EngineState;
  tracks: TrackInfo[];
  clockRules: ClockRule[];
  mirrors: MirrorTargetStatus[];
  midi: MidiState;
  projects: ProjectFileInfo[];
  sheets: SheetFile[];
  shared: Record<string, string | number | boolean>;

  view: ViewTab;
  locked: boolean;
  ttsEnabled: boolean;
  performanceSetlist: boolean;
  rehearsalMode: boolean;
  /** Setlist-Bearbeiten (Reihenfolge, Einträge) — startet immer gesperrt, nicht gespeichert. */
  setlistEditing: boolean;

  setConnection(connection: ConnectionState): void;
  setLatency(latencyMs: number): void;
  applyServerMessage(message: ServerMessage): void;
  setView(view: ViewTab): void;
  setLocked(locked: boolean): void;
  setTtsEnabled(enabled: boolean): void;
  setPerformanceSetlist(enabled: boolean): void;
  setRehearsalMode(enabled: boolean): void;
  setSetlistEditing(editing: boolean): void;
}

const prefs = loadPrefs();

export const useAppStore = create<AppState>((set) => ({
  connection: 'connecting',
  latencyMs: null,
  serverVersion: null,
  bridge: null,
  transport: INITIAL_TRANSPORT,
  transportAt: 0,
  songs: [],
  setlists: [],
  activeSetlistId: 'default',
  engine: INITIAL_ENGINE,
  tracks: [],
  clockRules: [],
  mirrors: [],
  midi: INITIAL_MIDI,
  projects: [],
  sheets: [],
  shared: {},

  view: prefs.view,
  locked: prefs.locked,
  ttsEnabled: prefs.ttsEnabled,
  performanceSetlist: prefs.performanceSetlist,
  rehearsalMode: prefs.rehearsalMode,
  setlistEditing: false,

  setConnection: (connection) => set({ connection }),
  setLatency: (latencyMs) => set({ latencyMs }),

  applyServerMessage: (message) => {
    switch (message.type) {
      case 'snapshot':
        set({
          serverVersion: message.state.serverVersion,
          bridge: message.state.bridge,
          transport: message.state.transport,
          transportAt: performance.now(),
          songs: message.state.songs,
          setlists: message.state.setlists,
          activeSetlistId: message.state.activeSetlistId,
          engine: message.state.engine,
          tracks: message.state.tracks,
          clockRules: message.state.clockRules,
          mirrors: message.state.mirrors,
          midi: message.state.midi,
          projects: message.state.projects,
          // ältere Hosts kennen keine Sheets
          sheets: message.state.sheets ?? [],
          shared: message.state.shared,
        });
        break;
      case 'transport':
        set({ transport: message.transport, transportAt: performance.now() });
        break;
      case 'songs':
        set({ songs: message.songs });
        break;
      case 'setlists':
        set({ setlists: message.setlists, activeSetlistId: message.activeSetlistId });
        break;
      case 'engine':
        set({ engine: message.engine });
        break;
      case 'tracks':
        set({ tracks: message.tracks });
        break;
      case 'clockRules':
        set({ clockRules: message.rules });
        break;
      case 'bridge':
        set({ bridge: message.bridge });
        break;
      case 'mirrors':
        set({ mirrors: message.mirrors });
        break;
      case 'midi':
        set({ midi: message.midi });
        break;
      case 'projects':
        set({ projects: message.projects });
        break;
      case 'sheets':
        set({ sheets: message.sheets });
        break;
      case 'shared':
        set({ shared: message.values });
        break;
      case 'pong':
        break;
    }
  },

  setView: (view) => {
    set({ view });
    persistPrefs();
  },
  setLocked: (locked) => {
    set({ locked });
    persistPrefs();
  },
  setTtsEnabled: (ttsEnabled) => {
    set({ ttsEnabled });
    persistPrefs();
  },
  setPerformanceSetlist: (performanceSetlist) => {
    set({ performanceSetlist });
    persistPrefs();
  },
  setRehearsalMode: (rehearsalMode) => {
    set({ rehearsalMode });
    persistPrefs();
  },
  setSetlistEditing: (setlistEditing) => set({ setlistEditing }),
}));

// ---------------------------------------------------------------------------
// Abgeleitete Selektoren
// ---------------------------------------------------------------------------

export function selectActiveSetlist(state: AppState): Setlist | undefined {
  return state.setlists.find((setlist) => setlist.id === state.activeSetlistId);
}

export function selectSongById(state: AppState, songId: string | undefined): Song | undefined {
  return songId ? state.songs.find((song) => song.id === songId) : undefined;
}

/** Song eines Eintrags inkl. Overrides; Programmpunkte haben keinen Song. */
export function resolveEntry(state: AppState, entry: SetlistEntry): Song | undefined {
  if (!isSongEntry(entry)) return undefined;
  const song = selectSongById(state, entry.songId);
  return song ? songWithOverrides(song, entry) : undefined;
}

/** Nächster spielbarer Song-Eintrag nach `entryId` (Programmpunkte übersprungen). */
export function selectNextSongEntry(
  state: AppState,
  entryId: string | undefined,
): { entry: SongSetlistEntry; song: Song } | undefined {
  const entries = selectActiveSetlist(state)?.entries ?? [];
  const index = entryId ? entries.findIndex((entry) => entry.entryId === entryId) : -1;
  for (let i = index + 1; i < entries.length; i++) {
    const entry = entries[i];
    const song = resolveEntry(state, entry);
    if (isSongEntry(entry) && song && song.skip !== true) return { entry, song };
  }
  return undefined;
}

export function selectCurrentEntry(state: AppState): SetlistEntry | undefined {
  const setlist = selectActiveSetlist(state);
  return setlist?.entries.find((entry) => entry.entryId === state.engine.currentEntryId);
}

/**
 * Verbleibende Beats: Rest des aktuellen Songs + alle folgenden spielbaren
 * Einträge. Steht die Setlist auf einem Programmpunkt, zählen alle Songs danach.
 */
export function selectRemainingBeats(state: AppState): number {
  const setlist = selectActiveSetlist(state);
  if (!setlist) return 0;
  const currentIndex = setlist.entries.findIndex(
    (entry) => entry.entryId === state.engine.currentEntryId,
  );
  if (currentIndex < 0) return 0;
  const onProgram = isProgramEntry(setlist.entries[currentIndex]);

  let remaining = 0;
  const currentSong = selectSongById(state, state.transport.currentSongId);
  if (currentSong && !onProgram) {
    remaining += Math.max(
      0,
      currentSong.startBeat + currentSong.lengthBeats - state.transport.positionBeats,
    );
  }
  for (let i = currentIndex + 1; i < setlist.entries.length; i++) {
    const entry = setlist.entries[i];
    const song = resolveEntry(state, entry);
    if (song && song.skip !== true && !state.engine.playedEntryIds.includes(entry.entryId)) {
      remaining += song.lengthBeats;
    }
  }
  return remaining;
}

export function selectTotalBeats(state: AppState): number {
  const setlist = selectActiveSetlist(state);
  if (!setlist) return 0;
  return setlist.entries.reduce((sum, entry) => {
    const song = resolveEntry(state, entry);
    return song && song.skip !== true ? sum + song.lengthBeats : sum;
  }, 0);
}

function persistPrefs(): void {
  const { view, locked, ttsEnabled, performanceSetlist, rehearsalMode } = useAppStore.getState();
  savePrefs({ view, locked, ttsEnabled, performanceSetlist, rehearsalMode });
}
