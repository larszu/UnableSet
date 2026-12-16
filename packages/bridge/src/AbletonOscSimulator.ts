/**
 * AbletonOSC-Simulator: bildet die vom Host genutzte Teilmenge des
 * AbletonOSC-Protokolls über echtes UDP nach — inklusive laufendem Transport,
 * Loop-Bracket und Mixer-Tracks.
 *
 * Einsatz: Entwicklung ohne Live, Headless-E2E-Tests, Screenshots.
 * Die produktive Bridge (OscAbletonBridge) läuft dagegen unverändert wie
 * gegen ein echtes Ableton Live.
 */

import osc from 'osc';
import type { OscPacket, OscTypedArg, RemoteInfo, UDPPort } from 'osc';
import { OSC_ADDR } from '@unableset/shared';

export interface SimulatorTrack {
  name: string;
  volume: number;
  mute: boolean;
  solo: boolean;
}

export interface SimulatorLyricTrack {
  name: string;
  /** [Zeile, Startbeat] — Arrangement-Clips auf dem Lyrics-Track. */
  clips: [string, number][];
}

export interface AbletonOscSimulatorOptions {
  port: number;
  tempo?: number;
  timeSig?: [number, number];
  /** [Name, Zeit in Beats] — dieselbe Notation wie echte Ableton-Locators. */
  cuePoints?: [string, number][];
  songLengthBeats?: number;
  tracks?: SimulatorTrack[];
  lyricTracks?: SimulatorLyricTrack[];
  /** Spuren mit Section-Clips (Name „Sections" oder `+SECTIONS`). */
  sectionTracks?: SimulatorLyricTrack[];
  /** Lives globale Quantisierung (`clip_trigger_quantization`), Default 4 = 1 Takt. */
  launchQuantization?: number;
  liveVersion?: [number, number];
}

const S = (value: string): OscTypedArg => ({ type: 's', value });
const I = (value: number): OscTypedArg => ({ type: 'i', value });
const F = (value: number): OscTypedArg => ({ type: 'f', value });

interface Listener {
  address: string;
  port: number;
}

export class AbletonOscSimulator {
  private readonly port: UDPPort;
  private readonly opts: Required<AbletonOscSimulatorOptions>;

  tempo: number;
  timeSig: [number, number];
  cuePoints: [string, number][];
  songLengthBeats: number;
  tracks: SimulatorTrack[];
  lyricTracks: SimulatorLyricTrack[];
  sectionTracks: SimulatorLyricTrack[];
  launchQuantization: number;
  /** Gequeueter Locator-Sprung, den „Live" an der nächsten Taktgrenze ausführt. */
  pendingCueJump: { target: number; atBeat: number } | null = null;

  isPlaying = false;
  positionBeats = 0;
  /**
   * Arrangement-Einfügemarke: start_playing springt (wie in echtem Live)
   * hierhin — set/current_song_time verschiebt sie NICHT.
   */
  insertMarkerBeats = 0;
  /**
   * Stop-Stelle: continue_playing spielt (wie in echtem Live) hier weiter.
   * Bei stehendem Transport verschieben sie weder set/current_song_time noch
   * ein Locator-Sprung — nur laufendes Playback.
   */
  resumeBeats = 0;
  loop = { start: 0, length: 4, enabled: false };

  private tickTimer: NodeJS.Timeout | null = null;
  private lastTickAt = 0;
  private readonly listeners = new Map<string, Map<string, Listener>>();
  private closed = false;

  constructor(options: AbletonOscSimulatorOptions) {
    this.opts = {
      port: options.port,
      tempo: options.tempo ?? 120,
      timeSig: options.timeSig ?? [4, 4],
      cuePoints: options.cuePoints ?? [],
      songLengthBeats: options.songLengthBeats ?? 256,
      tracks: options.tracks ?? [],
      lyricTracks: options.lyricTracks ?? [],
      sectionTracks: options.sectionTracks ?? [],
      launchQuantization: options.launchQuantization ?? 4,
      liveVersion: options.liveVersion ?? [12, 1],
    };
    this.tempo = this.opts.tempo;
    this.timeSig = [...this.opts.timeSig];
    this.cuePoints = this.opts.cuePoints.map(([name, time]) => [name, time]);
    this.songLengthBeats = this.opts.songLengthBeats;
    this.tracks = this.opts.tracks.map((track) => ({ ...track }));
    this.lyricTracks = this.opts.lyricTracks.map((track) => ({
      ...track,
      clips: track.clips.map(([name, start]) => [name, start] as [string, number]),
    }));

    this.sectionTracks = this.opts.sectionTracks.map((track) => ({
      ...track,
      clips: track.clips.map(([name, start]) => [name, start] as [string, number]),
    }));
    this.launchQuantization = this.opts.launchQuantization;

    this.port = new osc.UDPPort({
      localAddress: '127.0.0.1',
      localPort: options.port,
      metadata: true,
    });
    this.port.on('message', (msg, _timeTag, info) => this.onMessage(msg, info));
    this.port.on('error', () => {
      // Simulator: UDP-Fehler ignorieren
    });
  }

