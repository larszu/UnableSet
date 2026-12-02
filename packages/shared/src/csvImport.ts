/**
 * CSV-/Ablauf-Import: macht aus einer Tabelle eine Setlist.
 *
 * Unterstützte Formen (Header-Zeile entscheidet):
 * - BandHelper-Export oder beliebige Tabelle mit Titel-Spalte.
 * - Ablauf-CSV (`Titel;Tonart;Ending;Notizen;Danach;Sheet;Stop`): Titel sind
 *   Live-Locator-Titel. Ein nicht leeres `Danach` ergibt zusätzlich einen
 *   Programmpunkt hinter dem Song (`afterwards` bleibt am Song).
 * - Ablauf-Tabelle aus dem Google-Doc (`PROGRAMM | SONGTITEL | TONART |
 *   ARRANGEMENT`), als CSV, mit Semikolon, Tab oder `|` getrennt. Zeilen ohne
 *   Songtitel sind Programmpunkte, `ENDING:` wird aus dem Arrangement gelöst,
 *   „A + B" ergibt einen Eintrag pro Locator.
 *
 * Titel werden gegen die Live-Songs gematcht. Was nicht sicher passt, landet
 * im Import-Plan als `unsure`/`unmatched` und muss in der UI bestätigt werden
 * (`ImportResolution`). Nichts fällt still weg: Ohne Bestätigung wird so eine
 * Zeile ein (nicht spielbarer) Programmpunkt mit Warnhinweis.
 */

import { compactName } from './sheets.js';
import type { ProgramSetlistEntry, SetlistEntry, Song, SongSetlistEntry } from './types.js';

const TITLE_HEADERS = [
  'title',
  'song title',
  'name',
  'song',
  'titel',
  'songname',
  'locator',
  'songtitel',
  'songtitle',
  'song-titel',
];

/** Spalte mit dem Programmpunkt („Song 1 - OPENER", „BEGRÜSSUNG", …). */
const PROGRAM_HEADERS = ['programm', 'program', 'programmpunkt', 'ablauf', 'punkt'];

/**
 * Optionale Ablauf-Spalten → Song-Felder (Setlist-Overrides). `Sheet` =
 * Dateiname im Sheets-Ordner; `Stop` siehe unten.
 */
const FIELD_HEADERS: Record<Exclude<keyof CsvSongFields, 'stopAfter'>, string[]> = {
  musicalKey: ['tonart', 'key', 'musical key'],
  ending: ['ending', 'ende'],
  notes: ['notizen', 'notes', 'arrangement', 'hinweis', 'hinweise'],
  afterwards: ['danach', 'afterwards', 'programm danach'],
  sheet: ['sheet', 'pdf'],
};

/**
 * Spalte „Sections": Notizen pro Section, `Intro: nur Klavier | Chorus#2: leise`.
 * Schlüssel wie `sectionNoteKey` (ohne `#n` = erstes Vorkommen).
 */
const SECTION_HEADERS = ['sections', 'section-notizen', 'section notizen', 'sectionnotizen', 'abschnitte'];

/** `Intro: nur Klavier | Chorus#2: leise` → { 'Intro#1': 'nur Klavier', 'Chorus#2': 'leise' } */
export function parseSectionNotesCell(cell: string): Record<string, string> {
  const notes: Record<string, string> = {};
  for (const part of cell.split('|')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const rawKey = part.slice(0, colon).trim();
    const text = part.slice(colon + 1).trim();
    if (!rawKey) continue;
    const key = /#\d+$/.test(rawKey) ? rawKey : `${rawKey}#1`;
    notes[key] = text;
  }
  return notes;
}

/** Gegenstück zu `parseSectionNotesCell` (`#1` wird weggelassen, `|` im Text ersetzt). */
export function formatSectionNotesCell(notes: Record<string, string> | undefined): string {
  if (!notes) return '';
  return Object.entries(notes)
    .map(([key, text]) => `${key.replace(/#1$/, '')}: ${text.replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ')}`)
    .join(' | ');
}

