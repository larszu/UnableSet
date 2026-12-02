/**
 * Setlist-/Jump-Engine — das Herzstück von M2/M3.
 *
 * Verantwortlich für: Queue + Jump-Modi (quantized/endOfSection/endOfSong/
 * dynamic/manual), Safe Mode, Autoplay/STOP/SONG-END-Verhalten über die
 * *Setlist-Reihenfolge* (nicht die Arrangement-Reihenfolge), Pre-Roll,
 * Played-Tracking und Section-Loops (Ableton-Loop-Bracket).
 *
 * Die Grenz-Mathematik lebt als reine Funktionen in @unableset/shared
 * (jump.ts) und ist dort unit-getestet; hier lebt die Zustandsmaschine.
 */

import { EventEmitter } from 'node:events';
import {
  INITIAL_ENGINE,
  LIVE_QUANTIZATION_ONE_BAR,
  crossedBoundary,
  findSongAtBeat,
  isProgramEntry,
  isSongEntry,
  jumpBoundaryFor,
  jumpTargetBeats,
  barAnchorBeats,
  quarterBeatsPerBar,
  sectionAtBeat,
  songWithOverrides,
  type CuePoint,
  type EngineState,
  type JumpMode,
  type Section,
  type Setlist,
  type SetlistEntry,
  type SongSetlistEntry,
  type Song,
  type SongId,
} from '@unableset/shared';
import type { AbletonBridge, BridgeTransport } from '@unableset/bridge';

export interface SetlistEngineEvents {
  changed: [EngineState];
}

const EPSILON = 1e-6;

/**
 * So früh muss ein Locator-Sprung vor der Grenze bei Live sein. AbletonOSC
 * arbeitet eingehende Nachrichten nur in ~100-ms-Ticks ab, dazu kommt das
 * Positions-Polling (100 ms) — mit Reserve.
 */
const CUE_LEAD_SECONDS = 0.35;
/** Eine gemeldete Position bis so weit hinter dem Ziel gilt als „angekommen". */
const ARRIVAL_TOLERANCE_BEATS = 2;
/** Springt Live bis so weit hinter der Grenze nicht, springt der Host selbst. */
const FALLBACK_GRACE_BEATS = 0.5;
/**
 * Sprünge ohne Locator führt der Host selbst aus. AbletonOSC arbeitet Befehle
 * nur in seinem ~100-ms-Takt ab, und in genau diesem Takt kommen auch die
 * Positionsmeldungen. Der Host weiß deshalb, an welcher Position Live den
 * Befehl ausführen wird (aktuelle Position + ein Meldeschritt), und
 * verschiebt das Ziel um den Abstand dieser Position zur Grenze: Das Raster
 * läuft nahtlos weiter, die 1 erklingt nicht doppelt.
 */
const DEFAULT_TICK_SECONDS = 0.1;
/** Größte Ziel-Verschiebung; mehr deutet auf gestörte Meldungen hin. */
const MAX_PHASE_OFFSET_BEATS = 1;
/** So lange darf Live nach einem Start aus dem Stand brauchen, bis der Folgesprung verfällt. */
const PENDING_START_MS = 2000;

/**
 * Ein an Live übergebener Locator-Sprung (`cue_point/jump`): Live führt ihn
 * selbst an der nächsten Taktgrenze aus — sample-genau, ohne dass Polling-
 * oder OSC-Latenz den Zeitpunkt verschieben. Der Host wartet nur noch, bis
 * die Position am Ziel auftaucht.
 */
interface ArmedJump {
  kind: 'queued' | 'autoplay';
  target: number;
  /** Bis hierhin muss Live gesprungen sein, sonst springt der Host selbst. */
  deadline: number;
  songId: SongId;
  entryId?: string;
  /** autoplay: Eintrag des Songs, der gerade zu Ende geht. */
  endingEntryId?: string;
  /** Rückwärts-Sprung über Lives Loop-Klammer (Ziel → Grenze) statt Locator. */
  viaLoop?: boolean;
}

export class SetlistEngine extends EventEmitter<SetlistEngineEvents> {
  private state: EngineState = { ...INITIAL_ENGINE, playedEntryIds: [] };
  private songs: Song[] = [];
  private setlist: Setlist = { id: 'default', name: 'Alle Songs', entries: [] };
  private prevPositionBeats = 0;
  private inTick = false;
  /** Beats zwischen zwei Positionsmeldungen (geglättet), 0 = noch unbekannt. */
  private stepBeats = 0;
  private armed: ArmedJump | null = null;
  /** Section, in der der Playhead zuletzt war (Auto-Loop beim Betreten). */
  private lastSectionId: string | undefined;
  /** Auto-Loop dieser Section wurde beendet — bis zum Verlassen nicht neu setzen. */
  private loopDismissedId: string | undefined;
  /** Wie oft der aktive Section-Loop schon zurückgesprungen ist. */
  private loopWraps = 0;
  /**
   * Ziel des letzten Sprungs bei stehendem Transport (Tap auf einen Song,
   * STOP-Marker). Play/Continue fährt es vor dem Start erneut an: Sonst
   * startet Live mit `continue_playing` dort, wo sein Playhead tatsächlich
   * steht — und das ist nicht zwingend das Ziel (verlorenes UDP-Paket,
   * überholte Positionsmeldung, Live hat den Sprung nicht übernommen).
   */
  private parked: { beats: number; entryId?: string } | null = null;
  private wasPlaying = false;
  /**
   * Start an einem Ziel ohne eigenen Locator: Live startet am Locator davor,
   * sobald der Transport läuft, springt der Host ans eigentliche Ziel.
   * Verfällt, wenn der Start ausbleibt — nie mitten im laufenden Playback.
   */
  private pendingStart: { beats: number; until: number } | null = null;

