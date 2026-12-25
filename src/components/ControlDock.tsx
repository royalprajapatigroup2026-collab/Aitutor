import { Mic, MicOff, Phone, PhoneOff, Loader2 } from 'lucide-react';
import { ConnectionState } from '../types';

interface ControlDockProps {
  connectionState: ConnectionState;
  isMuted: boolean;
  onStart: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
}

export function ControlDock({
  connectionState,
  isMuted,
  onStart,
  onEnd,
  onToggleMute,
}: ControlDockProps) {
  const isLive =
    connectionState === 'connected' ||
    connectionState === 'connecting' ||
    connectionState === 'reconnecting';
  const isBusy = connectionState === 'connecting';

  if (!isLive) {
    return (
      <div className="flex items-center justify-center">
        <button
          type="button"
          onClick={onStart}
          className="inline-flex h-12 min-w-[144px] items-center justify-center gap-2.5 rounded-full bg-[#FAFAFA] px-7 text-sm font-semibold text-[#09090B] transition-all duration-150 hover:bg-white active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Phone className="h-4 w-4" strokeWidth={2.2} />
          <span>Call</span>
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center gap-3">
      <button
        type="button"
        onClick={onToggleMute}
        aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
        aria-pressed={isMuted}
        className={`inline-flex h-12 w-12 items-center justify-center rounded-full border transition-all duration-150 active:scale-[0.96] focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60 cursor-pointer ${
          isMuted
            ? 'border-zinc-500/60 bg-zinc-800 text-[#FAFAFA]'
            : 'border-[#27272A] bg-[#121215] text-zinc-200 hover:bg-[#1A1A1F] hover:text-white'
        }`}
      >
        {isMuted ? (
          <MicOff className="h-[18px] w-[18px]" strokeWidth={2} />
        ) : (
          <Mic className="h-[18px] w-[18px]" strokeWidth={2} />
        )}
      </button>

      <button
        type="button"
        onClick={onEnd}
        className="inline-flex h-12 min-w-[132px] items-center justify-center gap-2.5 rounded-full bg-red-600 px-6 text-sm font-semibold text-white transition-all duration-150 hover:bg-red-500 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60 cursor-pointer whitespace-nowrap shrink-0"
      >
        {isBusy ? (
          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.2} />
        ) : (
          <PhoneOff className="h-4 w-4" strokeWidth={2.2} />
        )}
        <span>End</span>
      </button>
    </div>
  );
}
