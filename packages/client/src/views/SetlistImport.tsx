/**
 * Setlist-Import mit Prüfschritt: Der Client rechnet den Import-Plan mit
 * derselben Funktion wie der Host vor (`planSetlistImport`) und zeigt ihn an.
 * Unsichere oder nicht gefundene Titel müssen entschieden werden (Live-Song
 * wählen, auf mehrere Locators aufteilen, als Programmpunkt anlegen oder
 * überspringen), bevor die neue Setlist angelegt wird. Der Host baut die
 * Setlist dann aus CSV + Entscheidungen — die Tabelle bleibt die Quelle.
 */

import { useMemo, useState } from 'react';
import {
  planRowsNeedingReview,
  planSetlistImport,
  setlistFromText,
  type ImportPlanRow,
  type ImportResolution,
  type ImportResolutions,
  type Song,
} from '@unableset/shared';
import { useAppStore } from '../store.js';
import { send } from '../ws.js';

/** Tabellen erkennt man am Trenner in der ersten Zeile (Komma, Semikolon, Tab, |). */
function looksLikeTable(text: string): boolean {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? '';
  return /[,;\t|]/.test(firstLine);
}

/** Eindeutiger Vorschlag einer unsicheren Zeile (wird nie automatisch übernommen). */
function uniqueSuggestion(row: ImportPlanRow): ImportResolution | undefined {
  if (row.match === 'unsure' && row.candidates.length === 1) {
    return { action: 'songs', songIds: [...row.candidates] };
  }
  return undefined;
}

function isDecided(resolution: ImportResolution | undefined): boolean {
  if (!resolution) return false;
  return resolution.action !== 'songs' || resolution.songIds.length > 0;
}

