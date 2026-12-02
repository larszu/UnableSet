import { describe, expect, it } from 'vitest';
import {
  afterwardsForEntry,
  normalizeSetlistEntries,
  sectionNoteKey,
  songWithOverrides,
  type SetlistEntry,
  type Song,
} from './types.js';

const song: Song = {
  id: 'a', title: 'A', tags: [], startBeat: 0, lengthBeats: 8, sections: [], autoplayNext: true, stopAfter: false,
};

describe('normalizeSetlistEntries', () => {
  it('alte Einträge ohne kind bleiben Songs, Programmpunkte überleben den Round-Trip', () => {
    const raw = JSON.parse(JSON.stringify([
      { entryId: '1', songId: 'a', overrides: { notes: 'x' } },
      { entryId: '2', kind: 'program', title: 'PREDIGT', notes: 'n' },
      { entryId: '3', kind: 'program' },
      { entryId: '4' },
      'kaputt',
    ]));
    expect(normalizeSetlistEntries(raw)).toEqual([
      { entryId: '1', songId: 'a', overrides: { notes: 'x' } },
      { entryId: '2', kind: 'program', title: 'PREDIGT', notes: 'n' },
      { entryId: '3', kind: 'program', title: '' },
    ]);
  });
});

describe('afterwardsForEntry', () => {
  const entries: SetlistEntry[] = [
    { entryId: 's', songId: 'a' },
    { entryId: 'p', kind: 'program', title: 'BEGRÜSSUNG', notes: 'emotional begleiten' },
    { entryId: 't', songId: 'a' },
  ];

  it('Song-Feld afterwards gewinnt', () => {
    expect(afterwardsForEntry(entries, 's', { ...song, afterwards: 'eigener Text' })).toBe('eigener Text');
  });

  it('sonst der folgende Programmpunkt', () => {
    expect(afterwardsForEntry(entries, 's', song)).toBe('BEGRÜSSUNG – emotional begleiten');
    expect(afterwardsForEntry(entries, 't', song)).toBeUndefined();
  });

  it('Programmpunkte haben keine Song-Overrides', () => {
    expect(songWithOverrides(song, entries[1])).toBe(song);
  });
});

describe('Section-Notizen', () => {
  const withSections: Song = {
    ...song,
    lengthBeats: 64,
    sections: [
      { id: 'a#0', name: 'Vers', startBeat: 0, lengthBeats: 16 },
      { id: 'a#1', name: 'Chorus', startBeat: 16, lengthBeats: 16, note: 'aus dem Locator' },
      { id: 'a#2', name: 'Vers', startBeat: 32, lengthBeats: 16 },
      { id: 'a#3', name: 'Chorus', startBeat: 48, lengthBeats: 16 },
    ],
  };

  it('Schlüssel: Name plus Vorkommen', () => {
    expect(withSections.sections.map((section) => sectionNoteKey(withSections, section))).toEqual([
      'Vers#1',
      'Chorus#1',
      'Vers#2',
      'Chorus#2',
    ]);
  });

  it('Setlist-Notiz hat Vorrang, leerer Text blendet die Vorgabe aus', () => {
    const entry: SetlistEntry = {
      entryId: 'e',
      songId: 'a',
      sectionNotes: { 'Chorus#1': '', 'Chorus#2': 'leise, nur Klavier', 'Vers#2': '  2x  ' },
    };
    const resolved = songWithOverrides(withSections, entry);
    expect(resolved.sections.map((section) => section.note)).toEqual([
      undefined,
      undefined,
      '2x',
      'leise, nur Klavier',
    ]);
    // Das Original bleibt unangetastet
    expect(withSections.sections[1].note).toBe('aus dem Locator');
  });

  it('ohne Notizen bleibt der Song dasselbe Objekt', () => {
    expect(songWithOverrides(withSections, { entryId: 'e', songId: 'a', sectionNotes: {} })).toEqual(withSections);
  });
});