/** Spalte „Stop": ja/x/1 → Playback hält am Songende an, nein/0 → läuft weiter. */
const STOP_HEADERS = ['stop', 'stopp', 'anhalten'];
const YES = /^(ja|j|yes|y|x|1|true|stop|stopp)$/i;
const NO = /^(nein|n|no|0|false|weiter)$/i;

export type CsvSongFields = Partial<
  Pick<Song, 'musicalKey' | 'ending' | 'notes' | 'afterwards' | 'sheet' | 'stopAfter'>
>;

export interface CsvSetlistRow {
  /** Songtitel; bei Programmpunkten der Titel des Programmpunkts. */
  title: string;
  fields: CsvSongFields;
  /** Programmpunkt ohne Song (Begrüßung, Predigt …). */
  program?: true;
  /** Programmpunkt stammt aus der `Danach`-Spalte des Songs davor. */
  derived?: true;
  /** Text der PROGRAMM-Spalte (z. B. „Song 1 - OPENER / Video"). */
  label?: string;
  /** Spalte „Sections": Notizen pro Section (Schlüssel wie `sectionNoteKey`). */
  sectionNotes?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// CSV-Grundlagen
// ---------------------------------------------------------------------------

type Delimiter = ',' | ';' | '\t' | '|' | 'auto';

/**
 * Eine CSV-Zeile in Felder zerlegen (Anführungszeichen + "" -Escapes).
 * Ohne Trenner-Angabe zählen `,` und `;` (bisheriges Verhalten).
 */
export function parseCsvLine(line: string, delimiter: Delimiter = 'auto'): string[] {
  return parseCsvRecords(line, delimiter)[0] ?? [''];
}

function isDelimiter(char: string, delimiter: Delimiter): boolean {
  return delimiter === 'auto' ? char === ',' || char === ';' : char === delimiter;
}

/**
 * Ganzen Text in Datensätze zerlegen. Zeilenumbrüche in Anführungszeichen
 * gehören zum Feld (Google-Docs-/Excel-Export mit mehrzeiligen Zellen).
 */
function parseCsvRecords(text: string, delimiter: Delimiter): string[][] {
  const records: string[][] = [];
  let fields: string[] = [];
  let current = '';
  let inQuotes = false;
  let fieldStart = true;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"' && fieldStart) {
      inQuotes = true;
      fieldStart = false;
    } else if (char === '"' && current.trim() === '') {
      // Anführungszeichen nach Leerraum („a; "b"") öffnen ebenfalls ein Feld
      inQuotes = true;
      current = '';
    } else if (isDelimiter(char, delimiter)) {
      fields.push(current);
      current = '';
      fieldStart = true;
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      fields.push(current);
      records.push(fields.map((field) => field.trim()));
      fields = [];
      current = '';
      fieldStart = true;
    } else {
      current += char;
      fieldStart = false;
    }
  }
  if (current.length > 0 || fields.length > 0 || records.length === 0) {
    fields.push(current);
    records.push(fields.map((field) => field.trim()));
  }
  return records;
}

/** Trenner aus der Header-Zeile ableiten (Tab, `|`, `;`, sonst `,`). */
function detectDelimiter(text: string): Delimiter {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? '';
  if (firstLine.includes('\t')) return '\t';
  if (firstLine.includes('|')) return '|';
  if (firstLine.includes(';')) return ';';
  if (firstLine.includes(',')) return ',';
  return 'auto';
}

function normalizeHeader(field: string): string {
  return field.trim().toLowerCase().replace(/:$/, '').replace(/\s+/g, ' ');
}

