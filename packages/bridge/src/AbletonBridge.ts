/**
 * Abstraktion der Ableton-Anbindung. Weg A (OSC-Remote-Script, AbletonOSC-
 * Stil) und Weg B (Max for Live, beat-genau) implementieren dieses Interface,
 * damit der Host sie austauschen kann, ohne dass sich sonst etwas ändert.
 */

import type { EventEmitter } from 'node:events';
import type { BridgeStatus, CuePoint, MirrorTargetStatus, TrackInfo } from '@unableset/shared';

/** Roh-Transportdaten, wie die Bridge sie aus Live liest. */
export interface BridgeTransport {
  isPlaying: boolean;
  /** Position in Beats (Viertelnoten, `current_song_time`). */
  positionBeats: number;
  bpm: number;
  timeSig: [number, number];
  /**
   * Globale Quantisierung in Live (`clip_trigger_quantization`, 4 = 1 Takt).
   * Fehlt, solange sie nicht gelesen wurde.
   */
  launchQuantization?: number;
}

export interface AbletonBridgeEvents {
  /** Verbindungsstatus zu Live hat sich geändert. */
  status: [BridgeStatus];
  /** Transport-Snapshot (Position/Tempo/Playing/Taktart) hat sich geändert. */
  transport: [BridgeTransport];
  /** Cue-Point-Liste wurde (neu) gelesen. */
  cuePoints: [CuePoint[]];
  /** Lyric-Zeilen (Clips auf „Lyrics…"-Tracks) wurden (neu) gelesen. */
  lyricLines: [CuePoint[]];
  /** Section-Clips (Clips auf der Spur „Sections" bzw. `+SECTIONS`) wurden (neu) gelesen. */
  sectionClips: [CuePoint[]];
  /** Arrangement-Länge in Beats wurde gelesen. */
  songLength: [number];
  /** Track-Liste (Mixer) wurde (neu) gelesen. */
  tracks: [TrackInfo[]];
  /** Status gespiegelter Backup-Rigs (nur MirrorBridge, M6). */
  mirrors: [MirrorTargetStatus[]];
  /** Nicht-fataler Fehler (nur Logging — die Show läuft weiter). */
  bridgeError: [Error];
}

export interface AbletonBridge extends EventEmitter<AbletonBridgeEvents> {
  /** Baut die Verbindung auf und hält sie (Reconnect inklusive). Idempotent. */
  connect(): Promise<void>;
  /** Trennt sauber (Listener in Live abmelden, Sockets schließen). */
  disconnect(): Promise<void>;
  getStatus(): BridgeStatus;
  getTransport(): BridgeTransport;
  /** Zuletzt gelesene Cue-Point-Liste (Index-Basis für jumpToCuePoint). */
  getCuePoints(): CuePoint[];
  /** Cue Points neu aus Live lesen; emittiert zusätzlich `cuePoints`. */
  refreshCuePoints(): Promise<CuePoint[]>;
  /**
   * Lyric-Zeilen aus Arrangement-Clips auf Tracks lesen, deren Name mit
   * „Lyrics" beginnt (Clip-Name = Zeile, Clip-Start = Timing).
   */
  refreshLyricLines(): Promise<CuePoint[]>;
  /**
   * Sections aus Arrangement-Clips der Spur „Sections" (oder einer Spur mit
   * `+SECTIONS` im Namen) lesen — wie AbleSets Sections-Track.
   */
  refreshSectionClips(): Promise<CuePoint[]>;

  play(): void;
  stop(): void;
  continuePlayback(): void;
  /**
   * Lives `start_playing`: startet am Start-Marker (Einfügemarke). Bei
   * stehendem Transport setzt nur ein Locator-Sprung diesen Marker —
   * `set/current_song_time` nicht, und `continue_playing` spielt an der
   * Stop-Stelle weiter (am echten Live 12 gemessen). Für „Song antippen,
   * dann Play" deshalb: jumpToCuePoint, dann startPlaying.
   */
  startPlaying(): void;
  /**
   * Springt auf einen Cue Point (`CuePoint.index`, also Lives eigener Index).
   * Läuft Live, wartet Live selbst bis zur nächsten Quantisierungsgrenze
   * (`launchQuantization`) — sample-genau, unabhängig von OSC-Latenz.
   */
  jumpToCuePoint(index: number): void;
  /** Setzt die Song-Position (Beats) — Basis aller Setlist-Jumps. */
  setSongPosition(beats: number): void;

  /** Ableton-Loop-Bracket setzen/aktivieren (für Section-Loops). */
  setLoop(startBeats: number, lengthBeats: number, enabled: boolean): void;
  setLoopEnabled(enabled: boolean): void;

  /** Mixer: Tracks neu aus Live lesen; emittiert zusätzlich `tracks`. */
  refreshTracks(): Promise<TrackInfo[]>;
  setTrackVolume(trackIndex: number, volume: number): void;
  setTrackMute(trackIndex: number, mute: boolean): void;
  setTrackSolo(trackIndex: number, solo: boolean): void;
}