  constructor(
    private readonly bridge: AbletonBridge,
    private readonly log: (message: string) => void = () => {},
  ) {
    super();
  }

  // -------------------------------------------------------------------------
  // Zustand & Lookups
  // -------------------------------------------------------------------------

  getState(): EngineState {
    return { ...this.state, playedEntryIds: [...this.state.playedEntryIds] };
  }

  restoreSettings(settings: Partial<Pick<EngineState, 'jumpMode' | 'safeMode' | 'preRollBars' | 'hidePlayed' | 'hiddenViews'>>): void {
    this.state = { ...this.state, ...settings };
    this.emitChanged();
  }

  setSongs(songs: Song[]): void {
    this.songs = songs;
  }

  setActiveSetlist(setlist: Setlist): void {
    this.setlist = setlist;
    const validIds = new Set(setlist.entries.map((entry) => entry.entryId));
    this.state.playedEntryIds = this.state.playedEntryIds.filter((id) => validIds.has(id));
    if (this.state.currentEntryId && !validIds.has(this.state.currentEntryId)) {
      delete this.state.currentEntryId;
    }
    if (this.state.queued?.entryId && !validIds.has(this.state.queued.entryId)) {
      delete this.state.queued;
    }
    this.emitChanged();
  }

  private songById(songId: SongId): Song | undefined {
    return this.songs.find((song) => song.id === songId);
  }

  private entryById(entryId: string | undefined): SetlistEntry | undefined {
    if (!entryId) return undefined;
    return this.setlist.entries.find((entry) => entry.entryId === entryId);
  }

  /** Song eines Eintrags inkl. Setlist-Overrides; Programmpunkte haben keinen. */
  resolvedSong(entry: SetlistEntry): Song | undefined {
    if (!isSongEntry(entry)) return undefined;
    const song = this.songById(entry.songId);
    return song ? songWithOverrides(song, entry) : undefined;
  }

  private isPlayable(entry: SetlistEntry): entry is SongSetlistEntry {
    const song = this.resolvedSong(entry);
    return song !== undefined && song.skip !== true;
  }

  /**
   * Spielbare Einträge (Songs ohne skip); Reihenfolge = Setlist.
   * Programmpunkte sind nie spielbar: kein Sprungziel, kein Autoplay-Ziel.
   */
  private playableEntries(): SongSetlistEntry[] {
    return this.setlist.entries.filter((entry) => this.isPlayable(entry));
  }

  /**
   * Nächster spielbarer Eintrag nach `entryId` in Setlist-Reihenfolge —
   * Programmpunkte dazwischen werden übersprungen. Unbekannt → erster Song.
   */
  private nextEntryAfter(entryId: string | undefined): SongSetlistEntry | undefined {
    const entries = this.setlist.entries;
    const index = entryId ? entries.findIndex((entry) => entry.entryId === entryId) : -1;
    for (let i = index + 1; i < entries.length; i++) {
      const entry = entries[i];
      if (this.isPlayable(entry)) return entry;
    }
    return undefined;
  }

  private prevEntryBefore(entryId: string | undefined): SongSetlistEntry | undefined {
    const entries = this.setlist.entries;
    const index = entryId ? entries.findIndex((entry) => entry.entryId === entryId) : -1;
    for (let i = index - 1; i >= 0; i--) {
      const entry = entries[i];
      if (this.isPlayable(entry)) return entry;
    }
    return undefined;
  }

  /** Ordnet eine Song-Position dem passenden Setlist-Eintrag zu. */
  private syncCurrentEntry(positionBeats: number, isPlaying: boolean): void {
    const current = this.entryById(this.state.currentEntryId);
    // Programmpunkt (Begrüßung, Predigt …) bleibt stehen, bis wieder gespielt wird —
    // auch wenn der Playhead schon am nächsten Song geparkt ist
    if (isProgramEntry(current) && !isPlaying) return;
    const song = findSongAtBeat(this.songs, positionBeats);
    if (!song) return;
    if (current && current.songId === song.id) return;
    // Bevorzugt einen noch nicht gespielten Eintrag mit diesem Song
    const entries = this.playableEntries().filter((entry) => entry.songId === song.id);
    const target =
      entries.find((entry) => !this.state.playedEntryIds.includes(entry.entryId)) ?? entries[0];
    if (target && target.entryId !== this.state.currentEntryId) {
      this.state.currentEntryId = target.entryId;
      this.emitChanged();
    }
  }

  // -------------------------------------------------------------------------
  // Kommandos
  // -------------------------------------------------------------------------

  setJumpMode(mode: JumpMode): void {
    this.state.jumpMode = mode;
    this.emitChanged();
  }

  setSafeMode(enabled: boolean): void {
    this.state.safeMode = enabled;
    this.emitChanged();
  }

  setPreRoll(bars: number): void {
    this.state.preRollBars = Math.max(0, Math.min(8, Math.round(bars)));
    this.emitChanged();
  }

