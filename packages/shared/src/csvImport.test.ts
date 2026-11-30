import { describe, expect, it } from 'vitest';
import {
  UNRESOLVED_NOTE,
  parseCsvLine,
  parseSetlistRowsFromCsv,
  parseSongTitlesFromCsv,
  planRowsNeedingReview,
  planSetlistImport,
  setlistFromCsv,
  splitEnding,
  splitProgramText,
} from './csvImport.js';
import type { SetlistEntry, Song } from './types.js';

function song(id: string, title: string, startBeat = 0): Song {
  return { id, title, tags: [], startBeat, lengthBeats: 0, sections: [], autoplayNext: true, stopAfter: false };
}

/** Kurzform eines Eintrags für Vergleiche. */
function brief(entry: SetlistEntry): string {
  if (entry.kind === 'program') return `[${entry.title}]`;
  return entry.overrides?.stopAfter ? `${entry.songId} STOP` : entry.songId;
}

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
  const songs = [song('a', '01.1_I have decided'), song('b', '01.2 Hört die Engel')];

  it('liest optionale Spalten', () => {
    const rows = parseSetlistRowsFromCsv(csv);
    expect(rows[0]).toEqual({
      title: '01.1_I have decided',
      fields: { musicalKey: 'A-Dur', notes: 'Cinematischer Ton, eine Stimme', sheet: 'Opener.pdf', stopAfter: false },
    });
    expect(rows[1].fields.afterwards).toBe('BEGRÜSSUNG – emotional begleiten, schon in G');
    expect(rows[1].fields.ending).toBe('Big Ending');
  });

  it('Danach ergibt einen Programmpunkt hinter dem Song, afterwards bleibt am Song', () => {
    const rows = parseSetlistRowsFromCsv(csv);
    expect(rows[2]).toEqual({
      title: 'BEGRÜSSUNG',
      program: true,
      derived: true,
      fields: { notes: 'emotional begleiten, schon in G' },
    });
    expect(rows).toHaveLength(4);
  });

  it('macht daraus Setlist-Einträge mit Overrides, Programmpunkten und Stop aus der Spalte', () => {
    const result = setlistFromCsv(csv, songs);
    expect(result.unmatched).toEqual(['Unbekannt']);
    expect(result.entries.map(brief)).toEqual(['a', 'b STOP', '[BEGRÜSSUNG]', '[Unbekannt]']);
    expect(result.entries[1]).toMatchObject({
      overrides: {
        musicalKey: 'A-Dur',
        ending: 'Big Ending',
        afterwards: 'BEGRÜSSUNG – emotional begleiten, schon in G',
        stopAfter: true,
      },
    });
    expect(result.entries[0]).toMatchObject({ overrides: { stopAfter: false } });
    expect(result.entries[2]).toMatchObject({ kind: 'program', notes: 'emotional begleiten, schon in G' });
  });

  it('nicht gefundene Titel fallen nicht still weg: markierter Programmpunkt + Meldung', () => {
    const result = setlistFromCsv(csv, songs);
    const placeholder = result.entries[3];
    expect(placeholder.kind).toBe('program');
    expect(placeholder.kind === 'program' && placeholder.notes).toContain(UNRESOLVED_NOTE);
  });

  it('Entscheidung „überspringen" lässt die Zeile weg und meldet sie', () => {
    const plan = planSetlistImport(csv, songs);
    const [review] = planRowsNeedingReview(plan);
    expect(review.title).toBe('Unbekannt');
    const result = setlistFromCsv(csv, songs, { [review.index]: { action: 'skip' } });
    expect(result.entries.map(brief)).toEqual(['a', 'b STOP', '[BEGRÜSSUNG]']);
    expect(result.skipped).toEqual(['Unbekannt']);
    expect(result.unmatched).toEqual([]);
  });

  it('Stop-Spalte gewinnt: keine abgeleiteten Stopps', () => {
    const withProgram = [
      'Programm;Titel;Stop',
      ';01.1_I have decided;nein',
      'BEGRÜSSUNG;;',
      ';01.2 Hört die Engel;',
    ].join('\n');
    const result = setlistFromCsv(withProgram, songs);
    expect(result.entries.map(brief)).toEqual(['a', '[BEGRÜSSUNG]', 'b']);
  });

  it('ohne Header bleibt es beim reinen Titel-Import', () => {
    expect(parseSetlistRowsFromCsv('Song A\nSong B')).toEqual([
      { title: 'Song A', fields: {} },
      { title: 'Song B', fields: {} },
    ]);
  });

  it('erneuter Import ergibt dieselbe Setlist', () => {
    expect(setlistFromCsv(csv, songs).entries).toEqual(setlistFromCsv(csv, songs).entries);
  });

  it('Unterstrich statt Leerzeichen im Titel passt trotzdem', () => {
    const result = setlistFromCsv('Titel\n01.1 I have decided', songs);
    expect(result.entries.map(brief)).toEqual(['a']);
    expect(result.unmatched).toEqual([]);
  });
});

