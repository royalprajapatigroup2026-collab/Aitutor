import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Mic } from 'lucide-react';
import {
  AppMode,
  OrbVisualState,
  PdfDocumentState,
  SessionSummary,
  SpokenLanguage,
  TranscriptEntry,
  TutorSubMode,
  VoiceId,
} from './types';
import { useGeminiLive } from './hooks/useGeminiLive';
import {
  analyzePdfPage,
  generateMindScorecard,
  generatePdfRevisionNotes,
} from './lib/summary';
import { TopBar } from './components/TopBar';
import { VoiceOrb } from './components/VoiceOrb';
import { ControlDock } from './components/ControlDock';
import { PdfViewer } from './components/PdfViewer';
import { SummaryModal } from './components/SummaryModal';

function formatTimer(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function App() {
  const [mode, setMode] = useState<AppMode>('mind-explorer');
  const [language, setLanguage] = useState<SpokenLanguage>('hinglish');
  const [voice, setVoice] = useState<VoiceId>('Puck');
  const [tutorSubMode, setTutorSubMode] = useState<TutorSubMode>('deep-explain');

  const [pdfDoc, setPdfDoc] = useState<PdfDocumentState | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [mobilePdfTab, setMobilePdfTab] = useState<'pdf' | 'voice'>('pdf');
  const [analyzingPages, setAnalyzingPages] = useState<Set<number>>(new Set());

  const pageImagesRef = useRef<Map<number, string>>(new Map());
  const inFlightOcrRef = useRef<Set<number>>(new Set());
  const activeDocIdRef = useRef(0);
  const pdfDocRef = useRef<PdfDocumentState | null>(null);

  useEffect(() => {
    pdfDocRef.current = pdfDoc;
  }, [pdfDoc]);

  // Post-session summary modal state
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summary, setSummary] = useState<SessionSummary | null>(null);

  const handleSessionEnded = useCallback(
    async (transcript: TranscriptEntry[], coveredPages: number[]) => {
      if (transcript.length === 0) return;

      setSummary(null);
      setSummaryError(null);
      setSummaryLoading(true);
      setSummaryOpen(true);

      try {
        if (mode === 'mind-explorer') {
          const data = await generateMindScorecard(transcript);
          setSummary({ kind: 'mind-explorer', data });
        } else {
          const data = await generatePdfRevisionNotes(transcript, pdfDoc, coveredPages);
          setSummary({ kind: 'pdf-tutor', data });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Summary Failed';
        setSummaryError(msg || 'Summary Failed');
      } finally {
        setSummaryLoading(false);
      }
    },
    [mode, pdfDoc]
  );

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
    resetToIdle,
  } = useGeminiLive({
    mode,
    language,
    voice,
    tutorSubMode,
    pdfDoc,
    currentPage,
    pageImagesRef,
    onSessionEnded: handleSessionEnded,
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
      resetToIdle();
      clearError();
      setMode(nextMode);
    },
    [mode, isLive, endCall, resetToIdle, clearError]
  );

  const statusLabel = useMemo(() => {
    if (errorPill) return errorPill;
    if (connectionState === 'connecting') return 'Connecting';
    if (connectionState === 'reconnecting') return 'Reconnecting';
    if (connectionState === 'connected') return 'Connected';
    if (connectionState === 'ended') return 'Ended';
    return null;
  }, [connectionState, errorPill]);

  const statusTone = errorPill
    ? 'border-red-500/35 bg-red-500/10 text-red-300'
    : connectionState === 'reconnecting'
      ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
      : connectionState === 'connected'
        ? 'border-[#27272A] bg-[#121215] text-zinc-200'
        : 'border-[#27272A] bg-[#121215] text-zinc-400';

  const renderVoiceStage = (orbSize: 'lg' | 'md') => (
    <div className="relative flex flex-1 flex-col items-center justify-center px-6 py-8 min-h-0">
      {/* Compact minimal status pill only when active or error occurs */}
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
              <span className="font-mono text-zinc-400 tabular-nums">
                {formatTimer(durationSeconds)}
              </span>
            )}
          </span>
        )}
      </div>

      {/* Central Luminous Voice Orb */}
      <VoiceOrb
        state={orbState}
        inputAnalyserRef={inputAnalyserRef}
        outputAnalyserRef={outputAnalyserRef}
        size={orbSize}
        onClick={!isLive ? startCall : undefined}
      />

      {/* Minimal Bottom Call Dock */}
      <div className="mt-8">
        <ControlDock
          connectionState={connectionState}
          isMuted={isMuted}
          onStart={startCall}
          onEnd={endCall}
          onToggleMute={toggleMute}
        />
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[#09090B] text-[#FAFAFA]">
      <TopBar
        mode={mode}
        onModeChange={handleModeChange}
        language={language}
        onLanguageChange={setLanguage}
        voice={voice}
        onVoiceChange={setVoice}
        isLive={isLive}
      />

      {mode === 'mind-explorer' ? (
        <main className="flex flex-1 flex-col min-h-0">{renderVoiceStage('lg')}</main>
      ) : (
        <main className="flex flex-1 flex-col min-h-0">
          {/* Mobile PDF / Voice Tab Switcher */}
          <div className="flex md:hidden shrink-0 items-center justify-center border-b border-[#27272A] bg-[#09090B] px-4 py-2">
            <div className="flex w-full max-w-xs items-center rounded-xl border border-[#27272A] bg-[#121215] p-0.5">
              <button
                type="button"
                onClick={() => setMobilePdfTab('pdf')}
                className={`flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[10px] text-xs font-medium transition-colors cursor-pointer ${
                  mobilePdfTab === 'pdf'
                    ? 'bg-[#27272A] text-[#FAFAFA]'
                    : 'text-zinc-400'
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => setMobilePdfTab('voice')}
                className={`flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[10px] text-xs font-medium transition-colors cursor-pointer ${
                  mobilePdfTab === 'voice'
                    ? 'bg-[#27272A] text-[#FAFAFA]'
                    : 'text-zinc-400'
                }`}
              >
                <Mic className="h-3.5 w-3.5" />
                <span>Voice</span>
              </button>
            </div>
          </div>

          {/* Split-Screen Desktop Layout (60% PDF / 40% Voice) */}
          <div className="flex flex-1 min-h-0 overflow-hidden">
            {/* Left Pane: PDF Viewer (~60%) */}
            <section
              className={`${
                mobilePdfTab === 'pdf' ? 'flex' : 'hidden'
              } md:flex h-full w-full md:w-[60%] flex-col border-r border-[#27272A] min-h-0`}
            >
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
            </section>

            {/* Right Pane: Tutor Controls + Orb (~40%) */}
            <section
              className={`${
                mobilePdfTab === 'voice' ? 'flex' : 'hidden'
              } md:flex h-full w-full md:w-[40%] flex-col bg-[#09090B] min-h-0`}
            >
              {/* Compact Tutor Sub-Mode Toggle */}
              <div className="flex shrink-0 items-center justify-center pt-5 px-4">
                <div
                  role="tablist"
                  aria-label="Tutor mode"
                  className="flex items-center rounded-xl border border-[#27272A] bg-[#121215] p-0.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tutorSubMode === 'deep-explain'}
                    onClick={() => setTutorSubMode('deep-explain')}
                    className={`h-8 rounded-[10px] px-3.5 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                      tutorSubMode === 'deep-explain'
                        ? 'bg-[#27272A] text-[#FAFAFA]'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Deep Explain
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tutorSubMode === 'quick-recall'}
                    onClick={() => setTutorSubMode('quick-recall')}
                    className={`h-8 rounded-[10px] px-3.5 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                      tutorSubMode === 'quick-recall'
                        ? 'bg-[#27272A] text-[#FAFAFA]'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Quick Recall
                  </button>
                </div>
              </div>

              {renderVoiceStage('md')}
            </section>
          </div>
        </main>
      )}

      <SummaryModal
        isOpen={summaryOpen}
        isLoading={summaryLoading}
        error={summaryError}
        summary={summary}
        onClose={() => {
          setSummaryOpen(false);
          resetToIdle();
        }}
      />
    </div>
  );
}