/** Datensätze ohne Leerzeilen; Markdown-Tabellen (`| a | b |`, `|---|`) bereinigt. */
function readRecords(csv: string): string[][] {
  const delimiter = detectDelimiter(csv);
  let records = parseCsvRecords(csv, delimiter).filter((cells) =>
    cells.some((cell) => cell.length > 0),
  );
  if (delimiter === '|') {
    records = records
      .filter((cells) => !cells.every((cell) => /^:?-{2,}:?$/.test(cell) || cell === ''))
      .map((cells) => {
        const trimmed = [...cells];
        if (trimmed[0] === '') trimmed.shift();
        if (trimmed[trimmed.length - 1] === '') trimmed.pop();
        return trimmed;
      });
  }
  return records;
}

/**
 * CSV → Songtitel-Liste. Mit Header-Zeile wird die Titel-Spalte erkannt
 * (title/name/song/…); ohne erkennbaren Header zählt die erste Spalte.
 */
export function parseSongTitlesFromCsv(csv: string): string[] {
  const records = readRecords(csv);
  if (records.length === 0) return [];

  const header = records[0].map(normalizeHeader);
  let titleColumn = header.findIndex((field) => TITLE_HEADERS.includes(field));
  let startRow = 1;
  if (titleColumn < 0) {
    titleColumn = 0;
    startRow = 0; // keine Header-Zeile erkannt — alles sind Daten
  }

  const titles: string[] = [];
  for (let i = startRow; i < records.length; i++) {
    const title = records[i][titleColumn];
    if (title) titles.push(title);
  }
  return titles;
}

// ---------------------------------------------------------------------------
// Ablauf-Texte zerlegen
// ---------------------------------------------------------------------------

const ENDING_RE = /(?:^|\s|\/)ENDING\s*:\s*/i;

/**
 * `ENDING:` aus einem Arrangement-Text lösen: „… / ENDING: Big Ending" →
 * notes „…", ending „Big Ending". Ohne `ENDING:` bleibt alles Notiz.
 */
export function splitEnding(text: string): { notes?: string; ending?: string } {
  const match = ENDING_RE.exec(text);
  if (!match) {
    const notes = text.trim();
    return notes ? { notes } : {};
  }
  const before = text
    .slice(0, match.index)
    .replace(/[\s/–-]+$/, '')
    .trim();
  const ending = text.slice(match.index + match[0].length).trim();
  return {
    ...(before ? { notes: before } : {}),
    ...(ending ? { ending } : {}),
  };
}

/**
 * Danach-Text („BEGRÜSSUNG – emotional begleiten, schon in G") in Titel und
 * Notizen teilen. Trenner: Gedankenstrich, „ - " oder Doppelpunkt.
 */
export function splitProgramText(text: string): { title: string; notes?: string } {
  const trimmed = text.trim();
  const match = /\s+[–—]\s+|\s+-\s+|:\s+/.exec(trimmed);
  if (!match || match.index === 0) return { title: trimmed };
  const title = trimmed.slice(0, match.index).trim();
  const notes = trimmed.slice(match.index + match[0].length).trim();
  return notes ? { title, notes } : { title };
}

/** „Song 1 - OPENER / Video" → Block 1, Zusatz „OPENER / Video". */
function parseProgramLabel(label: string | undefined): { block?: number; extra?: string } {
  if (!label) return {};
  const match = /\bsong\s*(\d{1,2})\b/i.exec(label);
  if (!match) return label.trim() ? { extra: label.trim() } : {};
  const extra = (label.slice(0, match.index) + ' ' + label.slice(match.index + match[0].length))
    .replace(/^[\s\-–—:/|]+|[\s\-–—:/|]+$/g, '')
    .trim();
  return { block: Number(match[1]), ...(extra ? { extra } : {}) };
}

/**
 * Programmpunkte, bei denen das Playback weiterläuft (Begleitung über einen
 * Auto-Loop im Song davor). Alle anderen Programmpunkte sind Lücken, vor
 * denen beim Doc-Import gestoppt wird (Begrüßung, Predigt, Abmoderation …).
 */
const CONTINUOUS_PROGRAMS = ['ubergabegebet', 'furbitte'];

