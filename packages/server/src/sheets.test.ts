import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHostApp, type HostApp } from './hostApp.js';
import { isSheetFileName, scanSheets } from './sheets.js';
import { FakeBridge } from './testUtil.js';

const PDF = '%PDF-1.4\n%fake\n';

describe('isSheetFileName', () => {
  it('nimmt nur sichtbare PDFs ohne Pfadteile', () => {
    expect(isSheetFileName('WieSchönDuBist_C_Sheet.pdf')).toBe(true);
    expect(isSheetFileName('Chart.PDF')).toBe(true);
    expect(isSheetFileName('.DS_Store')).toBe(false);
    expect(isSheetFileName('._Chart.pdf')).toBe(false);
    expect(isSheetFileName('notes.txt')).toBe(false);
    expect(isSheetFileName('../secret.pdf')).toBe(false);
  });
});

describe('Sheets im Host', () => {
  let app: HostApp | null = null;
  let dir = '';

  afterEach(async () => {
    await app?.close();
    app = null;
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  async function setup(): Promise<number> {
    dir = await mkdtemp(join(tmpdir(), 'unableset-sheets-'));
    await writeFile(join(dir, 'DerKönigistGeboren.pdf'), PDF);
    await writeFile(join(dir, 'liesmich.txt'), 'kein pdf');
    await writeFile(join(dir, '.versteckt.pdf'), PDF);
    app = createHostApp({ bridge: new FakeBridge(), serverVersion: 'test', sheetsDir: dir });
    await app.ready;
    await new Promise<void>((resolve) => app!.httpServer.listen(0, resolve));
    // erster Scan läuft asynchron
    for (let i = 0; i < 50 && app.store.getSheets().length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return (app.httpServer.address() as AddressInfo).port;
  }

  it('liest nur PDFs ein', async () => {
    dir = await mkdtemp(join(tmpdir(), 'unableset-sheets-'));
    await writeFile(join(dir, 'B.pdf'), PDF);
    await writeFile(join(dir, 'a.pdf'), PDF);
    await writeFile(join(dir, 'x.txt'), '');
    expect((await scanSheets(dir)).map((sheet) => sheet.file)).toEqual(['a.pdf', 'B.pdf']);
    expect(await scanSheets(join(dir, 'gibt-es-nicht'))).toEqual([]);
  });

  it('liefert gelistete PDFs aus und nichts anderes', async () => {
    const port = await setup();
    expect(app!.store.getSnapshot().sheets.map((sheet) => sheet.file)).toEqual([
      'DerKönigistGeboren.pdf',
    ]);

    const ok = await fetch(
      `http://127.0.0.1:${port}/api/sheets/${encodeURIComponent('DerKönigistGeboren.pdf')}?v=1`,
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toContain('application/pdf');
    expect(await ok.text()).toBe(PDF);

    for (const path of [
      'liesmich.txt',
      '.versteckt.pdf',
      encodeURIComponent('../package.json'),
      encodeURIComponent('/etc/hosts'),
      'gibtsnicht.pdf',
    ]) {
      const response = await fetch(`http://127.0.0.1:${port}/api/sheets/${path}`);
      expect(response.status, path).toBe(404);
    }
  });

  it('bemerkt neue Dateien beim Neu-Einlesen', async () => {
    await setup();
    await writeFile(join(dir, 'ImStall_Sheet_D.pdf'), PDF);
    // Watcher oder manuelles Refresh — beides muss ankommen
    for (let i = 0; i < 100 && app!.store.getSheets().length < 2; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(app!.store.getSheets().map((sheet) => sheet.file)).toContain('ImStall_Sheet_D.pdf');
  });
});
