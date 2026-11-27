import { describe, expect, it } from 'vitest';
import { parseCsvLine, parseSetlistRowsFromCsv, parseSongTitlesFromCsv, setlistFromCsv } from './csvImport.js';
import type { Song } from './types.js';

describe('parseCsvLine', () => {
  it('einfache Felder', () => {
    expect(parseCsvLine('a,b,c')).toEqual(['a', 'b', 'c']);
  });

  it('Anführungszeichen mit Komma darin', () => {
    expect(parseCsvLine('"Highway Star, live","Deep Purple"')).toEqual([
      'Highway Star, live',
      'Deep Purple',
    ]);
  });

  it('doppelte Anführungszeichen als Escape', () => {
    expect(parseCsvLine('"Say ""Hello""",x')).toEqual(['Say "Hello"', 'x']);
  });

  it('Semikolon als Trenner (deutsches Excel)', () => {
    expect(parseCsvLine('a;b;c')).toEqual(['a', 'b', 'c']);
  });
});

describe('parseSongTitlesFromCsv', () => {
  it('erkennt die Titel-Spalte per Header (BandHelper: "Song Title")', () => {
    const csv = 'Artist,Song Title,Key\nDeep Purple,Highway Star,G\nQueen,Bohemian Rhapsody,Bb';
    expect(parseSongTitlesFromCsv(csv)).toEqual(['Highway Star', 'Bohemian Rhapsody']);
  });

  it('erkennt deutschen Header "Titel"', () => {
    const csv = 'Nr;Titel;Tonart\n1;Neonlicht;Am\n2;Sturmfahrt;E';
    expect(parseSongTitlesFromCsv(csv)).toEqual(['Neonlicht', 'Sturmfahrt']);
  });

  it('ohne erkennbaren Header: erste Spalte sind Titel', () => {
    const csv = 'Neonlicht\nSturmfahrt\nHerzschlag';
    expect(parseSongTitlesFromCsv(csv)).toEqual(['Neonlicht', 'Sturmfahrt', 'Herzschlag']);
  });

  it('leere Zeilen werden übersprungen', () => {
    const csv = 'Title\nA\n\n\nB\n';
    expect(parseSongTitlesFromCsv(csv)).toEqual(['A', 'B']);
  });

  it('leerer Input ergibt leere Liste', () => {
    expect(parseSongTitlesFromCsv('')).toEqual([]);
  });
});

describe('Ablauf-CSV (Tonart, Ending, Notizen, Danach)', () => {
  const csv = [
    'Titel;Tonart;Ending;Notizen;Danach;Sheet;Stop',
    '01.1_I have decided;A-Dur;;"Cinematischer Ton, eine Stimme";;Opener.pdf;nein',
    '01.2 Hört die Engel;A-Dur;Big Ending;;"BEGRÜSSUNG – emotional begleiten, schon in G";;ja',
    'Unbekannt;C;;;',
  ].join('\n');

  it('liest optionale Spalten', () => {
    const rows = parseSetlistRowsFromCsv(csv);
    expect(rows[0]).toEqual({
      title: '01.1_I have decided',
      fields: { musicalKey: 'A-Dur', notes: 'Cinematischer Ton, eine Stimme', sheet: 'Opener.pdf', stopAfter: false },
    });
    expect(rows[1].fields.afterwards).toBe('BEGRÜSSUNG – emotional begleiten, schon in G');
    expect(rows[1].fields.ending).toBe('Big Ending');
  });

  it('macht daraus Setlist-Einträge mit Overrides', () => {
    const song = (id: string, title: string): Song => ({
      id, title, tags: [], startBeat: 0, lengthBeats: 0, sections: [], autoplayNext: true, stopAfter: false,
    });
    const result = setlistFromCsv(csv, [song('a', '01.1_I have decided'), song('b', '01.2 Hört die Engel')]);
    expect(result.unmatched).toEqual(['Unbekannt']);
    expect(result.entries.map((entry) => entry.songId)).toEqual(['a', 'b']);
    expect(result.entries[1].overrides).toEqual({
      musicalKey: 'A-Dur',
      ending: 'Big Ending',
      afterwards: 'BEGRÜSSUNG – emotional begleiten, schon in G',
      stopAfter: true,
    });
  });

  it('ohne Header bleibt es beim reinen Titel-Import', () => {
    expect(parseSetlistRowsFromCsv('Song A\nSong B')).toEqual([
      { title: 'Song A', fields: {} },
      { title: 'Song B', fields: {} },
    ]);
  });
});
