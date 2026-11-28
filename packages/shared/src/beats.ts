/**
 * Beat-/Takt-Mathematik. Ableton liefert Positionen in Viertelnoten-Beats
 * (`current_song_time`), unabhängig von der Taktart.
 */

import type { Song } from './types.js';

/** Viertelnoten-Beats pro Takt für eine Taktart, z. B. 4/4 → 4, 6/8 → 3. */
export function quarterBeatsPerBar(timeSig: [number, number]): number {
  const [numerator, denominator] = timeSig;
  if (numerator <= 0 || denominator <= 0) return 4;
  return numerator * (4 / denominator);
}

export interface BarBeat {
  bar: number;
  beat: number;
}

/**
 * Beat-Position → Takt/Schlag (beide 1-basiert, wie in Live), gezählt ab
 * `anchorBeats` (einer sicheren Taktgrenze). `beat` zählt in Zählzeiten der
 * Taktart (bei 6/8 also 1..6).
 */
export function beatsToBarBeat(
  positionBeats: number,
  timeSig: [number, number],
  anchorBeats = 0,
): BarBeat {
  const perBar = quarterBeatsPerBar(timeSig);
  const safePosition = Math.max(0, positionBeats - anchorBeats);
  const bar = Math.floor(safePosition / perBar + 1e-9) + 1;
  const beatInBarQuarter = Math.max(0, safePosition - (bar - 1) * perBar);
  const quarterPerCount = 4 / timeSig[1];
  const beat = Math.floor(beatInBarQuarter / quarterPerCount + 1e-9) + 1;
  return { bar, beat };
}

/**
 * Letzte sichere Taktgrenze an/vor der Position: Anfang der Section, sonst
 * des Songs. Ein Raster ab Beat 0 stimmt nach Taktartwechseln (3/8, 6/8 …)
 * nicht mehr — Live liefert nur die aktuelle Taktart, keine Taktart-Karte.
 */
export function barAnchorBeats(song: Song | undefined, positionBeats: number): number {
  if (!song || positionBeats < song.startBeat) return 0;
  let anchor = song.startBeat;
  for (const section of song.sections) {
    if (section.startBeat <= positionBeats + 1e-9 && section.startBeat > anchor) {
      anchor = section.startBeat;
    }
  }
  return anchor;
}

/**
 * Takt/Schlag für die Anzeige: Takte ab Songanfang, der Schlag richtet sich
 * an der letzten Section aus (stimmt also auch nach Taktartwechseln).
 * Außerhalb eines Songs absolut ab Beat 0.
 */
export function songBarBeat(
  song: Song | undefined,
  positionBeats: number,
  timeSig: [number, number],
): BarBeat {
  if (!song || positionBeats < song.startBeat) return beatsToBarBeat(positionBeats, timeSig);
  const anchor = barAnchorBeats(song, positionBeats);
  const perBar = quarterBeatsPerBar(timeSig);
  const barsBefore = Math.round((anchor - song.startBeat) / perBar);
  const local = beatsToBarBeat(positionBeats, timeSig, anchor);
  return { bar: barsBefore + local.bar, beat: local.beat };
}

/** Dauer in Sekunden für eine Beat-Strecke bei gegebenem Tempo. */
export function beatsToSeconds(beats: number, bpm: number): number {
  if (bpm <= 0) return 0;
  return (beats / bpm) * 60;
}

/** Findet den Song, in dem eine Beat-Position liegt (Lücken → undefined). */
export function findSongAtBeat(songs: Song[], positionBeats: number): Song | undefined {
  return songs.find(
    (song) =>
      positionBeats >= song.startBeat && positionBeats < song.startBeat + song.lengthBeats,
  );
}
