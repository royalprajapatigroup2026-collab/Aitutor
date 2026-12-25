import { MutableRefObject, PointerEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  GripHorizontal,
  Loader2,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
} from 'lucide-react';
import { ConnectionState, OrbVisualState, TutorSubMode } from '../types';
import { VoiceOrb } from './VoiceOrb';

interface FloatingVoiceWidgetProps {
  connectionState: ConnectionState;
  orbState: OrbVisualState;
  isMuted: boolean;
  errorPill: string | null;
  statusLabel: string | null;
  durationText: string;
  tutorSubMode: TutorSubMode;
  onTutorSubModeChange: (mode: TutorSubMode) => void;
  inputAnalyserRef: MutableRefObject<AnalyserNode | null>;
  outputAnalyserRef: MutableRefObject<AnalyserNode | null>;
  onStart: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
  containerRef: MutableRefObject<HTMLDivElement | null>;
}

const EDGE_OFFSET = 0;
const TOP_MARGIN = 52;
const BOTTOM_MARGIN = 52;

export function FloatingVoiceWidget({
  connectionState,
  orbState,
  isMuted,
  errorPill,
  statusLabel,
  durationText,
  tutorSubMode,
  onTutorSubModeChange,
  inputAnalyserRef,
  outputAnalyserRef,
  onStart,
  onEnd,
  onToggleMute,
  containerRef,
}: FloatingVoiceWidgetProps) {
  const widgetRef = useRef<HTMLDivElement | null>(null);
  // Start collapsed on narrow mobile screens so full PDF page stays clear; expanded slim sidebar on desktop
  const [expanded, setExpanded] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [dockSide, setDockSide] = useState<'left' | 'right'>('right');
  const [posY, setPosY] = useState(TOP_MARGIN + 20);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  const isLive =
    connectionState === 'connected' ||
    connectionState === 'connecting' ||
    connectionState === 'reconnecting';
  const isBusy = connectionState === 'connecting';

  const clampY = useCallback(
    (rawY: number) => {
      const container = containerRef.current;
      const widget = widgetRef.current;
      if (!container || !widget) return Math.max(TOP_MARGIN, rawY);
      const maxY = Math.max(
        TOP_MARGIN,
        container.clientHeight - widget.offsetHeight - BOTTOM_MARGIN
      );
      return Math.max(TOP_MARGIN, Math.min(maxY, rawY));
    },
    [containerRef]
  );

  useEffect(() => {
    const syncBounds = () => {
      setPosY((prev) => clampY(prev));
    };
    syncBounds();
    window.addEventListener('resize', syncBounds);
    return () => window.removeEventListener('resize', syncBounds);
  }, [expanded, clampY]);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const container = containerRef.current;
    const widget = widgetRef.current;
    if (!container || !widget) return;

    const cRect = container.getBoundingClientRect();
    const wRect = widget.getBoundingClientRect();

    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: wRect.left - cRect.left,
      originY: wRect.top - cRect.top,
      moved: false,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const container = containerRef.current;
    const widget = widgetRef.current;
    if (!d || d.pointerId !== e.pointerId || !container || !widget) return;

    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;

    const maxX = Math.max(0, container.clientWidth - widget.offsetWidth);
    const maxY = Math.max(
      TOP_MARGIN,
      container.clientHeight - widget.offsetHeight - BOTTOM_MARGIN
    );

    setDragPos({
      x: Math.max(0, Math.min(maxX, d.originX + dx)),
      y: Math.max(TOP_MARGIN, Math.min(maxY, d.originY + dy)),
    });
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}

    if (d.moved && dragPos && containerRef.current && widgetRef.current) {
      const centerX = dragPos.x + widgetRef.current.offsetWidth / 2;
      const isLeft = centerX < containerRef.current.clientWidth / 2;
      setDockSide(isLeft ? 'left' : 'right');
      setPosY(clampY(dragPos.y));
    }
    setDragPos(null);
  };

  const edgeRounding = dragPos
    ? 'rounded-2xl border'
    : dockSide === 'right'
      ? 'rounded-l-2xl border-y border-l'
      : 'rounded-r-2xl border-y border-r';

  const styleObj: React.CSSProperties = dragPos
    ? {
        left: `${dragPos.x}px`,
        top: `${dragPos.y}px`,
        right: 'auto',
      }
    : {
        top: `${posY}px`,
        ...(dockSide === 'right'
          ? { right: `${EDGE_OFFSET}px`, left: 'auto' }
          : { left: `${EDGE_OFFSET}px`, right: 'auto' }),
      };

  const statusTone = errorPill
    ? 'text-red-300'
    : connectionState === 'reconnecting'
      ? 'text-amber-300'
      : connectionState === 'connected'
        ? 'text-cyan-300'
        : 'text-zinc-400';

  // Collapsed Smart Sidebar Rail (ultra-slim vertical edge tab)
  if (!expanded) {
    return (
      <div
        ref={widgetRef}
        style={styleObj}
        className={`absolute z-30 flex w-12 flex-col items-center gap-2 border-[#27272A]/90 bg-[#121215]/92 py-2 px-1.5 shadow-2xl shadow-black/75 backdrop-blur-xl select-none ${edgeRounding} ${
          dragPos ? 'cursor-grabbing' : 'transition-[left,right,top] duration-200 ease-out'
        }`}
      >
        {/* Drag Handle */}
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          aria-label="Drag sidebar"
          className="flex h-5 w-full items-center justify-center touch-none cursor-grab active:cursor-grabbing"
        >
          <GripHorizontal className="h-3.5 w-3.5 text-zinc-500" />
        </div>

        {/* Expand Trigger */}
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-label="Expand sidebar"
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-300 hover:bg-[#1A1A1F] hover:text-white transition-colors cursor-pointer"
        >
          {dockSide === 'right' ? (
            <ChevronLeft className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
        </button>

        {/* Mini Live Voice Orb */}
        <VoiceOrb
          state={orbState}
          inputAnalyserRef={inputAnalyserRef}
          outputAnalyserRef={outputAnalyserRef}
          size="xs"
          onClick={() => setExpanded(true)}
        />

        {/* Quick Call / Mute / End */}
        {!isLive ? (
          <button
            type="button"
            onClick={onStart}
            aria-label="Call"
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#FAFAFA] text-[#09090B] hover:bg-white active:scale-95 transition-all cursor-pointer"
          >
            <Phone className="h-3.5 w-3.5" strokeWidth={2.2} />
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                isMuted
                  ? 'border-zinc-500/60 bg-zinc-800 text-white'
                  : 'border-[#27272A] bg-[#09090B] text-zinc-200 hover:text-white'
              }`}
            >
              {isMuted ? (
                <MicOff className="h-3.5 w-3.5" />
              ) : (
                <Mic className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={onEnd}
              aria-label="End"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-red-600 text-white hover:bg-red-500 active:scale-95 transition-all cursor-pointer"
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PhoneOff className="h-3.5 w-3.5" />
              )}
            </button>
          </>
        )}
      </div>
    );
  }

  // Expanded Draggable Collapsible Smart Sidebar
  return (
    <aside
      ref={widgetRef}
      style={styleObj}
      className={`absolute z-30 flex w-[212px] flex-col border-[#27272A]/90 bg-[#121215]/92 shadow-2xl shadow-black/75 backdrop-blur-xl overflow-hidden select-none ${edgeRounding} ${
        dragPos ? 'cursor-grabbing' : 'transition-[left,right,top] duration-200 ease-out'
      }`}
    >
      {/* Drag Handle & Collapse Header */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="flex h-9 items-center justify-between gap-2 border-b border-[#27272A]/80 px-2.5 touch-none cursor-grab active:cursor-grabbing"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <span className={`truncate text-[11px] font-medium ${statusTone}`}>
            {statusLabel
              ? `${statusLabel}${
                  connectionState === 'connected' && !errorPill ? ` · ${durationText}` : ''
                }`
              : 'Tutor'}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setExpanded(false)}
          aria-label="Collapse sidebar"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-400 hover:bg-[#1A1A1F] hover:text-white transition-colors cursor-pointer"
        >
          {dockSide === 'right' ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* Sidebar Controls */}
      <div className="flex flex-col items-center gap-3 p-3">
        <div
          role="tablist"
          aria-label="Tutor mode"
          className="flex w-full items-center rounded-xl border border-[#27272A] bg-[#09090B] p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tutorSubMode === 'deep-explain'}
            onClick={() => onTutorSubModeChange('deep-explain')}
            className={`h-7 flex-1 rounded-[9px] text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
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
            onClick={() => onTutorSubModeChange('quick-recall')}
            className={`h-7 flex-1 rounded-[9px] text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
              tutorSubMode === 'quick-recall'
                ? 'bg-[#27272A] text-[#FAFAFA]'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Quick Recall
          </button>
        </div>

        <VoiceOrb
          state={orbState}
          inputAnalyserRef={inputAnalyserRef}
          outputAnalyserRef={outputAnalyserRef}
          size="sm"
          onClick={!isLive ? onStart : undefined}
        />

        {!isLive ? (
          <button
            type="button"
            onClick={onStart}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#FAFAFA] text-xs font-semibold text-[#09090B] hover:bg-white active:scale-[0.98] transition-all cursor-pointer"
          >
            <Phone className="h-3.5 w-3.5" strokeWidth={2.2} />
            <span>Call</span>
          </button>
        ) : (
          <div className="flex w-full items-center gap-2">
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
              aria-pressed={isMuted}
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                isMuted
                  ? 'border-zinc-500/60 bg-zinc-800 text-[#FAFAFA]'
                  : 'border-[#27272A] bg-[#09090B] text-zinc-200 hover:bg-[#1A1A1F] hover:text-white'
              }`}
            >
              {isMuted ? (
                <MicOff className="h-4 w-4" strokeWidth={2} />
              ) : (
                <Mic className="h-4 w-4" strokeWidth={2} />
              )}
            </button>
            <button
              type="button"
              onClick={onEnd}
              className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 text-xs font-semibold text-white hover:bg-red-500 active:scale-[0.98] transition-all cursor-pointer"
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PhoneOff className="h-3.5 w-3.5" />
              )}
              <span>End</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
