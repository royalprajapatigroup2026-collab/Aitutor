import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppMode,
  OrbVisualState,
  PdfDocumentState,
  TutorSubMode,
  VoiceId,
} from './types';
import { useGeminiLive } from './hooks/useGeminiLive';
import { analyzePdfPage } from './lib/summary';
import { TopBar } from './components/TopBar';
import { VoiceOrb } from './components/VoiceOrb';
import { ControlDock } from './components/ControlDock';
import { PdfViewer } from './components/PdfViewer';
import { FloatingVoiceWidget } from './components/FloatingVoiceWidget';
import { OfflineIndicator } from './components/OfflineIndicator';

function formatTimer(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function App() {
  const [mode, setMode] = useState<AppMode>('mind-explorer');
  const [voice, setVoice] = useState<VoiceId>('Puck');
  const [tutorSubMode, setTutorSubMode] = useState<TutorSubMode>('deep-explain');

  const [pdfDoc, setPdfDoc] = useState<PdfDocumentState | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [analyzingPages, setAnalyzingPages] = useState<Set<number>>(new Set());

  const pdfStageRef = useRef<HTMLDivElement | null>(null);
  const pageImagesRef = useRef<Map<number, string>>(new Map());
  const inFlightOcrRef = useRef<Set<number>>(new Set());
  const activeDocIdRef = useRef(0);
  const pdfDocRef = useRef<PdfDocumentState | null>(null);

  useEffect(() => {
    pdfDocRef.current = pdfDoc;
  }, [pdfDoc]);

  const handlePageImageReady = useCallback(async (pageNumber: number, dataUrl: string) => {
    pageImagesRef.current.set(pageNumber, dataUrl);
    const currentDoc = pdfDocRef.current;
    if (!currentDoc) return;

    const pageObj = currentDoc.pages.find((p) => p.pageNumber === pageNumber);
    if (!pageObj || pageObj.analyzed || inFlightOcrRef.current.has(pageNumber)) {
      return;
    }

    const docId = activeDocIdRef.current;
    inFlightOcrRef.current.add(pageNumber);
    setAnalyzingPages((prev) => new Set(prev).add(pageNumber));

    try {
      const analysis = await analyzePdfPage(pageNumber, dataUrl, pageObj.text);
      if (docId !== activeDocIdRef.current) return;
      setPdfDoc((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pages: prev.pages.map((p) =>
            p.pageNumber === pageNumber
              ? { ...p, ocrText: analysis || p.text, analyzed: true }
              : p
          ),
        };
      });
    } catch {
      // Keep image-based Live tutoring working even if background OCR transiently fails
    } finally {
      if (docId === activeDocIdRef.current) {
        inFlightOcrRef.current.delete(pageNumber);
        setAnalyzingPages((prev) => {
          const next = new Set(prev);
          next.delete(pageNumber);
          return next;
        });
      }
    }
  }, []);

  const {
    connectionState,
    isMuted,
    isAiSpeaking,
    errorPill,
    durationSeconds,
    inputAnalyserRef,
    outputAnalyserRef,
    startCall,
    endCall,
    toggleMute,
    clearError,
  } = useGeminiLive({
    mode,
    voice,
    tutorSubMode,
    pdfDoc,
    currentPage,
    pageImagesRef,
  });

  const isLive =
    connectionState === 'connected' ||
    connectionState === 'connecting' ||
    connectionState === 'reconnecting';

  const orbState: OrbVisualState = useMemo(() => {
    if (connectionState === 'connecting') return 'connecting';
    if (connectionState === 'reconnecting') return 'reconnecting';
    if (connectionState === 'connected') {
      if (isAiSpeaking) return 'speaking';
      if (isMuted) return 'muted';
      return 'listening';
    }
    return 'idle';
  }, [connectionState, isAiSpeaking, isMuted]);

  const handleModeChange = useCallback(
    (nextMode: AppMode) => {
      if (nextMode === mode) return;
      if (isLive) endCall();
      clearError();
      setMode(nextMode);
    },
    [mode, isLive, endCall, clearError]
  );

  const statusLabel = useMemo(() => {
    if (errorPill) return errorPill;
    if (connectionState === 'connecting') return 'Connecting';
    if (connectionState === 'reconnecting') return 'Reconnecting';
    if (connectionState === 'connected') return 'Connected';
    return null;
  }, [connectionState, errorPill]);

  const statusTone = errorPill
    ? 'border-red-500/35 bg-red-500/10 text-red-300'
    : connectionState === 'reconnecting'
      ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
      : 'border-[#27272A] bg-[#121215] text-zinc-200';

  const durationText = formatTimer(durationSeconds);

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[#09090B] text-[#FAFAFA]">
      <TopBar
        mode={mode}
        onModeChange={handleModeChange}
        voice={voice}
        onVoiceChange={setVoice}
        isLive={isLive}
      />

      {mode === 'mind-explorer' ? (
        <main className="relative flex flex-1 flex-col items-center justify-center px-6 py-8 min-h-0">
          <div className="mb-6 flex h-7 items-center justify-center gap-3">
            {statusLabel && (
              <span
                className={`inline-flex h-6 items-center gap-2 rounded-full border px-3 text-[11px] font-medium whitespace-nowrap ${statusTone}`}
              >
                {connectionState === 'connected' && !errorPill && (
                  <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
                )}
                <span>{statusLabel}</span>
                {connectionState === 'connected' && !errorPill && (
                  <span className="font-mono text-zinc-400 tabular-nums">{durationText}</span>
                )}
              </span>
            )}
          </div>

          <VoiceOrb
            state={orbState}
            inputAnalyserRef={inputAnalyserRef}
            outputAnalyserRef={outputAnalyserRef}
            size="lg"
            onClick={!isLive ? startCall : undefined}
          />

          <div className="mt-8">
            <ControlDock
              connectionState={connectionState}
              isMuted={isMuted}
              onStart={startCall}
              onEnd={endCall}
              onToggleMute={toggleMute}
            />
          </div>
        </main>
      ) : (
        <main ref={pdfStageRef} className="relative flex flex-1 flex-col min-h-0 overflow-hidden">
          {/* Full-screen PDF Viewer always visible on both desktop and mobile */}
          <PdfViewer
            pdfDoc={pdfDoc}
            currentPage={currentPage}
            onPageChange={setCurrentPage}
            onDocumentLoaded={(doc) => {
              activeDocIdRef.current += 1;
              pageImagesRef.current.clear();
              inFlightOcrRef.current.clear();
              pdfDocRef.current = doc;
              setAnalyzingPages(new Set());
              setPdfDoc(doc);
              setCurrentPage(1);
            }}
            onPageImageReady={handlePageImageReady}
            isAnalyzingPage={analyzingPages.has(currentPage)}
            isPageAnalyzed={Boolean(
              pdfDoc?.pages.find((p) => p.pageNumber === currentPage)?.analyzed
            )}
          />

          {/* Draggable quick-access floating Voice Controls directly over the PDF */}
          <FloatingVoiceWidget
            connectionState={connectionState}
            orbState={orbState}
            isMuted={isMuted}
            errorPill={errorPill}
            statusLabel={statusLabel}
            durationText={durationText}
            tutorSubMode={tutorSubMode}
            onTutorSubModeChange={setTutorSubMode}
            inputAnalyserRef={inputAnalyserRef}
            outputAnalyserRef={outputAnalyserRef}
            onStart={startCall}
            onEnd={endCall}
            onToggleMute={toggleMute}
            containerRef={pdfStageRef}
          />
        </main>
      )}
      <OfflineIndicator />
    </div>
  );
}