  setHidePlayed(enabled: boolean): void {
    this.state.hidePlayed = enabled;
    this.emitChanged();
  }

  /** Tabs ausblenden; Settings bleiben immer erreichbar. */
  setHiddenViews(views: unknown): void {
    if (!Array.isArray(views)) return;
    this.state.hiddenViews = [
      ...new Set(
        views.filter(
          (view): view is string =>
            typeof view === 'string' && view.length <= 32 && view !== 'settings',
        ),
      ),
    ].slice(0, 16);
    this.emitChanged();
  }

  /** Alle „gespielt"-Markierungen auf einmal löschen (z. B. nach der Probe). */
  resetPlayed(): void {
    if (this.state.playedEntryIds.length === 0) return;
    this.state.playedEntryIds = [];
    this.emitChanged();
  }

  markPlayed(entryId: string, played: boolean): void {
    const set = new Set(this.state.playedEntryIds);
    if (played) set.add(entryId);
    else set.delete(entryId);
    this.state.playedEntryIds = [...set];
    this.emitChanged();
  }

  /**
   * Song/Section cuen. Bei stehendem Transport wird sofort positioniert;
   * bei laufendem Transport entscheidet der Jump-Modus (tick()).
   */
  queue(songId: SongId, entryId?: string, sectionId?: string, timeSig: [number, number] = [4, 4]): void {
    if (entryId && isProgramEntry(this.entryById(entryId))) {
      // Programmpunkte sind kein Sprungziel (Tap wählt nur aus, siehe selectEntry)
      this.selectEntry(entryId);
      return;
    }
    const song = this.songById(songId);
    if (!song) {
      this.log(`Queue: unbekannter Song ${songId}`);
      return;
    }
    this.cancelLoopJump();
    this.pendingStart = null;
    this.state.queued = { songId, ...(entryId ? { entryId } : {}), ...(sectionId ? { sectionId } : {}) };
    this.emitChanged();

    if (!this.bridge.getTransport().isPlaying) {
      this.executeQueuedJump(timeSig);
    }
  }

  clearQueue(): void {
    if (!this.state.queued) return;
    this.cancelLoopJump();
    delete this.state.queued;
    this.emitChanged();
  }

  /**
   * Gequeueten Sprung sofort ausführen. Im Safe Mode bei laufendem Playback
   * blockiert (nur der quantisierte Weg bleibt) — gegen versehentliche Sprünge.
   */
  jumpNow(timeSig: [number, number] = [4, 4]): boolean {
    if (!this.state.queued) return false;
    if (this.state.safeMode && this.bridge.getTransport().isPlaying) {
      this.log('Safe Mode aktiv — sofortiger Sprung blockiert');
      return false;
    }
    this.executeQueuedJump(timeSig);
    return true;
  }

  /**
   * Gecueten Sprung an der nächsten Taktgrenze ausführen statt erst an der
   * Grenze des Jump-Modus (Section-/Songende, Ende eines +LOOPFULL-Durchlaufs).
   * Wie der quantisierte Modus auch im Safe Mode erlaubt.
   */
  jumpAtNextBar(): boolean {
    const queued = this.state.queued;
    if (!queued) return false;
    if (queued.atNextBar) return true;
    this.state.queued = { ...queued, atNextBar: true };
    this.emitChanged();
    return true;
  }

  /**
   * Play/Continue aus dem Host (UI, Shortcuts, MIDI, OSC, Clock, AbleSet-
   * Compat). Bei stehendem Transport erst den gecueten Song sicher
   * anfahren, dann starten:
   * - Steht noch ein Song in der Queue (Tap kam an, als der Host den
   *   Transport noch für laufend hielt), wird jetzt gesprungen.
   * - Sonst wird das Ziel des letzten Stopp-Sprungs erneut an Live gesendet.
   * Bei laufendem Transport bleibt alles wie bisher (nur der Bridge-Befehl).
   */
  startPlayback(mode: 'play' | 'continue', timeSig: [number, number] = [4, 4]): void {
    if (!this.bridge.getTransport().isPlaying) {
      const current = this.entryById(this.state.currentEntryId);
      if (this.state.queued) this.executeQueuedJump(timeSig, 0, false);
      else if (this.parked) this.reassertParked(this.parked);
      else if (isProgramEntry(current)) {
        // Programmpunkt ohne geparktes Ziel: Play startet den nächsten Song
        const next = this.nextEntryAfter(current.entryId);
        if (next) {
          this.state.queued = { songId: next.songId, entryId: next.entryId };
          this.executeQueuedJump(timeSig, 0, false);
        }
      }
      // Gecuetes Ziel: Lives continue_playing würde an der Stop-Stelle
      // weiterspielen — deshalb über Locator + start_playing starten.
      if (this.parked) {
        this.startAt(this.parked.beats);
        return;
      }
    }
    if (mode === 'play') this.bridge.play();
    else this.bridge.continuePlayback();
  }