export function SetlistImportPanel({ onDone }: { onDone: () => void }) {
  const songs = useAppStore((s) => s.songs);
  const [text, setText] = useState('');
  const [name, setName] = useState('Import');
  const [checked, setChecked] = useState<string | null>(null);
  const [resolutions, setResolutions] = useState<ImportResolutions>({});

  const isTable = looksLikeTable(text);
  const plan = useMemo(
    () => (checked !== null && looksLikeTable(checked) ? planSetlistImport(checked, songs) : null),
    [checked, songs],
  );
  const textResult = useMemo(
    () => (checked !== null && !looksLikeTable(checked) ? setlistFromText(checked, songs) : null),
    [checked, songs],
  );
  const review = plan ? planRowsNeedingReview(plan) : [];
  const open = review.filter((row) => !isDecided(resolutions[row.index]));

  const check = () => {
    setChecked(text);
    // Jede unsichere Zeile muss ausdrücklich entschieden werden
    setResolutions({});
  };
  const suggestions = open.filter((row) => uniqueSuggestion(row) !== undefined);

  const create = () => {
    if (checked === null || !name.trim()) return;
    if (plan) {
      send({ type: 'setlistImportCsv', name: name.trim(), csv: checked, resolutions });
    } else {
      send({ type: 'setlistImportText', name: name.trim(), text: checked });
    }
    setText('');
    setChecked(null);
    onDone();
  };

  const setResolution = (index: number, resolution: ImportResolution | undefined) => {
    setResolutions((current) => {
      const next = { ...current };
      if (resolution) next[index] = resolution;
      else delete next[index];
      return next;
    });
  };

  return (
    <div className="w-full space-y-3" data-testid="import-panel">
      <textarea
        value={text}
        data-testid="import-text"
        onChange={(event) => {
          setText(event.target.value);
          setChecked(null);
        }}
        placeholder={'# Set 1\nSongtitel 1\n! BEGRÜSSUNG – Notizen\nSongtitel 2\n…\n\noder Tabelle: PROGRAMM;SONGTITEL;TONART;ARRANGEMENT'}
        className="h-32 w-full rounded-lg border border-stage-border bg-stage-surface-2 p-3 font-mono text-sm"
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="import-check"
          disabled={text.trim().length === 0}
          onClick={check}
          className="min-h-11 rounded-lg border border-stage-accent bg-stage-accent/15 px-4 text-sm font-semibold text-stage-accent disabled:opacity-40"
        >
          Prüfen
        </button>
        <span className="text-xs text-stage-muted">
          {isTable
            ? 'Tabelle erkannt (Ablauf-CSV oder PROGRAMM/SONGTITEL/TONART/ARRANGEMENT aus dem Google-Doc)'
            : 'Plaintext: eine Zeile = ein Song, „# Set" = Set-Trenner, „! Titel – Notizen" = Programmpunkt'}
        </span>
      </div>

      {checked !== null ? (
        <div className="space-y-3 rounded-xl border border-stage-border bg-stage-surface-2 p-3" data-testid="import-review">
          {plan ? (
            <PlanPreview plan={plan.rows} songs={songs} resolutions={resolutions} onResolve={setResolution} />
          ) : null}
          {textResult ? <TextPreview result={textResult} songs={songs} /> : null}

          <div className="flex flex-wrap items-center gap-2 border-t border-stage-border pt-3">
            <label className="flex items-center gap-2 text-sm">
              <span className="text-stage-muted">Name</span>
              <input
                value={name}
                data-testid="import-name"
                onChange={(event) => setName(event.target.value)}
                className="min-h-11 rounded-lg border border-stage-border bg-stage-surface px-3"
              />
            </label>
            {suggestions.length > 0 ? (
              <button
                type="button"
                data-testid="import-accept-suggestions"
                onClick={() => {
                  for (const row of suggestions) setResolution(row.index, uniqueSuggestion(row));
                }}
                className="min-h-11 rounded-lg border border-stage-accent/60 px-3 text-sm text-stage-accent"
              >
                Eindeutige Vorschläge übernehmen ({suggestions.length})
              </button>
            ) : null}
            {open.length > 0 ? (
              <button
                type="button"
                data-testid="import-rest-program"
                onClick={() => {
                  for (const row of open) setResolution(row.index, { action: 'program' });
                }}
                className="min-h-11 rounded-lg border border-stage-border px-3 text-sm"
              >
                Offene als Programmpunkt
              </button>
            ) : null}
            <button
              type="button"
              data-testid="import-create"
              disabled={open.length > 0 || !name.trim()}
              onClick={create}
              className="ml-auto min-h-11 rounded-lg border border-stage-accent bg-stage-accent/15 px-4 text-sm font-semibold text-stage-accent disabled:opacity-40"
            >
              {open.length > 0 ? `Noch ${open.length} offen` : 'Als neue Setlist anlegen'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function songTitle(songs: Song[], id: string): string {
  return songs.find((song) => song.id === id)?.title ?? id;
}

function PlanPreview({
  plan,
  songs,
  resolutions,
  onResolve,
}: {
  plan: ImportPlanRow[];
  songs: Song[];
  resolutions: ImportResolutions;
  onResolve: (index: number, resolution: ImportResolution | undefined) => void;
}) {
  const songCount = plan.reduce(
    (sum, row) =>
      sum +
      (row.kind === 'song'
        ? (row.match === 'exact' || row.match === 'confident'
            ? row.songIds.length
            : resolutions[row.index]?.action === 'songs'
              ? (resolutions[row.index] as { songIds: string[] }).songIds.length
              : 0)
        : 0),
    0,
  );
  const programCount = plan.filter(
    (row) => row.kind === 'program' || resolutions[row.index]?.action === 'program',
  ).length;
  return (
    <div className="space-y-1">
      <p className="text-sm text-stage-muted">
        {songCount} Song-Einträge · {programCount} Programmpunkte · {plan.length} Zeilen
      </p>
      <ol className="space-y-1 text-sm">
        {plan.map((row) => (
          <li key={row.index} data-testid={`import-row-${row.index}`}>
            {row.kind === 'program' ? (
              <p className="rounded-lg border border-dashed border-stage-border px-2 py-1">
                <span className="mr-2 rounded bg-stage-warn/15 px-1.5 py-0.5 text-[10px] font-bold text-stage-warn">
                  PROGRAMM
                </span>
                <span className="font-semibold">{row.title}</span>
                {row.fields.notes ? <span className="ml-2 text-stage-muted">{row.fields.notes}</span> : null}
                {row.derived ? <span className="ml-2 text-xs text-stage-muted">(aus „Danach")</span> : null}
              </p>
            ) : row.match === 'exact' || row.match === 'confident' ? (
              <p className="px-2 py-1">
                <span className="font-semibold">{row.title}</span>
                <span className="text-stage-muted"> → {row.songIds.map((id) => songTitle(songs, id)).join(' · ')}</span>
                {row.fields.musicalKey ? <span className="ml-2 text-stage-accent">{row.fields.musicalKey}</span> : null}
                {row.fields.ending ? <span className="ml-2 text-stage-warn">ENDING: {row.fields.ending}</span> : null}
              </p>
            ) : (
              <ReviewRow row={row} songs={songs} resolution={resolutions[row.index]} onResolve={onResolve} />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function ReviewRow({
  row,
  songs,
  resolution,
  onResolve,
}: {
  row: ImportPlanRow;
  songs: Song[];
  resolution: ImportResolution | undefined;
  onResolve: (index: number, resolution: ImportResolution | undefined) => void;
}) {
  const selected = resolution?.action === 'songs' ? resolution.songIds : [];
  const toggleSong = (songId: string) => {
    const next = selected.includes(songId)
      ? selected.filter((id) => id !== songId)
      : [...selected, songId];
    // Arrangement-Reihenfolge der Locators beibehalten
    next.sort(
      (a, b) =>
        (songs.find((song) => song.id === a)?.startBeat ?? 0) -
        (songs.find((song) => song.id === b)?.startBeat ?? 0),
    );
    onResolve(row.index, { action: 'songs', songIds: next });
  };
  const others = songs.filter((song) => !row.candidates.includes(song.id));
  const decided = isDecided(resolution);

  return (
    <div
      className={`rounded-lg border-2 px-2 py-2 ${decided ? 'border-stage-border' : 'border-stage-warn bg-stage-warn/10'}`}
      data-testid={`import-review-${row.index}`}
    >
      <p>
        <span className="mr-2 rounded bg-stage-danger/15 px-1.5 py-0.5 text-[10px] font-bold text-stage-danger">
          {row.match === 'unsure' ? 'UNSICHER' : 'NICHT GEFUNDEN'}
        </span>
        <span className="font-semibold">{row.title}</span>
        {row.label ? <span className="ml-2 text-stage-muted">({row.label})</span> : null}
        {row.reason ? <span className="ml-2 text-xs text-stage-muted">{row.reason}</span> : null}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {row.candidates.map((songId) => (
          <button
            key={songId}
            type="button"
            aria-pressed={selected.includes(songId)}
            onClick={() => toggleSong(songId)}
            className={`min-h-9 rounded-lg border px-2 text-xs ${
              selected.includes(songId)
                ? 'border-stage-accent bg-stage-accent/15 font-semibold text-stage-accent'
                : 'border-stage-border'
            }`}
          >
            {selected.includes(songId) ? '✓ ' : ''}
            {songTitle(songs, songId)}
          </button>
        ))}
        {selected
          .filter((songId) => !row.candidates.includes(songId))
          .map((songId) => (
            <button
              key={songId}
              type="button"
              aria-pressed
              onClick={() => toggleSong(songId)}
              className="min-h-9 rounded-lg border border-stage-accent bg-stage-accent/15 px-2 text-xs font-semibold text-stage-accent"
            >
              ✓ {songTitle(songs, songId)}
            </button>
          ))}
        <select
          value=""
          aria-label="Anderen Live-Song zuordnen"
          onChange={(event) => {
            if (event.target.value) toggleSong(event.target.value);
          }}
          className="min-h-9 rounded-lg border border-stage-border bg-stage-surface px-2 text-xs"
        >
          <option value="">+ anderer Live-Song …</option>
          {others.map((song) => (
            <option key={song.id} value={song.id}>
              {song.title}
            </option>
          ))}
        </select>
        <span className="mx-1 text-stage-muted">oder</span>
        <button
          type="button"
          aria-pressed={resolution?.action === 'program'}
          onClick={() => onResolve(row.index, { action: 'program' })}
          className={`min-h-9 rounded-lg border px-2 text-xs ${
            resolution?.action === 'program' ? 'border-stage-warn bg-stage-warn/15 font-semibold text-stage-warn' : 'border-stage-border'
          }`}
        >
          Als Programmpunkt
        </button>
        <button
          type="button"
          aria-pressed={resolution?.action === 'skip'}
          onClick={() => onResolve(row.index, { action: 'skip' })}
          className={`min-h-9 rounded-lg border px-2 text-xs ${
            resolution?.action === 'skip' ? 'border-stage-danger bg-stage-danger/15 font-semibold text-stage-danger' : 'border-stage-border'
          }`}
        >
          Überspringen
        </button>
      </div>
    </div>
  );
}

function TextPreview({
  result,
  songs,
}: {
  result: ReturnType<typeof setlistFromText>;
  songs: Song[];
}) {
  return (
    <div className="space-y-1 text-sm">
      <p className="text-stage-muted">
        {result.entries.length} Einträge:{' '}
        {result.entries
          .map((entry) => (entry.kind === 'program' ? `[${entry.title}]` : songTitle(songs, entry.songId)))
          .join(' · ')}
      </p>
      {result.unmatched.length > 0 ? (
        <p className="rounded-lg border-2 border-stage-warn bg-stage-warn/10 px-2 py-1" data-testid="import-text-unmatched">
          <span className="font-bold text-stage-warn">Ohne Live-Song, werden nicht übernommen:</span>{' '}
          {result.unmatched.join(' · ')}
          <span className="block text-xs text-stage-muted">
            Titel anpassen oder als Programmpunkt mit „! " davor schreiben, dann erneut prüfen.
          </span>
        </p>
      ) : null}
    </div>
  );
}