describe('splitEnding / splitProgramText', () => {
  it('löst ENDING: aus dem Arrangement', () => {
    expect(splitEnding('fettes Intro, Worshipzeit beginnt / ENDING: Big Ending')).toEqual({
      notes: 'fettes Intro, Worshipzeit beginnt',
      ending: 'Big Ending',
    });
    expect(splitEnding('ENDING: runterfahren')).toEqual({ ending: 'runterfahren' });
    expect(splitEnding('Text / ENDING : Gigantisches Big Ending')).toEqual({
      notes: 'Text',
      ending: 'Gigantisches Big Ending',
    });
    expect(splitEnding('emotionaler Solo-Song, Geige begleitet auch')).toEqual({
      notes: 'emotionaler Solo-Song, Geige begleitet auch',
    });
  });

  it('teilt Danach-Texte in Titel und Notizen', () => {
    expect(splitProgramText('PREDIGT – mit Graziano klären')).toEqual({ title: 'PREDIGT', notes: 'mit Graziano klären' });
    expect(splitProgramText('ABMODERATION')).toEqual({ title: 'ABMODERATION' });
  });
});

// ---------------------------------------------------------------------------
// Google-Doc „ABLAUF Heilig Abend 2026 - für Patrick" (Stand 29.11.2026)
// ---------------------------------------------------------------------------

/** Die 16 dokumentierten Locators (docs/planung-heiligabend.md), Positionen erfunden. */
const LOCATORS = [
  '01.1_I have decided',
  '01.2 Hört die Engel',
  '02 O holy Night',
  '03 Joy to the World',
  '04.1 Im Stall',
  '04.2 Würdig',
  '05.1 Wie schön du bist',
  '05.2 Dein Thron',
  '05.3 Wie schön du bist',
  '06 Macht hoch die Tür',
  '06.2_Aufruf + Gebet',
  '07 Macht hoch die Tür',
  '07.2. Aufruf + Gebet',
  '08 Macht hoch die Tür',
  '08.2 I Have decided',
  '09 Der König ist geboren',
];
const SET_SONGS = LOCATORS.map((title, index) => song(`s${index}`, title, index * 100));
const id = (title: string) => SET_SONGS.find((candidate) => candidate.title === title)!.id;