  /**
   * Bei stehendem Transport genau am Ziel starten. Am echten Live 12
   * gemessen: Nur ein Locator-Sprung setzt bei Stop den Start-Marker, und
   * nur start_playing startet dort. set/current_song_time + continue_playing
   * landet wieder an der Stop-Stelle.
   * - Locator am Ziel: Locator-Sprung, start_playing — sample-genau.
   * - Sonst: Locator davor anspringen, starten und sofort nach dem Anlaufen
   *   ans Ziel springen (kurz hörbar: Bruchteil eines Beats ab dem Locator).
   * - Gar kein Locator davor: continue_playing, dann springen.
   */
  private startAt(beats: number): void {
    const anchor = this.bridge
      .getCuePoints()
      .filter((cue) => cue.index !== undefined && cue.timeBeats <= beats + 1e-6)
      .reduce<CuePoint | undefined>(
        (best, cue) => (!best || cue.timeBeats > best.timeBeats ? cue : best),
        undefined,
      );
    // Anzeige sofort am Ziel (Live selbst ignoriert das bei Stop)
    if (Math.abs(this.bridge.getTransport().positionBeats - beats) > EPSILON) this.teleport(beats);
    const exact = anchor !== undefined && Math.abs(anchor.timeBeats - beats) < 1e-6;
    this.pendingStart = exact ? null : { beats, until: Date.now() + PENDING_START_MS };
    if (anchor?.index !== undefined) {
      this.bridge.jumpToCuePoint(anchor.index);
      this.bridge.startPlaying();
      this.log(
        exact
          ? `Play: Start am Locator „${anchor.name}" (Beat ${beats})`
          : `Play: Start am Locator „${anchor.name}", dann Sprung auf Beat ${beats}`,
      );
    } else {
      this.bridge.continuePlayback();
      this.log(`Play: kein Locator vor Beat ${beats} — Start, dann Sprung`);
    }
  }

  /**
   * Eintrag auswählen, ohne Lives Playhead zu bewegen (Tap auf einen
   * Programmpunkt bei stehendem Transport). Play startet danach den nächsten
   * Song nach dem Programmpunkt. Bei laufendem Transport wirkungslos — ein
   * Programmpunkt stört weder Queue noch Loop noch Autoplay.
   */
  selectEntry(entryId: string): void {
    const entry = this.entryById(entryId);
    if (!isProgramEntry(entry)) return;
    if (this.bridge.getTransport().isPlaying) {
      this.log(`Programmpunkt „${entry.title}" läuft nicht ab — Auswahl erst bei Stop`);
      return;
    }
    if (this.state.queued) delete this.state.queued;
    this.state.currentEntryId = entry.entryId;
    const next = this.nextEntryAfter(entry.entryId);
    const nextSong = next ? this.resolvedSong(next) : undefined;
    // Ziel für Play merken, aber erst beim Start anfahren
    this.parked = next && nextSong ? { beats: nextSong.startBeat, entryId: next.entryId } : null;
    this.emitChanged();
  }

  /** Der Playhead wurde bewusst woandershin gesetzt (z. B. Locator-Tap). */
  forgetParkedPosition(): void {
    this.parked = null;
    this.pendingStart = null;
  }

  private reassertParked(parked: { beats: number; entryId?: string }): void {
    // Die Position selbst setzt startAt() — hier nur den Eintrag nachziehen
    if (parked.entryId && this.entryById(parked.entryId) && this.state.currentEntryId !== parked.entryId) {
      this.state.currentEntryId = parked.entryId;
      this.emitChanged();
    }
  }

  nextSong(timeSig: [number, number] = [4, 4]): void {
    const next = this.nextEntryAfter(this.currentOrPositionEntryId());
    if (next) this.queue(next.songId, next.entryId, undefined, timeSig);
  }

  prevSong(timeSig: [number, number] = [4, 4]): void {
    const prev = this.prevEntryBefore(this.currentOrPositionEntryId());
    if (prev) this.queue(prev.songId, prev.entryId, undefined, timeSig);
  }

  private currentOrPositionEntryId(): string | undefined {
    // Steht der Eintrag noch in der Setlist (auch ein Programmpunkt), zählt seine Position
    if (this.entryById(this.state.currentEntryId)) return this.state.currentEntryId;
    const song = findSongAtBeat(this.songs, this.bridge.getTransport().positionBeats);
    return this.playableEntries().find((entry) => entry.songId === song?.id)?.entryId;
  }

  /** Section-Loop: legt das Ableton-Loop-Bracket um die Section. */
  loopSection(songId: SongId, sectionId: string, enabled: boolean): void {
    const song = this.songById(songId);
    const section = song?.sections.find((candidate) => candidate.id === sectionId);
    if (!song || !section) return;
    if (enabled) {
      this.bridge.setLoop(section.startBeat, section.lengthBeats, true);
      this.state.loopSectionId = sectionId;
      this.loopWraps = 0;
      if (this.loopDismissedId === sectionId) this.loopDismissedId = undefined;
    } else {
      this.bridge.setLoopEnabled(false);
      delete this.state.loopSectionId;
      // Auto-Loop nicht sofort wieder setzen, solange der Playhead hier ist
      this.loopDismissedId = sectionId;
    }
    this.emitChanged();
  }

  /** Eine schon gelegte Loop-Klammer für einen Rückwärts-Sprung zurücknehmen. */
  private cancelLoopJump(): void {
    if (!this.armed?.viaLoop) return;
    this.bridge.setLoopEnabled(false);
    this.armed = null;
  }

  private clearSectionLoop(): void {
    if (!this.state.loopSectionId) return;
    this.bridge.setLoopEnabled(false);
    // Auto-Loop erst nach Verlassen der Section wieder zulassen
    this.loopDismissedId = this.state.loopSectionId;
    delete this.state.loopSectionId;
  }

