/**
 * Kompakte Setlist in der Performance-Ansicht: zeigt standardmäßig den
 * Eintrag davor und die nächsten Einträge und scrollt live mit. Von Hand
 * scrollen pausiert das Mitlaufen kurz; Tippen springt wie in der Setlist
 * (Song cuen bzw. Programmpunkt auswählen). Reines Frontend, pro Gerät
 * abschaltbar (Settings → Dieses Gerät).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isProgramEntry } from '@unableset/shared';
import { resolveEntry, selectActiveSetlist, useAppStore } from '../store.js';
import { send } from '../ws.js';
import { formatBeatsAsDuration } from '../format.js';

/** So lange folgt die Liste nach eigenem Scrollen nicht mehr automatisch. */
const MANUAL_SCROLL_PAUSE_MS = 8000;

export function PerformanceSetlist() {
  const state = useAppStore((s) => s);
  const setlist = selectActiveSetlist(state);
  const { engine, locked } = state;
  const bpm = state.transport.bpm;
  // Stabile Referenz: sonst würde jede Positionsmeldung neu scrollen
  const entries = useMemo(() => setlist?.entries ?? [], [setlist]);
  const currentIndex = entries.findIndex((entry) => entry.entryId === engine.currentEntryId);
  const queuedEntryId = engine.queued?.entryId;

  const listRef = useRef<HTMLOListElement>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const manualUntil = useRef(0);
  const [following, setFollowing] = useState(true);

  /** Eintrag davor oben, aktueller und die nächsten darunter. */
  const scrollToCurrent = useCallback(
    (smooth: boolean) => {
      const list = listRef.current;
      if (!list || currentIndex < 0) return;
      const anchor = entries[Math.max(0, currentIndex - 1)];
      const row = anchor ? rowRefs.current.get(anchor.entryId) : undefined;
      if (!row) return;
      // Die Liste ist `relative` → offsetTop zählt schon ab Listenanfang
      list.scrollTo({ top: row.offsetTop, behavior: smooth ? 'smooth' : 'auto' });
    },
    [currentIndex, entries],
  );

  // Live mitscrollen, solange nicht gerade von Hand gescrollt wird
  useEffect(() => {
    if (Date.now() < manualUntil.current) return;
    scrollToCurrent(true);
  }, [scrollToCurrent, engine.currentEntryId]);

  // Nach der Pause wieder an die aktuelle Stelle
  useEffect(() => {
    if (following) return undefined;
    const timer = setTimeout(() => {
      setFollowing(true);
      scrollToCurrent(true);
    }, MANUAL_SCROLL_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [following, scrollToCurrent]);

  const onManualScroll = () => {
    manualUntil.current = Date.now() + MANUAL_SCROLL_PAUSE_MS;
    setFollowing(false);
  };

  if (!setlist) return null;

  return (
    <section
      className="flex min-w-0 flex-col rounded-2xl border border-stage-border bg-stage-surface p-3"
      data-testid="performance-setlist"
    >
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <h2 className="truncate text-sm font-bold uppercase tracking-wider text-stage-muted">{setlist.name}</h2>
        {!following ? (
          <button
            type="button"
            onClick={() => {
              manualUntil.current = 0;
              setFollowing(true);
              scrollToCurrent(true);
            }}
            className="shrink-0 rounded-lg border border-stage-border px-2 py-1 text-xs text-stage-accent hover:bg-stage-surface-2"
          >
            ↧ Aktuelle Position
          </button>
        ) : null}
      </div>
      <ol
        ref={listRef}
        onWheel={onManualScroll}
        onTouchMove={onManualScroll}
        className="relative max-h-[19.5rem] space-y-1 overflow-y-auto overscroll-contain pr-1 xl:max-h-[calc(100dvh-14rem)]"
      >
        {entries.map((entry, index) => {
          const isCurrent = index === currentIndex;
          const isQueued = entry.entryId === queuedEntryId;
          const played = engine.playedEntryIds.includes(entry.entryId);
          const program = isProgramEntry(entry) ? entry : undefined;
          const song = program ? undefined : resolveEntry(state, entry);
          const title = program ? program.title || 'Programmpunkt' : (song?.title ?? 'Song fehlt');
          const detail = program ? program.notes : song?.notes;
          return (
            <li
              key={entry.entryId}
              ref={(element) => {
                if (element) rowRefs.current.set(entry.entryId, element);
                else rowRefs.current.delete(entry.entryId);
              }}
            >
              <button
                type="button"
                disabled={locked || (!program && !song)}
                data-testid={`performance-entry-${index}`}
                aria-current={isCurrent ? 'true' : undefined}
                onClick={() => {
                  if (program) send({ type: 'selectEntry', entryId: entry.entryId });
                  else if (song) send({ type: 'queue', songId: song.id, entryId: entry.entryId });
                }}
                className={`flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                  isQueued
                    ? 'border-stage-warn bg-stage-warn/10'
                    : isCurrent
                      ? program
                        ? 'border-stage-warn bg-stage-warn/15'
                        : 'border-stage-accent bg-stage-accent/10'
                      : program
                        ? 'border-dashed border-stage-border bg-stage-surface-2/60'
                        : 'border-stage-border bg-stage-surface hover:bg-stage-surface-2'
                } ${played && !isCurrent ? 'opacity-50' : ''}`}
              >
                <span className="w-6 shrink-0 pt-0.5 text-right font-mono text-sm text-stage-muted">{index + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    {program ? (
                      <span className="shrink-0 rounded bg-stage-warn/15 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-stage-warn">
                        PROGRAMM
                      </span>
                    ) : null}
                    <span className={`truncate font-semibold ${isCurrent ? 'text-base' : 'text-sm'}`}>
                      {played ? <span className="mr-1 text-stage-ok">✓</span> : null}
                      {title}
                    </span>
                    {song?.stopAfter ? (
                      <span className="shrink-0 rounded bg-stage-warn/15 px-1.5 py-0.5 text-[10px] font-bold text-stage-warn">
                        STOP
                      </span>
                    ) : null}
                    {isQueued ? <span className="shrink-0 text-xs font-bold text-stage-warn">⤳ als Nächstes</span> : null}
                  </span>
                  {song?.musicalKey || detail ? (
                    <span className="block truncate text-xs text-stage-muted">
                      {song?.musicalKey ? (
                        <span className="mr-2 font-bold text-stage-accent">{song.musicalKey}</span>
                      ) : null}
                      {detail}
                    </span>
                  ) : null}
                </span>
                {song ? (
                  <span className="shrink-0 pt-0.5 font-mono text-xs text-stage-muted tabular-nums">
                    {song.lengthBeats > 0 ? formatBeatsAsDuration(song.lengthBeats, song.bpm ?? bpm) : ''}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