export function isContinuousProgram(title: string): boolean {
  const compact = compactName(title);
  return CONTINUOUS_PROGRAMS.some((name) => compact.includes(name));
}

// ---------------------------------------------------------------------------
// Zeilen lesen
// ---------------------------------------------------------------------------

interface ParsedTable {
  rows: CsvSetlistRow[];
  hasProgramColumn: boolean;
  hasStopColumn: boolean;
}

function parseTable(csv: string): ParsedTable {
  const records = readRecords(csv);
  if (records.length === 0) return { rows: [], hasProgramColumn: false, hasStopColumn: false };
  const header = records[0].map(normalizeHeader);
  const titleColumn = header.findIndex((field) => TITLE_HEADERS.includes(field));
  const programColumn = header.findIndex((field) => PROGRAM_HEADERS.includes(field));
  if (titleColumn < 0 && programColumn < 0) {
    return {
      rows: parseSongTitlesFromCsv(csv).map((title) => ({ title, fields: {} })),
      hasProgramColumn: false,
      hasStopColumn: false,
    };
  }
  const columns = Object.entries(FIELD_HEADERS)
    .map(([field, names]) => [field, header.findIndex((name) => names.includes(name))] as const)
    .filter(([, index]) => index >= 0);
  const stopColumn = header.findIndex((name) => STOP_HEADERS.includes(name));
  const sectionColumn = header.findIndex((name) => SECTION_HEADERS.includes(name));
  const hasEndingColumn = columns.some(([field]) => field === 'ending');

  const rows: CsvSetlistRow[] = [];
  for (const cells of records.slice(1)) {
    const title = titleColumn >= 0 ? (cells[titleColumn] ?? '').trim() : '';
    const label = programColumn >= 0 ? (cells[programColumn] ?? '').trim() : '';
    const fields: CsvSongFields = {};
    for (const [field, index] of columns) {
      const value = cells[index]?.trim();
      if (value) fields[field as Exclude<keyof CsvSongFields, 'stopAfter'>] = value;
    }
    // ENDING: aus dem Arrangement lösen, wenn es keine eigene Ending-Angabe gibt
    if (fields.notes && !fields.ending) {
      const split = splitEnding(fields.notes);
      delete fields.notes;
      if (split.notes) fields.notes = split.notes;
      if (split.ending) fields.ending = split.ending;
    }
    const stop = stopColumn >= 0 ? (cells[stopColumn]?.trim() ?? '') : '';
    if (YES.test(stop)) fields.stopAfter = true;
    else if (NO.test(stop)) fields.stopAfter = false;

    if (!title) {
      if (!label) continue; // Leerzeile
      // Nur PROGRAMM gefüllt: Programmpunkt mit dem Arrangement als Notiz
      const notes = [fields.notes, fields.ending && !hasEndingColumn ? `ENDING: ${fields.ending}` : fields.ending]
        .filter(Boolean)
        .join(' / ');
      rows.push({ title: label, program: true, fields: notes ? { notes } : {} });
      continue;
    }
    const sectionNotes = sectionColumn >= 0 ? parseSectionNotesCell(cells[sectionColumn] ?? '') : {};
    rows.push({
      title,
      fields,
      ...(label ? { label } : {}),
      ...(Object.keys(sectionNotes).length > 0 ? { sectionNotes } : {}),
    });
  }

  // Ablauf-CSV ohne eigene Programmzeilen: `Danach` ergibt den Programmpunkt
  const withDerived: CsvSetlistRow[] = [];
  rows.forEach((row, index) => {
    withDerived.push(row);
    const afterwards = row.program ? undefined : row.fields.afterwards;
    if (!afterwards || rows[index + 1]?.program) return;
    const { title, notes } = splitProgramText(afterwards);
    withDerived.push({ title, program: true, derived: true, fields: notes ? { notes } : {} });
  });

  return { rows: withDerived, hasProgramColumn: programColumn >= 0, hasStopColumn: stopColumn >= 0 };
}