const DOC_ROWS: [string, string, string, string][] = [
  ['Song 1 - OPENER / Video', 'I have decided + Hört ihr wie die Engel singen', 'A-Dur', 'Cinematischer Ton auf die eins, eine Stimme singt dazu „I have decided“, dann Cut zu „Hört ihr wie die Engel singen“ / ENDING: Big Ending'],
  ['BEGRÜßUNG', '', '', 'Begrüßung emotional begleiten, am besten schon nächste Tonart'],
  ['Song 2', 'Oh holy Night (italiano)', 'G-Dur', 'emotionaler Solo-Song, Geige begleitet auch'],
  ['Song 3', 'Joy to the World & The Joy of the Lord (Xmas 2024) mit Chor', 'G-Dur', 'fettes Intro, Worshipzeit beginnt / ENDING: Big Ending'],
  ['Song 4', 'Im Stall in der Krippe + Würdig bist nur du mit Chor (würdig)', 'D-Dur', 'Würdig-Parts werden gesteigert / ENDING: Fettes Ende langgezogen'],
  ['Song 5 / Video', 'Wie schön du bist + Dein Thron hoch erhöht mit Chor', 'C-Dur', 'nach den Steigerungen von Heilig kommt „Wenn die Schöpfung“ erstes Mal accapella, zweites Mal Musiker steigen ein (nicht mit wenig), drittes Mal weiter steigern, bei „der Löwe von Juda“ weiter nach oben und beim „oh-Part“ muss es explodieren / ENDING: richtig fettes big Ending, langgezogen dann nochmal Big Ending, damit man weiß Ende'],
  ['PREDIGT', '', '', 'hier mit Graziano klären ob er Begleitung will'],
  ['Song 6', 'Macht hoch die Tür (1)', 'H-Dur + Ton F', 'ENDING: runterfahren'],
  ['ÜBERGABEGEBET', '', '', 'Begleitung, Chordchanges bei denen man jederzeit einsteigen kann'],
  ['Song 7', 'Macht hoch die Tür (2)', 'H-Dur + Ton F', 'ENDING: runterfahren'],
  ['FÜRBITTE', '', '', 'Begleitung, Chordchanges bei denen man jederzeit einsteigen kann'],
  ['Song 8', 'Macht hoch die Tür (3)', 'H-Dur + Ton F', 'gegen Ende der Fürbitte schon bisschen hochfahren, 1-3 Wdh. Steigern sich, Crescendo halten, klarer Cut in accapella mit Drums „I have decided“ / ENDING: Gigantisches Big Ending'],
  ['ABMODERATION', '', '', 'weihnachtliche musikalische Begleitung der Abmoderation'],
  ['Song 9', 'Der König ist geboren mit Chor', 'E-Dur', 'ENDING: Big Ending (Ende des Godis)'],
];
const HEADER = ['PROGRAMM', 'SONGTITEL', 'TONART', 'ARRANGEMENT'];

/** Copy & Paste aus Google Docs: Tab-getrennt. */
const DOC_TSV = [HEADER, ...DOC_ROWS].map((cells) => cells.join('\t')).join('\n');
/** CSV-Export (Komma, Felder in Anführungszeichen). */
const DOC_CSV = [HEADER, ...DOC_ROWS]
  .map((cells) => cells.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(','))
  .join('\r\n');

const EXPECTED_ORDER = [
  '01.1_I have decided',
  '01.2 Hört die Engel STOP',
  '[BEGRÜßUNG]',
  '02 O holy Night',
  '03 Joy to the World',
  '04.1 Im Stall',
  '04.2 Würdig',
  '05.1 Wie schön du bist',
  '05.2 Dein Thron',
  '05.3 Wie schön du bist STOP',
  '[PREDIGT]',
  '06 Macht hoch die Tür',
  '06.2_Aufruf + Gebet',
  '[ÜBERGABEGEBET]',
  '07 Macht hoch die Tür',
  '07.2. Aufruf + Gebet',
  '[FÜRBITTE]',
  '08 Macht hoch die Tür',
  '08.2 I Have decided STOP',
  '[ABMODERATION]',
  '09 Der König ist geboren STOP',
];

function titled(entries: SetlistEntry[]): string[] {
  return entries.map((entry) => {
    const text = brief(entry);
    if (entry.kind === 'program') return text;
    const title = SET_SONGS.find((candidate) => candidate.id === entry.songId)!.title;
    return text.replace(entry.songId, title);
  });
}

