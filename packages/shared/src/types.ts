/**
 * Zentrales Datenmodell — Single Source of Truth für Host und Clients.
 * Alle Beat-Angaben sind in Ableton-Beats (Viertelnoten, `song_time`).
 */

export type SongId = string;

export interface MidiNoteMessage {
  type: 'noteOn' | 'noteOff' | 'cc' | 'programChange';
  channel: number;
  data1: number;
  data2?: number;
}

export interface MidiSysexMessage {
  type: 'sysex';
  bytes: number[];
}

export type MidiMessage = MidiNoteMessage | MidiSysexMessage;

export type OscArgValue = number | string | boolean;

export interface OscMessage {
  address: string;
  args?: OscArgValue[];
}

export interface SectionLoop {
  enabled: boolean;
  count?: number | 'infinite';
  mode: 'standard' | 'full';
}

export interface Section {
  id: string;
  name: string;
  startBeat: number;
  lengthBeats: number;
  color?: string;
  loop?: SectionLoop;
  guideTracks?: string[];
  /**
   * Notiz zur Section („nur Klavier", „2x"). Vorgabe aus `{…}` im Locator-
   * bzw. Clip-Namen; die Setlist (`sectionNotes`) hat Vorrang.
   */
  note?: string;
}

/** Zeitlich verankerte Lyric-Zeile (aus MIDI-Clips auf Lyrics-Tracks). */
export interface TimedLyricLine {
  /** Absolute Position in Beats (Clip-Start im Arrangement). */
  beat: number;
  text: string;
}

export interface Song {
  id: SongId;
  title: string;
  description?: string;
  tags: string[];
  color?: string;
  notes?: string;
  /** Lyrics/Chords als Text; Zeilen mit führendem "." werden als Akkordzeile gerendert. */
  lyrics?: string;
  /** Beat-synchronisierte Lyrics aus MIDI-Clips (Tracks namens "Lyrics…"). */
  timedLyrics?: TimedLyricLine[];
  startBeat: number;
  lengthBeats: number;
  bpm?: number;
  timeSig?: [number, number];
  sections: Section[];
  autoplayNext: boolean;
  stopAfter: boolean;
  preRollBars?: number;
  transpose?: number;
  /** Tonart für die Anzeige (z. B. „A-Dur", „H-Dur + Ton F"). */
  musicalKey?: string;
  /** Hinweis zum Songende (z. B. „Big Ending", „runterfahren"). */
  ending?: string;
  /**
   * Was nach dem Song im Ablauf kommt (z. B. „BEGRÜSSUNG – emotional begleiten,
   * schon in G"). Wird zum Songende hin groß eingeblendet.
   */
  afterwards?: string;
  /**
   * Zugeordnetes Sheet (Dateiname im Sheets-Ordner). Fehlt das Feld, wird
   * über den Titel automatisch zugeordnet; `''` heißt ausdrücklich „kein Sheet".
   */
  sheet?: string;
  midiOnEnter?: MidiMessage[];
  oscOnEnter?: OscMessage[];
  skip?: boolean;
}

export type SetlistEntryKind = 'song' | 'program';

/** Setlist-Eintrag mit Live-Song (Standard; `kind` fehlt in alten Setlists). */
export interface SongSetlistEntry {
  entryId: string;
  kind?: 'song';
  songId: SongId;
  overrides?: Partial<Song>;
  /**
   * Notizen pro Section, Schlüssel aus `sectionNoteKey` („Chorus#2"). Ein
   * leerer Text blendet eine Vorgabe aus dem Locator aus.
   */
  sectionNotes?: Record<string, string>;
  setGroup?: string;
}

/**
 * Programmpunkt ohne Playback (Begrüßung, Predigt, Übergabegebet …): steht im
 * Ablauf, ist aber nie spielbar, nie Sprungziel und zählt nicht zur Dauer.
 */
export interface ProgramSetlistEntry {
  entryId: string;
  kind: 'program';
  songId?: undefined;
  overrides?: undefined;
  title: string;
  notes?: string;
  setGroup?: string;
}

export type SetlistEntry = SongSetlistEntry | ProgramSetlistEntry;

export function isProgramEntry(entry: SetlistEntry | undefined): entry is ProgramSetlistEntry {
  return entry?.kind === 'program';
}

export function isSongEntry(entry: SetlistEntry | undefined): entry is SongSetlistEntry {
  return entry !== undefined && entry.kind !== 'program';
}

/** „TITEL – Notizen" eines Programmpunkts (Text für den DANACH-Hinweis). */
export function programEntryText(entry: ProgramSetlistEntry): string {
  const title = entry.title.trim();
  const notes = entry.notes?.trim();
  return notes ? (title ? `${title} – ${notes}` : notes) : title;
}

/**
 * DANACH-Text eines Song-Eintrags: das Song-Feld `afterwards`, sonst die
 * direkt folgenden Programmpunkte der Setlist.
 */
