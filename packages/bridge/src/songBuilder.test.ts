import { describe, expect, it } from 'vitest';
import { buildSongsFromCuePoints, songIdFor } from './songBuilder.js';
import type { CuePoint } from '@unableset/shared';

function cue(name: string, timeBeats: number): CuePoint {
  return { name, timeBeats };
}

describe('buildSongsFromCuePoints', () => {
  it('erzeugt Songs mit Länge bis zum nächsten Locator', () => {
    const songs = buildSongsFromCuePoints(
      [cue('Intro', 0), cue('Verse Song', 64), cue('Outro', 128)],
      200,
    );
    expect(songs).toHaveLength(3);
    expect(songs[0]).toMatchObject({ title: 'Intro', startBeat: 0, lengthBeats: 64 });
    expect(songs[1]).toMatchObject({ title: 'Verse Song', startBeat: 64, lengthBeats: 64 });
    expect(songs[2]).toMatchObject({ title: 'Outro', startBeat: 128, lengthBeats: 72 });
  });

  it('sortiert unsortierte Cue Points nach Zeit', () => {
    const songs = buildSongsFromCuePoints([cue('B', 64), cue('A', 0)], 100);
    expect(songs.map((s) => s.title)).toEqual(['A', 'B']);
  });

  it('SONG END beendet den Song, danach ist Lücke', () => {
    const songs = buildSongsFromCuePoints(
      [cue('A', 0), cue('SONG END', 48), cue('B', 64)],
      128,
    );
    expect(songs).toHaveLength(2);
    expect(songs[0]).toMatchObject({ title: 'A', startBeat: 0, lengthBeats: 48, stopAfter: false });
    expect(songs[1]).toMatchObject({ title: 'B', startBeat: 64, lengthBeats: 64 });
  });

  it('STOP beendet den Song und setzt stopAfter', () => {
    const songs = buildSongsFromCuePoints([cue('A', 0), cue('STOP', 48), cue('B', 64)], 128);
    expect(songs[0]).toMatchObject({ lengthBeats: 48, stopAfter: true });
    expect(songs[1]).toMatchObject({ stopAfter: false });
  });

  it('+STOP-Flag im Songnamen setzt stopAfter', () => {
    const songs = buildSongsFromCuePoints([cue('A +STOP', 0), cue('B', 64)], 128);
    expect(songs[0].stopAfter).toBe(true);
    expect(songs[0].title).toBe('A');
  });

  it('ignorierte Locators beeinflussen Songlängen nicht', () => {
    const songs = buildSongsFromCuePoints(
      [cue('A', 0), cue('*FX hier', 32), cue('B', 64)],
      128,
    );
    expect(songs).toHaveLength(2);
    expect(songs[0].lengthBeats).toBe(64);
  });

  it('Beschreibung landet am Song', () => {
    const songs = buildSongsFromCuePoints([cue('A {Halbzeit}', 0)], 64);
    expect(songs[0].description).toBe('Halbzeit');
  });

  it('letzter Song endet an der Arrangement-Länge', () => {
    const songs = buildSongsFromCuePoints([cue('Solo', 100)], 180);
    expect(songs[0].lengthBeats).toBe(80);
  });

  it('ohne Arrangement-Länge bekommt der letzte Song Länge 0 (unbekannt)', () => {
    const songs = buildSongsFromCuePoints([cue('A', 0), cue('B', 64)]);
    expect(songs[0].lengthBeats).toBe(64);
    expect(songs[1].lengthBeats).toBe(0);
  });

  it('gleichnamige Songs bekommen unterschiedliche IDs', () => {
    const songs = buildSongsFromCuePoints([cue('Interlude', 0), cue('Interlude', 64)], 128);
    expect(songs[0].id).not.toBe(songs[1].id);
  });

  it('leere Liste ergibt leere Songliste', () => {
    expect(buildSongsFromCuePoints([], 100)).toEqual([]);
  });
});

