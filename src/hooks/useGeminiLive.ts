import { MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  AppMode,
  ConnectionState,
  PdfDocumentState,
  SpokenLanguage,
  TranscriptEntry,
  TutorSubMode,
  VoiceId,
} from '../types';
import {
  base64Pcm16ToFloat32,
  createMicWorkletUrl,
  float32ToBase64Pcm16,
} from '../lib/pcm';

const MAX_RECONNECT_ATTEMPTS = 2;

export interface UseGeminiLiveOptions {
  mode: AppMode;
  language: SpokenLanguage;
  voice: VoiceId;
  tutorSubMode: TutorSubMode;
  pdfDoc: PdfDocumentState | null;
  currentPage: number;
  pageImagesRef: MutableRefObject<Map<number, string>>;
  onSessionEnded: (transcript: TranscriptEntry[], coveredPages: number[]) => void;
}

function classifyMicError(err: unknown): string {
  const msg = String(
    err instanceof Error ? err.message : (err as { message?: string })?.message ?? err ?? ''
  ).toLowerCase();

  if (msg.includes('notallowederror') || msg.includes('permission denied')) {
    return 'Mic Blocked';
  }
  if (msg.includes('notfounderror') && msg.includes('device')) {
    return 'No Microphone';
  }
  return 'Connection Error';
}

