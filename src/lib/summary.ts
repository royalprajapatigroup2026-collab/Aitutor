import { getApiUrl } from './endpoint';

export async function analyzePdfPage(
  pageNumber: number,
  imageData: string,
  embeddedText: string
): Promise<string> {
  const response = await fetch(getApiUrl('/api/pdf/analyze-page'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pageNumber,
      imageData,
      embeddedText,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    analysis?: string;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || 'OCR Failed');
  }
  return typeof data.analysis === 'string' ? data.analysis.trim() : '';
}
