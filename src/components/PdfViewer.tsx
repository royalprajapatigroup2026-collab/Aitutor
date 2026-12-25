import { ChangeEvent, DragEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FileUp,
  Loader2,
  Minus,
  Plus,
  Replace,
  ScanText,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PdfDocumentState, PdfPageData } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfViewerProps {
  pdfDoc: PdfDocumentState | null;
  currentPage: number;
  onPageChange: (page: number) => void;
  onDocumentLoaded: (doc: PdfDocumentState) => void;
  onPageImageReady: (pageNumber: number, dataUrl: string) => void;
  isAnalyzingPage?: boolean;
  isPageAnalyzed?: boolean;
}

async function captureHighResPageSnapshot(page: pdfjsLib.PDFPageProxy): Promise<string> {
  const baseViewport = page.getViewport({ scale: 1 });
  const targetWidth = Math.min(1600, Math.max(1000, baseViewport.width * 1.8));
  const scale = targetWidth / baseViewport.width;
  const viewport = page.getViewport({ scale });

  const offscreen = document.createElement('canvas');
  offscreen.width = Math.max(1, Math.floor(viewport.width));
  offscreen.height = Math.max(1, Math.floor(viewport.height));
  const ctx = offscreen.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, offscreen.width, offscreen.height);

  await page.render({
    canvas: offscreen,
    canvasContext: ctx,
    viewport,
  }).promise;

  return offscreen.toDataURL('image/jpeg', 0.84);
}

