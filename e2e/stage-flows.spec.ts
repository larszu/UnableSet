/**
 * Headless-E2E der kritischen Bühnen-Flows gegen den kompletten Stack
 * (AbletonOSC-Simulator + Host + gebauter Client). Serial, da die Tests
 * denselben Host-State teilen.
 */

import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

test('Verbinden: Snapshot zeigt Songs und Status', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('current-song-title')).toHaveText(/Neonlicht/);

  await page.getByTestId('tab-setlist').click();
  await expect(page.getByTestId('entry-list')).toBeVisible();
  await expect(page.getByTestId('entry-0')).toContainText('Neonlicht');
  await expect(page.getByTestId('entry-1')).toContainText('Sturmfahrt');
  await expect(page.getByTestId('entry-2')).toContainText('Herzschlag');
  await expect(page.getByTestId('entry-3')).toContainText('Zugabe: Feuerwerk');
  // STOP-Marker aus den Locators ist als Badge sichtbar
  await expect(page.getByTestId('entry-1')).toContainText('STOP');
});

test('Play/Stop: Transport läuft und stoppt', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-performance').click();

  await page.getByTestId('btn-play').click();
  await expect(page.getByText('PLAYING')).toBeVisible();

  const barBeat = page.getByTestId('bar-beat');
  const before = await barBeat.textContent();
  await expect(async () => {
    expect(await barBeat.textContent()).not.toBe(before);
  }).toPass({ timeout: 5000 });

  await page.getByTestId('btn-stop').click();
  await expect(page.getByText('STOPPED')).toBeVisible();
});

test('Queue bei stehendem Transport springt sofort', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();

  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('entry-queue-2').click(); // Herzschlag (startBeat 288)

  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Herzschlag/);
});

test('Tap bei stehendem Transport, dann Play: getappter Song läuft von vorn', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await expect(page.getByText('STOPPED')).toBeVisible();

  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('entry-queue-0').click(); // Neonlicht (startBeat 0)
  await page.getByTestId('entry-queue-2').click(); // Herzschlag (startBeat 288)

  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Herzschlag/);
  await page.getByTestId('btn-play').click();
  await expect(page.getByText('PLAYING')).toBeVisible();

  // Läuft im getappten Song, am Anfang — nicht an der alten Position
  await expect(page.getByTestId('current-song-title')).toHaveText(/Herzschlag/);
  await expect(page.getByTestId('bar-beat')).toHaveText(/^[1-3]\.\d$/);
  await page.getByTestId('btn-stop').click();
  await expect(page.getByText('STOPPED')).toBeVisible();
});

test('Queue bei laufendem Playback: Banner + sofortiger Sprung per Button', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-play').click();
  await expect(page.getByText('PLAYING')).toBeVisible();

  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('entry-queue-3').click(); // Zugabe (startBeat 448)
  await expect(page.getByTestId('queue-banner')).toBeVisible();
  await expect(page.getByTestId('queue-banner')).toContainText('Zugabe');

  await page.getByTestId('btn-jump-now').click();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Zugabe/);
  await page.getByTestId('btn-stop').click();
});

test('Sections: Fortschrittsbalken zeigt Section-Labels', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('entry-queue-0').click(); // Neonlicht mit 5 Sections

  await page.getByTestId('tab-performance').click();
  const progress = page.getByTestId('song-progress');
  await expect(progress).toContainText('Intro');
  await expect(progress).toContainText('Chorus');
});

test('Mixer: Tracks sichtbar, Mute togglet', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-mixer').click();
  await page.getByTestId('mixer-refresh').click();
  await expect(page.getByTestId('track-0')).toContainText('Click');
  await expect(page.getByTestId('track-5')).toContainText('Timecode');

  const muteButton = page.getByTestId('track-1').getByRole('button', { name: 'M' });
  await muteButton.click();
  await page.getByTestId('mixer-refresh').click();
  await expect(muteButton).toHaveClass(/stage-danger/, { timeout: 5000 });
});

