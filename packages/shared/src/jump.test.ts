import { describe, expect, it } from 'vitest';
import {
  crossedBoundary,
  jumpBoundaryFor,
  jumpTargetBeats,
  nextBarBoundary,
  sectionAtBeat,
} from './jump.js';
import { afterwardsDue } from './jump.js';
import type { Section, Song } from './types.js';

function makeSong(startBeat: number, lengthBeats: number, sections: Section[] = []): Song {
  return {
    id: 's',
    title: 'Song',
    tags: [],
    startBeat,
    lengthBeats,
    sections,
    autoplayNext: true,
    stopAfter: false,
  };
}

function makeSection(id: string, startBeat: number, lengthBeats: number): Section {
  return { id, name: id, startBeat, lengthBeats };
}

describe('nextBarBoundary', () => {
  it('mitten im Takt: nächste Taktgrenze', () => {
    expect(nextBarBoundary(5.5, [4, 4])).toBe(8);
    expect(nextBarBoundary(0.1, [4, 4])).toBe(4);
  });

  it('exakt auf Taktgrenze: eine weiter', () => {
    expect(nextBarBoundary(8, [4, 4])).toBe(12);
    expect(nextBarBoundary(0, [4, 4])).toBe(4);
  });

  it('6/8 (3 Viertel pro Takt)', () => {
    expect(nextBarBoundary(4, [6, 8])).toBe(6);
  });
});

describe('sectionAtBeat', () => {
  const song = makeSong(0, 64, [makeSection('a', 0, 16), makeSection('b', 16, 48)]);

  it('findet die Section', () => {
    expect(sectionAtBeat(song, 0)?.id).toBe('a');
    expect(sectionAtBeat(song, 15.9)?.id).toBe('a');
    expect(sectionAtBeat(song, 16)?.id).toBe('b');
  });

  it('außerhalb: undefined', () => {
    expect(sectionAtBeat(song, 64)).toBeUndefined();
  });
});

describe('jumpBoundaryFor', () => {
  const song = makeSong(0, 64, [makeSection('a', 0, 16), makeSection('b', 16, 48)]);

  it('manual: nie automatisch', () => {
    expect(jumpBoundaryFor('manual', 5, [4, 4], song)).toBeNull();
  });

  it('quantized: nächste Taktgrenze', () => {
    expect(jumpBoundaryFor('quantized', 5, [4, 4], song)).toBe(8);
  });

  it('quantized: wartet nie über das Songende hinaus', () => {
    expect(jumpBoundaryFor('quantized', 62.5, [4, 4], song)).toBe(64);
  });

  it('endOfSection: Ende der aktuellen Section', () => {
    expect(jumpBoundaryFor('endOfSection', 5, [4, 4], song)).toBe(16);
    expect(jumpBoundaryFor('endOfSection', 20, [4, 4], song)).toBe(64);
  });

  it('endOfSection ohne Sections: Songende', () => {
    expect(jumpBoundaryFor('endOfSection', 5, [4, 4], makeSong(0, 32))).toBe(32);
  });

  it('endOfSong: Songende', () => {
    expect(jumpBoundaryFor('endOfSong', 5, [4, 4], song)).toBe(64);
  });

  it('dynamic: Section-Ende, sonst Taktgrenze', () => {
    expect(jumpBoundaryFor('dynamic', 5, [4, 4], song)).toBe(16);
    expect(jumpBoundaryFor('dynamic', 5, [4, 4], makeSong(0, 32))).toBe(8);
  });

  it('ohne aktuellen Song: Taktgrenze als Fallback', () => {
    expect(jumpBoundaryFor('quantized', 5, [4, 4], undefined)).toBe(8);
  });
});

describe('crossedBoundary', () => {
  it('erkennt Überschreitung zwischen zwei Ticks', () => {
    expect(crossedBoundary(7.8, 8.1, 8)).toBe(true);
    expect(crossedBoundary(7.8, 7.95, 8)).toBe(false);
    expect(crossedBoundary(8.0, 8.4, 8)).toBe(false);
  });

  it('tolerant bei Float-Rundung (Tick landet exakt auf der Grenze)', () => {
    expect(crossedBoundary(7.9, 8.0, 8)).toBe(true);
  });
});

describe('jumpTargetBeats', () => {
  const song = makeSong(32, 64, [makeSection('a', 32, 16), makeSection('b', 48, 48)]);

  it('Song-Sprung ohne Pre-Roll: Songanfang', () => {
    expect(jumpTargetBeats(song, undefined, 0, [4, 4])).toBe(32);
  });

  it('Section-Sprung: Section-Anfang', () => {
    expect(jumpTargetBeats(song, song.sections[1], 0, [4, 4])).toBe(48);
  });

  it('Pre-Roll: n Takte vor der Section', () => {
    expect(jumpTargetBeats(song, song.sections[1], 2, [4, 4])).toBe(40);
  });

  it('Pre-Roll nie vor den Songanfang', () => {
    expect(jumpTargetBeats(song, song.sections[0], 4, [4, 4])).toBe(32);
  });
});

describe('afterwardsDue', () => {
  const song = {
    id: 's', title: 'S', tags: [], startBeat: 100, lengthBeats: 200, autoplayNext: true, stopAfter: false,
    sections: [
      { id: 'a', name: 'Vers', startBeat: 100, lengthBeats: 100 },
      { id: 'b', name: 'Outro', startBeat: 200, lengthBeats: 88 },
      { id: 'c', name: 'Big Ending', startBeat: 288, lengthBeats: 12 },
    ],
  };
  it('kurzes Big Ending: mindestens die letzten 32 Beats', () => {
    expect(afterwardsDue(song, 267)).toBe(false);
    expect(afterwardsDue(song, 268)).toBe(true);
    expect(afterwardsDue(song, 299)).toBe(true);
    expect(afterwardsDue(song, 300)).toBe(false);
  });
  it('lange letzte Section: ab ihrem Anfang', () => {
    const long = { ...song, sections: song.sections.slice(0, 2).map((s) => (s.id === 'b' ? { ...s, lengthBeats: 100 } : s)) };
    expect(afterwardsDue(long, 199)).toBe(false);
    expect(afterwardsDue(long, 200)).toBe(true);
  });
});

describe('Taktraster nach Taktartwechseln (Heiligabend-Set)', () => {
  // Nach einem 3/8-Takt liegen die 4/4-Takte um 1,5 bzw. 2 Beats versetzt:
  // Der Song beginnt bei 4510, kein Vielfaches von 4.
  const song = makeSong(4510, 64, [makeSection('a', 4510, 4), makeSection('loop', 4514, 24)]);

  it('rechnet den nächsten Takt ab der Section, nicht ab Beat 0', () => {
    expect(nextBarBoundary(4515, [4, 4], 4514)).toBe(4518);
    expect(jumpBoundaryFor('quantized', 4515, [4, 4], song)).toBe(4518);
    // Raster ab 0 hätte 4516 geliefert, also zwei Schläge zu früh
    expect(nextBarBoundary(4515, [4, 4])).toBe(4516);
  });

  it('wartet nie über das Section-Ende hinaus', () => {
    const odd = makeSong(0, 64, [makeSection('a', 0, 6), makeSection('b', 6, 58)]);
    expect(jumpBoundaryFor('quantized', 5, [4, 4], odd)).toBe(6);
  });
});