  async open(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.port.once('ready', resolve);
      this.port.open();
    });
    this.lastTickAt = Date.now();
    this.tickTimer = setInterval(() => this.tick(), 50);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    this.port.close();
  }

  /** Transport-Fortschritt in Echtzeit + Loop-Verhalten wie Lives Loop-Bracket. */
  private tick(): void {
    const now = Date.now();
    const elapsedSec = (now - this.lastTickAt) / 1000;
    this.lastTickAt = now;
    if (!this.isPlaying) return;

    const before = this.positionBeats;
    this.positionBeats += (elapsedSec * this.tempo) / 60;
    if (this.pendingCueJump && this.positionBeats >= this.pendingCueJump.atBeat && before < this.pendingCueJump.atBeat) {
      // Überschuss hinter der Taktgrenze mitnehmen, damit die Zeit stimmt
      this.positionBeats = this.pendingCueJump.target + (this.positionBeats - this.pendingCueJump.atBeat);
      this.pendingCueJump = null;
    }
    if (this.loop.enabled && this.positionBeats >= this.loop.start + this.loop.length) {
      this.positionBeats -= this.loop.length;
    }
    if (this.positionBeats >= this.songLengthBeats) {
      this.positionBeats = this.songLengthBeats;
      this.setPlaying(false);
    }
  }

  private nextBarAfter(beats: number): number {
    const perBar = (this.timeSig[0] * 4) / this.timeSig[1];
    return (Math.floor(beats / perBar + 1e-9) + 1) * perBar;
  }

  /** Clip-Spur zu einem Track-Index (Lyrics- und Sections-Spuren folgen auf die Mixer-Tracks). */
  private clipTrackAt(index: number): SimulatorLyricTrack | undefined {
    const clipTracks = [...this.lyricTracks, ...this.sectionTracks];
    return clipTracks[index - this.tracks.length];
  }

  private setPlaying(isPlaying: boolean): void {
    if (!isPlaying) this.pendingCueJump = null;
    if (this.isPlaying === isPlaying) return;
    this.isPlaying = isPlaying;
    this.pushToListeners('is_playing', [I(isPlaying ? 1 : 0)]);
  }

  setTempo(tempo: number): void {
    this.tempo = tempo;
    this.pushToListeners('tempo', [F(tempo)]);
  }

  private pushToListeners(prop: string, args: OscTypedArg[]): void {
    const registered = this.listeners.get(prop);
    if (!registered) return;
    const address = `/live/song/get/${prop}`;
    for (const listener of registered.values()) {
      this.port.send({ address, args }, listener.address, listener.port);
    }
  }

  private onMessage(msg: OscPacket, info: RemoteInfo): void {
    const reply = (address: string, args: OscTypedArg[]) =>
      this.port.send({ address, args }, info.address, info.port);
    const arg = (index: number): unknown => msg.args[index]?.value;

    // Change-Listener registrieren/abmelden
    const listenMatch = msg.address.match(/^\/live\/song\/(start|stop)_listen\/(.+)$/);
    if (listenMatch) {
      const [, verb, prop] = listenMatch;
      const key = `${info.address}:${info.port}`;
      if (verb === 'start') {
        const registered = this.listeners.get(prop) ?? new Map<string, Listener>();
        registered.set(key, { address: info.address, port: info.port });
        this.listeners.set(prop, registered);
      } else {
        this.listeners.get(prop)?.delete(key);
      }
      return;
    }

    switch (msg.address) {
      case OSC_ADDR.test:
        reply(OSC_ADDR.test, [S('ok')]);
        break;
      case OSC_ADDR.application.getVersion:
        reply(msg.address, [I(this.opts.liveVersion[0]), I(this.opts.liveVersion[1])]);
        break;

      // --- Song: Getter ---
      case OSC_ADDR.song.getTempo:
        reply(msg.address, [F(this.tempo)]);
        break;
      case OSC_ADDR.song.getIsPlaying:
        reply(msg.address, [I(this.isPlaying ? 1 : 0)]);
        break;
      case OSC_ADDR.song.getCurrentSongTime:
        reply(msg.address, [F(this.positionBeats)]);
        break;
      case OSC_ADDR.song.getSongLength:
        reply(msg.address, [F(this.songLengthBeats)]);
        break;
      case OSC_ADDR.song.getSignatureNumerator:
        reply(msg.address, [I(this.timeSig[0])]);
        break;
      case OSC_ADDR.song.getSignatureDenominator:
        reply(msg.address, [I(this.timeSig[1])]);
        break;
      case OSC_ADDR.song.getNumTracks:
        reply(msg.address, [I(this.tracks.length)]);
        break;
      case OSC_ADDR.song.getTrackNames:
        reply(msg.address, [
          ...this.tracks.map((track) => S(track.name)),
          ...this.lyricTracks.map((track) => S(track.name)),
          ...this.sectionTracks.map((track) => S(track.name)),
        ]);
        break;
      case OSC_ADDR.track.getArrangementClipNames:
      case OSC_ADDR.track.getArrangementClipStarts:
      case OSC_ADDR.track.getArrangementClipLengths: {
        // Wie AbletonOSC: eine Adresse pro Eigenschaft, Antwort `track_id, [wert, …]`
        const index = arg(0);
        if (typeof index !== 'number') break;
        const clips = this.clipTrackAt(index)?.clips ?? [];
        const values = clips.map(([name, start]) => {
          if (msg.address === OSC_ADDR.track.getArrangementClipNames) return S(name);
          return F(msg.address === OSC_ADDR.track.getArrangementClipStarts ? start : 4);
        });
        reply(msg.address, [I(index), ...values]);
        break;
      }
      case OSC_ADDR.song.getClipTriggerQuantization:
        reply(msg.address, [I(this.launchQuantization)]);
        break;
      case OSC_ADDR.song.getCuePoints:
        reply(
          msg.address,
          (msg.args.length >= 2
            ? this.cuePoints.slice(Number(arg(0)), Number(arg(1)))
            : this.cuePoints
          ).flatMap(([name, time]) => [S(name), F(time)]),
        );
        break;

      // --- Song: Transport ---
      case OSC_ADDR.song.startPlaying:
        this.positionBeats = this.insertMarkerBeats;
        this.setPlaying(true);
        break;
      case OSC_ADDR.song.stopPlaying:
        if (this.isPlaying) this.resumeBeats = this.positionBeats;
        this.setPlaying(false);
        break;
      case OSC_ADDR.song.continuePlaying:
        if (!this.isPlaying) this.positionBeats = this.resumeBeats;
        this.setPlaying(true);
        break;
      case OSC_ADDR.song.cuePointJump: {
        const target = arg(0);
        const cue =
          typeof target === 'number'
            ? this.cuePoints[target]
            : this.cuePoints.find(([name]) => name === target);
        if (!cue) break;
        if (this.isPlaying && this.launchQuantization === 4) {
          // Wie Live: bei laufendem Transport erst an der nächsten Taktgrenze
          this.pendingCueJump = { target: cue[1], atBeat: this.nextBarAfter(this.positionBeats) };
        } else {
          this.positionBeats = cue[1];
          // Bei stehendem Transport setzt der Locator-Sprung auch den Start-Marker
          if (!this.isPlaying) this.insertMarkerBeats = cue[1];
        }
        break;
      }
      case OSC_ADDR.song.setCurrentSongTime: {
        const value = arg(0);
        if (typeof value === 'number') this.positionBeats = value;
        break;
      }

      // --- Loop-Bracket ---
      case OSC_ADDR.song.setLoop: {
        this.loop.enabled = arg(0) === 1 || arg(0) === true;
        break;
      }
      case OSC_ADDR.song.setLoopStart: {
        const value = arg(0);
        if (typeof value === 'number') this.loop.start = value;
        break;
      }
      case OSC_ADDR.song.setLoopLength: {
        const value = arg(0);
        if (typeof value === 'number' && value > 0) this.loop.length = value;
        break;
      }

      // --- Tracks / Mixer ---
      case OSC_ADDR.track.getName: {
        const index = arg(0);
        if (typeof index === 'number' && this.tracks[index]) {
          reply(msg.address, [I(index), S(this.tracks[index].name)]);
        }
        break;
      }
      case OSC_ADDR.track.getVolume: {
        const index = arg(0);
        if (typeof index === 'number' && this.tracks[index]) {
          reply(msg.address, [I(index), F(this.tracks[index].volume)]);
        }
        break;
      }
      case OSC_ADDR.track.getMute: {
        const index = arg(0);
        if (typeof index === 'number' && this.tracks[index]) {
          reply(msg.address, [I(index), I(this.tracks[index].mute ? 1 : 0)]);
        }
        break;
      }
      case OSC_ADDR.track.getSolo: {
        const index = arg(0);
        if (typeof index === 'number' && this.tracks[index]) {
          reply(msg.address, [I(index), I(this.tracks[index].solo ? 1 : 0)]);
        }
        break;
      }
      case OSC_ADDR.track.setVolume: {
        const index = arg(0);
        const value = arg(1);
        if (typeof index === 'number' && typeof value === 'number' && this.tracks[index]) {
          this.tracks[index].volume = value;
        }
        break;
      }
      case OSC_ADDR.track.setMute: {
        const index = arg(0);
        if (typeof index === 'number' && this.tracks[index]) {
          this.tracks[index].mute = arg(1) === 1 || arg(1) === true;
        }
        break;
      }
      case OSC_ADDR.track.setSolo: {
        const index = arg(0);
        if (typeof index === 'number' && this.tracks[index]) {
          this.tracks[index].solo = arg(1) === 1 || arg(1) === true;
        }
        break;
      }

      default:
        break;
    }
  }
}

