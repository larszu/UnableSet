/**
 * Kleine Helfer, um einzelne Setlist-Einträge zu ändern (Setlist-Editor und
 * Probemodus in der Performance-Ansicht). Gespeichert wird immer die ganze
 * Setlist über `setlistUpdate` — der Host persistiert sie in setlists.json.
 */

import {
  isProgramEntry,
  sectionNoteKey,
  type ProgramSetlistEntry,
  type Section,
  type Setlist,
  type SetlistEntry,
  type Song,
} from '@unableset/shared';
import { send } from './ws.js';

function updateEntry(setlist: Setlist, entryId: string, mutate: (entry: SetlistEntry) => SetlistEntry): void {
  send({
    type: 'setlistUpdate',
    setlist: {
      ...setlist,
      entries: setlist.entries.map((entry) => (entry.entryId === entryId ? mutate(entry) : entry)),
    },
  });
}

/** Override am Song-Eintrag setzen; leerer Text entfernt ihn (Wert aus Live gilt wieder). */
export function setSongOverride(
  setlist: Setlist,
  entryId: string,
  key: 'description' | 'notes' | 'ending' | 'afterwards' | 'musicalKey',
  value: string,
): void {
  updateEntry(setlist, entryId, (entry) => {
    if (isProgramEntry(entry)) return entry;
    const overrides = { ...entry.overrides };
    const text = value.trim();
    if (text) overrides[key] = text;
    else delete overrides[key];
    return { ...entry, overrides };
  });
}

export function setProgramField(
  setlist: Setlist,
  entryId: string,
  key: 'title' | 'notes',
  value: string,
): void {
  updateEntry(setlist, entryId, (entry) => {
    if (!isProgramEntry(entry)) return entry;
    const next: ProgramSetlistEntry = { ...entry, [key]: value.trim() };
    if (!next.notes) delete next.notes;
    return next;
  });
}

/**
 * Notiz für eine Section an einem Eintrag setzen (rein, ohne Senden). Leerer
 * Text: Eintrag entfernen, außer die Section hat eine Vorgabe aus Live
 * (`{…}` im Namen) — dann bewusst leer speichern, damit sie ausgeblendet bleibt.
 */
export function withSectionNote(entry: SetlistEntry, liveSong: Song, section: Section, value: string): SetlistEntry {
  if (isProgramEntry(entry)) return entry;
  const key = sectionNoteKey(liveSong, section);
  const liveDefault = liveSong.sections.find((candidate) => candidate.id === section.id)?.note;
  const notes = { ...entry.sectionNotes };
  const text = value.trim();
  if (text || liveDefault) notes[key] = text;
  else delete notes[key];
  const next: SetlistEntry = { ...entry, sectionNotes: notes };
  if (Object.keys(notes).length === 0) delete next.sectionNotes;
  return next;
}

export function setSectionNote(
  setlist: Setlist,
  entryId: string,
  liveSong: Song,
  section: Section,
  value: string,
): void {
  updateEntry(setlist, entryId, (entry) => withSectionNote(entry, liveSong, section, value));
}