/**
 * CSV mit Header → Zeilen mit Titel und optionalen Ablauf-Feldern (Tonart,
 * Ending, Notizen, Danach, Sheet, Stop) sowie Programmpunkten. Ohne
 * erkennbaren Header nur Titel aus Spalte 1.
 */
export function parseSetlistRowsFromCsv(csv: string): CsvSetlistRow[] {
  return parseTable(csv).rows;
}

// ---------------------------------------------------------------------------
// Titel-Matching
// ---------------------------------------------------------------------------

/** Locator-Nummer am Titelanfang: „01.1_I have decided" → 1 / „01.1". */
const NUMBER_PREFIX_RE = /^\s*(\d{1,2})(?:\.(\d{1,2}))?\.?(?:[\s_]+|$)/;

function numberPrefix(title: string): { block: number; number: string } | undefined {
  const match = NUMBER_PREFIX_RE.exec(title);
  if (!match) return undefined;
  const block = Number(match[1]);
  return { block, number: match[2] !== undefined ? `${block}.${Number(match[2])}` : `${block}` };
}

/** Wörter für den Vergleich: klein, ohne Akzente, ohne Nummer, Klammern, „mit Chor". */
function titleWords(title: string): string[] {
  const cleaned = title
    .replace(NUMBER_PREFIX_RE, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bmit\s+chor\b/gi, ' ');
  return cleaned
    .split(/[^\p{L}\p{N}]+/u)
    .map(compactName)
    .filter((word) => word.length > 0);
}

/**
 * Bekannte Schreibweisen aus dem Ablauf → Locator-Titel (verglichen als
 * Wortfolge ohne Akzente). Nur dokumentierte Fälle, keine Vermutungen.
 */
const TITLE_ALIASES: [string, string][] = [
  ['oh holy night', 'o holy night'],
  ['hort ihr wie die engel singen', 'hort die engel'],
  ['im stall in der krippe', 'im stall'],
  ['wurdig bist nur du', 'wurdig'],
  ['dein thron hoch erhoht', 'dein thron'],
];

function applyAlias(words: string[]): string[] {
  const joined = words.join(' ');
  const alias = TITLE_ALIASES.find(([from]) => from === joined);
  return alias ? alias[1].split(' ') : words;
}

const STOP_WORDS = new Set(['der', 'die', 'das', 'und', 'the', 'of', 'to', 'a', 'i', 'in', 'du', 'mit', 'bist', 'ist', 'im', 'wie']);

/** 3 = gleich (auch per Alias), 2 = alle Locator-Wörter enthalten, 1 = unsicher, 0 = nein. */
function partScore(part: string[], song: string[]): number {
  if (song.length === 0 || part.length === 0) return 0;
  const partText = part.join(' ');
  const songText = song.join(' ');
  if (partText === songText || applyAlias(part).join(' ') === songText) return 3;
  const partSet = new Set(part);
  const songSet = new Set(song);
  if (song.every((word) => partSet.has(word)) && song.some((word) => !STOP_WORDS.has(word))) return 2;
  if (part.length >= 2 && part.every((word) => songSet.has(word))) return 2;
  const significant = song.filter((word) => !STOP_WORDS.has(word) && word.length >= 3);
  const shared = significant.filter((word) => partSet.has(word));
  if (shared.length > 0 && shared.length / Math.max(1, significant.length) >= 0.5) return 1;
  return 0;
}

interface SongKey {
  song: Song;
  words: string[];
  prefix?: { block: number; number: string };
}

/** Wie sicher ein Ablauf-Titel einem oder mehreren Locators zugeordnet ist. */
export type ImportMatch = 'exact' | 'confident' | 'unsure' | 'unmatched';

interface MatchResult {
  match: ImportMatch;
  songIds: string[];
  candidates: string[];
  reason?: string;
}

function byStart(keys: SongKey[]): SongKey[] {
  return [...keys].sort((a, b) => a.song.startBeat - b.song.startBeat);
}

