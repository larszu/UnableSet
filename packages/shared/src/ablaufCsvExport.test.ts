import { describe, expect, it } from 'vitest';
import { setlistToAblaufCsv } from './ablaufCsvExport.js';
import { parseSectionNotesCell, setlistFromCsv } from './csvImport.js';
import type { Setlist, SetlistEntry, Song } from './types.js';

function song(id: string, title: string, startBeat: number): Song {
  return { id, title, tags: [], startBeat, lengthBeats: 32, sections: [], autoplayNext: true, stopAfter: false };
}

const songs = [
  song('a@0', '01.1_I have decided', 0),
  song('b@32', '01.2 Hört die Engel', 32),
  song('c@64', '02_O holy Night', 64),
];

const setlist: Setlist = {
  id: 'ablauf:ablauf.csv',
  name: 'Ablauf',
  entries: [
    { entryId: 'e1', songId: 'a@0', overrides: { musicalKey: 'A-Dur', notes: 'Cinematischer Ton; dann „Cut"' } },
    {
      entryId: 'e2',
      songId: 'b@32',
      overrides: { ending: 'Big Ending', stopAfter: true, afterwards: 'BEGRÜSSUNG – emotional begleiten' },
      sectionNotes: { 'Intro#1': 'nur Klavier', 'Chorus#2': 'leise | ohne Drums' },
    },
    { entryId: 'p1', kind: 'program', title: 'BEGRÜSSUNG', notes: 'emotional begleiten\nzweite Zeile' },
    { entryId: 'e3', songId: 'c@64', overrides: { stopAfter: false, sheet: 'OhHolyNight.pdf' } },
    { entryId: 'p2', kind: 'program', title: 'PREDIGT' },
  ],
};

/** Vergleich ohne entryIds (die vergibt der Import neu). */
function shape(entries: SetlistEntry[]) {
  return entries.map(({ entryId: _entryId, ...rest }) => rest);
}

describe('Ablauf-CSV zurückschreiben', () => {
  it('Export → Import ergibt dieselbe Setlist (Overrides, Programmpunkte, Section-Notizen)', () => {
    const csv = setlistToAblaufCsv(setlist, songs);
    const imported = setlistFromCsv(csv, songs);
    expect(imported.unmatched).toEqual([]);
    const expected = shape(setlist.entries).map((entry) =>
      'sectionNotes' in entry && entry.sectionNotes
        ? { ...entry, sectionNotes: { ...entry.sectionNotes, 'Chorus#2': 'leise / ohne Drums' } }
        : entry,
    );
    expect(shape(imported.entries)).toEqual(expected);
  });

  it('kein doppelter Programmpunkt aus „Danach", keine abgeleiteten Stopps', () => {
    const csv = setlistToAblaufCsv(setlist, songs);
    const imported = setlistFromCsv(csv, songs);
    expect(imported.entries.filter((entry) => entry.kind === 'program')).toHaveLength(2);
    expect(imported.entries[0]).not.toHaveProperty('overrides.stopAfter');
  });

  it('Kopfzeile und Quoting', () => {
    const csv = setlistToAblaufCsv(setlist, songs);
    expect(csv.split('\n')[0]).toBe('"Programm";"Titel";"Tonart";"Ending";"Notizen";"Danach";"Sheet";"Stop";"Sections"');
    expect(csv).toContain('"Cinematischer Ton; dann „Cut"""');
  });

  it('Sections-Zelle lesen', () => {
    expect(parseSectionNotesCell('Intro: nur Klavier | Chorus#2: leise: wirklich | kaputt')).toEqual({
      'Intro#1': 'nur Klavier',
      'Chorus#2': 'leise: wirklich',
    });
  });
});
