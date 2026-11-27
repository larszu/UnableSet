/**
 * BandHelper-/CSV-Import: extrahiert Songtitel aus einem CSV-Export
 * (BandHelper „Songs/Setlists exportieren" oder beliebige Tabelle mit einer
 * Titel-Spalte). Titel werden anschließend wie beim Plaintext-Import gegen
 * die Ableton-Songs gematcht.
 */

import type { SetlistEntry, Song } from './types.js';

const TITLE_HEADERS = ['title', 'song title', 'name', 'song', 'titel', 'songname', 'locator'];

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

/** Spalte „Stop": ja/x/1 → Playback hält am Songende an, nein/0 → läuft weiter. */
const STOP_HEADERS = ['stop', 'stopp', 'anhalten'];
const YES = /^(ja|j|yes|y|x|1|true|stop|stopp)$/i;
const NO = /^(nein|n|no|0|false|weiter)$/i;

export type CsvSongFields = Partial<
  Pick<Song, 'musicalKey' | 'ending' | 'notes' | 'afterwards' | 'sheet' | 'stopAfter'>
>;

export interface CsvSetlistRow {
  title: string;
  fields: CsvSongFields;
}

/** Eine CSV-Zeile in Felder zerlegen (Anführungszeichen + "" -Escapes). */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',' || char === ';') {
      fields.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields.map((field) => field.trim());
}

/**
 * CSV → Songtitel-Liste. Mit Header-Zeile wird die Titel-Spalte erkannt
 * (title/name/song/…); ohne erkennbaren Header zählt die erste Spalte.
 */
export function parseSongTitlesFromCsv(csv: string): string[] {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];

  const header = parseCsvLine(lines[0]).map((field) => field.toLowerCase());
  let titleColumn = header.findIndex((field) => TITLE_HEADERS.includes(field));
  let startRow = 1;
  if (titleColumn < 0) {
    titleColumn = 0;
    startRow = 0; // keine Header-Zeile erkannt — alles sind Daten
  }

  const titles: string[] = [];
  for (let i = startRow; i < lines.length; i++) {
    const title = parseCsvLine(lines[i])[titleColumn];
    if (title) titles.push(title);
  }
  return titles;
}

/**
 * CSV mit Header → Zeilen mit Titel und optionalen Ablauf-Feldern (Tonart,
 * Ending, Notizen, Danach). Ohne erkennbaren Header nur Titel aus Spalte 1.
 */
export function parseSetlistRowsFromCsv(csv: string): CsvSetlistRow[] {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];
  const header = parseCsvLine(lines[0]).map((field) => field.toLowerCase());
  const titleColumn = header.findIndex((field) => TITLE_HEADERS.includes(field));
  if (titleColumn < 0) {
    return parseSongTitlesFromCsv(csv).map((title) => ({ title, fields: {} }));
  }
  const columns = Object.entries(FIELD_HEADERS)
    .map(([field, names]) => [field, header.findIndex((name) => names.includes(name))] as const)
    .filter(([, index]) => index >= 0);
  const stopColumn = header.findIndex((name) => STOP_HEADERS.includes(name));

  const rows: CsvSetlistRow[] = [];
  for (const line of lines.slice(1)) {
    const cells = parseCsvLine(line);
    const title = cells[titleColumn];
    if (!title) continue;
    const fields: CsvSongFields = {};
    for (const [field, index] of columns) {
      const value = cells[index]?.trim();
      if (value) fields[field as Exclude<keyof CsvSongFields, 'stopAfter'>] = value;
    }
    const stop = stopColumn >= 0 ? cells[stopColumn]?.trim() ?? '' : '';
    if (YES.test(stop)) fields.stopAfter = true;
    else if (NO.test(stop)) fields.stopAfter = false;
    rows.push({ title, fields });
  }
  return rows;
}

/**
 * CSV → Setlist-Einträge. Titel werden wie beim Plaintext-Import gematcht
 * (case-insensitiv); Ablauf-Spalten landen als Overrides am Eintrag.
 */
export function setlistFromCsv(
  csv: string,
  songs: Song[],
): { entries: SetlistEntry[]; unmatched: string[] } {
  const byTitle = new Map(songs.map((song) => [song.title.trim().toLowerCase(), song]));
  const entries: SetlistEntry[] = [];
  const unmatched: string[] = [];
  for (const row of parseSetlistRowsFromCsv(csv)) {
    const song = byTitle.get(row.title.trim().toLowerCase());
    if (!song) {
      unmatched.push(row.title);
      continue;
    }
    const entry: SetlistEntry = { entryId: `imp-${entries.length}-${song.id}`, songId: song.id };
    if (Object.keys(row.fields).length > 0) entry.overrides = { ...row.fields };
    entries.push(entry);
  }
  return { entries, unmatched };
}