function unique(ids: string[]): string[] {
  return [...new Set(ids)];
}

function matchTitle(title: string, keys: SongKey[], block: number | undefined): MatchResult {
  // 1) Titel steht genau so in Live (bisheriges Verhalten, auch „06.2_Aufruf + Gebet")
  const lower = title.trim().toLowerCase();
  const exact = keys.find((key) => key.song.title.trim().toLowerCase() === lower);
  if (exact) return { match: 'exact', songIds: [exact.song.id], candidates: [] };
  const compact = compactName(title);
  const loose = keys.filter((key) => compactName(key.song.title) === compact);
  if (loose.length === 1) return { match: 'exact', songIds: [loose[0].song.id], candidates: [] };

  // 2) Teile („A + B", „A & B") einzeln gegen die Locators
  const parts = title
    .split(/\s+[+&]\s+/)
    .map(titleWords)
    .filter((words) => words.length > 0);
  const titlePrefix = numberPrefix(title);
  let pool = keys;
  if (titlePrefix) {
    const sameNumber = keys.filter((key) => key.prefix?.number === titlePrefix.number);
    if (sameNumber.length > 0) pool = sameNumber;
  }
  const scored = parts.map((part) =>
    pool.map((key) => ({ key, score: partScore(part, key.words) })).filter((item) => item.score > 0),
  );
  const best = scored.map((items) => {
    const top = Math.max(0, ...items.map((item) => item.score));
    return { top, keys: byStart(items.filter((item) => item.score === top).map((item) => item.key)) };
  });
  const allCandidates = unique(
    byStart(scored.flat().map((item) => item.key)).map((key) => key.song.id),
  );

  // 3) Block-Nummer aus der PROGRAMM-Spalte („Song 5" ↔ Locators 05.x)
  if (block !== undefined) {
    const blockKeys = byStart(keys.filter((key) => key.prefix?.block === block));
    if (blockKeys.length > 0) {
      const blockIds = new Set(blockKeys.map((key) => key.song.id));
      const confirmed = scored.some((items) =>
        items.some((item) => item.score >= 2 && blockIds.has(item.key.song.id)),
      );
      if (confirmed) {
        return { match: 'confident', songIds: blockKeys.map((key) => key.song.id), candidates: [] };
      }
      return {
        match: 'unsure',
        songIds: [],
        candidates: unique([...blockKeys.map((key) => key.song.id), ...allCandidates]),
        reason: `Titel passt zu keinem Locator von Song ${block}`,
      };
    }
  }

  if (best.length === 0 || best.every((item) => item.top === 0)) {
    return { match: 'unmatched', songIds: [], candidates: [], reason: 'Kein passender Live-Song' };
  }
  const sure = best.every((item) => item.top >= 2 && item.keys.length === 1);
  if (sure) {
    return { match: 'confident', songIds: unique(best.map((item) => item.keys[0].song.id)), candidates: [] };
  }
  const reason = best.some((item) => item.top === 0)
    ? 'Nicht alle Teile gefunden'
    : best.some((item) => item.keys.length > 1)
      ? 'Mehrere Live-Songs möglich'
      : 'Titel weicht ab';
  return { match: 'unsure', songIds: [], candidates: allCandidates, reason };
}

// ---------------------------------------------------------------------------
// Import-Plan
// ---------------------------------------------------------------------------

export interface ImportPlanRow {
  /** Index im Plan — Schlüssel für `ImportResolution`. */
  index: number;
  kind: 'song' | 'program';
  /** Songtitel aus der Tabelle bzw. Titel des Programmpunkts. */
  title: string;
  label?: string;
  fields: CsvSongFields;
  /** Nur Songzeilen. */
  match?: ImportMatch;
  /** Zugeordnete Live-Songs (ein Eintrag pro Locator, in dieser Reihenfolge). */
  songIds: string[];
  /** Vorschläge für unsichere Zeilen (Arrangement-Reihenfolge). */
  candidates: string[];
  reason?: string;
  derived?: boolean;
  sectionNotes?: Record<string, string>;
}