  // -------------------------------------------------------------------------
  // Tick (aus Bridge-Transport-Events)
  // -------------------------------------------------------------------------

  handleTransportTick(transport: BridgeTransport): void {
    if (this.inTick) return; // setSongPosition emittiert synchron erneut
    this.inTick = true;
    try {
      // Transport läuft an: das geparkte Ziel ist verbraucht
      const startedNow = transport.isPlaying && !this.wasPlaying;
      if (startedNow) this.parked = null;
      this.wasPlaying = transport.isPlaying;
      const pendingStart = this.pendingStart;
      if (pendingStart && (startedNow || Date.now() > pendingStart.until)) {
        this.pendingStart = null;
        // Nur genau beim Anlaufen nach einem Start aus dem Stand springen
        if (startedNow && Date.now() <= pendingStart.until) {
          this.teleport(pendingStart.beats);
          return;
        }
      }

      const prev = this.prevPositionBeats;
      const now = transport.positionBeats;
      this.prevPositionBeats = now;
      let jumped = false;
      const delta = now - prev;
      if (transport.isPlaying && delta > 0 && delta < 1) {
        this.stepBeats = this.stepBeats > 0 ? this.stepBeats * 0.7 + delta * 0.3 : delta;
      }

      if (!transport.isPlaying) {
        // Stop verwirft Lives gequeueten Locator-Sprung
        if (this.armed?.viaLoop) this.bridge.setLoopEnabled(false);
        this.armed = null;
      } else if (this.armed) {
        jumped = this.followArmedJump(prev, now);
      } else {
        // 0) Kommt eine Grenze in Reichweite, den Sprung an Live übergeben
        //    (Locator, sonst bei Rückwärts-Sprüngen über die Loop-Klammer)
        this.armCueJumpIfDue(now, transport);
        if (!this.armed) this.armLoopJumpIfDue(now, transport);

        // 1) Gequeueter Sprung an der Modus-Grenze (Host springt selbst)
        if (!this.armed && this.state.queued) {
          const currentSong = findSongAtBeat(this.songs, prev);
          const boundary = jumpBoundaryFor(
            this.jumpModeAt(currentSong, prev),
            prev,
            transport.timeSig,
            currentSong,
          );
          const step = this.stepBeats > 0
            ? this.stepBeats
            : (DEFAULT_TICK_SECONDS * Math.max(0, transport.bpm)) / 60;
          // Letzte Meldung, deren Befehl Live noch vor (oder kurz nach) der
          // Grenze ausführt: Ausführung bei now + step
          if (boundary !== null && boundary > prev + 1e-9 && boundary - now <= 2 * step + 1e-9) {
            const executesAt = now + step;
            const offset = Math.max(
              -MAX_PHASE_OFFSET_BEATS,
              Math.min(MAX_PHASE_OFFSET_BEATS, executesAt - boundary),
            );
            this.executeQueuedJump(transport.timeSig, offset);
            jumped = true;
          }
        }

        // 2) Songende erreicht → Autoplay/STOP über die Setlist-Reihenfolge
        if (!jumped && !this.armed) {
          const song = findSongAtBeat(this.songs, prev);
          if (song) {
            const end = song.startBeat + song.lengthBeats;
            if (crossedBoundary(prev, now, end)) {
              const entry = this.entryForSong(song.id);
              const resolved = entry ? (this.resolvedSong(entry) ?? song) : song;
              this.handleSongEnd(resolved, entry);
              jumped = true;
            }
          }
        }
      }

      if (transport.isPlaying && !jumped && !this.armed) this.handleSectionLoops(prev, now, transport);

      // Erst NACH der Grenz-Behandlung den Eintrag zur Position syncen —
      // sonst würde der Arrangement-Nachbar die Setlist-Reihenfolge kapern.
      if (!jumped && !this.armed) this.syncCurrentEntry(now, transport.isPlaying);
    } finally {
      this.inTick = false;
    }
  }

  // -------------------------------------------------------------------------
  // Locator-Sprünge über Lives eigene Quantisierung
  // -------------------------------------------------------------------------

