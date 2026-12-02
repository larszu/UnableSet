/**
 * Kompakte Hilfe: Wie UnableSet Locator-Namen, die Sections-Spur und die
 * Ablauf-CSV liest. Quelle der Regeln: bridge/locatorParser + songBuilder,
 * server/ablaufImport (bei Änderungen dort hier nachziehen).
 */

import { useEffect } from 'react';

const LOCATORS: [string, string][] = [
  ['Songtitel', 'startet einen Song'],
  ['Songtitel {Beschreibung}', 'Song mit Beschreibung'],
  ['Songtitel +STOP', 'Playback hält am Songende an'],
  ['>Chorus', 'Section im laufenden Song'],
  ['>Drop +LOOP', 'Section loopt, bis „Loop beenden" oder ein Sprung kommt'],
  ['>Drop +LOOP:4', 'Section loopt 4 Durchläufe, dann geht es weiter'],
  ['>Gebet +LOOPFULL', 'wie +LOOP, ein Sprung wartet aber bis zum Ende des Durchlaufs'],
  ['SONG END', 'beendet den Song (Lücke bis zum nächsten)'],
  ['STOP', 'beendet den Song, Playback hält hier an'],
  ['*Irgendwas', 'wird ignoriert'],
];

const SECTION_CLIPS: [string, string][] = [
  ['Chorus', 'Section ab Clip-Start (kein „>" nötig)'],
  ['Drop +LOOP:4', 'Loop-Regeln wie bei Locators (+LOOP, +LOOP:n, +LOOPFULL)'],
  ['*Notiz', 'wird ignoriert'],
];

function RuleTable({ rows }: { rows: [string, string][] }) {
  return (
    <table className="w-full text-sm">
      <tbody>
        {rows.map(([name, meaning]) => (
          <tr key={name} className="block border-t border-stage-border first:border-t-0 sm:table-row">
            <td className="block pt-1.5 align-top sm:table-cell sm:whitespace-nowrap sm:py-1.5 sm:pr-4">
              <code className="rounded bg-stage-surface-2 px-1.5 py-0.5 font-mono text-stage-accent">{name}</code>
            </td>
            <td className="block pb-1.5 text-stage-muted sm:table-cell sm:py-1.5">{meaning}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function NamingHelpDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 sm:p-8"
      onClick={onClose}
      data-testid="naming-help"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="naming-help-title"
        className="w-full max-w-2xl space-y-5 rounded-2xl border border-stage-border bg-stage-surface p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4">
          <h2 id="naming-help-title" className="text-lg font-bold">
            Namen in Live
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Hilfe schließen"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-stage-border text-stage-muted hover:bg-stage-surface-2"
          >
            ✕
          </button>
        </div>

        <section className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-stage-muted">Locators (Arrangement)</h3>
          <RuleTable rows={LOCATORS} />
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-stage-muted">Sections-Spur</h3>
          <p className="text-sm text-stage-muted">
            Spur namens <code className="font-mono">Sections</code> (oder mit{' '}
            <code className="font-mono">+SECTIONS</code> im Spurnamen), darauf leere Clips: Clip-Name = Section,
            Clip-Start = Beginn. Liegt an derselben Stelle ein <code className="font-mono">&gt;</code>-Locator,
            gewinnt der Locator.
          </p>
          <RuleTable rows={SECTION_CLIPS} />
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-stage-muted">Ablauf-CSV</h3>
          <p className="text-sm text-stage-muted">
            Eine Datei <code className="font-mono">ablauf….csv</code> im UnableSet-Datenordner oder im
            Live-Projektordner wird automatisch zur Setlist. Spalten:{' '}
            <code className="font-mono">Titel; Tonart; Ending; Notizen; Danach; Sheet; Stop</code>. „Danach" legt
            zusätzlich einen Programmpunkt an. Ändert sich die Datei, wird die Setlist neu importiert.
          </p>
        </section>

        <p className="text-xs text-stage-muted">
          Nach Änderungen in Live: Setlist → „Locators neu laden". UnableSet liest die Namen nur und ändert
          das Live-Set nie.
        </p>
      </div>
    </div>
  );
}
