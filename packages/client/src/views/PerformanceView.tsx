/**
 * Performance-View (Bühne): großer aktueller Song, Section-Fortschritt,
 * Bar/Beat + Beat-Flash, Restzeiten, nächster Song. Bewusst reduziert.
 */

import { useEffect, useRef, useState } from 'react';
import {
  afterwardsDue,
  afterwardsForEntry,
  findSongAtBeat,
  isProgramEntry,
  isSongEntry,
  sectionAtBeat,
  songBarBeat,
} from '@unableset/shared';
import {
  resolveEntry,
  selectActiveSetlist,
  selectCurrentEntry,
  selectNextSongEntry,
  selectRemainingBeats,
  selectSongById,
  useAppStore,
} from '../store.js';
import { formatBeatsAsDuration, formatTimecode } from '../format.js';
import { SongProgress } from '../components/SongProgress.js';
import { TransportControls } from '../components/TransportControls.js';
import { PerformanceSetlist } from '../components/PerformanceSetlist.js';
import { InlineEdit } from '../components/InlineEdit.js';
import { setProgramField, setSectionNote, setSongOverride } from '../setlistEdit.js';
import { announceSong } from '../tts.js';
import { useLivePosition } from '../hooks/useLivePosition.js';

/** Bar.beat counter running smoothly between Live's ~100 ms position updates. */
function LiveBarBeat() {
  const position = useLivePosition();
  const songs = useAppStore((s) => s.songs);
  const timeSig = useAppStore((s) => s.transport.timeSig);
  const isPlaying = useAppStore((s) => s.transport.isPlaying);
  const { bar, beat } = songBarBeat(findSongAtBeat(songs, position), position, timeSig);
  return (
    <div className="flex items-center justify-end gap-3">
      <BeatFlash beat={beat} isPlaying={isPlaying} />
      <p className="text-6xl font-bold tabular-nums" data-testid="bar-beat">
        {bar}
        <span className="text-stage-muted">.</span>
        {beat}
      </p>
    </div>
  );
}