  /**
   * Übergibt den nächsten fälligen Sprung an Live, sobald die Grenze im
   * letzten Takt davor liegt. Voraussetzungen: globale Quantisierung „1 Bar",
   * am Ziel liegt ein Locator, und die Grenze liegt auf einer Taktgrenze
   * (Locator-Position oder ganze Takte ab Songanfang). Sonst bleibt alles
   * beim bisherigen Weg (Host springt beim Überschreiten der Grenze).
   */
  private armCueJumpIfDue(now: number, transport: BridgeTransport): void {
    if (transport.launchQuantization !== LIVE_QUANTIZATION_ONE_BAR) return;
    const barBeats = quarterBeatsPerBar(transport.timeSig);
    const leadBeats = (CUE_LEAD_SECONDS * transport.bpm) / 60;
    const currentSong = findSongAtBeat(this.songs, now);

    const queued = this.state.queued;
    if (queued) {
      const song = this.songById(queued.songId);
      if (!song) return;
      const section = queued.sectionId
        ? song.sections.find((candidate) => candidate.id === queued.sectionId)
        : undefined;
      const target = jumpTargetBeats(song, section, section ? this.state.preRollBars : 0, transport.timeSig);
      const cue = this.cueAt(target);
      if (!cue) return;

      const mode = this.jumpModeAt(currentSong, now);
      if (mode === 'quantized') {
        // Live springt an seiner nächsten Taktgrenze — die kennt Live auch
        // bei Taktartwechseln besser als jede Rechnung hier.
        this.arm({
          kind: 'queued',
          target,
          deadline: now + 2 * barBeats,
          songId: song.id,
          ...(queued.entryId ? { entryId: queued.entryId } : {}),
        }, cue);
        return;
      }
      const boundary = jumpBoundaryFor(mode, now, transport.timeSig, currentSong);
      if (boundary === null || Math.abs(boundary - target) < EPSILON) return;
      if (!this.boundaryDue(now, boundary, barBeats, leadBeats, currentSong)) return;
      this.arm({
        kind: 'queued',
        target,
        deadline: boundary + FALLBACK_GRACE_BEATS,
        songId: song.id,
        ...(queued.entryId ? { entryId: queued.entryId } : {}),
      }, cue);
      return;
    }

    // Autoplay über eine Lücke (SONG END) oder in abweichender Setlist-Reihenfolge
    if (!currentSong) return;
    const entry = this.entryForSong(currentSong.id);
    const resolved = entry ? (this.resolvedSong(entry) ?? currentSong) : currentSong;
    if (resolved.stopAfter || !resolved.autoplayNext) return;
    const next = this.nextEntryAfter(entry?.entryId ?? this.currentOrPositionEntryId());
    const nextSong = next ? this.resolvedSong(next) : undefined;
    if (!next || !nextSong) return;
    const songEnd = currentSong.startBeat + currentSong.lengthBeats;
    if (Math.abs(nextSong.startBeat - songEnd) < EPSILON) return; // läuft ohnehin weiter
    const cue = this.cueAt(nextSong.startBeat);
    if (!cue) return;
    if (!this.boundaryDue(now, songEnd, barBeats, leadBeats, currentSong)) return;
    this.arm({
      kind: 'autoplay',
      target: nextSong.startBeat,
      deadline: songEnd + FALLBACK_GRACE_BEATS,
      songId: nextSong.id,
      entryId: next.entryId,
      ...(entry ? { endingEntryId: entry.entryId } : {}),
    }, cue);
  }

  /**
   * Rückwärts-Sprung ohne Locator (z. B. „Chorus nochmal“): Lives Loop-Klammer
   * vom Ziel bis zur Grenze legen. Live springt dann an der Grenze selbst und
   * sample-genau zurück; nach der Ankunft nimmt der Host die Klammer wieder
   * weg. Nur wenn die Klammer sicher vor der Grenze in Live ankommt.
   */
  private armLoopJumpIfDue(now: number, transport: BridgeTransport): void {
    const queued = this.state.queued;
    if (!queued) return;
    const song = this.songById(queued.songId);
    if (!song) return;
    const section = queued.sectionId
      ? song.sections.find((candidate) => candidate.id === queued.sectionId)
      : undefined;
    const target = jumpTargetBeats(song, section, section ? this.state.preRollBars : 0, transport.timeSig);
    if (target > now + EPSILON) return; // vorwärts: Loop kann nur zurück
    if (this.cueAt(target) && transport.launchQuantization === LIVE_QUANTIZATION_ONE_BAR) return;

    const currentSong = findSongAtBeat(this.songs, now);
    const boundary = jumpBoundaryFor(this.jumpModeAt(currentSong, now), now, transport.timeSig, currentSong);
    if (boundary === null || boundary - target < EPSILON) return;
    const barBeats = quarterBeatsPerBar(transport.timeSig);
    const step = this.stepBeats > 0
      ? this.stepBeats
      : (DEFAULT_TICK_SECONDS * Math.max(0, transport.bpm)) / 60;
    const remaining = boundary - now;
    // Im letzten Takt vor der Grenze, aber mit Luft für zwei Meldeschritte
    if (remaining > barBeats + EPSILON || remaining <= 2 * step + EPSILON) return;

    this.clearSectionLoop();
    this.bridge.setLoop(target, boundary - target, true);
    this.armed = {
      kind: 'queued',
      target,
      deadline: boundary + FALLBACK_GRACE_BEATS,
      songId: song.id,
      viaLoop: true,
      ...(queued.entryId ? { entryId: queued.entryId } : {}),
    };
    this.log(`Rückwärts-Sprung über Loop-Klammer ${target}–${boundary}`);
  }

  /**
   * Jump-Modus an dieser Stelle: In einem laufenden `+LOOPFULL`-Loop wird
   * der Durchlauf immer zu Ende gespielt (wie AbleSet) — dort gilt
   * „Section-Ende" statt Takt.
   */
  private jumpModeAt(song: Song | undefined, positionBeats: number): JumpMode {
    // „Nächster Takt" für den gecueten Sprung schlägt Modus und +LOOPFULL
    if (this.state.queued?.atNextBar) return 'quantized';
    const mode = this.state.jumpMode;
    if (mode !== 'quantized' && mode !== 'dynamic') return mode;
    const section = song ? sectionAtBeat(song, positionBeats) : undefined;
    const looping = section !== undefined && section.id === this.state.loopSectionId;
    return looping && section.loop?.mode === 'full' ? 'endOfSection' : mode;
  }