test('Lyrics-Sync: getimte Zeilen aus MIDI-Clips im Teleprompter', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('entry-queue-0').click(); // Neonlicht (hat Lyrics-Track im Simulator)

  await page.getByTestId('tab-lyrics').click();
  await expect(page.getByTestId('lyrics-view')).toContainText('SYNC');
  await expect(page.getByTestId('lyrics-view')).toContainText('Neonlicht über der leeren Stadt');
});

test('Canvas: Command-Button feuert Transport', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-canvas').click();
  await expect(page.getByTestId('canvas-view')).toBeVisible();
  // Default-Layout enthält einen Play-Button
  await page.getByRole('button', { name: '▶ Play' }).first().click();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByText('PLAYING')).toBeVisible();
  await page.getByTestId('btn-stop').click();
});

test('Sperre: Steuerung deaktiviert, Ansicht bleibt', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('lock-toggle').click();
  await expect(page.getByText('Ansicht gesperrt')).toBeVisible();
  await page.getByTestId('tab-setlist').click();
  await expect(page.getByTestId('entry-list')).toBeVisible();
  // Kein Queue-Button klickbar
  await expect(page.getByTestId('entry-queue-0')).toBeDisabled();
  await page.getByTestId('lock-toggle').click();
  await expect(page.getByTestId('entry-queue-0')).toBeEnabled();
});

test('Setlist-Reorder überlebt einen Reload (Persistenz + Snapshot)', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-setlist').click();

  // Eigene Setlist anlegen (Default ist an die Locator-Reihenfolge gebunden)
  page.on('dialog', (dialog) => void dialog.accept('E2E Show'));
  // Setlist startet gesperrt — erst den Bearbeiten-Modus öffnen
  await expect(page.getByTestId('entry-up-0')).toHaveCount(0);
  await page.getByTestId('setlist-edit-toggle').click();
  await page.getByRole('button', { name: '+ Neu (Kopie)' }).click();
  await expect(page.getByTestId('setlist-select')).toContainText('E2E Show');

  await page.getByTestId('entry-down-0').click();
  await expect(page.getByTestId('entry-0')).toContainText('Sturmfahrt');
  await expect(page.getByTestId('entry-1')).toContainText('Neonlicht');

  await page.reload();
  await page.getByTestId('tab-setlist').click();
  await expect(page.getByTestId('entry-0')).toContainText('Sturmfahrt');
});

test('Ablauf-Import mit Programmpunkt: Stopp zeigt die Begrüßung, Play startet den nächsten Song', async ({ page }) => {
  test.setTimeout(75_000);
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();

  // Tabelle wie aus dem Google-Doc (Tab-getrennt), ein Titel ist unsicher
  const table = [
    'PROGRAMM\tSONGTITEL\tTONART\tARRANGEMENT',
    'Song 1\tNeonlicht\tA-Dur\tfettes Intro / ENDING: Big Ending',
    'Song 2\tSturmfahrt\tG-Dur\t',
    'BEGRÜSSUNG\t\t\temotional begleiten, schon in D',
    'Song 3\tHerzschlag (Ballade)\tD-Dur\t',
    'Song 4\tFeuerwerk\tE-Dur\t',
  ].join('\n');
  await page.getByTestId('setlist-edit-toggle').click();
  await page.getByRole('button', { name: '↑ Import' }).click();
  await page.getByTestId('import-text').fill(table);
  await page.getByTestId('import-check').click();

  // Unsicherer Titel muss bestätigt werden, bevor die Setlist entsteht
  const review = page.getByTestId('import-review');
  await expect(review).toContainText('BEGRÜSSUNG');
  await expect(review).toContainText('UNSICHER');
  await expect(page.getByTestId('import-create')).toBeDisabled();
  await review.getByRole('button', { name: 'Zugabe: Feuerwerk' }).click();
  await page.getByTestId('import-name').fill('Heiligabend E2E');
  await page.getByTestId('import-create').click();
  await expect(page.getByTestId('setlist-select')).toContainText('Heiligabend E2E');
  await page.getByTestId('setlist-edit-toggle').click();

  // Programmpunkt als eigene Zeile, Notizen auch zugeklappt sichtbar
  await expect(page.getByTestId('entry-2')).toHaveAttribute('data-kind', 'program');
  await expect(page.getByTestId('entry-2')).toContainText('BEGRÜSSUNG');
  await expect(page.getByTestId('entry-2')).toContainText('emotional begleiten, schon in D');
  // Zugeklappte Songzeile zeigt Tonart und Ending
  await expect(page.getByTestId('entry-info-0')).toContainText('A-Dur');
  await expect(page.getByTestId('entry-info-0')).toContainText('Big Ending');

  // Sturmfahrt ab Outro spielen → STOP am Songende
  await page.getByTestId('entry-queue-1').click();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Sturmfahrt/);
  await page.getByTestId('song-progress').getByRole('button', { name: 'Outro' }).click();
  await page.getByTestId('btn-play').click();
  await expect(page.getByText('PLAYING')).toBeVisible();

  // Nach dem Stopp: Programmpunkt groß, nicht der nächste Song
  await expect(page.getByTestId('performance-program')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('STOPPED')).toBeVisible();
  await expect(page.getByTestId('current-song-title')).toHaveText('BEGRÜSSUNG');
  await expect(page.getByTestId('performance-program-notes')).toContainText('emotional begleiten');
  await expect(page.getByTestId('performance-program-next')).toContainText('Herzschlag');

  // Play startet den nächsten Song von vorn
  await page.getByTestId('btn-play').click();
  await expect(page.getByText('PLAYING')).toBeVisible();
  await expect(page.getByTestId('current-song-title')).toHaveText(/Herzschlag/);
  await expect(page.getByTestId('bar-beat')).toHaveText(/^[1-3]\.\d$/);
  await page.getByTestId('btn-stop').click();
  await expect(page.getByText('STOPPED')).toBeVisible();
});

