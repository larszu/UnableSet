/**
 * Kompakte Hilfe: Wie UnableSet Locator-Namen, die Sections-Spur und die
 * Ablauf-CSV liest. Quelle der Regeln: bridge/locatorParser + songBuilder,
 * server/ablaufImport (bei Änderungen dort hier nachziehen).
 */

import { useEffect, useState } from 'react';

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

/** Kopieren auch ohne sicheren Kontext (http://<LAN-IP> hat keine Clipboard-API). */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback unten
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

/** Blaues Badge: Klick kopiert den Namen (z. B. „>Drop +LOOP:4") in die Zwischenablage. */
function CopyBadge({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      title="Klicken zum Kopieren"
      onClick={() => {
        void copyText(text).then(setCopied);
      }}
      className={`rounded px-1.5 py-0.5 font-mono transition-colors ${
        copied ? 'bg-stage-ok/20 text-stage-ok' : 'bg-stage-surface-2 text-stage-accent hover:bg-stage-accent/20'
      }`}
    >
      {copied ? '✓ kopiert' : text}
    </button>
  );
}

function RuleTable({ rows }: { rows: [string, string][] }) {
  return (
    <table className="w-full text-sm">
      <tbody>
        {rows.map(([name, meaning]) => (
          <tr key={name} className="block border-t border-stage-border first:border-t-0 sm:table-row">
            <td className="block pt-1.5 align-top sm:table-cell sm:whitespace-nowrap sm:py-1.5 sm:pr-4">
              <CopyBadge text={name} />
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
        className="w-full max-w-2xl select-text space-y-5 rounded-2xl border border-stage-border bg-stage-surface p-5"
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
            <code className="font-mono">Programm; Titel; Tonart; Ending; Notizen; Danach; Sheet; Stop; Sections</code>.
            Zeilen nur mit „Programm" sind Programmpunkte; „Sections" z. B.{' '}
            <code className="font-mono">Intro: nur Klavier | Chorus#2: leise</code>. Änderungen in der App schreibt
            UnableSet zurück (Original vorher in <code className="font-mono">csv-backup/</code>); änderst du die
            Datei selbst, wird die Setlist neu eingelesen.
          </p>
        </section>

        <p className="text-xs text-stage-muted">
          Blaue Namen anklicken zum Kopieren. Nach Änderungen in Live: Setlist → „Locators neu laden". UnableSet liest die Namen nur und ändert
          das Live-Set nie.
        </p>
      </div>
    </div>
  );
}