  /**
   * Auto-Loops (`+LOOP`/`+LOOPFULL`): beim Betreten der Section das Loop-
   * Bracket setzen, `+LOOP:n` nach n Durchläufen lösen, und den Loop vor
   * einem gequeueten Sprung am Section-Ende rechtzeitig freigeben.
   */
  private handleSectionLoops(prev: number, now: number, transport: BridgeTransport): void {
    const song = findSongAtBeat(this.songs, now);
    const section = song ? sectionAtBeat(song, now) : undefined;
    if (section?.id !== this.lastSectionId) {
      this.lastSectionId = section?.id;
      if (this.loopDismissedId !== section?.id) this.loopDismissedId = undefined;
    }

    const looped = this.state.loopSectionId ? this.sectionById(this.state.loopSectionId) : undefined;
    if (looped) {
      const end = looped.startBeat + looped.lengthBeats;
      const inside = (beats: number) => beats >= looped.startBeat - EPSILON && beats < end + EPSILON;
      if (now < prev - 0.5 && inside(now) && inside(prev)) {
        this.loopWraps += 1;
        const count = looped.loop?.count;
        if (typeof count === 'number' && this.loopWraps >= count - 1) {
          this.loopDismissedId = looped.id;
          this.clearSectionLoop();
          this.emitChanged();
          return;
        }
      }
      if (this.state.queued && !this.armed) {
        // Sonst wirft der Loop den Playhead zurück, bevor die Grenze erreicht ist
        const boundary = jumpBoundaryFor(this.jumpModeAt(song, now), now, transport.timeSig, song);
        const barBeats = quarterBeatsPerBar(transport.timeSig);
        if (boundary !== null && Math.abs(boundary - end) < EPSILON && end - now <= barBeats) {
          this.clearSectionLoop();
          this.emitChanged();
        }
      }
      return;
    }

    if (section?.loop && this.loopDismissedId !== section.id) {
      this.bridge.setLoop(section.startBeat, section.lengthBeats, true);
      this.state.loopSectionId = section.id;
      this.loopWraps = 0;
      this.log(`Auto-Loop: ${section.name}`);
      this.emitChanged();
    }
  }

  private sectionById(sectionId: string): Section | undefined {
    for (const song of this.songs) {
      const section = song.sections.find((candidate) => candidate.id === sectionId);
      if (section) return section;
    }
    return undefined;
  }

  /** Liegt die Grenze im letzten Takt davor (mit genug Vorlauf) und auf einer Taktgrenze? */
  private boundaryDue(
    now: number,
    boundary: number,
    barBeats: number,
    leadBeats: number,
    song: Song | undefined,
  ): boolean {
    const remaining = boundary - now;
    if (remaining > barBeats + EPSILON || remaining <= leadBeats) return false;
    if (this.cueAt(boundary)) return true;
    if (!song) return false;
    const bars = (boundary - barAnchorBeats(song, now)) / barBeats;
    return Math.abs(bars - Math.round(bars)) < 1e-6;
  }

  /** Locator (mit Lives Index) an genau dieser Position. */
  private cueAt(beats: number): { index: number } | undefined {
    const cue = this.bridge
      .getCuePoints()
      .find((candidate) => candidate.index !== undefined && Math.abs(candidate.timeBeats - beats) < 1e-6);
    return cue?.index !== undefined ? { index: cue.index } : undefined;
  }

  private arm(jump: ArmedJump, cue: { index: number }): void {
    // Ein Section-Loop würde Live vor der Grenze zurückwerfen
    this.clearSectionLoop();
    this.bridge.jumpToCuePoint(cue.index);
    this.armed = jump;
    this.log(`Locator-Sprung an Live übergeben → Beat ${jump.target}`);
  }

  /** Wartet auf Lives Sprung; bleibt er aus, springt der Host selbst. */
  private followArmedJump(prev: number, now: number): boolean {
    const armed = this.armed;
    if (!armed) return false;
    const atTarget = (beats: number) =>
      beats >= armed.target - 0.01 && beats <= armed.target + ARRIVAL_TOLERANCE_BEATS;
    // Loop-Sprung: Live ist zurückgesprungen (auch bei kurzer Klammer erkennbar)
    const wrapped = armed.viaLoop === true && now < prev - EPSILON && atTarget(now);
    if (wrapped || (atTarget(now) && !atTarget(prev))) {
      this.completeArmedJump(armed);
      return true;
    }
    if (now >= armed.deadline) {
      this.log(`Live ist nicht gesprungen — Host springt selbst auf Beat ${armed.target}`);
      this.teleport(armed.target);
      this.completeArmedJump(armed);
      return true;
    }
    return false;
  }

  private completeArmedJump(armed: ArmedJump): void {
    this.armed = null;
    if (armed.viaLoop) this.bridge.setLoopEnabled(false);
    if (armed.kind === 'autoplay') {
      if (armed.endingEntryId) this.markPlayed(armed.endingEntryId, true);
    } else {
      const queued = this.state.queued;
      // Nur den Queue-Eintrag abräumen, der wirklich gesprungen ist
      if (queued && queued.songId === armed.songId && queued.entryId === armed.entryId) {
        delete this.state.queued;
      }
    }
    if (armed.entryId) this.state.currentEntryId = armed.entryId;
    else {
      const match = this.playableEntries().find((candidate) => candidate.songId === armed.songId);
      if (match) this.state.currentEntryId = match.entryId;
    }
    this.emitChanged();
  }

