import { beforeEach, describe, expect, it } from 'vitest';
import type { Section, Setlist, Song } from '@unableset/shared';
import { SetlistEngine } from './setlistEngine.js';
import { FakeBridge } from './testUtil.js';

function makeSection(id: string, startBeat: number, lengthBeats: number): Section {
  return { id, name: id, startBeat, lengthBeats };
}

function makeSong(id: string, startBeat: number, lengthBeats: number, extra: Partial<Song> = {}): Song {
  return {
    id,
    title: id.toUpperCase(),
    tags: [],
    startBeat,
    lengthBeats,
    sections: [],
    autoplayNext: true,
    stopAfter: false,
    ...extra,
  };
}

// Arrangement: A[0,32) B[32,32) — Lücke — C[80,32)
const songA = makeSong('a', 0, 32, {
  sections: [makeSection('a#0', 0, 16), makeSection('a#1', 16, 16)],
});
const songB = makeSong('b', 32, 32);
const songC = makeSong('c', 80, 32);

// Setlist-Reihenfolge weicht vom Arrangement ab: A → C → B
const setlist: Setlist = {
  id: 'test',
  name: 'Test',
  entries: [
    { entryId: 'e-a', songId: 'a' },
    { entryId: 'e-c', songId: 'c' },
    { entryId: 'e-b', songId: 'b' },
  ],
};

