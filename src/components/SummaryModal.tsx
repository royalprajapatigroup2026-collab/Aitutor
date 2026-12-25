import { useEffect, useState } from 'react';
import { Check, Copy, Download, Loader2, X } from 'lucide-react';
import { SessionSummary } from '../types';
import { downloadMarkdown, formatSummaryAsMarkdown } from '../lib/summary';

interface SummaryModalProps {
  isOpen: boolean;
  isLoading: boolean;
  error: string | null;
  summary: SessionSummary | null;
  onClose: () => void;
}

function MetricBar({ label, value }: { label: string; value: number }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-zinc-400">{label}</span>
        <span className="font-mono font-medium text-[#FAFAFA] tabular-nums">{value}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#27272A]">
        <div
          className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400 transition-all duration-500 ease-out"
          style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
        />
      </div>
    </div>
  );
}

function BulletSection({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="space-y-2.5 border-t border-[#27272A] pt-5">
      <h3 className="text-xs font-semibold text-zinc-300">{title}</h3>
      <ul className="space-y-2">
        {items.map((item, idx) => (
          <li key={idx} className="flex items-start gap-2.5 text-sm leading-relaxed text-zinc-200">
            <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-cyan-400/80" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SummaryModal({
  isOpen,
  isLoading,
  error,
  summary,
  onClose,
}: SummaryModalProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(formatSummaryAsMarkdown(summary));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownload = () => {
    if (!summary) return;
    const md = formatSummaryAsMarkdown(summary);
    const stamp = new Date().toISOString().slice(0, 10);
    const name =
      summary.kind === 'mind-explorer'
        ? `scorecard-${stamp}.md`
        : `revision-notes-${stamp}.md`;
    downloadMarkdown(md, name);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Session summary"
    >
      <div
        className="animate-modal-in flex max-h-[86vh] w-full max-w-lg flex-col rounded-2xl border border-[#27272A] bg-[#121215] shadow-2xl shadow-black/70 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#27272A] px-6 py-4">
          <h2 className="text-sm font-semibold text-[#FAFAFA]">
            {summary?.kind === 'pdf-tutor' ? 'Key Takeaways' : 'Scorecard'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-[#1A1A1F] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 min-h-0">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16">
              <Loader2 className="h-6 w-6 animate-spin text-indigo-400" strokeWidth={1.75} />
              <span className="text-xs font-medium text-zinc-400">Analyzing</span>
            </div>
          ) : error ? (
            <div className="flex items-center justify-center py-16">
              <span className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300">
                {error}
              </span>
            </div>
          ) : summary?.kind === 'mind-explorer' ? (
            <div className="space-y-6">
              {/* Overall score */}
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-medium text-zinc-400">Overall Score</span>
                <div className="flex items-baseline gap-1 font-mono tabular-nums">
                  <span className="text-5xl font-semibold tracking-tight text-[#FAFAFA]">
                    {summary.data.overallScore}
                  </span>
                  <span className="text-sm text-zinc-500">/100</span>
                </div>
              </div>

              {/* Four metric bars */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
                <MetricBar label="Clarity" value={summary.data.metrics.clarity} />
                <MetricBar label="Depth" value={summary.data.metrics.depth} />
                <MetricBar label="Logic" value={summary.data.metrics.logic} />
                <MetricBar label="Originality" value={summary.data.metrics.originality} />
              </div>

              <BulletSection title="Key Takeaways" items={summary.data.takeaways} />
              <BulletSection title="Blind Spots" items={summary.data.blindSpots} />
              <BulletSection title="Mental Models" items={summary.data.mentalModels} />
            </div>
          ) : summary?.kind === 'pdf-tutor' ? (
            <div className="space-y-5">
              <div className="space-y-1">
                <h3 className="text-lg font-semibold tracking-tight text-[#FAFAFA]">
                  {summary.data.title}
                </h3>
                {summary.data.pagesCovered.length > 0 && (
                  <p className="font-mono text-xs text-zinc-400 tabular-nums">
                    Pages {summary.data.pagesCovered.join(', ')}
                  </p>
                )}
              </div>

              <BulletSection title="Key Takeaways" items={summary.data.keyTakeaways} />
              <BulletSection title="Concepts Covered" items={summary.data.conceptsCovered} />
              <BulletSection title="Weak Areas" items={summary.data.weakAreas} />
              <BulletSection title="Memory Hooks" items={summary.data.memoryHooks} />
            </div>
          ) : null}
        </div>

        {/* Footer actions */}
        {summary && !isLoading && (
          <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-[#27272A] px-6 py-4">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#27272A] bg-[#09090B] px-4 text-xs font-medium text-zinc-200 hover:bg-[#1A1A1F] hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-cyan-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#FAFAFA] px-4 text-xs font-semibold text-[#09090B] hover:bg-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
