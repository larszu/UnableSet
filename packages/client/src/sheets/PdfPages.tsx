/**
 * Zeigt alle Seiten eines PDFs passend zum verfügbaren Platz:
 * - Querformat: Seiten nebeneinander, jede so hoch wie der Platz
 *   (ein 2-Seiten-Chart steht auf dem iPad quer komplett da)
 * - Hochformat: Seiten untereinander, jede so breit wie der Platz
 * Blättern: wischen/scrollen oder `pageBy()` (Pedal/Tasten).
 */

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { loadSheet } from './pdf.js';

export interface PdfPagesHandle {
  /** Eine Seite (bzw. Bildschirmbreite/-höhe) vor (+1) oder zurück (−1). */
  pageBy(direction: 1 | -1): void;
}

interface Size {
  width: number;
  height: number;
}

/** Canvas-Auflösung deckeln: iOS-Safari verwirft zu große Canvas-Flächen. */
const MAX_DPR = 2;
const MAX_CANVAS_PIXELS = 12_000_000;

export const PdfPages = forwardRef<PdfPagesHandle, { url: string; inverted: boolean }>(
  function PdfPages({ url, inverted }, ref) {
    const scrollRef = useRef<HTMLDivElement>(null);
    const [size, setSize] = useState<Size | null>(null);
    // Ladezustand gehört zu einer URL — passt sie nicht mehr, gilt „lädt"
    const [loaded, setLoaded] = useState<{
      url: string;
      doc: PDFDocumentProxy | null;
      pageSizes: Size[];
      error: string | null;
    } | null>(null);
    const current = loaded?.url === url ? loaded : null;
    const doc = current?.doc ?? null;
    const pageSizes = current?.pageSizes ?? [];
    const error = current?.error ?? null;

    const landscape = size !== null && size.width > size.height * 1.05;

    useImperativeHandle(
      ref,
      () => ({
        pageBy(direction) {
          const element = scrollRef.current;
          if (!element) return;
          if (landscape) {
            element.scrollBy({ left: direction * element.clientWidth * 0.9, behavior: 'smooth' });
          } else {
            element.scrollBy({ top: direction * element.clientHeight * 0.85, behavior: 'smooth' });
          }
        },
      }),
      [landscape],
    );

    // Platz messen
    useEffect(() => {
      const element = scrollRef.current;
      if (!element) return undefined;
      const observer = new ResizeObserver(([entry]) => {
        const { width, height } = entry.contentRect;
        setSize((previous) =>
          previous && Math.abs(previous.width - width) < 2 && Math.abs(previous.height - height) < 2
            ? previous
            : { width, height },
        );
      });
      observer.observe(element);
      return () => observer.disconnect();
    }, []);

    // Dokument laden
    useEffect(() => {
      let cancelled = false;
      scrollRef.current?.scrollTo({ left: 0, top: 0 });
      loadSheet(url)
        .then(async (document) => {
          const sizes: Size[] = [];
          for (let number = 1; number <= document.numPages; number++) {
            const page = await document.getPage(number);
            const viewport = page.getViewport({ scale: 1 });
            sizes.push({ width: viewport.width, height: viewport.height });
          }
          if (!cancelled) setLoaded({ url, doc: document, pageSizes: sizes, error: null });
        })
        .catch((reason: unknown) => {
          if (!cancelled) {
            setLoaded({
              url,
              doc: null,
              pageSizes: [],
              error: reason instanceof Error ? reason.message : 'Sheet nicht ladbar',
            });
          }
        });
      return () => {
        cancelled = true;
      };
    }, [url]);

    if (error) {
      return (
        <div className="flex h-full items-center justify-center rounded-xl border border-stage-danger/40 p-6 text-center text-stage-danger">
          Sheet konnte nicht geladen werden: {error}
        </div>
      );
    }

    // CSS-Größe jeder Seite
    const gap = 12;
    const layout = pageSizes.map((page) => {
      if (!size) return { width: 0, height: 0 };
      const scale = landscape ? size.height / page.height : size.width / page.width;
      return { width: Math.floor(page.width * scale), height: Math.floor(page.height * scale) };
    });

    return (
      <div
        ref={scrollRef}
        data-testid="sheet-pages"
        className={`h-full w-full overscroll-contain ${
          landscape
            ? 'flex snap-x snap-mandatory overflow-x-auto overflow-y-hidden'
            : 'flex snap-y snap-proximity flex-col items-center overflow-y-auto overflow-x-hidden'
        }`}
        style={{ gap }}
      >
        {doc && size
          ? layout.map((pageSize, index) => (
              <PdfPage
                key={`${url}#${index}`}
                doc={doc}
                pageNumber={index + 1}
                width={pageSize.width}
                height={pageSize.height}
                inverted={inverted}
              />
            ))
          : (
            <p className="m-auto text-stage-muted">Sheet wird geladen …</p>
          )}
      </div>
    );
  },
);

function PdfPage({
  doc,
  pageNumber,
  width,
  height,
  inverted,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  width: number;
  height: number;
  inverted: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0 || height <= 0) return undefined;
    let task: RenderTask | null = null;
    let cancelled = false;

    // Re-Render erst nach kurzer Ruhe (Drehen/Größenänderung feuert mehrfach)
    const timer = window.setTimeout(() => {
      void doc.getPage(pageNumber).then((page) => {
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        let dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
        const pixels = width * height * dpr * dpr;
        if (pixels > MAX_CANVAS_PIXELS) dpr *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
        const viewport = page.getViewport({ scale: (width / base.width) * dpr });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        task = page.render({ canvas, viewport });
        task.promise.catch(() => undefined); // abgebrochen → egal
      });
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      task?.cancel();
    };
  }, [doc, pageNumber, width, height]);

  return (
    <canvas
      ref={canvasRef}
      aria-label={`Seite ${pageNumber}`}
      className="shrink-0 snap-start rounded-sm bg-white shadow-lg"
      style={{
        width,
        height,
        filter: inverted ? 'invert(1) hue-rotate(180deg)' : undefined,
      }}
    />
  );
}