export function PdfViewer({
  pdfDoc,
  currentPage,
  onPageChange,
  onDocumentLoaded,
  onPageImageReady,
  isAnalyzingPage = false,
  isPageAnalyzed = false,
}: PdfViewerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportContainerRef = useRef<HTMLDivElement | null>(null);
  const pdfProxyRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const loadingTaskRef = useRef<pdfjsLib.PDFDocumentLoadingTask | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const onPageImageReadyRef = useRef(onPageImageReady);
  const capturedPagesRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    onPageImageReadyRef.current = onPageImageReady;
  }, [onPageImageReady]);

  // zoom = 1 means 100% full-page fit inside the screen viewport
  const [zoom, setZoom] = useState(1);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [isLoading, setIsLoading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Measure the PDF stage dynamically so 100% always fits the ENTIRE page cleanly on screen
  useEffect(() => {
    const el = viewportContainerRef.current;
    if (!el) return;

    const update = () => {
      setContainerSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pdfDoc?.fileName]);

  const loadPdfFile = useCallback(
    async (file: File) => {
      if (!file || (!file.type.includes('pdf') && !file.name.toLowerCase().endsWith('.pdf'))) {
        setLoadError('Invalid PDF');
        return;
      }

      setIsLoading(true);
      setLoadError(null);

      try {
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {}
          renderTaskRef.current = null;
        }
        if (pdfProxyRef.current) {
          try {
            await pdfProxyRef.current.cleanup();
          } catch {}
          pdfProxyRef.current = null;
        }
        if (loadingTaskRef.current) {
          try {
            await loadingTaskRef.current.destroy();
          } catch {}
          loadingTaskRef.current = null;
        }

        const buffer = await file.arrayBuffer();
        const loadingTask = pdfjsLib.getDocument({ data: buffer });
        loadingTaskRef.current = loadingTask;
        const pdf = await loadingTask.promise;
        pdfProxyRef.current = pdf;
        capturedPagesRef.current.clear();

        const pages: PdfPageData[] = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const content = await page.getTextContent();
          const text = content.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          pages.push({ pageNumber: i, text });
        }

        setZoom(1);
        onPageChange(1);
        onDocumentLoaded({
          fileName: file.name,
          numPages: pdf.numPages,
          pages,
        });
      } catch {
        setLoadError('Load Failed');
      } finally {
        setIsLoading(false);
      }
    },
    [onDocumentLoaded, onPageChange]
  );

  // Render active page at exact 100% fit-whole-page scale (multiplied by user zoom)
  useEffect(() => {
    const pdf = pdfProxyRef.current;
    const canvas = canvasRef.current;
    const container = viewportContainerRef.current;
    if (!pdf || !canvas || !pdfDoc || !container) return;

    let cancelled = false;

    const renderPage = async () => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
        renderTaskRef.current = null;
      }

      try {
        const safePage = Math.max(1, Math.min(pdf.numPages, currentPage));
        const page = await pdf.getPage(safePage);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const availW = Math.max(200, (containerSize.width || container.clientWidth) - 24);
        const availH = Math.max(200, (containerSize.height || container.clientHeight) - 24);

        const fitScale = Math.min(availW / baseViewport.width, availH / baseViewport.height);
        const effectiveScale = Math.max(0.25, fitScale * zoom);

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: effectiveScale * dpr });
        const cssViewport = page.getViewport({ scale: effectiveScale });

        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        canvas.style.width = `${Math.max(1, Math.floor(cssViewport.width))}px`;
        canvas.style.height = `${Math.max(1, Math.floor(cssViewport.height))}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const renderTask = page.render({
          canvas,
          canvasContext: ctx,
          viewport,
        });
        renderTaskRef.current = renderTask;
        await renderTask.promise;
        renderTaskRef.current = null;

        // Capture a dedicated crisp high-resolution snapshot once per page for OCR & diagrams
        if (!cancelled && !capturedPagesRef.current.has(safePage)) {
          capturedPagesRef.current.add(safePage);
          try {
            const snapshot = await captureHighResPageSnapshot(page);
            if (!cancelled && snapshot) {
              onPageImageReadyRef.current(safePage, snapshot);
            }
          } catch {
            capturedPagesRef.current.delete(safePage);
          }
        }
      } catch {
        // Ignore cancelled render exceptions during rapid page flips or resizes
      }
    };

    renderPage();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
        renderTaskRef.current = null;
      }
    };
  }, [pdfDoc?.fileName, pdfDoc?.numPages, currentPage, zoom, containerSize.width, containerSize.height]);

  useEffect(() => {
    return () => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
      }
      if (pdfProxyRef.current) {
        pdfProxyRef.current.cleanup().catch(() => {});
        pdfProxyRef.current = null;
      }
      if (loadingTaskRef.current) {
        loadingTaskRef.current.destroy().catch(() => {});
        loadingTaskRef.current = null;
      }
    };
  }, []);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      loadPdfFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      loadPdfFile(file);
    }
  };

  const openPicker = () => fileInputRef.current?.click();

  return (
    <div className="flex h-full w-full flex-col bg-[#0C0C0E] min-h-0">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={handleFileChange}
        className="hidden"
      />

      {!pdfDoc ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`flex flex-1 items-center justify-center p-6 transition-colors duration-150 ${
            isDragging ? 'bg-indigo-500/5' : ''
          }`}
        >
          <button
            type="button"
            onClick={openPicker}
            disabled={isLoading}
            className={`group flex h-44 w-64 flex-col items-center justify-center gap-3.5 rounded-2xl border border-dashed transition-all duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/50 ${
              isDragging
                ? 'border-indigo-400/70 bg-indigo-500/10 text-white'
                : 'border-[#27272A] bg-[#121215] text-zinc-200 hover:border-zinc-500 hover:bg-[#1A1A1F]'
            }`}
          >
            {isLoading ? (
              <Loader2 className="h-6 w-6 animate-spin text-indigo-400" strokeWidth={1.75} />
            ) : (
              <FileUp
                className="h-6 w-6 text-zinc-400 transition-colors group-hover:text-[#FAFAFA]"
                strokeWidth={1.75}
              />
            )}
            <span className="text-sm font-medium tracking-tight">
              {isLoading ? 'Loading' : 'Upload PDF'}
            </span>
            {loadError && (
              <span className="text-xs font-medium text-red-400">{loadError}</span>
            )}
          </button>
        </div>
      ) : (
        <>
          {/* Minimal PDF top bar */}
          <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[#27272A] bg-[#09090B] px-3 sm:px-4">
            <div className="flex min-w-0 items-center gap-2 max-w-[48%]">
              <span className="truncate text-xs font-medium text-zinc-300">
                {pdfDoc.fileName}
              </span>
              {isAnalyzingPage ? (
                <Loader2
                  className="h-3.5 w-3.5 shrink-0 animate-spin text-cyan-400"
                  aria-label="OCR"
                />
              ) : isPageAnalyzed ? (
                <ScanText
                  className="h-3.5 w-3.5 shrink-0 text-cyan-400/80"
                  aria-label="OCR ready"
                />
              ) : null}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                aria-label="Zoom out"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#27272A] bg-[#121215] text-zinc-300 hover:bg-[#1A1A1F] hover:text-white transition-colors cursor-pointer"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                aria-label="Reset zoom to 100%"
                className="h-7 min-w-[48px] rounded-lg px-1.5 text-center font-mono text-xs text-zinc-300 hover:bg-[#1A1A1F] hover:text-white tabular-nums transition-colors cursor-pointer"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
                aria-label="Zoom in"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#27272A] bg-[#121215] text-zinc-300 hover:bg-[#1A1A1F] hover:text-white transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={openPicker}
                disabled={isLoading}
                className="ml-1.5 inline-flex h-7 items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#121215] px-2.5 text-xs font-medium text-zinc-200 hover:bg-[#1A1A1F] hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Replace className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">Replace PDF</span>
              </button>
            </div>
          </div>

          {/* Full-screen 100% Fit PDF Canvas viewport */}
          <div
            ref={viewportContainerRef}
            className="flex flex-1 overflow-auto p-3 min-h-0"
          >
            <div className="m-auto flex items-center justify-center">
              <div className="overflow-hidden rounded-lg border border-[#27272A] bg-white shadow-2xl shadow-black/60">
                <canvas ref={canvasRef} className="block brightness-[0.95]" />
              </div>
            </div>
          </div>

          {/* Minimal PDF bottom pagination bar */}
          <div className="flex h-11 shrink-0 items-center justify-center gap-3 border-t border-[#27272A] bg-[#09090B] px-4">
            <button
              type="button"
              onClick={() => onPageChange(Math.max(1, currentPage - 1))}
              disabled={currentPage <= 1}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#27272A] bg-[#121215] px-3 text-xs font-medium text-zinc-200 hover:bg-[#1A1A1F] hover:text-white disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Prev</span>
            </button>

            <span className="min-w-[80px] text-center font-mono text-xs text-zinc-300 tabular-nums">
              {currentPage} / {pdfDoc.numPages}
            </span>

            <button
              type="button"
              onClick={() => onPageChange(Math.min(pdfDoc.numPages, currentPage + 1))}
              disabled={currentPage >= pdfDoc.numPages}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#27272A] bg-[#121215] px-3 text-xs font-medium text-zinc-200 hover:bg-[#1A1A1F] hover:text-white disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
