import { describe, expect, it } from 'vitest';
import {
  autoSheetFile,
  compactName,
  matchSheet,
  sheetForSong,
  sheetTitleParts,
  sheetUrl,
  songBlockNumber,
} from './sheets.js';
import type { SheetFile, Song } from './types.js';

const files = [
  'DerKönigistGeboren.pdf',
  'IHaveDecided-HörtIhrEngel_Sheet_A.pdf',
  'ImStall_Sheet_D.pdf',
  'JoyToTheWorld_Sheet_G.pdf',
  'OhHolyNight_Sheet_G.pdf',
  'WieSchönDuBist_C_Sheet.pdf',
];
const sheets: SheetFile[] = files.map((file) => ({ file, size: 1000, mtimeMs: 1_700_000_000_000 }));

function song(title: string, extra: Partial<Song> = {}): Song {
  return {
    id: `${title}@0`,
    title,
    tags: [],
    startBeat: 0,
    lengthBeats: 16,
    sections: [],
    autoplayNext: false,
    stopAfter: false,
    ...extra,
  };
}

describe('compactName', () => {
  it('entfernt Akzente, Leerzeichen und Satzzeichen', () => {
    expect(compactName('Wie schön du bist!')).toBe('wieschonduBist'.toLowerCase());
    expect(compactName('WieSchönDuBist')).toBe('wieschonduBist'.toLowerCase());
    expect(compactName('Größe')).toBe('grosse');
  });
});

describe('sheetTitleParts', () => {
  it('lässt Tonart und „Sheet" weg und trennt Medleys', () => {
    expect(sheetTitleParts('IHaveDecided-HörtIhrEngel_Sheet_A.pdf')).toEqual([
      'ihavedecided',
      'hortihrengel',
    ]);
    expect(sheetTitleParts('WieSchönDuBist_C_Sheet.pdf')).toEqual(['wieschonduBist'.toLowerCase()]);
    expect(sheetTitleParts('Way Maker_F#m_sheet.pdf')).toEqual(['waymaker']);
  });
});

describe('matchSheet (Ablauf Heiligabend 2026)', () => {
  const cases: [string, string | undefined][] = [
    ['I have decided + Hört ihr wie die Engel singen', 'IHaveDecided-HörtIhrEngel_Sheet_A.pdf'],
    ['Oh holy Night (italiano)', 'OhHolyNight_Sheet_G.pdf'],
    ['Joy to the World & The Joy of the Lord (Xmas 2024)', 'JoyToTheWorld_Sheet_G.pdf'],
    ['Im Stall in der Krippe + Würdig bist nur du', 'ImStall_Sheet_D.pdf'],
    ['Wie schön du bist + Dein Thron hoch erhöht', 'WieSchönDuBist_C_Sheet.pdf'],
    ['Macht hoch die Tür (1)', undefined],
    ['Der König ist geboren', 'DerKönigistGeboren.pdf'],
    // kurze Locator-Titel
    ['Joy to the World', 'JoyToTheWorld_Sheet_G.pdf'],
    ['O Holy Night', undefined],
    ['Oh Holy Night', 'OhHolyNight_Sheet_G.pdf'],
  ];
  for (const [title, expected] of cases) {
    it(`${title} → ${expected ?? 'kein Sheet'}`, () => {
      expect(matchSheet(title, sheets)).toBe(expected);
    });
  }

  it('ordnet bei Gleichstand nichts zu', () => {
    const twins: SheetFile[] = [
      { file: 'Amazing Grace_G.pdf', size: 1, mtimeMs: 1 },
      { file: 'Amazing Grace_A.pdf', size: 1, mtimeMs: 1 },
    ];
    expect(matchSheet('Amazing Grace', twins)).toBeUndefined();
  });
});

describe('sheetForSong', () => {
  it('nimmt die ausdrückliche Zuordnung vor dem Titel', () => {
    expect(sheetForSong(song('Macht hoch die Tür', { sheet: 'ImStall_Sheet_D.pdf' }), sheets)?.file).toBe(
      'ImStall_Sheet_D.pdf',
    );
  });
  it('„" heißt kein Sheet, auch wenn der Titel passt', () => {
    expect(sheetForSong(song('Der König ist geboren', { sheet: '' }), sheets)).toBeUndefined();
  });
  it('eine verschwundene Datei zählt als keine', () => {
    expect(sheetForSong(song('Der König ist geboren', { sheet: 'weg.pdf' }), sheets)).toBeUndefined();
  });
  it('baut eine kodierte URL mit Cache-Buster', () => {
    expect(sheetUrl(sheets[0])).toBe('/api/sheets/DerK%C3%B6nigistGeboren.pdf?v=1700000000000');
  });
});

describe('Song-Teile und Tonart im Dateinamen', () => {
  const withTuer = [...files, 'Macht hoch die Tür H-Dur.pdf'].map((file) => ({ file, size: 1, mtimeMs: 1 }));
  const part = (id: string, title: string) => ({ id, title });
  const songs = [
    part('a', '04.1_Im Stall'),
    part('b', '04.2_Würdig'),
    part('c', '05.1_Wie schön du bist'),
    part('d', '05.2_Dein Thron (Bridge)'),
    part('e', '06.2_Aufruf + Gebet'),
    part('f', '06.1_Macht hoch die Tür 1'),
  ];

  it('liest die Block-Nummer', () => {
    expect(songBlockNumber('04.2_Würdig')).toBe(4);
    expect(songBlockNumber('05.3._Wie schön du bist (Bridge)')).toBe(5);
    expect(songBlockNumber('07_Macht hoch die Tür 2')).toBe(7);
    expect(songBlockNumber('01.2 Hört die Engel')).toBe(1);
    expect(songBlockNumber('Ohne Nummer')).toBeUndefined();
  });

  it('„H-Dur" im Dateinamen gilt als Tonart', () => {
    expect(sheetTitleParts('Macht hoch die Tür H-Dur.pdf')).toEqual(['machthochdietur']);
    expect(matchSheet('07_Macht hoch die Tür 2', withTuer)).toBe('Macht hoch die Tür H-Dur.pdf');
  });

  it('ein Teil ohne eigenes Sheet erbt das seines Blocks', () => {
    expect(autoSheetFile(songs[1], withTuer, songs)).toBe('ImStall_Sheet_D.pdf');
    expect(autoSheetFile(songs[3], withTuer, songs)).toBe('WieSchönDuBist_C_Sheet.pdf');
    expect(autoSheetFile(songs[4], withTuer, songs)).toBe('Macht hoch die Tür H-Dur.pdf');
  });

  it('ohne Song-Liste bleibt es bei der Titel-Zuordnung', () => {
    expect(autoSheetFile(songs[1], withTuer)).toBeUndefined();
  });
});
