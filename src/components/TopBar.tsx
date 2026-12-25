import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { AppMode, SpokenLanguage, VOICE_OPTIONS, VoiceId } from '../types';

interface TopBarProps {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  language: SpokenLanguage;
  onLanguageChange: (language: SpokenLanguage) => void;
  voice: VoiceId;
  onVoiceChange: (voice: VoiceId) => void;
  isLive: boolean;
}

export function TopBar({
  mode,
  onModeChange,
  language,
  onLanguageChange,
  voice,
  onVoiceChange,
  isLive,
}: TopBarProps) {
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const selectedVoice = VOICE_OPTIONS.find((v) => v.id === voice) ?? VOICE_OPTIONS[0];

  useEffect(() => {
    if (!voiceMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setVoiceMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [voiceMenuOpen]);

  return (
    <header className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#27272A] bg-[#09090B] px-3 sm:px-5">
      {/* Left: Minimal Mode Switcher */}
      <div
        role="tablist"
        aria-label="Mode"
        className="flex items-center rounded-xl border border-[#27272A] bg-[#121215] p-0.5 shrink-0"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'mind-explorer'}
          onClick={() => onModeChange('mind-explorer')}
          className={`h-8 rounded-[10px] px-2.5 sm:px-3.5 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
            mode === 'mind-explorer'
              ? 'bg-[#27272A] text-[#FAFAFA]'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Mind Explorer
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'pdf-tutor'}
          onClick={() => onModeChange('pdf-tutor')}
          className={`h-8 rounded-[10px] px-2.5 sm:px-3.5 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
            mode === 'pdf-tutor'
              ? 'bg-[#27272A] text-[#FAFAFA]'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          PDF Tutor
        </button>
      </div>

      {/* Right: Language toggle, Voice selector, API Key icon */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Spoken Language toggle */}
        <div
          role="group"
          aria-label="Language"
          className="hidden sm:flex items-center rounded-xl border border-[#27272A] bg-[#121215] p-0.5 shrink-0"
        >
          <button
            type="button"
            onClick={() => onLanguageChange('hindi')}
            className={`h-8 rounded-[10px] px-3 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
              language === 'hindi'
                ? 'bg-[#27272A] text-[#FAFAFA]'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Hindi
          </button>
          <button
            type="button"
            onClick={() => onLanguageChange('hinglish')}
            className={`h-8 rounded-[10px] px-3 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
              language === 'hinglish'
                ? 'bg-[#27272A] text-[#FAFAFA]'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Hinglish
          </button>
        </div>

        {/* Compact mobile language toggle */}
        <button
          type="button"
          onClick={() => onLanguageChange(language === 'hindi' ? 'hinglish' : 'hindi')}
          className="sm:hidden inline-flex h-9 items-center rounded-xl border border-[#27272A] bg-[#121215] px-2.5 text-xs font-medium text-zinc-200 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {language === 'hindi' ? 'Hindi' : 'Hinglish'}
        </button>

        {/* Voice Selector */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            disabled={isLive}
            onClick={() => setVoiceMenuOpen((o) => !o)}
            aria-haspopup="listbox"
            aria-expanded={voiceMenuOpen}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#27272A] bg-[#121215] px-3 text-xs font-medium text-zinc-200 hover:bg-[#1A1A1F] hover:text-white disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{selectedVoice.label}</span>
            <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
          </button>

          {voiceMenuOpen && (
            <div
              role="listbox"
              aria-label="Voice"
              className="animate-modal-in absolute right-0 top-full mt-1.5 w-36 overflow-hidden rounded-xl border border-[#27272A] bg-[#121215] p-1 shadow-xl shadow-black/60"
            >
              {VOICE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="option"
                  aria-selected={voice === option.id}
                  onClick={() => {
                    onVoiceChange(option.id);
                    setVoiceMenuOpen(false);
                  }}
                  className={`flex h-9 w-full items-center justify-between rounded-lg px-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    voice === option.id
                      ? 'bg-[#27272A] text-[#FAFAFA]'
                      : 'text-zinc-400 hover:bg-[#1A1A1F] hover:text-zinc-100'
                  }`}
                >
                  <span>{option.label}</span>
                  <span className="font-mono text-[10px] text-zinc-500">{option.id}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
