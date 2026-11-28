/**
 * Jump-/Quantisierungs-Logik als reine Funktionen — das Herzstück von M2.
 * Der Host rechnet die Sprunggrenzen aus Position + Taktart selbst (Weg A
 * liefert keine Beat-Callbacks); alles hier ist deshalb unit-getestet.
 */

import { barAnchorBeats, quarterBeatsPerBar } from './beats.js';
import type { JumpMode, Section, Song } from './types.js';

/** Nächste Taktgrenze strikt nach der Position, Raster ab `anchorBeats`. */
export function nextBarBoundary(
  positionBeats: number,
  timeSig: [number, number],
  anchorBeats = 0,
): number {
  const perBar = quarterBeatsPerBar(timeSig);
  const relative = positionBeats - anchorBeats;
  const bars = Math.floor(relative / perBar + 1e-9);
  const boundary = anchorBeats + (bars + 1) * perBar;
  // Position exakt auf einer Taktgrenze: die nächste ist einen Takt weiter
  return boundary <= positionBeats + 1e-9 ? boundary + perBar : boundary;
}

/** Section, in der eine Position liegt. */
export function sectionAtBeat(song: Song, positionBeats: number): Section | undefined {
  return song.sections.find(
    (section) =>
      positionBeats >= section.startBeat &&
      positionBeats < section.startBeat + section.lengthBeats,
  );
}

/**
 * Beat-Position, an der ein gequeueter Sprung ausgeführt werden soll.
 * `null` = nicht automatisch springen (manual) bzw. sofort (wenn gestoppt).
 */
export function jumpBoundaryFor(
  mode: JumpMode,
  positionBeats: number,
  timeSig: [number, number],
  currentSong: Song | undefined,
): number | null {
  const songEnd = currentSong ? currentSong.startBeat + currentSong.lengthBeats : null;
  const section = currentSong ? sectionAtBeat(currentSong, positionBeats) : undefined;
  const sectionEnd = section ? section.startBeat + section.lengthBeats : null;
  const anchor = barAnchorBeats(currentSong, positionBeats);
  const nextBar = () => nextBarBoundary(positionBeats, timeSig, anchor);

  switch (mode) {
    case 'manual':
      return null;
    case 'quantized': {
      // Nie über Section- oder Songende hinaus: dort beginnt sicher ein Takt,
      // auch wenn danach die Taktart wechselt
      return Math.min(nextBar(), sectionEnd ?? Infinity, songEnd ?? Infinity);
    }
    case 'endOfSection':
      return sectionEnd ?? songEnd ?? nextBar();
    case 'endOfSong':
      return songEnd ?? nextBar();
    case 'dynamic':
      // nächstgelegene musikalisch sinnvolle Grenze: Section-Ende, sonst Taktgrenze
      return sectionEnd ?? (songEnd !== null
        ? Math.min(nextBar(), songEnd)
        : nextBar());
  }
}

/**
 * Hat die Wiedergabe zwischen zwei Polling-Ticks eine Grenze überschritten?
 * (prev < boundary <= now, tolerant gegen Float-Rundung)
 */
export function crossedBoundary(
  prevPositionBeats: number,
  positionBeats: number,
  boundaryBeats: number,
): boolean {
  return prevPositionBeats < boundaryBeats - 1e-9 && positionBeats >= boundaryBeats - 1e-9;
}

/** Ziel-Position eines Sprungs inkl. optionalem Pre-Roll (Count-in in Takten). */
export function jumpTargetBeats(
  song: Song,
  section: Section | undefined,
  preRollBars: number,
  timeSig: [number, number],
): number {
  const target = section ? section.startBeat : song.startBeat;
  if (preRollBars <= 0) return target;
  const perBar = quarterBeatsPerBar(timeSig);
  // Pre-Roll nie vor den Songanfang (bei Section-Sprüngen innerhalb des Songs)
  return Math.max(song.startBeat, target - preRollBars * perBar);
}

/** Mindestens so viele Beats vor Songende gilt der „Danach"-Hinweis als fällig. */
const AFTERWARDS_MIN_BEATS = 32;

/**
 * Soll der „Danach"-Hinweis jetzt groß erscheinen? Ab der letzten Section des
 * Songs, aber mindestens die letzten 32 Beats (ein kurzes „Big Ending" allein
 * wäre zu knapp), bis zum Songende.
 */
export function afterwardsDue(song: Song, positionBeats: number): boolean {
  const end = song.startBeat + song.lengthBeats;
  if (positionBeats < song.startBeat || positionBeats >= end) return false;
  const last = song.sections[song.sections.length - 1];
  const from = Math.min(last ? last.startBeat : end, end - AFTERWARDS_MIN_BEATS);
  return positionBeats >= from;
}
