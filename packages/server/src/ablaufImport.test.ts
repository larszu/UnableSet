import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Setlist, Song } from '@unableset/shared';
import {
  ablaufSearchDirs,
  ablaufSetlistName,
  findAblaufCsvFiles,
  syncAblaufSetlists,
  writeAblaufCsv,
} from './ablaufImport.js';

function song(id: string, title: string, startBeat: number): Song {
  return { id, title, tags: [], startBeat, lengthBeats: 32, sections: [], autoplayNext: true, stopAfter: false };
}

const songs = [song('intro@0', '01_Intro', 0), song('outro@64', '02_Outro', 64)];
const defaultSetlist: Setlist = { id: 'default', name: 'Alle Songs', entries: [] };

const CSV = [
  '"Titel";"Tonart";"Ending";"Notizen";"Danach";"Sheet";"Stop"',
  '"01_Intro";"A-Dur";"Big Ending";"leise starten";"BEGRÜSSUNG – emotional begleiten";"";"ja"',
  '"02_Outro";"G-Dur";"";"";"";"";""',
].join('\n');

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'unableset-ablauf-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('Ablauf-CSV automatisch übernehmen', () => {
  it('findet ablauf*.csv mit Titel-Spalte im Datenordner und im Projektordner', () => {
    const project = tempDir();
    writeFileSync(join(project, 'Gottesdienst.als'), '');
    const dataDir = join(project, 'UnableSet');
    mkdirSync(dataDir);
    writeFileSync(join(dataDir, 'ablauf-heiligabend-2026.csv'), CSV);
    writeFileSync(join(project, 'Ablauf_Probe.csv'), CSV);
    writeFileSync(join(dataDir, 'ablauf-kaputt.csv'), 'nur;irgendwas\n1;2');
    writeFileSync(join(dataDir, 'songs.csv'), CSV);

    const dirsFound = ablaufSearchDirs(dataDir);
    expect(dirsFound).toEqual([dataDir, project]);
    const files = findAblaufCsvFiles(dirsFound).map((file) => file.file);
    expect(files).toEqual(['ablauf-heiligabend-2026.csv', 'Ablauf_Probe.csv']);
  });

  it('ohne Live-Set im Ordner darüber wird nur der Datenordner durchsucht', () => {
    const dataDir = join(tempDir(), 'data');
    mkdirSync(dataDir);
    expect(ablaufSearchDirs(dataDir)).toEqual([dataDir]);
  });

  it('Name aus dem Dateinamen', () => {
    expect(ablaufSetlistName('ablauf-heiligabend-2026.csv')).toBe('Ablauf Heiligabend 2026');
  });

  it('legt die Setlist mit Programmpunkten an und aktiviert sie', () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, 'ablauf-heiligabend-2026.csv'), CSV);
    const files = findAblaufCsvFiles([dataDir]);
    const result = syncAblaufSetlists(files, songs, [defaultSetlist], 'default');

    expect(result.changed).toHaveLength(1);
    const setlist = result.setlists.find((candidate) => candidate.id === result.activeSetlistId)!;
    expect(setlist.name).toBe('Ablauf Heiligabend 2026');
    expect(setlist.source?.file).toBe('ablauf-heiligabend-2026.csv');
    expect(setlist.entries.map((entry) => entry.kind ?? 'song')).toEqual(['song', 'program', 'song']);
  });

  it('gleiche Datei: Änderungen aus der App bleiben erhalten', () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, 'ablauf.csv'), CSV);
    const first = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist], 'default');
    const imported = first.setlists[1];
    const edited: Setlist = { ...imported, name: 'Umbenannt', entries: imported.entries.slice(0, 1) };

    const second = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist, edited], 'other');
    expect(second.changed).toEqual([]);
    expect(second.setlists[1]).toBe(edited);
    expect(second.activeSetlistId).toBe('other');
  });

  it('geänderte Datei: neu importieren, Namen und aktive Setlist behalten', () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, 'ablauf.csv'), CSV);
    const first = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist], 'default');
    const renamed: Setlist = { ...first.setlists[1], name: 'Heiligabend' };

    writeFileSync(join(dataDir, 'ablauf.csv'), CSV.split('\n').slice(0, 2).join('\n'));
    const second = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist, renamed], 'default');
    expect(second.changed).toHaveLength(1);
    expect(second.changed[0].reimported).toBe(true);
    expect(second.setlists[1].name).toBe('Heiligabend');
    expect(second.setlists[1].entries.map((entry) => entry.kind ?? 'song')).toEqual(['song', 'program']);
    expect(second.activeSetlistId).toBe('default');
  });

  it('ohne Songs aus Live passiert nichts (später erneut)', () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, 'ablauf.csv'), CSV);
    const result = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), [], [defaultSetlist], 'default');
    expect(result.changed).toEqual([]);
    expect(result.setlists).toEqual([defaultSetlist]);
  });
});