export function afterwardsForEntry(
  entries: SetlistEntry[],
  entryId: string | undefined,
  song: Song | undefined,
): string | undefined {
  const own = song?.afterwards?.trim();
  if (own) return own;
  const index = entryId ? entries.findIndex((entry) => entry.entryId === entryId) : -1;
  if (index < 0) return undefined;
  const texts: string[] = [];
  for (let i = index + 1; i < entries.length; i++) {
    const entry = entries[i];
    if (!isProgramEntry(entry)) break;
    const text = programEntryText(entry);
    if (text) texts.push(text);
  }
  return texts.length > 0 ? texts.join(' · ') : undefined;
}

/**
 * Setlist aus Datei/Client bereinigen: alte Einträge ohne `kind` sind Songs,
 * Programmpunkte brauchen einen Titel (Text), kaputte Einträge fallen weg.
 */
export function normalizeSetlistEntries(entries: unknown): SetlistEntry[] {
  if (!Array.isArray(entries)) return [];
  const result: SetlistEntry[] = [];
  for (const raw of entries as Record<string, unknown>[]) {
    if (!raw || typeof raw !== 'object' || typeof raw.entryId !== 'string') continue;
    if (raw.kind === 'program') {
      const entry: ProgramSetlistEntry = {
        entryId: raw.entryId,
        kind: 'program',
        title: typeof raw.title === 'string' ? raw.title : '',
      };
      if (typeof raw.notes === 'string' && raw.notes) entry.notes = raw.notes;
      if (typeof raw.setGroup === 'string') entry.setGroup = raw.setGroup;
      result.push(entry);
    } else if (typeof raw.songId === 'string') {
      // Unbekannte `kind`-Werte als Song behandeln, solange ein Song dranhängt
      const entry = { ...(raw as unknown as SongSetlistEntry) };
      if (raw.kind !== undefined && raw.kind !== 'song') delete entry.kind;
      result.push(entry);
    }
  }
  return result;
}

export interface Setlist {
  id: string;
  name: string;
  /** Songs dürfen mehrfach vorkommen — Identität über entryId. */
  entries: SetlistEntry[];
  /** „Gig hat mehrere Sets": Gruppierung der Einträge. */
  sets?: { name: string; entryIds: string[] }[];
  showPreset?: string;
  /**
   * Automatisch aus einer Ablauf-CSV im Datenordner übernommen. Ändert sich
   * die Datei (anderer Hash), wird die Setlist neu importiert; sonst bleiben
   * Änderungen aus der App erhalten.
   */
  source?: { file: string; hash: string };
}

export interface TransportState {
  isPlaying: boolean;
  isRecording: boolean;
  positionBeats: number;
  bar: number;
  beat: number;
  bpm: number;
  timeSig: [number, number];
  currentSongId?: SongId;
  currentSectionId?: string;
  queuedSongId?: SongId;
  queuedSectionId?: string;
}

export type JumpMode = 'quantized' | 'endOfSection' | 'endOfSong' | 'dynamic' | 'manual';

export const JUMP_MODES: JumpMode[] = ['quantized', 'endOfSection', 'endOfSong', 'dynamic', 'manual'];

export type ViewRole = 'md' | 'musician' | 'singer' | 'crew' | 'solo';

/** Roh-Daten eines Ableton-Locators (Cue Point), wie von der Bridge geliefert. */
export interface CuePoint {
  name: string;
  timeBeats: number;
  /**
   * Index in Lives eigener `cue_points`-Liste. Die Bridge sortiert nach Zeit,
   * Live nicht zwingend — Sprünge (`cue_point/jump`) brauchen diesen Index.
   */
  index?: number;
}

export interface BridgeStatus {
  kind: 'osc';
  connected: boolean;
  remoteAddress: string;
  remotePort: number;
  liveVersion?: string;
  lastHeartbeatAt?: number;
}

/** Ableton-Track im Mixer (Auszug des Live Object Model). */
export interface TrackInfo {
  index: number;
  name: string;
  /** 0..1 (Live-Mixer-Skala) */
  volume: number;
  mute: boolean;
  solo: boolean;
}

/** Geplanter Sprung (Queue) — Song und optional Section. */
export interface QueuedJump {
  songId: SongId;
  /** Eintrag in der aktiven Setlist, falls über die Setlist gecuet. */
  entryId?: string;
  sectionId?: string;
  /**
   * „Nächster Takt": springt an der nächsten Taktgrenze, egal welcher
   * Jump-Modus gilt und auch aus einem +LOOPFULL-Loop heraus.
   */
  atNextBar?: true;
}

/** Zustand der Setlist-/Jump-Engine des Hosts. */
export interface EngineState {
  jumpMode: JumpMode;
  safeMode: boolean;
  preRollBars: number;
  hidePlayed: boolean;
  /**
   * In den Settings deaktivierte Tabs (z. B. `lyrics`). Gilt für alle
   * Geräte und wird in `settings.json` im Datenordner gespeichert.
   */
  hiddenViews: string[];
  queued?: QueuedJump;
  /** Aktiver Eintrag der Setlist (bestimmt „nächster Song" bei Autoplay). */
  currentEntryId?: string;
  playedEntryIds: string[];
  /** Section-Loop aktiv? (Ableton-Loop-Bracket um die Section gelegt) */
  loopSectionId?: string;
}

