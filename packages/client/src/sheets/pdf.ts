/**
 * pdf.js-Anbindung für die Sheets-View. pdf.js wird erst beim ersten Sheet
 * geladen (eigener Chunk), geladene Dokumente bleiben im Speicher, damit der
 * Wechsel zum nächsten Song sofort steht — auch wenn das WLAN kurz hängt.
 */

import type { PDFDocumentProxy } from 'pdfjs-dist';

type PdfJs = typeof import('pdfjs-dist');

let pdfjsPromise: Promise<PdfJs> | null = null;

function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= (async () => {
    const [pdfjs, worker] = await Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  })();
  // Fehlschlag (z. B. Chunk nicht erreichbar) nicht für immer cachen
  pdfjsPromise.catch(() => {
    pdfjsPromise = null;
  });
  return pdfjsPromise;
}

const MAX_CACHED = 24;
const documents = new Map<string, Promise<PDFDocumentProxy>>();

/** Dokument laden (oder aus dem Cache). Die URL enthält den Cache-Buster. */
export function loadSheet(url: string): Promise<PDFDocumentProxy> {
  const cached = documents.get(url);
  if (cached) {
    // LRU: zuletzt benutzt nach hinten
    documents.delete(url);
    documents.set(url, cached);
    return cached;
  }
  const promise = loadPdfJs().then(
    (pdfjs) => pdfjs.getDocument({ url, enableXfa: false }).promise,
  );
  promise.catch(() => documents.delete(url));
  documents.set(url, promise);

  while (documents.size > MAX_CACHED) {
    const oldest = documents.keys().next().value as string;
    const evicted = documents.get(oldest);
    documents.delete(oldest);
    void evicted?.then((doc) => doc.loadingTask.destroy()).catch(() => undefined);
  }
  return promise;
}

/** Im Hintergrund vorladen (nächster Song); Fehler sind hier egal. */
export function prefetchSheet(url: string): void {
  loadSheet(url).catch(() => undefined);
}