describe('Ablauf-CSV zurückschreiben', () => {
  function importOnce(dataDir: string) {
    const result = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist], 'default');
    return result.setlists[1];
  }

  it('schreibt Änderungen zurück, sichert das Original einmal, liest die eigene Datei nicht neu ein', () => {
    const dataDir = tempDir();
    const path = join(dataDir, 'ablauf.csv');
    writeFileSync(path, CSV);
    const imported = importOnce(dataDir);
    const backedUp = new Set<string>();

    const edited: Setlist = {
      ...imported,
      entries: imported.entries.map((entry) =>
        entry.kind !== 'program' && entry.songId === 'intro@0'
          ? { ...entry, overrides: { ...entry.overrides, notes: 'neu aus der App' }, sectionNotes: { 'Intro#1': 'leise' } }
          : entry,
      ),
    };
    const first = writeAblaufCsv(dataDir, edited, songs, backedUp);
    expect(first.status).toBe('written');
    const written = readFileSync(path, 'utf8');
    expect(written).toContain('neu aus der App');
    expect(written).toContain('Intro: leise');

    // Original liegt unverändert im Backup-Ordner (nicht als Ablauf erkannt)
    const backups = readdirSync(join(dataDir, 'csv-backup'));
    expect(backups).toHaveLength(1);
    expect(readFileSync(join(dataDir, 'csv-backup', backups[0]), 'utf8')).toBe(CSV);
    expect(findAblaufCsvFiles(ablaufSearchDirs(dataDir)).map((file) => file.file)).toEqual(['ablauf.csv']);

    // Mit aktualisiertem Hash: kein Neuimport der eigenen Änderung
    const synced: Setlist = { ...edited, source: { ...edited.source!, hash: first.status === 'written' ? first.hash : '' } };
    const sync = syncAblaufSetlists(findAblaufCsvFiles([dataDir]), songs, [defaultSetlist, synced], synced.id);
    expect(sync.changed).toEqual([]);

    // Zweites Schreiben: kein weiteres Backup
    const again = writeAblaufCsv(
      dataDir,
      { ...synced, name: 'egal', entries: synced.entries.slice(0, 2) },
      songs,
      backedUp,
    );
    expect(again.status).toBe('written');
    expect(readdirSync(join(dataDir, 'csv-backup'))).toHaveLength(1);
  });

  it('von außen geänderte Datei wird nicht überschrieben', () => {
    const dataDir = tempDir();
    const path = join(dataDir, 'ablauf.csv');
    writeFileSync(path, CSV);
    const imported = importOnce(dataDir);
    writeFileSync(path, `${CSV}\n"02_Outro";"";"";"extern";"";"";""`);

    const result = writeAblaufCsv(dataDir, imported, songs, new Set());
    expect(result.status).toBe('conflict');
    expect(readFileSync(path, 'utf8')).toContain('extern');
    expect(existsSync(join(dataDir, 'csv-backup'))).toBe(false);
  });

  it('ohne Quelle oder Datei passiert nichts', () => {
    const dataDir = tempDir();
    expect(writeAblaufCsv(dataDir, defaultSetlist, songs, new Set()).status).toBe('missing');
  });
});
