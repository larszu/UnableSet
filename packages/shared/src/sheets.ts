/**
 * Zuordnung Song ↔ Sheet (PDF im Sheets-Ordner).
 *
 * Dateinamen von Charts sehen typischerweise so aus:
 *   `WieSchönDuBist_C_Sheet.pdf`, `IHaveDecided-HörtIhrEngel_Sheet_A.pdf`
 * Locator-Titel dagegen: `Wie schön du bist + Dein Thron hoch erhöht`.
 * Verglichen wird deshalb auf einer kompakten Form (klein, ohne Akzente,
 * nur Buchstaben/Ziffern); Tonart- und „Sheet"-Teile im Dateinamen fallen weg,
 * Medleys (`A-B`, `A+B`, `A & B`) zählen Teil für Teil.
 */

import type { SheetFile, Song } from './types.js';

/** Klein, ohne Akzente/Umlaut-Punkte, nur a–z und 0–9 (`Schön` → `schon`). */
export function compactName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Tonart-Kürzel wie `A`, `Bb`, `F#m`, `Cis`, `Es`, `Am`, `H-Dur`, `a-Moll`. */
const KEY_TOKEN = /^[a-h](b|#|is|es|s)?(m|-?moll|-?dur)?$/i;
const NOISE_TOKENS = new Set(['sheet', 'sheets', 'chart', 'charts', 'leadsheet', 'final', 'v1', 'v2', 'v3']);

/**
 * Titel-Teile eines Sheet-Dateinamens (kompakt). Medley-Trenner `-`, `+`, `&`
 * ergeben mehrere Teile; Tonart- und Füll-Tokens (getrennt durch `_` oder
 * Leerzeichen) fallen weg.
 */
export function sheetTitleParts(file: string): string[] {
  const base = file.replace(/\.pdf$/i, '');
  const kept = base
    .split(/[_\s]+/)
    .filter((token) => token.length > 0)
    .filter((token) => !KEY_TOKEN.test(token) && !NOISE_TOKENS.has(token.toLowerCase()));
  return kept
    .join(' ')
    .split(/\s*[-+&]\s*|\s+und\s+/i)
    .map(compactName)
    .filter((part) => part.length >= 4);
}

/**
 * Wie gut passt ein Sheet zu einem Titel? 0 = gar nicht. Gezählt werden die
 * Zeichen der Sheet-Teile, die im Titel vorkommen (oder den Titel enthalten).
 */
export function sheetMatchScore(title: string, file: string): number {
  const compactTitle = compactName(title);
  if (compactTitle.length === 0) return 0;
  let score = 0;
  for (const part of sheetTitleParts(file)) {
    if (compactTitle.includes(part)) score += part.length;
    else if (part.includes(compactTitle)) score += compactTitle.length;
  }
  return score;
}

/** Bestes Sheet für einen Titel (eindeutig), sonst `undefined`. */
export function matchSheet(title: string, sheets: readonly SheetFile[]): string | undefined {
  let best: string | undefined;
  let bestScore = 0;
  let tie = false;
  for (const sheet of sheets) {
    const score = sheetMatchScore(title, sheet.file);
    if (score > bestScore) {
      best = sheet.file;
      bestScore = score;
      tie = false;
    } else if (score > 0 && score === bestScore) {
      tie = true;
    }
  }
  return tie ? undefined : best;
}

/**
 * Sheet eines (aufgelösten) Songs: ausdrückliche Zuordnung zuerst (`''` =
 * keins), sonst automatisch über den Titel. Eine Zuordnung auf eine Datei,
 * die es nicht mehr gibt, zählt als keine.
 */
export function sheetForSong(
  song: Song,
  sheets: readonly SheetFile[],
  songs: readonly Song[] = [],
): SheetFile | undefined {
  if (song.sheet !== undefined) {
    return song.sheet === '' ? undefined : sheets.find((sheet) => sheet.file === song.sheet);
  }
  const file = autoSheetFile(song, sheets, songs);
  return file ? sheets.find((sheet) => sheet.file === file) : undefined;
}

/**
 * Block-Nummer eines nummerierten Titels: `04.2_Würdig` → `4`,
 * `05.3. Wie schön du bist` → `5`, `07_Macht hoch die Tür 2` → `7`.
 */
export function songBlockNumber(title: string): number | undefined {
  const match = /^\s*(\d+)(?:\.\d+)*\.?(?=[\s_.-]|$)/.exec(title);
  return match ? Number.parseInt(match[1], 10) : undefined;
}

/**
 * Automatische Zuordnung: zuerst über den eigenen Titel; findet sich nichts,
 * erbt ein Song-Teil (`04.2_Würdig`) das Sheet eines anderen Teils desselben
 * Blocks (`04.1_Im Stall`) — Medley-Teile stehen meist im selben Chart.
 */
export function autoSheetFile(
  song: Pick<Song, 'id' | 'title'>,
  sheets: readonly SheetFile[],
  songs: readonly Pick<Song, 'id' | 'title'>[] = [],
): string | undefined {
  const own = matchSheet(song.title, sheets);
  if (own) return own;
  const block = songBlockNumber(song.title);
  if (block === undefined) return undefined;
  for (const other of songs) {
    if (other.id === song.id || songBlockNumber(other.title) !== block) continue;
    const inherited = matchSheet(other.title, sheets);
    if (inherited) return inherited;
  }
  return undefined;
}

/** URL, unter der der Host ein Sheet ausliefert (mit Cache-Buster). */
export function sheetUrl(sheet: SheetFile): string {
  return `/api/sheets/${encodeURIComponent(sheet.file)}?v=${Math.round(sheet.mtimeMs)}`;
}