function BeatFlash({ beat, isPlaying }: { beat: number; isPlaying: boolean }) {
  const [flash, setFlash] = useState(false);
  const prevBeat = useRef(beat);

  useEffect(() => {
    if (beat !== prevBeat.current) {
      prevBeat.current = beat;
      setFlash(true);
      const timer = setTimeout(() => setFlash(false), 90);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [beat]);

  return (
    <span
      aria-hidden
      className={`inline-block h-4 w-4 rounded-full transition-colors ${
        isPlaying ? (flash ? (beat === 1 ? 'bg-stage-accent' : 'bg-stage-ok') : 'bg-stage-surface-2') : 'bg-stage-surface-2'
      }`}
    />
  );
}

export function PerformanceView() {
  // Kompletten Store-Snapshot abonnieren (stabile Referenz) und abgeleitete
  // Objekte im Render berechnen — Selektoren, die pro Aufruf neue Objekte
  // erzeugen, würden mit useSyncExternalStore endlos re-rendern.
  const state = useAppStore((s) => s);
  const transport = state.transport;
  const currentSong = selectSongById(state, transport.currentSongId);
  const currentEntry = selectCurrentEntry(state);
  const resolvedCurrent = currentEntry ? resolveEntry(state, currentEntry) : undefined;
  // Programmpunkt (Begrüßung, Predigt …): wird groß gezeigt, solange er „dran" ist
  const program = isProgramEntry(currentEntry) ? currentEntry : undefined;
  const nextSongEntry = selectNextSongEntry(state, state.engine.currentEntryId);
  const nextEntryTitle = nextSongEntry?.song.title;
  const queuedSong = selectSongById(state, transport.queuedSongId);
  const remainingBeats = selectRemainingBeats(state);
  const ttsEnabled = state.ttsEnabled;

  const display = program ? undefined : (resolvedCurrent ?? currentSong);
  const activeSetlist = selectActiveSetlist(state);
  const afterwards = display
    ? afterwardsForEntry(activeSetlist?.entries ?? [], currentEntry?.entryId, display)
    : undefined;
  // Song mit Setlist-Notizen (Section-Notizen), solange der Eintrag zum laufenden Song passt
  const progressSong =
    resolvedCurrent && currentSong && resolvedCurrent.id === currentSong.id ? resolvedCurrent : currentSong;
  const currentSection = progressSong
    ? sectionAtBeat(progressSong, transport.positionBeats)
    : undefined;

  // Probemodus: nur bearbeitbar, was zu einem Eintrag der aktiven Setlist gehört
  const rehearsal = state.rehearsalMode && !state.locked && activeSetlist !== undefined;
  const songEntryId =
    rehearsal && !program && isSongEntry(currentEntry) && resolvedCurrent && display === resolvedCurrent
      ? currentEntry.entryId
      : undefined;
  const canEditSong = songEntryId !== undefined;
  const canEditSection = canEditSong && progressSong === resolvedCurrent && currentSong !== undefined;
  const editSong = (key: 'description' | 'notes' | 'ending' | 'afterwards', value: string) => {
    if (activeSetlist && songEntryId) setSongOverride(activeSetlist, songEntryId, key, value);
  };
  const songRemaining = currentSong && !program
    ? Math.max(0, currentSong.startBeat + currentSong.lengthBeats - transport.positionBeats)
    : 0;

  const announced = program ? program.title : display?.title;
  useEffect(() => {
    announceSong(announced, ttsEnabled);
  }, [announced, ttsEnabled]);

  return (
    <div
      className={
        state.performanceSetlist
          ? 'grid gap-4 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-start'
          : 'flex flex-col gap-4'
      }
      data-testid="performance-view"
    >
    <div className="flex min-w-0 flex-col gap-4">
      <section
        className="rounded-2xl border border-stage-border bg-stage-surface p-6"
        style={display?.color ? { borderColor: display.color } : undefined}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          {program ? (
            <div className="min-w-0 flex-1" data-testid="performance-program">
              <p className="text-sm font-bold uppercase tracking-widest text-stage-warn">Programmpunkt</p>
              <InlineEdit
                value={program.title}
                editable={rehearsal}
                placeholder="Titel"
                inputClassName="text-3xl font-black"
                testId="edit-program-title"
                onSave={(value) => activeSetlist && setProgramField(activeSetlist, program.entryId, 'title', value)}
              >
                <h2 className="text-5xl font-black" data-testid="current-song-title">
                  {program.title || 'Programmpunkt'}
                </h2>
              </InlineEdit>
              <InlineEdit
                value={program.notes ?? ''}
                editable={rehearsal}
                multiline
                placeholder="Notizen zum Programmpunkt"
                className="mt-3"
                inputClassName="text-xl"
                testId="edit-program-notes"
                onSave={(value) => activeSetlist && setProgramField(activeSetlist, program.entryId, 'notes', value)}
              >
                <p
                  className="mt-3 whitespace-pre-line rounded-xl border-2 border-stage-warn bg-stage-warn/15 px-3 py-2 text-2xl font-semibold"
                  data-testid="performance-program-notes"
                >
                  {program.notes}
                </p>
              </InlineEdit>
              <p className="mt-3 text-lg text-stage-muted" data-testid="performance-program-next">
                {nextSongEntry ? (
                  <>
                    {transport.isPlaying ? 'Danach: ' : 'Play startet: '}
                    <span className="font-semibold text-stage-text">{nextSongEntry.song.title}</span>
                    {nextSongEntry.song.musicalKey ? (
                      <span className="ml-2 font-bold text-stage-accent">{nextSongEntry.song.musicalKey}</span>
                    ) : null}
                  </>
                ) : (
                  'Kein Song mehr in der Setlist'
                )}
              </p>
            </div>
          ) : (
          <div className="min-w-0 flex-1">
            <p className="text-sm uppercase tracking-widest text-stage-muted">
              Aktueller Song
              {canEditSong ? (
                <span className="ml-3 rounded bg-stage-accent/15 px-1.5 py-0.5 text-[10px] font-bold text-stage-accent">
                  PROBEMODUS · Klick auf Text bearbeitet
                </span>
              ) : null}
            </p>
            <h2 className="truncate text-5xl font-black" data-testid="current-song-title">
              {display?.title ?? '–'}
            </h2>
            {canEditSong ? (
              currentSection ? (
                <p className="mt-2 text-lg font-semibold text-stage-accent">{currentSection.name}</p>
              ) : null
            ) : (
              <p className="mt-2 text-lg text-stage-muted">
                {currentSection ? (
                  <>
                    <span className="font-semibold text-stage-accent">{currentSection.name}</span>
                    {display?.description ? ' · ' : null}
                  </>
                ) : null}
                {display?.description ?? ''}
              </p>
            )}
            {currentSection && (currentSection.note || canEditSection) ? (
              <InlineEdit
                value={currentSection.note ?? ''}
                editable={canEditSection}
                multiline
                placeholder={`Notiz nur für diese Section („${currentSection.name}") – erscheint, solange sie läuft`}
                className="mt-3"
                inputClassName="text-xl"
                testId="edit-section-note"
                onSave={(value) =>
                  activeSetlist &&
                  songEntryId &&
                  currentSong &&
                  setSectionNote(activeSetlist, songEntryId, currentSong, currentSection, value)
                }
              >
                <p
                  className="mt-3 whitespace-pre-line rounded-xl border-2 border-stage-accent bg-stage-accent/10 px-3 py-2 text-2xl font-semibold"
                  data-testid="performance-section-note"
                >
                  <span className="mr-3 text-sm font-bold uppercase tracking-wider text-stage-accent">
                    {currentSection.name}
                  </span>
                  {currentSection.note}
                </p>
              </InlineEdit>
            ) : null}
            {canEditSong && display?.description ? (
              <InlineEdit
                value={display.description}
                editable
                placeholder="Song-Beschreibung"
                className="mt-1 text-lg text-stage-muted"
                testId="edit-description"
                onSave={(value) => editSong('description', value)}
              >
                <p className="text-lg text-stage-muted">{display.description}</p>
              </InlineEdit>
            ) : null}
            {display?.musicalKey || display?.ending || canEditSong ? (
              <div className="mt-1 flex flex-wrap items-baseline gap-x-4 text-lg">
                {display?.musicalKey ? (
                  <span className="font-bold text-stage-accent">{display.musicalKey}</span>
                ) : null}
                <InlineEdit
                  value={display?.ending ?? ''}
                  editable={canEditSong}
                  placeholder="Ending definieren"
                  className="w-auto min-w-48 flex-1"
                  testId="edit-ending"
                  onSave={(value) => editSong('ending', value)}
                >
                  <span>
                    <span className="font-bold text-stage-warn">ENDING:</span> {display?.ending}
                  </span>
                </InlineEdit>
              </div>
            ) : null}
            <InlineEdit
              value={display?.notes ?? ''}
              editable={canEditSong}
              multiline
              placeholder="Song-Notiz (gilt für den ganzen Song)"
              className="mt-1"
              testId="edit-notes"
              onSave={(value) => editSong('notes', value)}
            >
              <p className="mt-1 whitespace-pre-line text-stage-warn">{display?.notes}</p>
            </InlineEdit>
            {display && (afterwards || canEditSong) ? (
              <InlineEdit
                value={afterwards ?? ''}
                editable={canEditSong}
                placeholder="Danach – was nach dem Song kommt (wird gegen Songende groß eingeblendet)"
                className="mt-1"
                testId="edit-afterwards"
                onSave={(value) => editSong('afterwards', value)}
              >
                <p
                  data-testid="performance-afterwards"
                  className={
                    afterwardsDue(display, transport.positionBeats)
                      ? 'mt-3 rounded-xl border-2 border-stage-warn bg-stage-warn/15 px-3 py-2 text-2xl font-semibold'
                      : 'mt-1 text-stage-muted'
                  }
                >
                  <span className="font-black text-stage-warn">DANACH:</span> {afterwards}
                </p>
              </InlineEdit>
            ) : null}
          </div>
          )}
          <div className="text-right font-mono">
            <LiveBarBeat />
            <p className="mt-1 text-stage-muted tabular-nums">
              {transport.bpm.toFixed(1)} BPM · {transport.timeSig[0]}/{transport.timeSig[1]} ·{' '}
              {formatTimecode(transport.positionBeats, transport.bpm)}
            </p>
          </div>
        </div>

        {currentSong && !program ? (
          <div className="mt-5">
            <SongProgress song={progressSong ?? currentSong} big />
          </div>
        ) : null}

        <div className="mt-5 grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
          <Stat label="Rest im Song" value={formatBeatsAsDuration(songRemaining, transport.bpm)} />
          <Stat label="Rest im Set" value={formatBeatsAsDuration(remainingBeats, transport.bpm)} />
          <Stat
            label="Nächster Song"
            value={queuedSong ? `⤳ ${queuedSong.title}` : (nextEntryTitle ?? '–')}
            accent={Boolean(queuedSong)}
          />
          <Stat
            label="Status"
            value={transport.isPlaying ? 'PLAYING' : 'STOPPED'}
            accent={transport.isPlaying}
          />
        </div>
      </section>

      <TransportControls />
    </div>
    {state.performanceSetlist ? <PerformanceSetlist /> : null}
    </div>
  );
}

function Stat({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-stage-border bg-stage-surface-2 px-3 py-2">
      <p className="text-[11px] uppercase tracking-wider text-stage-muted">{label}</p>
      <p className={`truncate text-xl font-bold tabular-nums ${accent ? 'text-stage-ok' : ''}`}>
        {value}
      </p>
    </div>
  );
}