describe('Ablauf-Tabelle aus dem Google-Doc', () => {
  it('liest PROGRAMM/SONGTITEL, Programmpunkte und löst ENDING: aus dem Arrangement', () => {
    const rows = parseSetlistRowsFromCsv(DOC_TSV);
    expect(rows).toHaveLength(14);
    expect(rows[0]).toEqual({
      title: 'I have decided + Hört ihr wie die Engel singen',
      label: 'Song 1 - OPENER / Video',
      fields: {
        musicalKey: 'A-Dur',
        notes: 'Cinematischer Ton auf die eins, eine Stimme singt dazu „I have decided“, dann Cut zu „Hört ihr wie die Engel singen“',
        ending: 'Big Ending',
      },
    });
    expect(rows[1]).toEqual({
      title: 'BEGRÜßUNG',
      program: true,
      fields: { notes: 'Begrüßung emotional begleiten, am besten schon nächste Tonart' },
    });
    expect(rows[7].fields).toEqual({ musicalKey: 'H-Dur + Ton F', ending: 'runterfahren' });
  });

  it('ordnet alle 16 Locators zu: ein Eintrag pro Locator, Programmpunkte dazwischen', () => {
    const result = setlistFromCsv(DOC_TSV, SET_SONGS);
    expect(planRowsNeedingReview(result.plan)).toEqual([]);
    expect(result.unmatched).toEqual([]);
    expect(titled(result.entries)).toEqual(EXPECTED_ORDER);
    expect(result.entries.filter((entry) => entry.kind !== 'program')).toHaveLength(16);
  });

  it('Tonart, Notizen und Ending gelten für jeden Teil eines Medleys', () => {
    const { entries } = setlistFromCsv(DOC_TSV, SET_SONGS);
    const parts = entries.filter(
      (entry) => entry.kind !== 'program' && [id('04.1 Im Stall'), id('04.2 Würdig')].includes(entry.songId),
    );
    expect(parts).toHaveLength(2);
    for (const part of parts) {
      expect(part.overrides).toMatchObject({
        musicalKey: 'D-Dur',
        notes: 'Würdig-Parts werden gesteigert',
        ending: 'Fettes Ende langgezogen',
      });
    }
    const opener = entries[0];
    expect(opener.kind !== 'program' && opener.overrides?.notes).toMatch(/^\[OPENER \/ Video\] Cinematischer Ton/);
  });

  it('keine Stopps um Übergabegebet und Fürbitte, keine erfundenen Sheets/Endings', () => {
    const { entries } = setlistFromCsv(DOC_TSV, SET_SONGS);
    const byTitle = (title: string) =>
      entries.find((entry) => entry.kind !== 'program' && entry.songId === id(title));
    for (const title of ['06.2_Aufruf + Gebet', '07.2. Aufruf + Gebet', '07 Macht hoch die Tür', '08 Macht hoch die Tür']) {
      expect(byTitle(title)?.overrides?.stopAfter).toBeUndefined();
    }
    expect(byTitle('02 O holy Night')?.overrides).toEqual({
      musicalKey: 'G-Dur',
      notes: 'emotionaler Solo-Song, Geige begleitet auch',
    });
    expect(entries.some((entry) => entry.kind !== 'program' && entry.overrides?.sheet)).toBe(false);
  });

  it('Programmpunkte tragen Titel und Notizen', () => {
    const { entries } = setlistFromCsv(DOC_TSV, SET_SONGS);
    expect(entries.find((entry) => entry.kind === 'program' && entry.title === 'PREDIGT')).toEqual({
      entryId: expect.any(String),
      kind: 'program',
      title: 'PREDIGT',
      notes: 'hier mit Graziano klären ob er Begleitung will',
    });
  });

  it('CSV-Export (Komma, Anführungszeichen) ergibt dieselbe Setlist wie Copy & Paste', () => {
    expect(setlistFromCsv(DOC_CSV, SET_SONGS).entries).toEqual(setlistFromCsv(DOC_TSV, SET_SONGS).entries);
  });

  it('erneuter Import ist identisch (Arten, Reihenfolge, Felder)', () => {
    expect(setlistFromCsv(DOC_TSV, SET_SONGS)).toEqual(setlistFromCsv(DOC_TSV, SET_SONGS));
  });

  it('mehrzeilige Zellen im CSV-Export', () => {
    const csv = 'PROGRAMM,SONGTITEL,ARRANGEMENT\n"PREDIGT","","Zeile 1\nZeile 2"\n"Song 2","Oh holy Night (italiano)",""';
    const { entries } = setlistFromCsv(csv, SET_SONGS);
    expect(entries[0]).toMatchObject({ kind: 'program', title: 'PREDIGT', notes: 'Zeile 1\nZeile 2' });
    expect(titled(entries)).toEqual(['[PREDIGT]', '02 O holy Night STOP']);
  });

  it('Markdown-Tabelle (| … |) wird ebenfalls gelesen', () => {
    const md = [
      '| PROGRAMM | SONGTITEL | TONART | ARRANGEMENT |',
      '|---|---|---|---|',
      '| Song 2 | Oh holy Night (italiano) | G-Dur | emotionaler Solo-Song |',
      '| PREDIGT | | | |',
    ].join('\n');
    expect(titled(setlistFromCsv(md, SET_SONGS).entries)).toEqual(['02 O holy Night STOP', '[PREDIGT]']);
  });
});

