import { describe, expect, it } from 'vitest';
import { afterwardsForEntry, normalizeSetlistEntries, songWithOverrides, type SetlistEntry, type Song } from './types.js';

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