/** Status eines gespiegelten Backup-Rigs (M6-Redundanz). */
export interface MirrorTargetStatus {
  address: string;
  port: number;
  connected: boolean;
  /** Zuletzt gemessene Positions-Abweichung zum Haupt-Rig (Beats). */
  driftBeats?: number;
  /** Anzahl automatischer Drift-Korrekturen seit Start. */
  corrections: number;
}

/** Fernsteuer-Aktion (MIDI-Mapping, OSC-Remote, Canvas-Buttons). */
export type RemoteActionName =
  | 'play'
  | 'stop'
  | 'continue'
  | 'nextSong'
  | 'prevSong'
  | 'jumpNow';

export interface MidiMappingInfo {
  event: 'noteOn' | 'cc' | 'programChange';
  channel: number;
  data1: number;
  threshold?: number;
  action: RemoteActionName;
}

/** Zustand des MIDI-Subsystems (Hardware optional). */
export interface MidiState {
  /** Hardware-Modul geladen und Input geöffnet? */
  available: boolean;
  inputName?: string;
  mappings: MidiMappingInfo[];
  /** Learn-Modus aktiv für diese Aktion (wartet auf das nächste Event). */
  learning?: RemoteActionName;
  /** Zuletzt empfangenes Event (Anzeige beim Lernen). */
  lastEvent?: { status: number; data1: number; data2: number };
}

/** Registrierte Live-Projektdatei (Multi-File-Workflow). */
export interface ProjectFileInfo {
  name: string;
  path: string;
}

/** PDF im Sheets-Ordner des Hosts (Noten/Charts für die Sheets-View). */
export interface SheetFile {
  /** Dateiname (ohne Pfad) — zugleich die ID. */
  file: string;
  size: number;
  /** Änderungszeit; Clients hängen sie als Cache-Buster an die URL. */
  mtimeMs: number;
}

/** Uhrzeit-basierte Aktion („um 20:00 → Play"). */
export interface ClockRule {
  id: string;
  /** "HH:MM" (lokale Zeit des Hosts) */
  at: string;
  action: 'play' | 'stop' | 'continue' | 'nextSong';
  enabled: boolean;
}

/** Vollständiger Host-Zustand — geht als Snapshot an jeden (re)verbundenen Client. */
export interface HostState {
  serverVersion: string;
  bridge: BridgeStatus;
  transport: TransportState;
  songs: Song[];
  setlists: Setlist[];
  activeSetlistId: string;
  engine: EngineState;
  tracks: TrackInfo[];
  clockRules: ClockRule[];
  mirrors: MirrorTargetStatus[];
  midi: MidiState;
  projects: ProjectFileInfo[];
  /** PDFs im Sheets-Ordner (`<data-dir>/sheets` bzw. `--sheets-dir`). */
  sheets: SheetFile[];
  /** Geteilter Key-Value-Store für Canvas-Scripte (shared()/setShared()). */
  shared: Record<string, string | number | boolean>;
}

export const INITIAL_MIDI: MidiState = { available: false, mappings: [] };

export const INITIAL_TRANSPORT: TransportState = {
  isPlaying: false,
  isRecording: false,
  positionBeats: 0,
  bar: 1,
  beat: 1,
  bpm: 120,
  timeSig: [4, 4],
};

export const INITIAL_ENGINE: EngineState = {
  jumpMode: 'quantized',
  safeMode: false,
  preRollBars: 0,
  hidePlayed: false,
  hiddenViews: [],
  playedEntryIds: [],
};

/**
 * Stabiler Schlüssel für Section-Notizen: Name plus wievieltes Vorkommen im
 * Song („Chorus#2"). Übersteht neu geladene Locators und verschobene Songs,
 * anders als die Section-ID (Index bzw. Startbeat).
 */
export function sectionNoteKey(song: Pick<Song, 'sections'>, section: Pick<Section, 'id' | 'name'>): string {
  const name = section.name.trim().toLowerCase();
  let occurrence = 0;
  for (const candidate of song.sections) {
    if (candidate.name.trim().toLowerCase() === name) occurrence += 1;
    if (candidate.id === section.id) break;
  }
  return `${section.name.trim()}#${Math.max(1, occurrence)}`;
}

/** Wendet Setlist-Overrides auf einen Song an (Projekt bleibt unangetastet). */
export function songWithOverrides(song: Song, entry: SetlistEntry | undefined): Song {
  if (!isSongEntry(entry) || (!entry.overrides && !entry.sectionNotes)) return song;
  const merged: Song = { ...song };
  for (const [key, value] of Object.entries(entry.overrides ?? {})) {
    if (value !== undefined) {
      (merged as unknown as Record<string, unknown>)[key] = value;
    }
  }
  const notes = entry.sectionNotes;
  if (notes && Object.keys(notes).length > 0) {
    merged.sections = song.sections.map((section) => {
      const note = notes[sectionNoteKey(song, section)];
      if (note === undefined) return section;
      const next = { ...section };
      if (note.trim()) next.note = note.trim();
      else delete next.note;
      return next;
    });
  }
  return merged;
}