test('Probemodus: Notizen und Section-Notiz direkt in der Performance-Ansicht bearbeiten', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('btn-stop').click();
  await page.getByTestId('tab-setlist').click();
  await page.getByTestId('setlist-select').selectOption({ label: 'Alle Songs' });
  await page.getByTestId('entry-queue-0').click(); // Neonlicht, Playhead im Intro

  // Ohne Probemodus nichts bearbeitbar
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('edit-notes')).toHaveCount(0);

  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').check();
  await page.getByTestId('tab-performance').click();

  // Song-Notiz: Klick, tippen, ⌘/Strg+Enter
  await page.getByTestId('edit-notes').click();
  await page.getByTestId('edit-notes-input').fill('Probe: Einsatz Chor nach 4 Takten');
  await page.getByTestId('edit-notes-input').press('Control+Enter');
  await expect(page.getByTestId('edit-notes')).toContainText('Probe: Einsatz Chor nach 4 Takten');

  // Esc verwirft
  await page.getByTestId('edit-ending').click();
  await page.getByTestId('edit-ending-input').fill('verworfen');
  await page.getByTestId('edit-ending-input').press('Escape');
  await expect(page.getByTestId('edit-ending')).not.toContainText('verworfen');

  // Section-Notiz: groß in der Ansicht und klein im Balken
  await page.getByTestId('edit-section-note').click();
  await page.getByTestId('edit-section-note-input').fill('nur Klavier, leise');
  await page.getByTestId('edit-section-note-input').press('Control+Enter');
  await expect(page.getByTestId('performance-section-note')).toContainText('nur Klavier, leise');
  await expect(page.getByTestId('section-note-mini').first()).toHaveText('nur Klavier, leise');

  // Bleibt nach einem Reload (gespeichert am Setlist-Eintrag)
  await page.reload();
  await expect(page.getByTestId('performance-section-note')).toContainText('nur Klavier, leise');

  // Probemodus wieder aus: Text bleibt sichtbar, aber nicht mehr klickbar
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('rehearsal-toggle').uncheck();
  await page.getByTestId('tab-performance').click();
  await expect(page.getByTestId('edit-notes')).toHaveCount(0);
  await expect(page.getByTestId('performance-view').getByText('Probe: Einsatz Chor nach 4 Takten').first()).toBeVisible();
});
