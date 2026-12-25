import {
  MindScorecard,
  PdfDocumentState,
  PdfRevisionNotes,
  SessionSummary,
  TranscriptEntry,
} from '../types';

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      typeof (data as { error?: unknown })?.error === 'string'
        ? (data as { error: string }).error
        : 'Summary Failed';
    throw new Error(message);
  }
  return data as T;
}

export async function analyzePdfPage(
  pageNumber: number,
  imageData: string,
  embeddedText: string
): Promise<string> {
  const data = await postJson<{ analysis?: string }>('/api/pdf/analyze-page', {
    pageNumber,
    imageData,
    embeddedText,
  });
  return typeof data.analysis === 'string' ? data.analysis.trim() : '';
}

export async function generateMindScorecard(
  transcript: TranscriptEntry[]
): Promise<MindScorecard> {
  return postJson<MindScorecard>('/api/summary/mind-explorer', { transcript });
}

export async function generatePdfRevisionNotes(
  transcript: TranscriptEntry[],
  pdfDoc: PdfDocumentState | null,
  coveredPages: number[]
): Promise<PdfRevisionNotes> {
  const pageExcerpts =
    pdfDoc && coveredPages.length > 0
      ? coveredPages
          .map((num) => pdfDoc.pages.find((pg) => pg.pageNumber === num))
          .filter((pg): pg is { pageNumber: number; text: string; ocrText?: string } => Boolean(pg))
          .map((pg) => ({
            pageNumber: pg.pageNumber,
            text: (pg.ocrText || pg.text).slice(0, 2000),
          }))
      : [];

  return postJson<PdfRevisionNotes>('/api/summary/pdf-tutor', {
    transcript,
    pdfFileName: pdfDoc?.fileName ?? 'Study Session',
    coveredPages,
    pageExcerpts,
  });
}

export function formatSummaryAsMarkdown(summary: SessionSummary): string {
  if (summary.kind === 'mind-explorer') {
    const d = summary.data;
    const lines: string[] = [
      `# Scorecard`,
      ``,
      `**Overall Score:** ${d.overallScore} / 100`,
      ``,
      `- Clarity: ${d.metrics.clarity}`,
      `- Depth: ${d.metrics.depth}`,
      `- Logic: ${d.metrics.logic}`,
      `- Originality: ${d.metrics.originality}`,
      ``,
    ];
    if (d.takeaways.length > 0) {
      lines.push(`## Key Takeaways`, ``, ...d.takeaways.map((t) => `- ${t}`), ``);
    }
    if (d.blindSpots.length > 0) {
      lines.push(`## Blind Spots`, ``, ...d.blindSpots.map((b) => `- ${b}`), ``);
    }
    if (d.mentalModels.length > 0) {
      lines.push(`## Mental Models`, ``, ...d.mentalModels.map((m) => `- ${m}`), ``);
    }
    return lines.join('\n').trim() + '\n';
  }

  const d = summary.data;
  const lines: string[] = [
    `# ${d.title}`,
    ``,
    d.pagesCovered.length > 0 ? `Pages: ${d.pagesCovered.join(', ')}` : '',
    ``,
  ];
  if (d.conceptsCovered.length > 0) {
    lines.push(`## Concepts Covered`, ``, ...d.conceptsCovered.map((c) => `- ${c}`), ``);
  }
  if (d.weakAreas.length > 0) {
    lines.push(`## Weak Areas`, ``, ...d.weakAreas.map((w) => `- ${w}`), ``);
  }
  if (d.memoryHooks.length > 0) {
    lines.push(`## Memory Hooks`, ``, ...d.memoryHooks.map((h) => `- ${h}`), ``);
  }
  if (d.keyTakeaways.length > 0) {
    lines.push(`## Key Takeaways`, ``, ...d.keyTakeaways.map((k) => `- ${k}`), ``);
  }
  return lines.join('\n').trim() + '\n';
}

export function downloadMarkdown(content: string, fileName: string) {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
