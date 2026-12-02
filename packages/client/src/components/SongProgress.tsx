/**
 * Fortschrittsbalken des aktuellen Songs mit Section-Segmenten + Labels.
 * Gequeuete Sections werden hervorgehoben; Klick cuet eine Section (wenn
 * nicht gesperrt).
 */

import type { Section, Song } from '@unableset/shared';
import { useAppStore } from '../store.js';
import { send } from '../ws.js';

export function SongProgress({ song, big = false }: { song: Song; big?: boolean }) {
  const transport = useAppStore((s) => s.transport);
  const locked = useAppStore((s) => s.locked);
  const engine = useAppStore((s) => s.engine);

  const progress = song.lengthBeats > 0
    ? Math.min(1, Math.max(0, (transport.positionBeats - song.startBeat) / song.lengthBeats))
    : 0;

  const segments = song.sections.length > 0
    ? song.sections
    : [{ id: `${song.id}#full`, name: song.title, startBeat: song.startBeat, lengthBeats: song.lengthBeats }];

  return (
    <div data-testid="song-progress">
      <div className={`relative flex w-full overflow-hidden rounded-lg ${big ? 'h-16' : 'h-10'}`}>
        {segments.map((section) => {
          const width = song.lengthBeats > 0 ? (section.lengthBeats / song.lengthBeats) * 100 : 100;
          const isCurrent = transport.currentSectionId === section.id;
          const isQueued = transport.queuedSectionId === section.id;
          const isLooped = engine.loopSectionId === section.id;
          return (
            <button
              key={section.id}
              type="button"
              disabled={locked}
              title={section.note ? `${section.name}: ${section.note}` : section.name}
              onClick={() =>
                send({ type: 'queue', songId: song.id, sectionId: section.id })
              }
              style={{ width: `${width}%` }}
              className={`relative h-full border-r border-stage-bg text-left transition-colors last:border-r-0 ${
                isQueued
                  ? 'bg-stage-warn/40'
                  : isCurrent
                    ? 'bg-stage-accent/40'
                    : 'bg-stage-surface-2 hover:bg-stage-border/60'
              }`}
            >
              <span className="absolute inset-x-1 top-0.5 flex min-w-0 items-center gap-1">
                <span
                  className={`truncate text-[10px] font-semibold uppercase tracking-wide ${
                    isCurrent ? 'text-stage-accent' : 'text-stage-muted'
                  }`}
                >
                  {section.name}
                </span>
                {section.loop || isLooped ? (
                  <LoopMark section={section} active={isLooped} big={big} />
                ) : null}
              </span>
              {big && section.note ? (
                <span
                  className={`absolute inset-x-1 bottom-1 truncate text-[11px] leading-tight ${
                    isCurrent ? 'text-stage-text' : 'text-stage-muted'
                  }`}
                  data-testid="section-note-mini"
                >
                  {section.note}
                </span>
              ) : null}
            </button>
          );
        })}
        {/* Playhead — Positions-Updates kommen nur alle ~100 ms, die kurze
            lineare Transition glättet das Stottern dazwischen */}
        <div
          className="pointer-events-none absolute top-0 h-full w-0.5 bg-stage-text transition-[left] duration-150 ease-linear"
          style={{ left: `${progress * 100}%` }}
        />
        <div
          className="pointer-events-none absolute top-0 h-full bg-stage-accent/15 transition-[width] duration-150 ease-linear"
          style={{ width: `${progress * 100}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Loop-Kennzeichen hinter dem Section-Label: immer sichtbar, wenn die Section
 * per `+LOOP`/`+LOOPFULL` loopt (vorher erkennbar), hervorgehoben, solange
 * der Loop läuft (auch bei einem von Hand gesetzten Loop).
 */
function LoopMark({ section, active, big }: { section: Section; active: boolean; big: boolean }) {
  const count = section.loop?.count;
  const label = typeof count === 'number' ? `${count}x` : '';
  const full = section.loop?.mode === 'full';
  return (
    <span
      data-testid="section-loop-mark"
      title={
        section.loop
          ? `Loop${typeof count === 'number' ? ` ${count} Durchläufe` : ' bis „Loop beenden"'}${full ? ', Sprung erst am Ende des Durchlaufs' : ''}`
          : 'Loop aktiv'
      }
      className={`flex shrink-0 items-center gap-0.5 rounded px-1 font-bold leading-none ${
        big ? 'text-base' : 'text-xs'
      } ${active ? 'animate-pulse bg-stage-ok/25 text-stage-ok' : 'bg-stage-bg/40 text-stage-warn'}`}
    >
      ↻{label ? <span className="text-[10px]">{label}</span> : null}
      {full ? <span className="text-[9px]">FULL</span> : null}
    </span>
  );
}