describe('Unsichere und fehlende Titel', () => {
  it('ohne Song-Nummer: „Macht hoch die Tür (2)" ist mehrdeutig und muss bestätigt werden', () => {
    const csv = 'SONGTITEL;TONART\nMacht hoch die Tür (2);H-Dur';
    const plan = planSetlistImport(csv, SET_SONGS);
    const [row] = planRowsNeedingReview(plan);
    expect(row.match).toBe('unsure');
    expect(row.candidates).toEqual([id('06 Macht hoch die Tür'), id('07 Macht hoch die Tür'), id('08 Macht hoch die Tür')]);

    // Ohne Entscheidung: markierter Programmpunkt, gemeldet
    const unresolved = setlistFromCsv(csv, SET_SONGS);
    expect(unresolved.unsure).toEqual(['Macht hoch die Tür (2)']);
    expect(unresolved.entries[0].kind).toBe('program');

    // Mit Entscheidung: der gewählte Locator
    const resolved = setlistFromCsv(csv, SET_SONGS, {
      [row.index]: { action: 'songs', songIds: [id('07 Macht hoch die Tür'), id('07.2. Aufruf + Gebet')] },
    });
    expect(titled(resolved.entries)).toEqual(['07 Macht hoch die Tür', '07.2. Aufruf + Gebet']);
    expect(resolved.unmatched).toEqual([]);
  });

  it('nur ein Teil eines Medleys gefunden: unsicher, Vorschlag ist der gefundene Locator', () => {
    const csv = 'SONGTITEL\nJoy to the World & The Joy of the Lord (Xmas 2024) mit Chor';
    const [row] = planRowsNeedingReview(planSetlistImport(csv, SET_SONGS));
    expect(row.match).toBe('unsure');
    expect(row.candidates).toEqual([id('03 Joy to the World')]);
  });

  it('Song-Nummer ohne passenden Titel: unsicher statt geraten', () => {
    const csv = 'PROGRAMM;SONGTITEL\nSong 3;Stille Nacht';
    const [row] = planRowsNeedingReview(planSetlistImport(csv, SET_SONGS));
    expect(row.match).toBe('unsure');
    expect(row.candidates).toEqual([id('03 Joy to the World')]);
  });

  it('gar kein Treffer: unmatched, als Programmpunkt bestätigbar', () => {
    const csv = 'PROGRAMM;SONGTITEL;ARRANGEMENT\nSong 10;Stille Nacht;ENDING: leise';
    const plan = planSetlistImport(csv, SET_SONGS);
    const [row] = planRowsNeedingReview(plan);
    expect(row.match).toBe('unmatched');
    const { entries, unmatched } = setlistFromCsv(csv, SET_SONGS, { [row.index]: { action: 'program' } });
    expect(unmatched).toEqual([]);
    expect(entries).toEqual([{ entryId: 'imp-0-program', kind: 'program', title: 'Stille Nacht', notes: 'ENDING: leise' }]);
  });
});