export function useGeminiLive({
  mode,
  language,
  voice,
  tutorSubMode,
  pdfDoc,
  currentPage,
  pageImagesRef,
  onSessionEnded,
}: UseGeminiLiveOptions) {
  const [connectionState, setConnectionState] = useState<ConnectionState>('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [isAiSpeaking, setIsAiSpeaking] = useState(false);
  const [errorPill, setErrorPill] = useState<string | null>(null);
  const [durationSeconds, setDurationSeconds] = useState(0);

  // Analysers exposed via refs for 60fps orb canvas without React re-renders
  const inputAnalyserRef = useRef<AnalyserNode | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);

  // Internal lifecycle refs
  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const scriptNodeRef = useRef<ScriptProcessorNode | null>(null);
  const workletUrlRef = useRef<string | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);

  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef(0);
  const speakingTimerRef = useRef<number | null>(null);
  const callTimerRef = useRef<number | null>(null);

  // Mutable state refs to avoid stale closures inside audio/socket callbacks
  const isMutedRef = useRef(false);
  const manualEndRef = useRef(false);
  const isConnectingRef = useRef(false);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const lastSyncedSignatureRef = useRef<string | null>(null);
  const lastSentContextRef = useRef<string | null>(null);
  const sessionActiveRef = useRef(false);

  // Silent background transcript & covered pages memory (never rendered during call)
  const transcriptRef = useRef<TranscriptEntry[]>([]);
  const pendingInputTextRef = useRef('');
  const pendingOutputTextRef = useRef('');
  const coveredPagesRef = useRef<Set<number>>(new Set());

  // Latest config refs
  const modeRef = useRef(mode);
  const languageRef = useRef(language);
  const voiceRef = useRef(voice);
  const tutorSubModeRef = useRef(tutorSubMode);
  const pdfDocRef = useRef(pdfDoc);
  const currentPageRef = useRef(currentPage);
  const onSessionEndedRef = useRef(onSessionEnded);

  useEffect(() => {
    modeRef.current = mode;
    languageRef.current = language;
    voiceRef.current = voice;
    tutorSubModeRef.current = tutorSubMode;
    pdfDocRef.current = pdfDoc;
    currentPageRef.current = currentPage;
    onSessionEndedRef.current = onSessionEnded;
  }, [mode, language, voice, tutorSubMode, pdfDoc, currentPage, onSessionEnded]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  const flushTranscriptBuffers = useCallback(() => {
    const inText = pendingInputTextRef.current.trim();
    if (inText) {
      transcriptRef.current.push({
        role: 'user',
        text: inText,
        timestamp: Date.now(),
      });
      pendingInputTextRef.current = '';
    }
    const outText = pendingOutputTextRef.current.trim();
    if (outText) {
      transcriptRef.current.push({
        role: 'model',
        text: outText,
        timestamp: Date.now(),
      });
      pendingOutputTextRef.current = '';
    }
  }, []);

  const stopAllPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Already stopped
      }
    }
    activeSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
    if (speakingTimerRef.current) {
      window.clearTimeout(speakingTimerRef.current);
      speakingTimerRef.current = null;
    }
    setIsAiSpeaking(false);
  }, []);

  const scheduleAiAudio = useCallback((base64Pcm: string) => {
    const ctx = outputCtxRef.current;
    const gainNode = gainNodeRef.current;
    if (!ctx || !gainNode) return;

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const float32 = base64Pcm16ToFloat32(base64Pcm);
    if (float32.length === 0) return;

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gainNode);

    const now = ctx.currentTime;
    if (nextStartTimeRef.current < now + 0.01) {
      nextStartTimeRef.current = now + 0.02;
    }
    const startAt = nextStartTimeRef.current;
    nextStartTimeRef.current = startAt + buffer.duration;

    activeSourcesRef.current.add(source);
    setIsAiSpeaking(true);

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      source.disconnect();
      if (activeSourcesRef.current.size === 0) {
        if (speakingTimerRef.current) window.clearTimeout(speakingTimerRef.current);
        speakingTimerRef.current = window.setTimeout(() => {
          if (activeSourcesRef.current.size === 0) {
            setIsAiSpeaking(false);
          }
        }, 140);
      }
    };

    try {
      source.start(startAt);
    } catch {
      activeSourcesRef.current.delete(source);
    }
  }, []);

  const teardownAudio = useCallback(() => {
    stopAllPlayback();

    if (workletNodeRef.current) {
      try {
        workletNodeRef.current.port.onmessage = null;
        workletNodeRef.current.disconnect();
      } catch {}
      workletNodeRef.current = null;
    }
    if (scriptNodeRef.current) {
      try {
        scriptNodeRef.current.onaudioprocess = null;
        scriptNodeRef.current.disconnect();
      } catch {}
      scriptNodeRef.current = null;
    }
    if (workletUrlRef.current) {
      URL.revokeObjectURL(workletUrlRef.current);
      workletUrlRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    inputAnalyserRef.current = null;
    outputAnalyserRef.current = null;
    gainNodeRef.current = null;
  }, [stopAllPlayback]);

  const teardownSessionSocket = useCallback(() => {
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'close' }));
        }
        ws.close();
      } catch {}
    }
  }, []);

  const stopCallTimer = useCallback(() => {
    if (callTimerRef.current) {
      window.clearInterval(callTimerRef.current);
      callTimerRef.current = null;
    }
  }, []);

  const startCallTimer = useCallback(() => {
    stopCallTimer();
    callTimerRef.current = window.setInterval(() => {
      setDurationSeconds((prev) => prev + 1);
    }, 1000);
  }, [stopCallTimer]);

  const setupAudioPipeline = useCallback(async () => {
    if (mediaStreamRef.current && inputCtxRef.current && outputCtxRef.current) {
      if (inputCtxRef.current.state === 'suspended') await inputCtxRef.current.resume();
      if (outputCtxRef.current.state === 'suspended') await outputCtxRef.current.resume();
      return;
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    mediaStreamRef.current = stream;

    // Input AudioContext (prefer 16kHz; downsampler handles hardware overrides)
    const inputCtx = new AudioContext({ sampleRate: 16000 });
    inputCtxRef.current = inputCtx;
    if (inputCtx.state === 'suspended') await inputCtx.resume();

    const inputSource = inputCtx.createMediaStreamSource(stream);
    const inputAnalyser = inputCtx.createAnalyser();
    inputAnalyser.fftSize = 512;
    inputAnalyser.smoothingTimeConstant = 0.72;
    inputSource.connect(inputAnalyser);
    inputAnalyserRef.current = inputAnalyser;

    // Dedicated Output AudioContext at 24kHz for native Gemini Live PCM playback
    const outputCtx = new AudioContext({ sampleRate: 24000 });
    outputCtxRef.current = outputCtx;
    if (outputCtx.state === 'suspended') await outputCtx.resume();

    const gainNode = outputCtx.createGain();
    gainNode.gain.value = 1;
    const outputAnalyser = outputCtx.createAnalyser();
    outputAnalyser.fftSize = 512;
    outputAnalyser.smoothingTimeConstant = 0.68;
    gainNode.connect(outputAnalyser);
    outputAnalyser.connect(outputCtx.destination);
    gainNodeRef.current = gainNode;
    outputAnalyserRef.current = outputAnalyser;
    nextStartTimeRef.current = outputCtx.currentTime;

    const sendPcmChunk = (float32: Float32Array) => {
      const ws = wsRef.current;
      if (
        isMutedRef.current ||
        !ws ||
        ws.readyState !== WebSocket.OPEN ||
        !sessionActiveRef.current
      ) {
        return;
      }
      const base64 = float32ToBase64Pcm16(float32, inputCtx.sampleRate, 16000);
      try {
        ws.send(JSON.stringify({ type: 'audio', data: base64 }));
      } catch {
        // Ignore send errors during socket teardown/reconnect
      }
    };

    // Prefer AudioWorklet (inline Blob URL) with clean fallback to ScriptProcessorNode
    if (inputCtx.audioWorklet) {
      try {
        const workletUrl = createMicWorkletUrl();
        workletUrlRef.current = workletUrl;
        await inputCtx.audioWorklet.addModule(workletUrl);
        const workletNode = new AudioWorkletNode(inputCtx, 'pcm-capture-processor');
        workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
          sendPcmChunk(new Float32Array(event.data));
        };
        const silentSink = inputCtx.createGain();
        silentSink.gain.value = 0;
        inputSource.connect(workletNode);
        workletNode.connect(silentSink);
        silentSink.connect(inputCtx.destination);
        workletNodeRef.current = workletNode;
        return;
      } catch {
        // Fall through to ScriptProcessorNode
      }
    }

    const processor = inputCtx.createScriptProcessor(2048, 1, 1);
    processor.onaudioprocess = (e) => {
      sendPcmChunk(e.inputBuffer.getChannelData(0));
    };
    const silentSink = inputCtx.createGain();
    silentSink.gain.value = 0;
    inputSource.connect(processor);
    processor.connect(silentSink);
    silentSink.connect(inputCtx.destination);
    scriptNodeRef.current = processor;
  }, []);

  const connectLiveSocket = useCallback(
    async (isReconnect = false) => {
      if (isConnectingRef.current) return;
      isConnectingRef.current = true;
      setConnectionState(isReconnect ? 'reconnecting' : 'connecting');
      if (!isReconnect) setErrorPill(null);

      try {
        await setupAudioPipeline();
      } catch (err) {
        isConnectingRef.current = false;
        sessionActiveRef.current = false;
        setErrorPill(classifyMicError(err));
        setConnectionState('idle');
        teardownAudio();
        return;
      }

      const activeMode = modeRef.current;
      const activeDoc = pdfDocRef.current;
      const activePage = currentPageRef.current;
      const pageObj = activeDoc?.pages.find((p) => p.pageNumber === activePage);
      const activePageContent = pageObj ? pageObj.ocrText || pageObj.text : undefined;
      const activePageImage =
        activeMode === 'pdf-tutor' ? pageImagesRef.current.get(activePage) : undefined;

      if (activeMode === 'pdf-tutor' && activeDoc) {
        coveredPagesRef.current.add(activePage);
        lastSyncedSignatureRef.current = `${activePage}:${pageObj?.ocrText ? 'ocr' : 'raw'}`;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/live`;

      let fatalErrorReceived = false;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'start',
            mode: activeMode,
            language: languageRef.current,
            voice: voiceRef.current,
            tutorSubMode: tutorSubModeRef.current,
            pdfFileName: activeDoc?.fileName,
            numPages: activeDoc?.numPages,
            currentPage: activePage,
            currentPageText: activePageContent,
            currentPageImage: activePageImage,
            isReconnect,
          })
        );
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }

        if (msg.type === 'open') {
          isConnectingRef.current = false;
          sessionActiveRef.current = true;
          reconnectAttemptsRef.current = 0;
          setErrorPill(null);
          setConnectionState('connected');
          startCallTimer();
          return;
        }

        if (msg.type === 'interrupted') {
          stopAllPlayback();
          flushTranscriptBuffers();
          return;
        }

        if (msg.type === 'audio' && typeof msg.data === 'string') {
          scheduleAiAudio(msg.data);
          return;
        }

        if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
          pendingInputTextRef.current += msg.text;
          return;
        }

        if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
          pendingOutputTextRef.current += msg.text;
          return;
        }

        if (msg.type === 'turnComplete') {
          flushTranscriptBuffers();
          return;
        }

        if (msg.type === 'error') {
          const label = typeof msg.label === 'string' ? msg.label : 'Connection Error';
          setErrorPill(label);
          if (msg.fatal) {
            fatalErrorReceived = true;
            isConnectingRef.current = false;
            sessionActiveRef.current = false;
            stopCallTimer();
            teardownAudio();
            setConnectionState('ended');
            try {
              ws.close();
            } catch {}
          }
          return;
        }

        if (msg.type === 'closed') {
          if (msg.fatal) {
            fatalErrorReceived = true;
            isConnectingRef.current = false;
            sessionActiveRef.current = false;
            stopCallTimer();
            teardownAudio();
            setErrorPill(typeof msg.label === 'string' ? msg.label : 'Invalid Key');
            setConnectionState('ended');
            try {
              ws.close();
            } catch {}
          } else {
            try {
              ws.close();
            } catch {}
          }
        }
      };

      ws.onerror = () => {
        if (!manualEndRef.current && !fatalErrorReceived) {
          setErrorPill('Connection Error');
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        isConnectingRef.current = false;

        if (manualEndRef.current || fatalErrorReceived) return;

        if (
          sessionActiveRef.current &&
          reconnectAttemptsRef.current < MAX_RECONNECT_ATTEMPTS
        ) {
          reconnectAttemptsRef.current += 1;
          setConnectionState('reconnecting');
          reconnectTimerRef.current = window.setTimeout(() => {
            if (!manualEndRef.current) {
              connectLiveSocket(true);
            }
          }, 1200 * reconnectAttemptsRef.current);
          return;
        }

        sessionActiveRef.current = false;
        stopCallTimer();
        teardownAudio();
        setErrorPill((prev) => prev || 'Connection Error');
        setConnectionState('ended');
      };
    },
    [
      flushTranscriptBuffers,
      scheduleAiAudio,
      setupAudioPipeline,
      startCallTimer,
      stopAllPlayback,
      stopCallTimer,
      teardownAudio,
    ]
  );

  const startCall = useCallback(() => {
    manualEndRef.current = false;
    reconnectAttemptsRef.current = 0;
    transcriptRef.current = [];
    pendingInputTextRef.current = '';
    pendingOutputTextRef.current = '';
    coveredPagesRef.current = new Set();
    lastSyncedSignatureRef.current = null;
    lastSentContextRef.current = `${languageRef.current}:${tutorSubModeRef.current}`;
    setIsMuted(false);
    setDurationSeconds(0);
    setErrorPill(null);
    connectLiveSocket(false);
  }, [connectLiveSocket]);

  const endCall = useCallback(() => {
    manualEndRef.current = true;
    sessionActiveRef.current = false;
    isConnectingRef.current = false;
    stopCallTimer();
    flushTranscriptBuffers();
    teardownSessionSocket();
    teardownAudio();
    setIsMuted(false);
    setConnectionState('ended');

    const capturedTranscript = [...transcriptRef.current];
    const covered = Array.from(coveredPagesRef.current).sort((a, b) => a - b);
    onSessionEndedRef.current(capturedTranscript, covered);
  }, [flushTranscriptBuffers, stopCallTimer, teardownAudio, teardownSessionSocket]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => !prev);
  }, []);

  const clearError = useCallback(() => {
    setErrorPill(null);
  }, []);

  const resetToIdle = useCallback(() => {
    setConnectionState((prev) => (prev === 'ended' ? 'idle' : prev));
    setErrorPill(null);
  }, []);

  // Automatic silent page-aware + visual + OCR sync when flipping PDF pages OR when OCR finishes
  useEffect(() => {
    const ws = wsRef.current;
    if (
      mode !== 'pdf-tutor' ||
      !pdfDoc ||
      !ws ||
      ws.readyState !== WebSocket.OPEN ||
      connectionState !== 'connected'
    ) {
      return;
    }

    const pageObj = pdfDoc.pages.find((p) => p.pageNumber === currentPage);
    if (!pageObj) return;

    const signature = `${currentPage}:${pageObj.ocrText ? 'ocr' : 'raw'}`;
    if (lastSyncedSignatureRef.current === signature) return;

    lastSyncedSignatureRef.current = signature;
    coveredPagesRef.current.add(currentPage);

    const pageImage = pageImagesRef.current.get(currentPage);

    try {
      ws.send(
        JSON.stringify({
          type: 'pageSync',
          pageNumber: currentPage,
          numPages: pdfDoc.numPages,
          pageText: pageObj.ocrText || pageObj.text,
          pageImage,
        })
      );
    } catch {
      // Ignore if socket is closing
    }
  }, [mode, pdfDoc, currentPage, connectionState, pageImagesRef]);

  // Mid-session system instruction update ONLY when Deep Explain <-> Quick Recall or Language changes
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || connectionState !== 'connected') return;
    const contextKey = `${language}:${tutorSubMode}`;
    if (lastSentContextRef.current === contextKey) return;
    lastSentContextRef.current = contextKey;

    const activeDoc = pdfDocRef.current;
    const activePage = currentPageRef.current;
    const pageObj = activeDoc?.pages.find((p) => p.pageNumber === activePage);
    try {
      ws.send(
        JSON.stringify({
          type: 'contextUpdate',
          mode: modeRef.current,
          language,
          tutorSubMode,
          pdfFileName: activeDoc?.fileName,
          numPages: activeDoc?.numPages,
          currentPage: activePage,
          currentPageText: pageObj ? pageObj.ocrText || pageObj.text : undefined,
        })
      );
    } catch {
      // Ignore if closing
    }
  }, [language, tutorSubMode, connectionState]);

  // Strict cleanup on unmount: zero audio leaks or stuck mics
  useEffect(() => {
    return () => {
      manualEndRef.current = true;
      sessionActiveRef.current = false;
      stopCallTimer();
      teardownSessionSocket();
      teardownAudio();
    };
  }, [stopCallTimer, teardownAudio, teardownSessionSocket]);

  return {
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
  };
}
