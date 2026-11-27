/**
 * Hinweis bei aktivem Section-Loop (z. B. Auto-Loop „+LOOPFULL" während eines
 * Gebets) mit großem Knopf zum Beenden: der Loop wird gelöst, die Section
 * spielt zu Ende und es geht normal weiter.
 */

import { useAppStore } from '../store.js';
import { send } from '../ws.js';

export function LoopBanner({ compact = false }: { compact?: boolean }) {
  const loopSectionId = useAppStore((s) => s.engine.loopSectionId);
  const songs = useAppStore((s) => s.songs);
  const locked = useAppStore((s) => s.locked);
  if (!loopSectionId) return null;

  const song = songs.find((candidate) => candidate.sections.some((section) => section.id === loopSectionId));
  const section = song?.sections.find((candidate) => candidate.id === loopSectionId);
  const full = section?.loop?.mode === 'full';

  return (
    <div
      data-testid="loop-banner"
      role="status"
      className={`flex flex-wrap items-center gap-3 rounded-xl border border-stage-accent/60 bg-stage-accent/10 ${
        compact ? 'px-3 py-1.5' : 'px-4 py-3'
      }`}
    >
      <span className={compact ? 'text-sm' : 'text-base'}>
        <span className="font-bold text-stage-accent">↻ Loop:</span>{' '}
        <span className="font-semibold">{section?.name ?? 'Section'}</span>
        {full ? <span className="ml-2 text-stage-muted">Sprünge warten aufs Loop-Ende</span> : null}
      </span>
      {!locked && song && section ? (
        <button
          type="button"
          data-testid="loop-end"
          onClick={() => send({ type: 'loopSection', songId: song.id, sectionId: section.id, enabled: false })}
          className={`ml-auto rounded-lg bg-stage-accent font-bold text-stage-bg ${compact ? 'px-3 py-1.5 text-sm' : 'px-4 py-2'}`}
        >
          Loop beenden
        </button>
      ) : null}
    </div>
  );
}