export interface ImportPlan {
  rows: ImportPlanRow[];
  /** Doc-Tabelle ohne Stop-Spalte: Stopps vor Lücken-Programmpunkten ableiten. */
  inferStops: boolean;
}

/** Entscheidung für eine unsichere oder nicht gefundene Zeile. */
export type ImportResolution =
  | { action: 'songs'; songIds: string[] }
  | { action: 'program' }
  | { action: 'skip' };

export type ImportResolutions = Record<number, ImportResolution>;

/** Zeilen, die vor dem Anlegen bestätigt werden müssen. */
export function planRowsNeedingReview(plan: ImportPlan): ImportPlanRow[] {
  return plan.rows.filter(
    (row) => row.kind === 'song' && (row.match === 'unsure' || row.match === 'unmatched'),
  );
}

export function planSetlistImport(csv: string, songs: Song[]): ImportPlan {
  const table = parseTable(csv);
  const keys: SongKey[] = songs.map((song) => {
    const prefix = numberPrefix(song.title);
    return { song, words: titleWords(song.title), ...(prefix ? { prefix } : {}) };
  });
  const rows = table.rows.map((row, index): ImportPlanRow => {
    if (row.program) {
      return {
        index,
        kind: 'program',
        title: row.title,
        fields: row.fields,
        songIds: [],
        candidates: [],
        ...(row.derived ? { derived: true } : {}),
      };
    }
    const { block } = parseProgramLabel(row.label);
    const result = matchTitle(row.title, keys, block);
    return {
      index,
      kind: 'song',
      title: row.title,
      ...(row.label ? { label: row.label } : {}),
      fields: row.fields,
      match: result.match,
      songIds: result.songIds,
      candidates: result.candidates,
      ...(result.reason ? { reason: result.reason } : {}),
      ...(row.sectionNotes ? { sectionNotes: row.sectionNotes } : {}),
    };
  });
  return { rows, inferStops: table.hasProgramColumn && !table.hasStopColumn };
}

export interface CsvImportResult {
  entries: SetlistEntry[];
  /** Titel ohne sicheren Live-Song und ohne Entscheidung (als Programmpunkt mit Warnung angelegt). */
  unmatched: string[];
  /** Davon: Titel mit Vorschlägen, die nicht bestätigt wurden. */
  unsure: string[];
  /** Bewusst übersprungene Zeilen. */
  skipped: string[];
  plan: ImportPlan;
}

/** Hinweis an Platzhaltern für nicht bestätigte Zeilen. */
export const UNRESOLVED_NOTE = '⚠ Kein Live-Song zugeordnet — im Import bestätigen oder entfernen';

