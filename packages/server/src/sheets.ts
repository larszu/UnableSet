/**
 * Sheets-Ordner: PDFs (Charts/Noten), die die Sheets-View auf Tablets zeigt.
 * Der Host liest den Ordner beim Start, auf Zuruf (`refreshSheets`) und —
 * soweit das Betriebssystem es meldet — bei jeder Änderung neu. Ausgeliefert
 * wird nur, was in dieser Liste steht (Allowlist, keine Pfade aus Requests).
 */

import { watch, type FSWatcher } from 'node:fs';
import { mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { SheetFile } from '@unableset/shared';

/** Nur „normale" PDF-Dateinamen: keine versteckten Dateien, keine Pfadteile. */
export function isSheetFileName(name: string): boolean {
  return (
    /\.pdf$/i.test(name) &&
    !name.startsWith('.') &&
    !name.includes('/') &&
    !name.includes('\\') &&
    name.length <= 255
  );
}

export async function scanSheets(dir: string): Promise<SheetFile[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const sheets: SheetFile[] = [];
  for (const name of names) {
    if (!isSheetFileName(name)) continue;
    try {
      const info = await stat(join(dir, name));
      if (info.isFile()) sheets.push({ file: name, size: info.size, mtimeMs: info.mtimeMs });
    } catch {
      // zwischen readdir und stat gelöscht — ignorieren
    }
  }
  return sheets.sort((a, b) => a.file.localeCompare(b.file, 'de'));
}

export interface SheetLibrary {
  /** Liest den Ordner neu ein und meldet die Liste, wenn sie sich geändert hat. */
  refresh(): Promise<void>;
  close(): void;
}

/**
 * Hält die Liste aktuell. `onChange` kommt nur bei echten Änderungen;
 * Watcher-Ereignisse werden 300 ms gebündelt (Finder kopiert in Etappen).
 */
export function createSheetLibrary(
  dir: string,
  onChange: (sheets: SheetFile[]) => void,
  log: (message: string) => void,
): SheetLibrary {
  let lastKey = '';
  let timer: NodeJS.Timeout | null = null;
  let watcher: FSWatcher | null = null;
  let closed = false;

  const refresh = async () => {
    const sheets = await scanSheets(dir);
    const key = JSON.stringify(sheets);
    if (key !== lastKey) {
      lastKey = key;
      onChange(sheets);
    }
  };

  void mkdir(dir, { recursive: true })
    .catch((error: Error) => log(`Sheets-Ordner nicht anlegbar: ${error.message}`))
    .then(async () => {
      await refresh();
      if (closed) return;
      try {
        watcher = watch(dir, () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            timer = null;
            void refresh();
          }, 300);
        });
        watcher.on('error', (error) => log(`Sheets-Watcher: ${error.message}`));
      } catch (error) {
        log(`Sheets-Ordner wird nicht beobachtet (${error instanceof Error ? error.message : error}) — „Neu einlesen" nutzen`);
      }
    });

  return {
    refresh,
    close: () => {
      closed = true;
      if (timer) clearTimeout(timer);
      watcher?.close();
    },
  };
}