describe('buildSongsFromCuePoints – Sections', () => {
  it('>Locators werden dem umschließenden Song als Sections zugeordnet', () => {
    const songs = buildSongsFromCuePoints(
      [
        cue('Song A', 0),
        cue('>Verse', 0),
        cue('>Chorus', 16),
        cue('Song B', 64),
      ],
      128,
    );
    expect(songs).toHaveLength(2);
    expect(songs[0].sections.map((s) => [s.name, s.startBeat, s.lengthBeats])).toEqual([
      ['Verse', 0, 16],
      ['Chorus', 16, 48],
    ]);
    expect(songs[1].sections).toEqual([]);
  });

  it('{…} an einer Section wird zur Section-Notiz', () => {
    const songs = buildSongsFromCuePoints([cue('Song A', 0), cue('>Chorus {nur Klavier}', 16)], 32);
    expect(songs[0].sections.find((section) => section.name === 'Chorus')?.note).toBe('nur Klavier');
  });

  it('implizite Anfangs-Section, wenn die erste Section später beginnt', () => {
    const songs = buildSongsFromCuePoints([cue('Song A', 0), cue('>Drop', 32)], 64);
    expect(songs[0].sections.map((s) => [s.name, s.startBeat, s.lengthBeats])).toEqual([
      ['Song A', 0, 32],
      ['Drop', 32, 32],
    ]);
  });

  it('Sections beeinflussen die Songlänge nicht', () => {
    const songs = buildSongsFromCuePoints(
      [cue('Song A', 0), cue('>Bridge', 32), cue('Song B', 64)],
      128,
    );
    expect(songs[0].lengthBeats).toBe(64);
  });

  it('+LOOP:n auf einer Section erzeugt Loop-Metadaten', () => {
    const songs = buildSongsFromCuePoints([cue('Song A', 0), cue('>Drop +LOOP:4', 16)], 64);
    const drop = songs[0].sections.find((s) => s.name === 'Drop');
    expect(drop?.loop).toEqual({ enabled: false, count: 4, mode: 'standard' });
  });

  it('Section-IDs sind eindeutig und stabil pro Song', () => {
    const songs = buildSongsFromCuePoints(
      [cue('Song A', 0), cue('>X', 0), cue('>Y', 8)],
      64,
    );
    const ids = songs[0].sections.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('buildSongsFromCuePoints mit Sections-Spur', () => {
  it('Clips der Sections-Spur werden Sections des umschließenden Songs', () => {
    const songs = buildSongsFromCuePoints(
      [cue('01_Opener', 64), cue('SONG END', 128), cue('02_Ballade', 160)],
      224,
      [cue('Count in', 64), cue('Intro', 68), cue('Chorus', 100), cue('Count in', 160), cue('Vers', 166)],
    );
    expect(songs.map((song) => song.title)).toEqual(['01_Opener', '02_Ballade']);
    expect(songs[0].sections.map((s) => [s.name, s.startBeat, s.lengthBeats])).toEqual([
      ['Count in', 64, 4],
      ['Intro', 68, 32],
      ['Chorus', 100, 28],
    ]);
    expect(songs[1].sections.map((s) => s.name)).toEqual(['Count in', 'Vers']);
  });

  it('Section-Locator gewinnt gegen einen Clip an derselben Stelle', () => {
    const songs = buildSongsFromCuePoints(
      [cue('Song', 0), cue('>Drop +LOOP:4', 16)],
      64,
      [cue('Intro', 0), cue('Drop (Clip)', 16)],
    );
    expect(songs[0].sections.map((s) => s.name)).toEqual(['Intro', 'Drop']);
    expect(songs[0].sections[1].loop?.count).toBe(4);
  });

  it('„*"-Clips und Clips außerhalb von Songs werden ignoriert', () => {
    const songs = buildSongsFromCuePoints(
      [cue('Song', 16), cue('SONG END', 48)],
      64,
      [cue('Vorspiel', 0), cue('*Notiz', 20), cue('Vers', 24), cue('Nachspiel', 50)],
    );
    expect(songs[0].sections.map((s) => s.name)).toEqual(['Song', 'Vers']);
  });
});

describe('songIdFor', () => {
  it('erzeugt stabile, lesbare IDs', () => {
    expect(songIdFor('Highway Star', 64)).toBe('highway-star@64');
  });

  it('fällt bei Sonderzeichen-Titeln auf "song" zurück', () => {
    expect(songIdFor('!!!', 0)).toBe('song@0');
  });
});