describe('SetlistEngine', () => {
  let bridge: FakeBridge;
  let engine: SetlistEngine;

  beforeEach(() => {
    bridge = new FakeBridge();
    engine = new SetlistEngine(bridge);
    engine.setSongs([songA, songB, songC]);
    engine.setActiveSetlist(structuredClone(setlist));
  });

  function tick(positionBeats: number, isPlaying = true): void {
    bridge.transport.isPlaying = isPlaying;
    bridge.transport.positionBeats = positionBeats;
    engine.handleTransportTick({ ...bridge.transport, timeSig: [4, 4] });
  }

  /** Spielt in realistischen Meldeschritten (120 BPM, 100 ms = 0,2 Beats). */
  function playTo(toBeats: number, step = 0.2): void {
    let position = bridge.transport.positionBeats;
    while (position + step < toBeats - 1e-9 && !bridge.actions.some((a) => a.startsWith('pos:'))) {
      position = Math.round((position + step) * 1000) / 1000;
      tick(position);
    }
  }

  function jumps(): number[] {
    return bridge.actions.filter((a) => a.startsWith('pos:')).map((a) => Number(a.slice(4)));
  }

  describe('Queue & Jump-Modi', () => {
    it('Queue bei stehendem Transport positioniert sofort', () => {
      engine.queue('c', 'e-c');
      expect(bridge.actions).toContain('pos:80');
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    describe('Tap bei stehendem Transport, dann Play', () => {
      it('Play startet den getappten Song, auch wenn Lives Playhead zurückgesprungen ist', () => {
        tick(10, false); // gestoppt mitten in Song A
        engine.queue('c', 'e-c');
        expect(bridge.actions).toContain('pos:80');

        // Live hat den Sprung nicht übernommen / verspätete Meldung: alte Position
        tick(10, false);
        bridge.actions = [];

        engine.startPlayback('play');
        // Ohne Locator: Anzeige ans Ziel, starten (Live spielt an der
        // Stop-Stelle los) und beim Anlaufen ans Ziel springen
        expect(bridge.actions).toEqual(['pos:80', 'continue']);
        expect(engine.getState().currentEntryId).toBe('e-c');
        bridge.actions = [];
        tick(10.1, true);
        expect(bridge.actions).toEqual(['pos:80']);
        // Danach kein weiterer Eingriff ins laufende Playback
        bridge.actions = [];
        tick(80.2, true);
        tick(80.4, true);
        expect(bridge.actions).toEqual([]);
      });

      it('Continue (Leertaste) startet ebenfalls am getappten Song', () => {
        tick(10, false);
        engine.queue('c', 'e-c');
        tick(10, false);
        bridge.actions = [];

        engine.startPlayback('continue');
        expect(bridge.actions).toEqual(['pos:80', 'continue']);
      });

      it('Tap während der Host den Transport noch für laufend hält: Play springt erst, dann Start', () => {
        tick(10, true);
        engine.queue('c', 'e-c'); // landet nur in der Queue
        expect(engine.getState().queued?.songId).toBe('c');
        tick(10, false); // Stop kommt bei der Bridge an
        bridge.actions = [];

        engine.startPlayback('play');
        expect(bridge.actions).toEqual(['pos:80', 'continue']);
        expect(engine.getState().queued).toBeUndefined();
        expect(engine.getState().currentEntryId).toBe('e-c');
      });

      it('Locator am Ziel: bei stehendem Transport zusätzlich Lives Locator-Sprung', () => {
        bridge.cuePoints = [
          { name: 'A', timeBeats: 0, index: 0 },
          { name: 'C', timeBeats: 80, index: 2 },
        ];
        engine.queue('c', 'e-c');
        expect(bridge.actions).toEqual(['pos:80', 'jump:2']);

        // Play: Locator-Sprung (setzt Lives Start-Marker) + start_playing —
        // continue_playing würde an der Stop-Stelle weiterspielen
        bridge.actions = [];
        engine.startPlayback('play');
        expect(bridge.actions).toEqual(['jump:2', 'start']);
        // Exakt am Locator: kein Folgesprung beim Anlaufen
        bridge.actions = [];
        tick(80.1, true);
        expect(bridge.actions).toEqual([]);
      });

      it('Ziel ohne eigenen Locator (Section mit Vorlauf): Locator davor, Start, dann Sprung', () => {
        bridge.cuePoints = [
          { name: 'A', timeBeats: 0, index: 0 },
          { name: 'C', timeBeats: 80, index: 2 },
        ];
        tick(90, false);
        engine.queue('a', 'e-a', 'a#1'); // Section bei Beat 16
        bridge.actions = [];
        engine.startPlayback('continue');
        expect(bridge.actions).toEqual(['jump:0', 'start']);
        bridge.actions = [];
        tick(0.1, true); // Live läuft am Locator A an
        expect(bridge.actions).toEqual(['pos:16']);
      });

      it('Folgesprung verfällt, wenn Live nicht anläuft — kein Sprung mitten im späteren Playback', () => {
        tick(10, false);
        engine.queue('c', 'e-c');
        engine.startPlayback('play');
        bridge.transport.isPlaying = false;
        tick(10, false);
        // Neuer Tap verwirft den Folgesprung ebenfalls
        engine.queue('b', 'e-b');
        bridge.actions = [];
        bridge.transport.isPlaying = false;
        tick(32, false);
        tick(32.1, true);
        expect(bridge.actions).not.toContain('pos:80');
      });

      it('laufender Transport: Play sendet nur den Bridge-Befehl', () => {
        tick(10, true);
        engine.startPlayback('play');
        expect(bridge.actions).toEqual(['play']);
      });

      it('nach dem Anlaufen ist das Ziel verbraucht: erneutes Stop/Play setzt nicht zurück', () => {
        engine.queue('c', 'e-c');
        engine.startPlayback('play');
        tick(80.2, true);
        tick(90, true);
        tick(90, false);
        bridge.actions = [];
        engine.startPlayback('play');
        expect(bridge.actions).toEqual(['play']);
      });

      it('Locator-Tap verwirft das Ziel', () => {
        engine.queue('c', 'e-c');
        engine.forgetParkedPosition();
        bridge.actions = [];
        engine.startPlayback('play');
        expect(bridge.actions).toEqual(['play']);
      });
    });

    it('quantized: springt an der nächsten Taktgrenze', () => {
      tick(5.0);
      engine.queue('c', 'e-c');
      expect(engine.getState().queued?.songId).toBe('c');

      tick(5.6);
      expect(jumps()).toHaveLength(0);

      // Taktgrenze 8: Sprung geht mit der letzten Meldung davor raus
      playTo(8.2);
      expect(jumps()).toHaveLength(1);
      expect(jumps()[0]).toBeCloseTo(79.8, 1); // Schritt noch vom 0,6er-Sprung geglättet
      expect(engine.getState().queued).toBeUndefined();
    });

    it('Host-Sprung hält das Raster: Ziel um den Rest bis zur Grenze verschoben', () => {
      tick(7.0);
      engine.queue('c', 'e-c');
      tick(7.2);
      tick(7.4);
      expect(jumps()).toHaveLength(0);
      // Live führt den Befehl mit der nächsten Meldung aus, also bei 7,8:
      // 0,2 Beats vor der Grenze 8 → Ziel 80 − 0,2
      tick(7.6);
      expect(jumps()).toHaveLength(1);
      expect(jumps()[0]).toBeCloseTo(79.8, 6);
    });

    it('verpasste Grenze: Ziel liegt entsprechend hinter dem Anfang', () => {
      tick(5.0);
      engine.queue('c', 'e-c');
      tick(5.6);
      tick(8.1); // Meldungen ausgefallen, Grenze schon vorbei
      expect(jumps()).toHaveLength(1);
      expect(jumps()[0]).toBeGreaterThan(80);
      expect(jumps()[0]).toBeLessThanOrEqual(81);
    });

    it('endOfSong: wartet bis zum Songende', () => {
      engine.setJumpMode('endOfSong');
      tick(5.0);
      engine.queue('c', 'e-c');

      playTo(8.4); // Taktgrenze — darf NICHT springen
      expect(jumps()).toHaveLength(0);

      tick(31.0);
      playTo(32.2); // Songende von A
      expect(jumps()).toHaveLength(1);
      expect(jumps()[0]).toBeCloseTo(79.8, 6);
    });

    it('endOfSection: springt am Ende der aktuellen Section', () => {
      engine.setJumpMode('endOfSection');
      tick(5.0);
      engine.queue('c', 'e-c');

      tick(15.0);
      playTo(15.4);
      expect(jumps()).toHaveLength(0);

      playTo(16.2); // Section a#0 endet bei 16
      expect(jumps()).toHaveLength(1);
      expect(jumps()[0]).toBeCloseTo(79.8, 6);
    });

    it('manual: springt nie automatisch, nur per jumpNow', () => {
      engine.setJumpMode('manual');
      tick(5.0);
      engine.queue('c', 'e-c');
      tick(8.1);
      tick(32.1);
      // Songende feuert Autoplay (nächster Eintrag nach e-a ist e-c) — aber kein Queue-Jump davor
      expect(engine.getState().queued?.songId).toBe('c');

      expect(engine.jumpNow([4, 4])).toBe(true);
      expect(bridge.actions).toContain('pos:80');
    });

    it('Section-Jump mit Pre-Roll', () => {
      engine.setPreRoll(2);
      engine.queue('a', 'e-a', 'a#1'); // Section startet bei 16, Pre-Roll 2 Takte = 8 Beats
      expect(bridge.actions).toContain('pos:8');
    });
  });

  describe('Safe Mode', () => {
    it('blockiert jumpNow bei laufendem Playback', () => {
      engine.setSafeMode(true);
      tick(5.0);
      engine.queue('c', 'e-c');
      expect(engine.jumpNow([4, 4])).toBe(false);
      expect(bridge.actions.filter((a) => a.startsWith('pos:'))).toHaveLength(0);
    });

    it('erlaubt jumpNow bei gestopptem Transport', () => {
      engine.setSafeMode(true);
      tick(5.0);
      engine.queue('c', 'e-c'); // Queue läuft — dann stoppen
      tick(6.0, false);
      expect(engine.jumpNow([4, 4])).toBe(true);
    });
  });

  describe('Autoplay über die Setlist-Reihenfolge', () => {
    it('Songende: springt zum nächsten Setlist-Eintrag (nicht Arrangement)', () => {
      tick(31.0); // in A, currentEntry = e-a
      expect(engine.getState().currentEntryId).toBe('e-a');

      tick(32.4); // A-Ende überschritten → nächster Eintrag ist e-c (Song C bei 80)
      expect(bridge.actions).toContain('pos:80');
      expect(engine.getState().currentEntryId).toBe('e-c');
      expect(engine.getState().playedEntryIds).toContain('e-a');
    });

    it('läuft natürlich weiter, wenn der nächste Eintrag der Arrangement-Nachbar ist', () => {
      engine.setActiveSetlist({
        id: 'natural',
        name: 'Natural',
        entries: [
          { entryId: 'n-a', songId: 'a' },
          { entryId: 'n-b', songId: 'b' },
        ],
      });
      tick(31.0);
      tick(32.4); // B beginnt exakt bei 32 → kein Teleport nötig
      expect(bridge.actions.filter((a) => a.startsWith('pos:'))).toHaveLength(0);
      expect(engine.getState().currentEntryId).toBe('n-b');
    });

    it('stopAfter: stoppt und bereitet den nächsten Song vor', () => {
      engine.setSongs([{ ...songA, stopAfter: true }, songB, songC]);
      tick(31.0);
      tick(32.4);
      expect(bridge.actions).toContain('stop');
      expect(bridge.actions).toContain('pos:80'); // nächster Eintrag e-c vorbereitet
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    it('Ende der Setlist: Stop', () => {
      engine.setActiveSetlist({
        id: 'solo',
        name: 'Solo',
        entries: [{ entryId: 's-a', songId: 'a' }],
      });
      tick(31.0);
      tick(32.4);
      expect(bridge.actions).toContain('stop');
    });

    it('skip-Override wird bei der Navigation übersprungen', () => {
      engine.setActiveSetlist({
        id: 'skip',
        name: 'Skip',
        entries: [
          { entryId: 'k-a', songId: 'a' },
          { entryId: 'k-c', songId: 'c', overrides: { skip: true } },
          { entryId: 'k-b', songId: 'b' },
        ],
      });
      tick(31.0);
      tick(32.4); // e-c ist geskippt → direkt zu B; B beginnt bei 32 → kein Teleport
      expect(engine.getState().currentEntryId).toBe('k-b');
    });
  });

  describe('Navigation', () => {
    it('nextSong/prevSong folgen der Setlist', () => {
      tick(5.0, false);
      expect(engine.getState().currentEntryId).toBe('e-a');
      engine.nextSong([4, 4]); // stehend → sofort
      expect(bridge.actions).toContain('pos:80');
      expect(engine.getState().currentEntryId).toBe('e-c');

      engine.prevSong([4, 4]);
      expect(bridge.actions).toContain('pos:0');
      expect(engine.getState().currentEntryId).toBe('e-a');
    });
  });

  describe('Section-Loop', () => {
    it('legt das Loop-Bracket um die Section und räumt beim Sprung auf', () => {
      engine.loopSection('a', 'a#1', true);
      expect(bridge.loop).toEqual({ start: 16, length: 16, enabled: true });
      expect(engine.getState().loopSectionId).toBe('a#1');

      engine.queue('c', 'e-c'); // stehend → sofortiger Sprung räumt den Loop ab
      expect(bridge.loop.enabled).toBe(false);
      expect(engine.getState().loopSectionId).toBeUndefined();
    });

    it('deaktivieren räumt den State auf', () => {
      engine.loopSection('a', 'a#1', true);
      engine.loopSection('a', 'a#1', false);
      expect(bridge.loop.enabled).toBe(false);
      expect(engine.getState().loopSectionId).toBeUndefined();
    });
  });

  describe('Locator-Sprünge über Lives Quantisierung', () => {
    beforeEach(() => {
      bridge.transport.launchQuantization = 4;
      // Lives Index weicht absichtlich von der Zeit-Reihenfolge ab
      bridge.cuePoints = [
        { name: 'C', timeBeats: 80, index: 0 },
        { name: 'A', timeBeats: 0, index: 1 },
        { name: 'B', timeBeats: 32, index: 2 },
      ];
    });

    function tickAt(positionBeats: number): void {
      bridge.transport.isPlaying = true;
      bridge.transport.positionBeats = positionBeats;
      engine.handleTransportTick({ ...bridge.transport });
    }

    it('Autoplay über eine Lücke: Sprung geht im letzten Takt an Live, kein Host-Sprung', () => {
      tickAt(20);
      expect(bridge.actions).not.toContain('jump:0');
      tickAt(29); // 3 Beats vor dem Songende (A endet bei 32), Setlist: A → C
      expect(bridge.actions).toContain('jump:0');
      tickAt(31.5);
      tickAt(80.2); // Live ist an der Taktgrenze gesprungen
      expect(bridge.actions.filter((action) => action.startsWith('pos:'))).toEqual([]);
      expect(engine.getState().currentEntryId).toBe('e-c');
      expect(engine.getState().playedEntryIds).toContain('e-a');
    });

    it('springt Live nicht, springt der Host selbst (Fallback)', () => {
      tickAt(29);
      expect(bridge.actions).toContain('jump:0');
      tickAt(32.6);
      expect(bridge.actions).toContain('pos:80');
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    it('quantized: Queue geht sofort an Live, der Queue-Eintrag verschwindet beim Ankommen', () => {
      tickAt(5);
      engine.queue('b', 'e-b');
      tickAt(5.1);
      expect(bridge.actions).toContain('jump:2');
      expect(engine.getState().queued?.songId).toBe('b');
      tickAt(32.1);
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().currentEntryId).toBe('e-b');
    });

    it('endOfSection: erst im letzten Takt vor dem Section-Ende', () => {
      engine.setJumpMode('endOfSection');
      tickAt(4);
      engine.queue('c', 'e-c');
      tickAt(8);
      expect(bridge.actions).not.toContain('jump:0');
      tickAt(13); // Section a#0 endet bei 16
      expect(bridge.actions).toContain('jump:0');
    });

    it('ohne Quantisierung „1 Bar" bleibt es beim Host-Sprung', () => {
      bridge.transport.launchQuantization = 0;
      tickAt(29);
      expect(bridge.actions).not.toContain('jump:0');
      tickAt(32.05);
      expect(bridge.actions).toContain('pos:80');
    });

    it('Stop verwirft den übergebenen Sprung', () => {
      tickAt(29);
      bridge.transport.isPlaying = false;
      engine.handleTransportTick({ ...bridge.transport });
      tickAt(29.5);
      // neu übergeben, weil der alte Sprung mit dem Stop verfallen ist
      expect(bridge.actions.filter((action) => action === 'jump:0')).toHaveLength(2);
    });
  });

  describe('Auto-Loops (+LOOP / +LOOPFULL)', () => {
    // Song D: Gebet-Teil loopt (24 Beats), danach geht es nahtlos weiter
    const loopFull = { enabled: false, count: 'infinite' as const, mode: 'full' as const };
    const songD = makeSong('d', 200, 72, {
      sections: [
        { id: 'd#0', name: 'Aufruf', startBeat: 200, lengthBeats: 24 },
        { id: 'd#1', name: 'Gebet', startBeat: 224, lengthBeats: 24, loop: loopFull },
        { id: 'd#2', name: 'Vers', startBeat: 248, lengthBeats: 24 },
      ],
    });

    beforeEach(() => {
      engine.setSongs([songA, songB, songC, songD]);
      engine.setActiveSetlist({
        id: 't', name: 'T', entries: [{ entryId: 'e-d', songId: 'd' }, { entryId: 'e-a', songId: 'a' }],
      });
      tick(210, false); // Startposition ohne Grenz-Überschreitung
    });

    it('setzt das Loop-Bracket beim Betreten der Section', () => {
      tick(220);
      expect(bridge.loop.enabled).toBe(false);
      tick(224.1);
      expect(bridge.actions).toContain('loop:224:24:true');
      expect(engine.getState().loopSectionId).toBe('d#1');
    });

    it('„Loop beenden" löst den Loop und setzt ihn in derselben Section nicht neu', () => {
      tick(224.1);
      engine.loopSection('d', 'd#1', false);
      tick(230);
      tick(240);
      expect(bridge.loop.enabled).toBe(false);
      expect(engine.getState().loopSectionId).toBeUndefined();
      tick(248.2); // weiter in den Vers
      tick(225); // später wieder in die Gebet-Section: Auto-Loop greift erneut
      expect(engine.getState().loopSectionId).toBe('d#1');
    });

    it('+LOOP:n löst den Loop nach n Durchläufen', () => {
      const counted = makeSong('d', 200, 72, {
        sections: [
          { id: 'd#0', name: 'Aufruf', startBeat: 200, lengthBeats: 24 },
          { id: 'd#1', name: 'Gebet', startBeat: 224, lengthBeats: 24, loop: { enabled: false, count: 2, mode: 'standard' } },
          { id: 'd#2', name: 'Vers', startBeat: 248, lengthBeats: 24 },
        ],
      });
      engine.setSongs([songA, songB, songC, counted]);
      tick(224.1);
      tick(247.9);
      tick(224.05); // erster Rücksprung → zweiter Durchlauf läuft, danach Schluss
      expect(engine.getState().loopSectionId).toBeUndefined();
      expect(bridge.loop.enabled).toBe(false);
    });

    it('+LOOPFULL: quantized wartet bis zum Loop-Ende und löst den Loop davor', () => {
      tick(224.1);
      engine.queue('a', 'e-a');
      tick(229); // nächste Taktgrenze (232) wird ignoriert
      tick(232.2);
      expect(bridge.actions.filter((action) => action.startsWith('pos:'))).toEqual([]);
      // Letzter Takt vor dem Loop-Ende: Das Ziel (0) liegt davor, also wird
      // aus dem Section-Loop die Sprung-Klammer 0–248, und Live springt selbst
      tick(244.5);
      expect(bridge.actions).toContain('loop:0:248:true');
      tick(247.9);
      tick(0.1);
      expect(bridge.loop.enabled).toBe(false);
      expect(jumps()).toEqual([]);
      expect(engine.getState().queued).toBeUndefined();

    });

    it('+LOOPFULL mit „Nächster Takt": springt an der nächsten Taktgrenze statt am Loop-Ende', () => {
      tick(224.1);
      engine.queue('a', 'e-a');
      expect(engine.jumpAtNextBar()).toBe(true);
      expect(engine.getState().queued?.atNextBar).toBe(true);
      tick(228.5); // letzter Takt vor der Grenze 232
      expect(bridge.actions).toContain('loop:0:232:true');
      tick(231.9);
      tick(0.1);
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().currentEntryId).toBe('e-a');
    });

    it('„Nächster Takt" ohne gecueten Song macht nichts', () => {
      expect(engine.jumpAtNextBar()).toBe(false);
    });
  });

  describe('Rückwärts-Sprung über die Loop-Klammer', () => {
    beforeEach(() => {
      tick(20);
      engine.queue('a', 'e-a', 'a#0'); // zurück an den Anfang von A
    });

    it('legt die Klammer Ziel → Grenze, Live springt selbst', () => {
      tick(20.2);
      expect(bridge.actions).toContain('loop:0:24:true');
      expect(jumps()).toHaveLength(0);

      tick(23.8);
      tick(0.1); // Live ist an der Grenze 24 zurückgesprungen
      expect(bridge.actions).toContain('loopEnabled:false');
      expect(bridge.loop.enabled).toBe(false);
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().currentEntryId).toBe('e-a');
      expect(jumps()).toHaveLength(0);
    });

    it('neu gequeuet: Klammer wird zurückgenommen', () => {
      tick(20.2);
      engine.queue('c', 'e-c');
      expect(bridge.loop.enabled).toBe(false);
    });

    it('springt Live nicht, springt der Host selbst', () => {
      tick(20.2);
      tick(24.6);
      expect(jumps()).toEqual([0]);
      expect(bridge.loop.enabled).toBe(false);
    });

    it('zu knapp vor der Grenze: kein Loop, Host-Sprung mit Raster', () => {
      bridge.actions.length = 0;
      tick(23.7);
      tick(23.9);
      expect(bridge.actions.some((a) => a.startsWith('loop:'))).toBe(false);
      expect(jumps()).toHaveLength(1);
    });
  });

  describe('Gespielt zurücksetzen', () => {
    it('löscht alle Markierungen auf einmal', () => {
      engine.markPlayed('e-a', true);
      engine.markPlayed('e-c', true);
      engine.resetPlayed();
      expect(engine.getState().playedEntryIds).toEqual([]);
    });
  });

  describe('Tabs deaktivieren', () => {
    it('übernimmt gültige Tabs, Settings bleiben immer sichtbar', () => {
      engine.setHiddenViews(['lyrics', 'settings', 'lyrics', 42, 'mixer']);
      expect(engine.getState().hiddenViews).toEqual(['lyrics', 'mixer']);
      engine.setHiddenViews('kaputt');
      expect(engine.getState().hiddenViews).toEqual(['lyrics', 'mixer']);
    });
  });

  describe('Programmpunkte (Begrüßung, Predigt, Übergabegebet …)', () => {
    // A stoppt (→ Begrüßung), B läuft ohne Stopp über das Übergabegebet in C
    const programSetlist: Setlist = {
      id: 'p',
      name: 'Programm',
      entries: [
        { entryId: 'e-a', songId: 'a', overrides: { stopAfter: true } },
        { entryId: 'p-1', kind: 'program', title: 'BEGRÜSSUNG', notes: 'emotional begleiten' },
        { entryId: 'e-b', songId: 'b' },
        { entryId: 'p-2', kind: 'program', title: 'ÜBERGABEGEBET' },
        { entryId: 'e-c', songId: 'c' },
      ],
    };

    beforeEach(() => {
      engine.setActiveSetlist(structuredClone(programSetlist));
    });

    it('nach stopAfter steht die Anzeige auf dem Programmpunkt, Playhead am nächsten Song', () => {
      tick(31.0);
      tick(32.4);
      expect(bridge.actions).toContain('stop');
      expect(bridge.transport.positionBeats).toBe(32);
      expect(engine.getState().currentEntryId).toBe('p-1');
      // Positionsmeldungen bei stehendem Transport ändern daran nichts
      tick(32, false);
      tick(32, false);
      expect(engine.getState().currentEntryId).toBe('p-1');
    });

    it('Play am Programmpunkt startet den nächsten Song, nicht den beendeten', () => {
      tick(31.0);
      tick(32.4);
      tick(31.9, false); // verspätete Meldung: Live meldet noch das Ende von A
      bridge.actions = [];
      engine.startPlayback('play');
      expect(bridge.actions).toEqual(['pos:32', 'continue']);
      expect(engine.getState().currentEntryId).toBe('e-b');
    });

    it('Continue (Leertaste, MIDI, AbleSet /global/play) ebenso', () => {
      tick(31.0);
      tick(32.4);
      tick(32, false);
      bridge.actions = [];
      engine.startPlayback('continue');
      expect(bridge.actions).toEqual(['continue']);
      bridge.actions = [];
      tick(31.95, true); // Live läuft an der Stop-Stelle an → Sprung ans Ziel
      expect(bridge.actions).toEqual(['pos:32']);
      expect(engine.getState().currentEntryId).toBe('e-b');
    });

    it('Tap auf einen Programmpunkt bei Stop wählt ihn aus, ohne den Playhead zu bewegen', () => {
      tick(5, false);
      bridge.actions = [];
      engine.selectEntry('p-2');
      expect(bridge.actions).toEqual([]);
      expect(engine.getState().currentEntryId).toBe('p-2');
      tick(5, false);
      expect(engine.getState().currentEntryId).toBe('p-2');

      // Play startet den Song nach dem Programmpunkt
      engine.startPlayback('play');
      expect(bridge.actions).toEqual(['pos:80', 'continue']);
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    it('queue() mit einem Programmpunkt springt nicht', () => {
      tick(5, false);
      bridge.actions = [];
      engine.queue('a', 'p-1');
      expect(bridge.actions).toEqual([]);
      expect(engine.getState().queued).toBeUndefined();
      expect(engine.getState().currentEntryId).toBe('p-1');
    });

    it('nach dem Programmpunkt: Tap auf einen Song springt wie gewohnt dorthin', () => {
      tick(31.0);
      tick(32.4);
      engine.queue('c', 'e-c');
      expect(bridge.actions).toContain('pos:80');
      expect(engine.getState().currentEntryId).toBe('e-c');
      bridge.actions = [];
      engine.startPlayback('play');
      // Anzeige steht schon am Ziel; Folgesprung beim Anlaufen
      expect(bridge.actions).toEqual(['continue']);
    });

    it('bei laufendem Transport: Tap auf einen Programmpunkt ist wirkungslos', () => {
      tick(40, false);
      tick(40.2);
      bridge.actions = [];
      engine.selectEntry('p-2');
      expect(bridge.actions).toEqual([]);
      expect(engine.getState().currentEntryId).toBe('e-b');
    });

    it('Next/Prev im Lauf überspringen Programmpunkte und queuen Songs', () => {
      tick(40, false);
      tick(40.2); // in B
      expect(engine.getState().currentEntryId).toBe('e-b');
      engine.nextSong();
      expect(engine.getState().queued).toEqual({ songId: 'c', entryId: 'e-c' });
      engine.prevSong();
      expect(engine.getState().queued).toEqual({ songId: 'a', entryId: 'e-a' });
    });

    it('Next/Prev vom Programmpunkt aus: Song danach bzw. davor', () => {
      tick(5, false);
      engine.selectEntry('p-2');
      engine.nextSong();
      expect(engine.getState().currentEntryId).toBe('e-c');
      engine.selectEntry('p-2');
      engine.prevSong();
      expect(engine.getState().currentEntryId).toBe('e-b');
    });

    it('Autoplay läuft über einen Programmpunkt ohne Stopp in den nächsten Song', () => {
      tick(63.0, false);
      tick(63.2); // Ende von B
      tick(64.4);
      expect(bridge.actions).not.toContain('stop');
      expect(bridge.actions).toContain('pos:80');
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    it('Programmpunkte zählen nicht als Locator-Sprungziel (Autoplay an Live übergeben)', () => {
      bridge.transport.launchQuantization = 4;
      bridge.cuePoints = [
        { name: 'A', timeBeats: 0, index: 0 },
        { name: 'B', timeBeats: 32, index: 1 },
        { name: 'C', timeBeats: 80, index: 2 },
      ];
      tick(61, false);
      tick(61.2);
      expect(bridge.actions).toContain('jump:2');
      tick(80.2);
      expect(engine.getState().currentEntryId).toBe('e-c');
    });

    describe('mit Auto-Loop (Macht hoch die Tür → Übergabegebet)', () => {
      const loopFull = { enabled: false, count: 'infinite' as const, mode: 'full' as const };
      const songD = makeSong('d', 200, 72, {
        sections: [
          { id: 'd#0', name: 'Aufruf', startBeat: 200, lengthBeats: 24 },
          { id: 'd#1', name: 'Aufruf + Gebet', startBeat: 224, lengthBeats: 24, loop: loopFull },
          { id: 'd#2', name: 'Outro', startBeat: 248, lengthBeats: 24 },
        ],
      });

      beforeEach(() => {
        engine.setSongs([songA, songB, songC, songD]);
        engine.setActiveSetlist({
          id: 'l',
          name: 'Loop',
          entries: [
            { entryId: 'e-d', songId: 'd' },
            { entryId: 'p-gebet', kind: 'program', title: 'ÜBERGABEGEBET', notes: 'Begleitung' },
            { entryId: 'e-c', songId: 'c' },
          ],
        });
        tick(210, false);
      });

      it('Loop greift, aktueller Eintrag bleibt der Song, Tap auf den Programmpunkt stört nicht', () => {
        tick(224.1);
        expect(engine.getState().loopSectionId).toBe('d#1');
        expect(engine.getState().currentEntryId).toBe('e-d');
        bridge.actions = [];
        engine.selectEntry('p-gebet');
        tick(247.9);
        tick(224.05); // Live loopt zurück
        expect(bridge.actions).toEqual([]);
        expect(bridge.loop.enabled).toBe(true);
        expect(engine.getState().loopSectionId).toBe('d#1');
        expect(engine.getState().currentEntryId).toBe('e-d');
      });

      it('„Loop beenden" → läuft zu Ende und ohne Stopp in den Song nach dem Programmpunkt', () => {
        tick(224.1);
        engine.loopSection('d', 'd#1', false);
        tick(247.9);
        tick(248.1); // aus dem Loop heraus
        expect(engine.getState().loopSectionId).toBeUndefined();
        tick(271.9);
        tick(272.2); // Songende von D
        expect(bridge.actions).not.toContain('stop');
        expect(bridge.actions).toContain('pos:80');
        expect(engine.getState().currentEntryId).toBe('e-c');
      });

      it('Next im Loop queuet den Song (nicht den Programmpunkt) und wartet das Loop-Ende ab', () => {
        tick(224.1);
        engine.nextSong();
        expect(engine.getState().queued).toEqual({ songId: 'c', entryId: 'e-c' });
        tick(229);
        tick(232.2); // Taktgrenze im +LOOPFULL wird ignoriert
        expect(jumps()).toEqual([]);
      });
    });
  });

  describe('Played-Tracking', () => {
    it('markPlayed togglet', () => {
      engine.markPlayed('e-a', true);
      expect(engine.getState().playedEntryIds).toEqual(['e-a']);
      engine.markPlayed('e-a', false);
      expect(engine.getState().playedEntryIds).toEqual([]);
    });
  });
});
