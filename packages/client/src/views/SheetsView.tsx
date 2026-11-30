/**
 * Sheets-View (Tablet am Pult): zeigt das PDF-Sheet des laufenden Setlist-
 * Eintrags und wechselt mit dem Song. Darüber eine Leiste mit Tonart,
 * Ending und Notizen des Eintrags, dazu der nächste Song.
 *
 * Man kann in andere Sheets schauen („Blättern"); sobald der Song wechselt,
 * folgt die Ansicht wieder dem laufenden Eintrag.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  afterwardsDue,
  afterwardsForEntry,
  isProgramEntry,
  sheetForSong,
  sheetUrl,
  type SetlistEntry,
  type Song,
} from '@unableset/shared';
import {
  resolveEntry,
  selectActiveSetlist,
  selectNextSongEntry,
  selectSongById,
  useAppStore,
} from '../store.js';
import { send } from '../ws.js';
import { LoopBanner } from '../components/LoopBanner.js';
import { PdfPages, type PdfPagesHandle } from '../sheets/PdfPages.js';
import { prefetchSheet } from '../sheets/pdf.js';

const INVERT_KEY = 'unableset-sheets-inverted';

function readInverted(): boolean {
  try {
    return localStorage.getItem(INVERT_KEY) === '1';
  } catch {
    return false;
  }
}

export function SheetsView() {
  const state = useAppStore((s) => s);
  const setlist = selectActiveSetlist(state);
  const entries = useMemo(
    () => (setlist?.entries ?? []).filter((entry) => resolveEntry(state, entry)?.skip !== true),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setlist, state.songs],
  );
  const currentEntryId = state.engine.currentEntryId;
  const queued = state.engine.queued;

  // Eintrag, dem die Ansicht folgt: laufender, sonst Song an der Position, sonst erster
  const followEntry: SetlistEntry | undefined =
    entries.find((entry) => entry.entryId === currentEntryId) ??
    entries.find((entry) => entry.songId === state.transport.currentSongId) ??
    entries[0];

  // „Blättern" gilt nur, solange derselbe Song läuft — danach folgt die
  // Ansicht wieder dem laufenden Eintrag (ohne Effekt, über den Schlüssel)
  const followKey = `${currentEntryId ?? ''}|${state.transport.currentSongId ?? ''}`;
  const [browse, setBrowse] = useState<{ entryId: string; key: string } | null>(null);
  const browseEntryId = browse && browse.key === followKey ? browse.entryId : null;
  const setBrowseEntryId = (entryId: string | null) =>
    setBrowse(entryId ? { entryId, key: followKey } : null);
  const [fullscreen, setFullscreen] = useState(false);
  const [inverted, setInverted] = useState(readInverted);
  const pagesRef = useRef<PdfPagesHandle>(null);

  const shownEntry = (browseEntryId && entries.find((entry) => entry.entryId === browseEntryId)) || followEntry;
  const shownIndex = shownEntry ? entries.indexOf(shownEntry) : -1;
  const following = !browseEntryId || shownEntry === followEntry;
  // Programmpunkt (Begrüßung, Predigt …): Titel + Notizen groß, darunter das
  // Sheet des nächsten Songs als Vorschau
  const program = isProgramEntry(shownEntry) ? shownEntry : undefined;
  const afterProgram = program ? selectNextSongEntry(state, program.entryId) : undefined;
  const song: Song | undefined = program
    ? undefined
    : shownEntry
      ? resolveEntry(state, shownEntry)
      : selectSongById(state, state.transport.currentSongId);
  const sheetSong = song ?? afterProgram?.song;
  const sheet = sheetSong ? sheetForSong(sheetSong, state.sheets, state.songs) : undefined;
  const afterwards = song
    ? afterwardsForEntry(setlist?.entries ?? [], shownEntry?.entryId, song)
    : undefined;
  const afterwardsNow =
    following && song && afterwards ? afterwardsDue(song, state.transport.positionBeats) : false;

  const next = selectNextSongEntry(state, followEntry?.entryId);
  const nextEntry = next?.entry;
  const nextSong = next?.song;
  const queuedEntry = queued
    ? (queued.entryId
        ? entries.find((entry) => entry.entryId === queued.entryId)
        : entries.find((entry) => entry.songId === queued.songId))
    : undefined;

  // Nächsten und gequeueten Song vorladen
  useEffect(() => {
    for (const entry of [nextEntry, queuedEntry]) {
      const candidate = entry ? resolveEntry(state, entry) : undefined;
      const file = candidate ? sheetForSong(candidate, state.sheets, state.songs) : undefined;
      if (file) prefetchSheet(sheetUrl(file));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextEntry?.entryId, queuedEntry?.entryId, state.sheets]);

  // Pedal/Tastatur: Bild ↑/↓ und Pfeil ↑/↓ blättern (← → bleiben Song-Navigation)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.key === 'PageDown' || event.key === 'ArrowDown') {
        event.preventDefault();
        pagesRef.current?.pageBy(1);
      } else if (event.key === 'PageUp' || event.key === 'ArrowUp') {
        event.preventDefault();
        pagesRef.current?.pageBy(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleInverted = () => {
    const value = !inverted;
    setInverted(value);
    try {
      localStorage.setItem(INVERT_KEY, value ? '1' : '0');
    } catch {
      // unkritisch
    }
  };

  const browseTo = (index: number) => {
    const entry = entries[index];
    if (entry) setBrowseEntryId(entry === followEntry ? null : entry.entryId);
  };

  return (
    <div
      data-testid="sheets-view"
      className={
        fullscreen
          ? 'fixed inset-0 z-40 flex flex-col gap-2 bg-stage-bg p-2'
          : 'flex h-[calc(100dvh-10.5rem)] min-h-[24rem] flex-col gap-2'
      }
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-stage-border bg-stage-surface px-3 py-2">
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          {shownIndex >= 0 ? (
            <span className="font-mono text-stage-muted">{shownIndex + 1}</span>
          ) : null}
          {program ? (
            <span className="shrink-0 rounded bg-stage-warn/15 px-1.5 py-0.5 text-xs font-bold text-stage-warn">
              PROGRAMM
            </span>
          ) : null}
          <h2 className="truncate text-xl font-black" data-testid="sheets-title">
            {program ? program.title || 'Programmpunkt' : (song?.title ?? 'Kein Song')}
          </h2>
          {song?.musicalKey ? (
            <span className="shrink-0 rounded-md bg-stage-accent/15 px-2 py-0.5 text-lg font-bold text-stage-accent">
              {song.musicalKey}
            </span>
          ) : null}
          {!following ? (
            <span className="shrink-0 rounded bg-stage-warn/15 px-1.5 py-0.5 text-xs font-bold text-stage-warn">
              VORSCHAU
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1">
          <ToolbarButton label="‹" title="Vorheriges Sheet ansehen" onClick={() => browseTo(shownIndex - 1)} disabled={shownIndex <= 0} />
          <ToolbarButton
            label="›"
            title="Nächstes Sheet ansehen"
            onClick={() => browseTo(shownIndex + 1)}
            disabled={shownIndex < 0 || shownIndex >= entries.length - 1}
          />
          {!following ? (
            <ToolbarButton label="Aktuell" title="Zurück zum laufenden Song" onClick={() => setBrowseEntryId(null)} />
          ) : null}
          <ToolbarButton label={inverted ? '☀︎' : '☾'} title="Sheet hell/dunkel" onClick={toggleInverted} />
          <ToolbarButton
            label={fullscreen ? '✕' : '⤢'}
            title={fullscreen ? 'Vollbild verlassen' : 'Vollbild'}
            onClick={() => setFullscreen(!fullscreen)}
          />
        </div>

        {song && (song.ending || song.notes || (afterwards && !afterwardsNow)) ? (
          <div className="flex w-full flex-wrap gap-x-4 gap-y-1 text-sm">
            {song.ending ? (
              <span>
                <span className="font-bold text-stage-warn">ENDING:</span> {song.ending}
              </span>
            ) : null}
            {afterwards && !afterwardsNow ? (
              <span>
                <span className="font-bold text-stage-accent">DANACH:</span> {afterwards}
              </span>
            ) : null}
            {song.notes ? (
              <span className="line-clamp-2 text-stage-muted" title={song.notes}>
                {song.notes}
              </span>
            ) : null}
          </div>
        ) : null}
      </header>

      {following ? <LoopBanner compact /> : null}

      {afterwardsNow && afterwards ? (
        <div
          data-testid="sheets-afterwards"
          className="rounded-xl border-2 border-stage-warn bg-stage-warn/15 px-3 py-2 text-lg font-semibold"
        >
          <span className="font-black text-stage-warn">DANACH:</span> {afterwards}
        </div>
      ) : null}

      {program ? (
        <div
          data-testid="sheets-program"
          className="rounded-xl border-2 border-stage-warn bg-stage-warn/15 px-3 py-2"
        >
          <p className="text-2xl font-black">{program.title || 'Programmpunkt'}</p>
          {program.notes ? (
            <p className="whitespace-pre-line text-lg font-semibold">{program.notes}</p>
          ) : null}
          <p className="mt-1 text-sm text-stage-muted">
            {afterProgram ? (
              <>
                Danach: <span className="font-semibold text-stage-text">{afterProgram.song.title}</span>
                {afterProgram.song.musicalKey ? (
                  <span className="ml-1 text-stage-accent">({afterProgram.song.musicalKey})</span>
                ) : null}
                {sheet ? ' — Sheet unten als Vorschau' : ''}
              </>
            ) : (
              'Kein Song mehr in der Setlist'
            )}
          </p>
        </div>
      ) : null}

      <div className="min-h-0 flex-1">
        {sheet ? (
          <PdfPages ref={pagesRef} url={sheetUrl(sheet)} inverted={inverted} />
        ) : (
          <NoSheet song={sheetSong} sheetCount={state.sheets.length} />
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-sm text-stage-muted">
        {queuedEntry && queuedEntry !== shownEntry ? (
          <button
            type="button"
            onClick={() => setBrowseEntryId(queuedEntry.entryId)}
            className="rounded-md bg-stage-warn/15 px-2 py-1 font-semibold text-stage-warn"
          >
            Gecuet: {resolveEntry(state, queuedEntry)?.title} ansehen
          </button>
        ) : null}
        <span className="truncate">
          Als Nächstes:{' '}
          <span className="font-semibold text-stage-text">{nextSong?.title ?? '—'}</span>
          {nextSong?.musicalKey ? <span className="ml-1 text-stage-accent">({nextSong.musicalKey})</span> : null}
        </span>
      </footer>
    </div>
  );
}

function ToolbarButton({
  label,
  title,
  onClick,
  disabled,
}: {
  label: string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className="flex h-11 min-w-11 items-center justify-center rounded-lg border border-stage-border bg-stage-surface-2 px-3 text-lg font-semibold disabled:opacity-30"
    >
      {label}
    </button>
  );
}

function NoSheet({ song, sheetCount }: { song: Song | undefined; sheetCount: number }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-stage-border p-6 text-center text-stage-muted">
      <p className="text-lg">
        {song ? <>Kein Sheet für „{song.title}“.</> : 'Kein Song in der Setlist.'}
      </p>
      <p className="max-w-md text-sm">
        {sheetCount === 0
          ? 'Im Sheets-Ordner des Hosts liegen keine PDFs. PDFs nach <data-dir>/sheets kopieren — sie erscheinen von selbst.'
          : 'Zuordnen geht in der Setlist: Eintrag bearbeiten → Sheet.'}
      </p>
      <button
        type="button"
        onClick={() => send({ type: 'refreshSheets' })}
        className="min-h-11 rounded-lg border border-stage-border bg-stage-surface-2 px-4 text-sm"
      >
        Sheets neu einlesen
      </button>
    </div>
  );
}