/** Plan + Entscheidungen → Setlist-Einträge in Ablauf-Reihenfolge. */
export function entriesFromPlan(
  plan: ImportPlan,
  songs: Song[],
  resolutions: ImportResolutions = {},
): Omit<CsvImportResult, 'plan'> {
  const known = new Set(songs.map((song) => song.id));
  const entries: SetlistEntry[] = [];
  const unmatched: string[] = [];
  const unsure: string[] = [];
  const skipped: string[] = [];
  /** Pro Planzeile die erzeugten Einträge (für die Stopp-Ableitung). */
  const groups: { row: ImportPlanRow; entries: SetlistEntry[] }[] = [];

  const programEntry = (title: string, notes: string | undefined): ProgramSetlistEntry => ({
    entryId: `imp-${entries.length}-program`,
    kind: 'program',
    title,
    ...(notes ? { notes } : {}),
  });

  for (const row of plan.rows) {
    const created: SetlistEntry[] = [];
    if (row.kind === 'program') {
      const entry = programEntry(row.title, row.fields.notes);
      entries.push(entry);
      created.push(entry);
      groups.push({ row, entries: created });
      continue;
    }

    const resolution = resolutions[row.index];
    let songIds = row.match === 'exact' || row.match === 'confident' ? row.songIds : [];
    if (resolution?.action === 'skip') {
      skipped.push(row.title);
      continue;
    }
    if (resolution?.action === 'songs') songIds = resolution.songIds;
    songIds = songIds.filter((id) => known.has(id));

    if (resolution?.action === 'program' || songIds.length === 0) {
      const notes = [row.fields.notes, row.fields.ending ? `ENDING: ${row.fields.ending}` : undefined]
        .filter(Boolean)
        .join(' / ');
      if (resolution?.action !== 'program') {
        unmatched.push(row.title);
        if (row.match === 'unsure') unsure.push(row.title);
      }
      const entry = programEntry(
        row.title,
        resolution?.action === 'program' ? notes || undefined : [UNRESOLVED_NOTE, notes].filter(Boolean).join('\n'),
      );
      entries.push(entry);
      created.push(entry);
      groups.push({ row, entries: created });
      continue;
    }

    const { extra } = parseProgramLabel(row.label);
    const { stopAfter, afterwards, notes, ...shared } = row.fields;
    const partNotes = [extra ? `[${extra}]` : undefined, notes].filter(Boolean).join(' ');
    songIds.forEach((songId, part) => {
      const last = part === songIds.length - 1;
      const overrides: CsvSongFields = { ...shared };
      if (partNotes) overrides.notes = partNotes;
      // Stop und Danach gelten für das Ende der Gruppe, Stop=nein für alle Teile
      if (stopAfter === false || (stopAfter === true && last)) overrides.stopAfter = stopAfter;
      if (afterwards && last) overrides.afterwards = afterwards;
      const entry: SongSetlistEntry = { entryId: `imp-${entries.length}-${songId}`, songId };
      if (Object.keys(overrides).length > 0) entry.overrides = overrides;
      if (row.sectionNotes) entry.sectionNotes = { ...row.sectionNotes };
      entries.push(entry);
      created.push(entry);
    });
    groups.push({ row, entries: created });
  }

  if (plan.inferStops) inferStops(groups);
  return { entries, unmatched, unsure, skipped };
}

/**
 * Doc-Tabelle ohne Stop-Spalte: Stopp nach einer Songgruppe, auf die ein
 * Lücken-Programmpunkt folgt (Begrüßung, Predigt, Abmoderation …), und nach
 * dem letzten Song. Nie vor Übergabegebet/Fürbitte (die laufen im Loop).
 */
function inferStops(groups: { row: ImportPlanRow; entries: SetlistEntry[] }[]): void {
  const isSongGroup = (group: { entries: SetlistEntry[] }) =>
    group.entries.length > 0 && group.entries.every((entry) => entry.kind !== 'program');
  const lastSongGroup = [...groups].reverse().find(isSongGroup);
  groups.forEach((group, index) => {
    if (!isSongGroup(group)) return;
    const next = groups[index + 1];
    const gapFollows =
      next !== undefined &&
      next.entries[0]?.kind === 'program' &&
      !isContinuousProgram(next.entries[0].title);
    if (!gapFollows && group !== lastSongGroup) return;
    const last = group.entries[group.entries.length - 1];
    if (last.kind === 'program') return;
    last.overrides = { ...last.overrides, stopAfter: true };
  });
}

/**
 * CSV → Setlist-Einträge. Sichere Zuordnungen werden übernommen, unsichere
 * nur mit Entscheidung (`resolutions`, Schlüssel = Planzeile); alles andere
 * wird als markierter Programmpunkt angelegt und in `unmatched` gemeldet.
 */
export function setlistFromCsv(
  csv: string,
  songs: Song[],
  resolutions: ImportResolutions = {},
): CsvImportResult {
  const plan = planSetlistImport(csv, songs);
  return { ...entriesFromPlan(plan, songs, resolutions), plan };
}
