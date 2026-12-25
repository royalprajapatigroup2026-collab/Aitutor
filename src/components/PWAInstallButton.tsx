import { useState } from 'react';
import { Download, PlusSquare, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled || (!isInstallable && !isIOS)) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await promptInstall();
      return;
    }
    if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        aria-label="Install app"
        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#27272A] bg-[#121215] px-2.5 sm:px-3 text-xs font-medium text-zinc-200 hover:bg-[#1A1A1F] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5 text-cyan-400" />
        <span className="hidden sm:inline">Install</span>
      </button>

      {showIOSGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Install Svara"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="animate-modal-in w-full max-w-xs rounded-2xl border border-[#27272A] bg-[#121215] p-5 shadow-2xl shadow-black/80"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#FAFAFA]">Install Svara</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setShowIOSGuide(false)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-[#27272A] hover:text-white transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center gap-3 rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-indigo-500/15 font-mono text-[11px] font-semibold text-indigo-300">
                  1
                </span>
                <Share className="h-4 w-4 shrink-0 text-cyan-400" />
                <span className="text-xs font-medium text-zinc-200">Tap Share</span>
              </div>

              <div className="flex items-center gap-3 rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-indigo-500/15 font-mono text-[11px] font-semibold text-indigo-300">
                  2
                </span>
                <PlusSquare className="h-4 w-4 shrink-0 text-cyan-400" />
                <span className="text-xs font-medium text-zinc-200">Add to Home Screen</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-4 h-9 w-full rounded-xl bg-[#FAFAFA] text-xs font-semibold text-[#09090B] hover:bg-zinc-200 transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
}
