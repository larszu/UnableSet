/**
 * Automatischer Ablauf-Import: Liegt im Datenordner (oder im Live-Projekt-
 * ordner darüber) eine CSV namens `ablauf*.csv` mit Spalte „Titel", wird sie
 * ohne Import-Dialog zur Setlist. Unbekannte Titel werden – wie beim
 * manuellen Import ohne Entscheidung – markierte Programmpunkte.
 *
 * Beide Richtungen: Änderungen in der App schreibt der Host in die CSV zurück
 * (`writeAblaufCsv`, Original vorher nach `csv-backup/`). Ändert jemand die
 * Datei von außen (anderer Inhalt als zuletzt gelesen/geschrieben), gewinnt
 * die CSV und die Setlist wird neu gebaut.
 */

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  parseCsvLine,
  parseSetlistRowsFromCsv,
  setlistFromCsv,
  setlistToAblaufCsv,
  type Setlist,
  type Song,
} from '@unableset/shared';

const ABLAUF_FILE = /^ablauf.*\.csv$/i;
/** Kopfzeile muss eine Titel-Spalte haben (der Parser nähme sonst Spalte 1). */
const TITLE_HEADER = /^(titel|title|songtitel|song)$/i;

function hasTitleHeader(csv: string): boolean {
  const header = csv.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  return parseCsvLine(header).some((cell) => TITLE_HEADER.test(cell.trim()));
}

export interface AblaufCsvFile {
  path: string;
  /** Dateiname — Schlüssel der Setlist (`ablauf:<name>`). */
  file: string;
  csv: string;
  hash: string;
}

/** Ordner, in denen gesucht wird: Datenordner und der Projektordner darüber. */
export function ablaufSearchDirs(dataDir: string): string[] {
  const parent = dirname(dataDir);
  const hasLiveSet = (() => {
    try {
      return readdirSync(parent).some((name) => name.toLowerCase().endsWith('.als'));
    } catch {
      return false;
    }
  })();
  return hasLiveSet && parent !== dataDir ? [dataDir, parent] : [dataDir];
}

export function findAblaufCsvFiles(dirs: string[]): AblaufCsvFile[] {
  const files: AblaufCsvFile[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      if (!ABLAUF_FILE.test(name) || seen.has(name.toLowerCase())) continue;
      const path = join(dir, name);
      try {
        if (!statSync(path).isFile()) continue;
        const csv = readFileSync(path, 'utf8');
        // Nur Dateien mit Titel-Spalte und mindestens einer Zeile
        if (!hasTitleHeader(csv) || parseSetlistRowsFromCsv(csv).length === 0) continue;
        seen.add(name.toLowerCase());
        files.push({ path, file: name, csv, hash: createHash('sha1').update(csv).digest('hex') });
      } catch {
        // unlesbar → überspringen, beim nächsten Scan erneut versuchen
      }
    }
  }
  return files;
}

/** `ablauf-heiligabend-2026.csv` → „Ablauf Heiligabend 2026". */
export function ablaufSetlistName(file: string): string {
  const stem = basename(file).replace(/\.csv$/i, '');
  const words = stem.split(/[-_\s]+/).filter(Boolean);
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') || 'Ablauf';
}

export function ablaufSetlistId(file: string): string {
  return `ablauf:${file.toLowerCase()}`;
}

export interface AblaufSyncResult {
  setlists: Setlist[];
  activeSetlistId: string;
  /** Neu angelegte oder neu importierte Setlists (für Log/Persistenz). */
  changed: { setlist: Setlist; unmatched: string[]; reimported: boolean }[];
}

/**
 * Gleicht die gefundenen CSVs mit den Setlists ab. Rein funktional, damit
 * testbar; Persistieren und Broadcasten übernimmt der Host.
 */
export function syncAblaufSetlists(
  files: AblaufCsvFile[],
  songs: Song[],
  setlists: Setlist[],
  activeSetlistId: string,
): AblaufSyncResult {
  // Ohne Songs aus Live kann nichts zugeordnet werden — später erneut
  if (songs.length === 0) return { setlists, activeSetlistId, changed: [] };
  let nextSetlists = setlists;
  let nextActive = activeSetlistId;
  const changed: AblaufSyncResult['changed'] = [];

  for (const file of files) {
    const id = ablaufSetlistId(file.file);
    const existing = nextSetlists.find((setlist) => setlist.id === id);
    if (existing?.source?.hash === file.hash) continue;

    const result = setlistFromCsv(file.csv, songs, {});
    if (result.entries.length === 0) continue;
    const setlist: Setlist = {
      id,
      name: existing?.name ?? ablaufSetlistName(file.file),
      entries: result.entries,
      source: { file: file.file, hash: file.hash },
    };
    if (existing) {
      nextSetlists = nextSetlists.map((candidate) => (candidate.id === id ? setlist : candidate));
    } else {
      nextSetlists = [...nextSetlists, setlist];
      // Erste Übernahme: aktivieren, solange nur die Standard-Liste aktiv ist
      if (nextActive === 'default') nextActive = id;
    }
    changed.push({ setlist, unmatched: result.unmatched, reimported: existing !== undefined });
  }
  return { setlists: nextSetlists, activeSetlistId: nextActive, changed };
}

function hashOf(text: string): string {
  return createHash('sha1').update(text).digest('hex');
}

function timestamp(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

export type AblaufWriteResult =
  | { status: 'written'; path: string; hash: string; backup?: string }
  | { status: 'unchanged'; path: string; hash: string }
  /** Datei wurde von außen geändert und noch nicht eingelesen — nicht überschreiben. */
  | { status: 'conflict'; path: string }
  | { status: 'missing' };

/**
 * Setlist mit `source` zurück in ihre Ablauf-CSV schreiben. Vor dem ersten
 * Überschreiben pro Datei und Host-Lauf wird das Original nach
 * `<dataDir>/csv-backup/<name>.<Zeitstempel>.csv` kopiert (Unterordner, damit
 * die Kopie nicht selbst als Ablauf eingelesen wird).
 */
export function writeAblaufCsv(
  dataDir: string,
  setlist: Setlist,
  songs: Song[],
  backedUp: Set<string>,
): AblaufWriteResult {
  const source = setlist.source;
  if (!source) return { status: 'missing' };
  const file = findAblaufCsvFiles(ablaufSearchDirs(dataDir)).find((candidate) => candidate.file === source.file);
  if (!file) return { status: 'missing' };
  if (file.hash !== source.hash) return { status: 'conflict', path: file.path };

  const csv = setlistToAblaufCsv(setlist, songs);
  const hash = hashOf(csv);
  if (hash === file.hash) return { status: 'unchanged', path: file.path, hash };

  let backup: string | undefined;
  if (!backedUp.has(file.path)) {
    const backupDir = join(dataDir, 'csv-backup');
    mkdirSync(backupDir, { recursive: true });
    backup = join(backupDir, `${file.file.replace(/\.csv$/i, '')}.${timestamp()}.csv`);
    copyFileSync(file.path, backup);
    backedUp.add(file.path);
  }
  // Atomar: erst tmp (passt nicht auf ablauf*.csv), dann umbenennen
  const tmp = join(dirname(file.path), `.${file.file}.tmp`);
  writeFileSync(tmp, csv, 'utf8');
  renameSync(tmp, file.path);
  return { status: 'written', path: file.path, hash, ...(backup ? { backup } : {}) };
}