  /** Eintrag, der gerade „dran" ist: currentEntry, wenn er zum Song passt. */
  private entryForSong(songId: SongId): SetlistEntry | undefined {
    const current = this.entryById(this.state.currentEntryId);
    if (current && current.songId === songId) return current;
    const candidates = this.playableEntries().filter((entry) => entry.songId === songId);
    return (
      candidates.find((entry) => !this.state.playedEntryIds.includes(entry.entryId)) ??
      candidates[0]
    );
  }

  private handleSongEnd(song: Song, entry: SetlistEntry | undefined): void {
    if (entry) this.markPlayed(entry.entryId, true);
    this.clearSectionLoop();

    const next = this.nextEntryAfter(entry?.entryId ?? this.currentOrPositionEntryId());
    const nextSong = next ? this.resolvedSong(next) : undefined;
    const songEnd = song.startBeat + song.lengthBeats;

    if (song.stopAfter || !song.autoplayNext) {
      this.bridge.stop();
      if (nextSong && next) {
        // Nächsten Song vorbereiten (Playhead ans Ziel, ohne zu starten)
        this.teleport(nextSong.startBeat);
        // Folgt ein Programmpunkt (Begrüßung, Predigt …), bleibt die Anzeige
        // dort; Play startet trotzdem den geparkten Song
        const program = this.programRightAfter(entry?.entryId);
        this.state.currentEntryId = program?.entryId ?? next.entryId;
        // Play startet genau diesen Song (Ziel wird vor dem Start erneut gesendet)
        this.parked = { beats: nextSong.startBeat, entryId: next.entryId };
      } else {
        const program = this.programRightAfter(entry?.entryId);
        if (program) this.state.currentEntryId = program.entryId;
      }
      this.emitChanged();
      return;
    }

    if (!next || !nextSong) {
      // Ende der Setlist (ein Programmpunkt danach wird angezeigt)
      this.bridge.stop();
      const program = this.programRightAfter(entry?.entryId);
      if (program) this.state.currentEntryId = program.entryId;
      this.log('Setlist zu Ende — Stop');
      this.emitChanged();
      return;
    }

    this.state.currentEntryId = next.entryId;
    if (Math.abs(nextSong.startBeat - songEnd) > EPSILON) {
      // Setlist-Reihenfolge weicht vom Arrangement ab (oder SONG-END-Lücke)
      this.teleport(nextSong.startBeat);
    }
    this.emitChanged();
  }

  /** Programmpunkt direkt hinter einem Eintrag (Setlist-Reihenfolge). */
  private programRightAfter(entryId: string | undefined): SetlistEntry | undefined {
    if (!entryId) return undefined;
    const entries = this.setlist.entries;
    const index = entries.findIndex((entry) => entry.entryId === entryId);
    const following = index >= 0 ? entries[index + 1] : undefined;
    return isProgramEntry(following) ? following : undefined;
  }

  /**
   * @param phaseOffsetBeats Verschiebung des Ziels, damit das Raster beim
   *   Sprung nahtlos weiterläuft (nur bei laufendem Transport, siehe Tick).
   * @param cueWhenStopped Bei stehendem Transport zusätzlich den Locator am
   *   Ziel anspringen. Aus, wenn direkt danach gestartet wird — den
   *   Locator-Sprung samt start_playing übernimmt dann startAt().
   */
  private executeQueuedJump(
    timeSig: [number, number],
    phaseOffsetBeats = 0,
    cueWhenStopped = true,
  ): void {
    const queued = this.state.queued;
    if (!queued) return;
    const song = this.songById(queued.songId);
    if (!song) {
      delete this.state.queued;
      this.emitChanged();
      return;
    }
    const section: Section | undefined = queued.sectionId
      ? song.sections.find((candidate) => candidate.id === queued.sectionId)
      : undefined;
    const target = jumpTargetBeats(song, section, section ? this.state.preRollBars : 0, timeSig);

    this.cancelLoopJump();
    this.armed = null;
    this.clearSectionLoop();
    const beats = Math.max(0, target + phaseOffsetBeats);
    this.teleport(beats);
    if (queued.entryId) this.state.currentEntryId = queued.entryId;
    else {
      const match = this.playableEntries().find((candidate) => candidate.songId === song.id);
      if (match) this.state.currentEntryId = match.entryId;
    }
    if (!this.bridge.getTransport().isPlaying) {
      this.parked = {
        beats,
        ...(this.state.currentEntryId ? { entryId: this.state.currentEntryId } : {}),
      };
      // Liegt am Ziel ein Locator, zusätzlich Lives eigenen Locator-Sprung
      // auslösen: Bei stehendem Transport setzt Live damit Playhead und
      // Start-Marker direkt (set/current_song_time bewegt die Einfügemarke
      // nicht). Bei laufendem Transport würde Live quantisieren — dort nie.
      const cue = cueWhenStopped ? this.cueAt(beats) : undefined;
      if (cue) this.bridge.jumpToCuePoint(cue.index);
    } else {
      this.parked = null;
    }
    delete this.state.queued;
    this.emitChanged();
  }

  /** Position setzen, ohne dass der eigene Grenz-Check den Sprung doppelt sieht. */
  private teleport(beats: number): void {
    this.prevPositionBeats = beats;
    this.bridge.setSongPosition(beats);
  }

  private emitChanged(): void {
    this.emit('changed', this.getState());
  }
}