/**
 * Skalierungs-Szenario: viele Songs mit Sections (Default ~2000 Cue Points)
 * für Performance-Tests der Clients.
 */
export function bigSimulatorOptions(port: number, songCount = 400): AbletonOscSimulatorOptions {
  const cuePoints: [string, number][] = [];
  const songLengthBeats = 32;
  for (let i = 0; i < songCount; i++) {
    const start = i * songLengthBeats;
    cuePoints.push([`Song ${String(i + 1).padStart(3, '0')} {Demo}`, start]);
    cuePoints.push(['>Verse', start]);
    cuePoints.push(['>Chorus', start + 8]);
    cuePoints.push(['>Bridge', start + 16]);
    cuePoints.push(['>Outro', start + 24]);
  }
  return {
    port,
    tempo: 120,
    timeSig: [4, 4],
    songLengthBeats: songCount * songLengthBeats,
    cuePoints,
    tracks: [
      { name: 'Click', volume: 0.85, mute: false, solo: false },
      { name: 'Playback', volume: 0.85, mute: false, solo: false },
    ],
  };
}

/** Demo-Session: 4 Songs mit Sections, Markern und Mixer-Tracks. */
export function demoSimulatorOptions(port: number): AbletonOscSimulatorOptions {
  return {
    port,
    tempo: 122,
    timeSig: [4, 4],
    songLengthBeats: 640,
    cuePoints: [
      ['Neonlicht {Opener, Click ab Takt 1}', 0],
      ['>Intro', 0],
      ['>Verse 1', 16],
      ['>Chorus', 48],
      ['>Verse 2', 80],
      ['>Chorus 2', 112],
      ['*FX Blitz', 120],
      ['Sturmfahrt {Capo 2}', 144],
      ['>Intro', 144],
      ['>Drop +LOOP:4', 176],
      ['>Outro', 224],
      ['STOP', 256],
      ['Herzschlag {Ballade}', 288],
      ['>Verse', 288],
      ['>Bridge', 336],
      ['>Finale', 368],
      ['SONG END', 400],
      ['Zugabe: Feuerwerk', 448],
      ['>Chorus-Schleife +LOOP:8', 480],
    ],
    tracks: [
      { name: 'Click', volume: 0.85, mute: false, solo: false },
      { name: 'Guides', volume: 0.8, mute: false, solo: false },
      { name: 'Playback L', volume: 0.85, mute: false, solo: false },
      { name: 'Playback R', volume: 0.85, mute: false, solo: false },
      { name: 'Synth Stems', volume: 0.7, mute: false, solo: false },
      { name: 'Timecode', volume: 1.0, mute: false, solo: false },
    ],
    lyricTracks: [
      {
        name: 'Lyrics',
        clips: [
          ['Neonlicht über der leeren Stadt', 0],
          ['wir fahren weiter, keiner wird müde', 8],
          ['Und der Himmel reißt auf', 16],
          ['für einen Moment nur für uns', 24],
          ['Wir sind das Licht in der Nacht', 48],
          ['haben den Morgen zum Leuchten gebracht', 56],
          ['Zweite Strophe beginnt hier', 80],
          ['und trägt uns durch den Refrain', 96],
        ],
      },
    ],
  };
}
