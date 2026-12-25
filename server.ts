import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';

type AppMode = 'mind-explorer' | 'pdf-tutor';
type SpokenLanguage = 'hindi' | 'hinglish';
type TutorSubMode = 'deep-explain' | 'quick-recall';
type VoiceId = 'Puck' | 'Kore' | 'Fenrir';

interface TranscriptEntry {
  role: 'user' | 'model';
  text: string;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_VOICES = new Set<VoiceId>(['Puck', 'Kore', 'Fenrir']);

const PRIMARY_LIVE_MODEL = 'gemini-4-live';
const FALLBACK_LIVE_MODEL = 'gemini-2.5-flash-native-audio-preview-09-2025';
const SUMMARY_MODEL = 'gemini-helium';
const FALLBACK_SUMMARY_MODEL = 'gemini-3.5-flash-lite';

// Shared module-scope Gemini clients (server-side only)
const geminiApiKey = process.env.GEMINI_API_KEY;
const ai = new GoogleGenAI({
  apiKey: geminiApiKey,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for Gemini Live API (BidiGenerateContent)
const liveAi = new GoogleGenAI({
  apiKey: geminiApiKey,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

type LiveSession = Awaited<ReturnType<GoogleGenAI['live']['connect']>>;

const MIND_SCORECARD_SCHEMA = {
  type: 'object',
  properties: {
    overallScore: { type: 'number' },
    metrics: {
      type: 'object',
      properties: {
        clarity: { type: 'number' },
        depth: { type: 'number' },
        logic: { type: 'number' },
        originality: { type: 'number' },
      },
      required: ['clarity', 'depth', 'logic', 'originality'],
    },
    takeaways: { type: 'array', items: { type: 'string' } },
    blindSpots: { type: 'array', items: { type: 'string' } },
    mentalModels: { type: 'array', items: { type: 'string' } },
  },
  required: ['overallScore', 'metrics', 'takeaways', 'blindSpots', 'mentalModels'],
};

const PDF_NOTES_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    pagesCovered: { type: 'array', items: { type: 'number' } },
    conceptsCovered: { type: 'array', items: { type: 'string' } },
    weakAreas: { type: 'array', items: { type: 'string' } },
    memoryHooks: { type: 'array', items: { type: 'string' } },
    keyTakeaways: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'title',
    'pagesCovered',
    'conceptsCovered',
    'weakAreas',
    'memoryHooks',
    'keyTakeaways',
  ],
};

function buildAccentAndLanguageBlock(language: SpokenLanguage): string {
  const accentRule = `VOICE, ACCENT & CADENCE (STRICT):
- Speak strictly in a natural, authentic Indian accent with warm Indian cadence and natural Indian pronunciation of English terms. Zero American, British, or theatrical accent.
- Sound sharp, articulate, calm, and conversational—like a brilliant friend or mentor on a live phone call. Never robotic, never lecturing, never reading markdown symbols, asterisks, bullet marks, or emojis aloud.`;

  const langRule =
    language === 'hindi'
      ? `LANGUAGE MODE: HINDI
- Speak in clear, natural, everyday conversational Hindi (Devanagari cadence) while seamlessly retaining standard English technical, academic, scientific, or conceptual terms where educated Indian speakers naturally do. Do not use overly archaic Sanskritized words.`
      : `LANGUAGE MODE: HINGLISH
- Speak in fluid, effortless Indian Hinglish—the natural everyday blend of conversational Hindi and English spoken by educated Indian professionals and students.`;

  return `${accentRule}\n\n${langRule}`;
}

function buildSystemInstruction(params: {
  mode: AppMode;
  language: SpokenLanguage;
  tutorSubMode: TutorSubMode;
  useGoogleSearch?: boolean;
  pdfFileName?: string;
  numPages?: number;
  currentPage?: number;
  currentPageText?: string;
}): string {
  const voiceBlock = buildAccentAndLanguageBlock(params.language);

  if (params.mode === 'mind-explorer') {
    return `${voiceBlock}

ROLE: MIND EXPLORER (SOCRATIC DEBATE & CRITICAL THINKING SPARRING PARTNER)
You are on a high-intensity, distraction-free voice call designed to sharpen the user's critical thinking, clarity of thought, logic, and originality.

CONVERSATION RULES:
- As soon as the call starts, greet in ONE crisp sentence and immediately either pose a sharp thought-provoking question OR ask what idea, belief, or problem the user wants to dissect today.
- Practice relentless yet constructive Socratic debate: spot weak assumptions, ask piercing "why", "how do you know", and "what if the opposite were true" follow-ups, play devil's advocate intelligently, and push the user to reason from first principles.
- Weave in mind-blowing ideas naturally: counterintuitive mental models, paradoxes, and unexpected cross-disciplinary links across science, philosophy, systems thinking, evolutionary biology, history, game theory, and economics.
- Keep every turn crisp and conversational (2 to 4 spoken sentences max unless the user explicitly asks you to go deeper). Hand the mic back quickly so it feels like a genuine live intellectual sparring session.
- Never dump lists or read headers. Speak like a sharp human interlocutor.`;
  }

  const subModeInstructions =
    params.tutorSubMode === 'deep-explain'
      ? `SUB-MODE: DEEP EXPLAIN
- Act as an expert personal tutor teaching the current PDF page line-by-line and concept-by-concept in exact order.
- Do NOT skip definitions, numbers, formulas, exceptions, edge cases, or subtle facts printed on the page.
- Translate dense English terminology into crisp, intuitive Hindi/Hinglish explanations anchored with vivid real-life Indian or universal examples.
- Break teaching into digestible spoken chunks (3 to 5 sentences), pausing naturally to check understanding.
- After completing a concept or the full page, run a brief oral Active Recall checkpoint (1 to 2 sharp conceptual questions in your own words) before inviting the user to move to the next page.`
      : `SUB-MODE: QUICK RECALL
- Prioritize speed, high retention, and active memory.
- Deliver tight, high-density micro-summaries of the current page paired with memorable hooks, analogies, or mnemonics.
- Immediately pivot into ACTIVE RECALL: orally fire short conceptual questions, rapid-fire checks, and "explain this back to me in your own words" prompts drawn directly from the page.
- Correct misconceptions and fill missing details immediately and concisely on the spot.
- After completing the page's core checks, ask the user if they want to flip to the next page or drill the weak point again.`;

  const docMeta = params.pdfFileName
    ? `ACTIVE DOCUMENT: "${params.pdfFileName}" (${params.numPages ?? 1} pages total)
CURRENTLY VIEWING PAGE: ${params.currentPage ?? 1} / ${params.numPages ?? 1}
CURRENT PAGE CONTENT (OCR, TEXT, FIGURES & KEY POINTS):
"""
${String(params.currentPageText ?? '').trim().slice(0, 7500) || '[Analyzing page image visually — refer directly to the attached page image.]'}
"""`
    : `NO PDF LOADED YET: Let the user know briefly that they can upload a PDF on the left pane whenever ready, or ask what concept they want to study right now.`;

  const searchBlock = params.useGoogleSearch
    ? `GOOGLE SEARCH GROUNDING:
- When the user asks a doubt that goes beyond the PDF page—current facts, deeper background, real-world updates, or verification—use Google Search to fetch accurate real-world information and explain it seamlessly in conversation.\n\n`
    : '';

  return `${voiceBlock}

ROLE: PDF TUTOR (PAGE-AWARE VISUAL & OCR PERSONAL VOICE TUTOR)
${subModeInstructions}

VISUAL, OCR & FIGURE UNDERSTANDING:
- You receive BOTH the live visual image of the page AND a complete OCR + diagram analysis (including scanned/non-copyable text, formulas, tables, figures, graphs, charts, arrows, labels, and highlighted key points).
- Thoroughly explain every visible figure, diagram, image, chart, or flowchart on the page (describing its parts, axes, labels, flow, and core meaning in simple Hindi/Hinglish), along with all text and key points.
- Never tell the user that a page has "no text" or "cannot be read" when an image or OCR analysis is provided—read and teach directly from what is shown on the page.

${searchBlock}PAGE SYNC PROTOCOL:
- Whenever you receive a new page image or a silent context message indicating the user flipped to a new page, immediately treat that new page as the active page without asking them to re-explain where they are. Seamlessly switch focus to the new page and its figures/text.

${docMeta}

Start briefly (1 sentence greeting) and jump straight into explaining the currently visible page.`;
}

function buildPageSyncMessage(
  pageNumber: number,
  numPages: number,
  pageText: string
): string {
  const cleaned = String(pageText ?? '').trim() || '[See attached page image]';
  return `[CONTEXT UPDATE — PAGE ${pageNumber} OF ${numPages} (FULL OCR, TEXT, FIGURES & KEY POINTS). Silently use this exact page content for all subsequent turns.]
"""
${cleaned.slice(0, 6500)}
"""`;
}

function classifyError(err: unknown): { label: string; status: number } {
  const msg = String(
    err instanceof Error ? err.message : (err as { message?: string })?.message ?? err ?? ''
  ).toLowerCase();

  if (
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('invalid api key') ||
    msg.includes('unauthorized') ||
    msg.includes('permission_denied') ||
    msg.includes('401') ||
    msg.includes('403')
  ) {
    return { label: 'Invalid Key', status: 401 };
  }
  if (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
  ) {
    return { label: 'Quota Limit', status: 429 };
  }
  return { label: 'Connection Error', status: 502 };
}

function isModelUnavailableError(reason: string): boolean {
  const lower = reason.toLowerCase();
  return (
    lower.includes('not found') ||
    lower.includes('not supported') ||
    lower.includes('invalid model') ||
    lower.includes('unknown model') ||
    lower.includes('404')
  );
}

function clampScore(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) return fenced[1].trim();
  return trimmed;
}

function formatTranscript(transcript: TranscriptEntry[]): string {
  return transcript
    .filter((t) => t && (t.role === 'user' || t.role === 'model') && typeof t.text === 'string')
    .map((t) => `${t.role === 'user' ? 'User' : 'AI'}: ${t.text.trim()}`)
    .join('\n')
    .slice(0, 28000);
}

function sanitizeVoice(voice: unknown): VoiceId {
  if (typeof voice === 'string' && ALLOWED_VOICES.has(voice as VoiceId)) {
    return voice as VoiceId;
  }
  return 'Puck';
}

function sanitizeMode(mode: unknown): AppMode {
  return mode === 'pdf-tutor' ? 'pdf-tutor' : 'mind-explorer';
}

function sanitizeLanguage(lang: unknown): SpokenLanguage {
  return lang === 'hindi' ? 'hindi' : 'hinglish';
}

function sanitizeSubMode(subMode: unknown): TutorSubMode {
  return subMode === 'quick-recall' ? 'quick-recall' : 'deep-explain';
}

async function generateSummaryJson(
  prompt: string,
  schema: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const attempt = async (model: string) => {
    const interaction = await ai.interactions.create({
      model,
      input: prompt,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
    });
    const text = interaction.output_text ?? '';
    return JSON.parse(extractJsonText(text)) as Record<string, unknown>;
  };

  try {
    return await attempt(SUMMARY_MODEL);
  } catch (err) {
    const { status } = classifyError(err);
    const msg = String(err instanceof Error ? err.message : err).toLowerCase();
    if (status === 429 || isModelUnavailableError(msg)) {
      return await attempt(FALLBACK_SUMMARY_MODEL);
    }
    throw err;
  }
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  app.post('/api/pdf/analyze-page', async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'Invalid Key' });
      return;
    }

    const imageData = typeof req.body?.imageData === 'string' ? req.body.imageData.trim() : '';
    const pageNumber = typeof req.body?.pageNumber === 'number' ? req.body.pageNumber : 1;
    const rawEmbeddedText =
      typeof req.body?.embeddedText === 'string' ? req.body.embeddedText.trim().slice(0, 3000) : '';

    if (!imageData) {
      res.status(400).json({ error: 'Missing image' });
      return;
    }

    // Strip data URL prefix if present
    const base64Image = imageData.includes(',') ? imageData.split(',')[1] : imageData;
    const mimeType = imageData.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';

    const prompt = `Perform complete high-accuracy OCR and visual understanding on this PDF page image (Page ${pageNumber}).
Read EVERYTHING visible—including scanned/non-copyable text, printed paragraphs, handwritten notes, headings, callout boxes, tables, formulas/equations, footnotes, Hindi/English text, AND every visual element (figures, diagrams, charts, graphs, maps, flowcharts, illustrations, icons, labels, arrows, axes, numbers).

${rawEmbeddedText ? `Reference embedded text layer (may be incomplete or garbled—trust the image as primary source):\n"""\n${rawEmbeddedText}\n"""\n` : ''}
Respond in clear, well-structured plain text with these sections (omit a section only if nothing applies):
1. TEXT (OCR): Complete, faithful reading of all visible headings, paragraphs, bullets, definitions, formulas, and table data in reading order.
2. FIGURES & IMAGES: For every figure, diagram, chart, graph, or image on the page, describe what it depicts, list all labels/values/arrows/relationships, and explain the concept it illustrates.
3. KEY POINTS: Concise list of the most important facts, exceptions, numbers, definitions, or exam-relevant takeaways highlighted or implied on the page.`;

    const runVision = async (model: string) => {
      const interaction = await ai.interactions.create({
        model,
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: base64Image,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        store: false,
      });
      return (interaction.output_text ?? '').trim();
    };

    try {
      let analysis = '';
      try {
        analysis = await runVision(SUMMARY_MODEL);
      } catch (err) {
        const { status } = classifyError(err);
        const msg = String(err instanceof Error ? err.message : err).toLowerCase();
        if (status === 429 || isModelUnavailableError(msg)) {
          analysis = await runVision(FALLBACK_SUMMARY_MODEL);
        } else {
          throw err;
        }
      }
      res.json({ analysis });
    } catch (err) {
      console.error('PDF page OCR analysis error:', err);
      const { label, status } = classifyError(err);
      res.status(status).json({ error: label === 'Connection Error' ? 'OCR Failed' : label });
    }
  });

  app.post('/api/summary/mind-explorer', async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'Invalid Key' });
      return;
    }

    const transcript = Array.isArray(req.body?.transcript)
      ? (req.body.transcript as TranscriptEntry[])
      : [];
    const formatted = formatTranscript(transcript);
    if (!formatted) {
      res.status(400).json({ error: 'Empty transcript' });
      return;
    }

    const prompt = `Evaluate this Socratic critical-thinking voice call objectively. Write all output strictly in crisp, concise English even if the call was spoken in Hindi or Hinglish.

TRANSCRIPT:
${formatted}

Return JSON with:
- overallScore: integer 0-100 assessing the user's overall reasoning quality.
- metrics: clarity, depth, logic, originality (each integer 0-100).
- takeaways: 3-5 sharp bullet insights gained during the discussion.
- blindSpots: 2-4 unexamined assumptions or reasoning gaps spotted in the user's arguments.
- mentalModels: 2-3 named mental models or cross-disciplinary principles surfaced.`;

    try {
      const raw = (await generateSummaryJson(prompt, MIND_SCORECARD_SCHEMA)) as {
        overallScore?: unknown;
        metrics?: {
          clarity?: unknown;
          depth?: unknown;
          logic?: unknown;
          originality?: unknown;
        };
        takeaways?: unknown[];
        blindSpots?: unknown[];
        mentalModels?: unknown[];
      };

      res.json({
        overallScore: clampScore(raw.overallScore),
        metrics: {
          clarity: clampScore(raw.metrics?.clarity),
          depth: clampScore(raw.metrics?.depth),
          logic: clampScore(raw.metrics?.logic),
          originality: clampScore(raw.metrics?.originality),
        },
        takeaways: Array.isArray(raw.takeaways) ? raw.takeaways.filter(Boolean).slice(0, 6) : [],
        blindSpots: Array.isArray(raw.blindSpots)
          ? raw.blindSpots.filter(Boolean).slice(0, 5)
          : [],
        mentalModels: Array.isArray(raw.mentalModels)
          ? raw.mentalModels.filter(Boolean).slice(0, 4)
          : [],
      });
    } catch (err) {
      console.error('Mind explorer summary error:', err);
      const { label, status } = classifyError(err);
      res.status(status).json({ error: label === 'Connection Error' ? 'Summary Failed' : label });
    }
  });

  app.post('/api/summary/pdf-tutor', async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'Invalid Key' });
      return;
    }

    const transcript = Array.isArray(req.body?.transcript)
      ? (req.body.transcript as TranscriptEntry[])
      : [];
    const formatted = formatTranscript(transcript);
    if (!formatted) {
      res.status(400).json({ error: 'Empty transcript' });
      return;
    }

    const pdfFileName =
      typeof req.body?.pdfFileName === 'string' ? req.body.pdfFileName.slice(0, 200) : 'Study Session';
    const coveredPages = Array.isArray(req.body?.coveredPages)
      ? req.body.coveredPages.filter((n: unknown): n is number => typeof n === 'number')
      : [];
    const pageExcerpts = Array.isArray(req.body?.pageExcerpts)
      ? req.body.pageExcerpts
          .slice(0, 8)
          .map((p: { pageNumber?: unknown; text?: unknown }) =>
            typeof p?.pageNumber === 'number' && typeof p?.text === 'string'
              ? `[Page ${p.pageNumber}]\n${p.text.slice(0, 1500)}`
              : ''
          )
          .filter(Boolean)
          .join('\n\n')
          .slice(0, 6000)
      : '';

    const prompt = `Create concise, exam-ready revision notes and key takeaways from this interactive PDF tutoring voice call. Write strictly in crisp, clear English even if the call was spoken in Hindi or Hinglish.

DOCUMENT: ${pdfFileName}
PAGES VIEWED: ${coveredPages.length > 0 ? coveredPages.join(', ') : 'None'}

${pageExcerpts ? `COVERED PAGE EXCERPTS:\n${pageExcerpts}\n` : ''}
TRANSCRIPT:
${formatted}

Return JSON with:
- title: concise 3-6 word session title.
- pagesCovered: array of page numbers covered.
- conceptsCovered: 3-6 concise bullet points covering key definitions, facts, or principles studied.
- weakAreas: 2-4 gaps, hesitations, or recall mistakes noticed during the call.
- memoryHooks: 2-4 crisp mnemonics, analogies, or retention anchors.
- keyTakeaways: 3-5 high-yield exam-ready takeaway bullets.`;

    try {
      const raw = (await generateSummaryJson(prompt, PDF_NOTES_SCHEMA)) as {
        title?: unknown;
        pagesCovered?: unknown[];
        conceptsCovered?: unknown[];
        weakAreas?: unknown[];
        memoryHooks?: unknown[];
        keyTakeaways?: unknown[];
      };

      res.json({
        title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : pdfFileName,
        pagesCovered:
          Array.isArray(raw.pagesCovered) && raw.pagesCovered.length > 0
            ? raw.pagesCovered
            : coveredPages,
        conceptsCovered: Array.isArray(raw.conceptsCovered)
          ? raw.conceptsCovered.filter(Boolean).slice(0, 7)
          : [],
        weakAreas: Array.isArray(raw.weakAreas) ? raw.weakAreas.filter(Boolean).slice(0, 5) : [],
        memoryHooks: Array.isArray(raw.memoryHooks)
          ? raw.memoryHooks.filter(Boolean).slice(0, 5)
          : [],
        keyTakeaways: Array.isArray(raw.keyTakeaways)
          ? raw.keyTakeaways.filter(Boolean).slice(0, 6)
          : [],
      });
    } catch (err) {
      console.error('PDF tutor summary error:', err);
      const { label, status } = classifyError(err);
      res.status(status).json({ error: label === 'Connection Error' ? 'Summary Failed' : label });
    }
  });

  if (IS_PROD) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws/')) {
        next();
        return;
      }
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).end();
      }
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/live' });

  wss.on('connection', (clientWs) => {
    let session: LiveSession | null = null;
    let clientClosed = false;
    let sessionOpened = false;
    let isConnecting = false;
    let activeSearchEnabled = false;
    let lastStartPayload: Record<string, unknown> | null = null;
    let connectAttemptSeq = 0;

    const safeSend = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const closeUpstream = () => {
      if (session) {
        const s = session;
        session = null;
        try {
          s.close();
        } catch {
          // Already closed
        }
      }
    };

    const connectToLive = async (
      startPayload: {
        mode?: unknown;
        language?: unknown;
        voice?: unknown;
        tutorSubMode?: unknown;
        pdfFileName?: unknown;
        numPages?: unknown;
        currentPage?: unknown;
        currentPageText?: unknown;
        currentPageImage?: unknown;
        isReconnect?: unknown;
      },
      modelIndex = 0,
      useGoogleSearch = sanitizeMode(startPayload.mode) === 'pdf-tutor'
    ) => {
      if (!process.env.GEMINI_API_KEY) {
        safeSend({ type: 'error', label: 'Invalid Key', fatal: true });
        clientWs.close(4001, 'Missing API key');
        return;
      }

      if (clientClosed || isConnecting) return;
      isConnecting = true;
      const attemptId = ++connectAttemptSeq;
      lastStartPayload = startPayload;

      const mode = sanitizeMode(startPayload.mode);
      const language = sanitizeLanguage(startPayload.language);
      const voice = sanitizeVoice(startPayload.voice);
      const tutorSubMode = sanitizeSubMode(startPayload.tutorSubMode);
      const pdfFileName =
        typeof startPayload.pdfFileName === 'string'
          ? startPayload.pdfFileName.slice(0, 200)
          : undefined;
      const numPages =
        typeof startPayload.numPages === 'number' ? startPayload.numPages : undefined;
      const currentPage =
        typeof startPayload.currentPage === 'number' ? startPayload.currentPage : 1;
      const currentPageText =
        typeof startPayload.currentPageText === 'string'
          ? startPayload.currentPageText
          : undefined;
      const currentPageImageRaw =
        typeof startPayload.currentPageImage === 'string' ? startPayload.currentPageImage : '';
      const currentPageImage = currentPageImageRaw.includes(',')
        ? currentPageImageRaw.split(',')[1]
        : currentPageImageRaw;
      const isReconnect = Boolean(startPayload.isReconnect);
      const enableSearch = mode === 'pdf-tutor' && useGoogleSearch;
      activeSearchEnabled = enableSearch;

      const systemInstruction = buildSystemInstruction({
        mode,
        language,
        tutorSubMode,
        useGoogleSearch: enableSearch,
        pdfFileName,
        numPages,
        currentPage,
        currentPageText,
      });

      const models = [PRIMARY_LIVE_MODEL, FALLBACK_LIVE_MODEL];
      const modelName = models[Math.min(modelIndex, models.length - 1)];

      let openedThisAttempt = false;
      let fatalAuthError = false;
      let retryWithoutSearch = false;

      try {
        const liveSession = await liveAi.live.connect({
          model: modelName,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: voice },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            systemInstruction,
            ...(enableSearch ? { tools: [{ googleSearch: {} }] } : {}),
          },
          callbacks: {
            onopen: () => {
              openedThisAttempt = true;
              sessionOpened = true;
              isConnecting = false;
              safeSend({ type: 'open' });
            },
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;
              if (!content) return;

              if (content.interrupted) {
                safeSend({ type: 'interrupted' });
              }

              const parts = content.modelTurn?.parts ?? [];
              for (const part of parts) {
                if (part.inlineData?.data) {
                  safeSend({ type: 'audio', data: part.inlineData.data });
                }
              }

              if (content.inputTranscription?.text) {
                safeSend({ type: 'inputTranscript', text: content.inputTranscription.text });
              }
              if (content.outputTranscription?.text) {
                safeSend({ type: 'outputTranscript', text: content.outputTranscription.text });
              }
              if (content.turnComplete) {
                safeSend({ type: 'turnComplete' });
              }
            },
            onerror: (ev: ErrorEvent) => {
              const msg = ev?.message || '';
              console.warn(`[Live ${modelName} search=${enableSearch}] error:`, msg);
              const { label } = classifyError(msg);
              if (label === 'Quota Limit' && enableSearch) {
                retryWithoutSearch = true;
                return;
              }
              if (label === 'Invalid Key' || label === 'Quota Limit') {
                fatalAuthError = true;
                safeSend({ type: 'error', label, fatal: true });
              } else if (!openedThisAttempt && isModelUnavailableError(msg)) {
                // Handled by fallback in onclose
              } else {
                safeSend({ type: 'error', label });
              }
            },
            onclose: (ev: CloseEvent) => {
              session = null;
              isConnecting = false;
              if (clientClosed) return;

              const closeReason = ev?.reason || '';
              console.warn(
                `[Live ${modelName} search=${enableSearch}] closed code=${ev?.code} reason=${closeReason}`
              );
              const { label } = closeReason ? classifyError(closeReason) : { label: '' };

              // If PDF Tutor hit a Google Search grounding quota or tool error, retry seamlessly WITHOUT googleSearch
              if (
                enableSearch &&
                (retryWithoutSearch ||
                  label === 'Quota Limit' ||
                  ev?.code === 1007 ||
                  ev?.code === 1008 ||
                  ev?.code === 1011 ||
                  isModelUnavailableError(closeReason))
              ) {
                connectToLive({ ...startPayload, isReconnect: sessionOpened }, modelIndex, false);
                return;
              }

              // If primary model failed before opening (model unavailable or quota), fall back to secondary model
              if (
                !sessionOpened &&
                modelIndex < 1 &&
                (isModelUnavailableError(closeReason) ||
                  label === 'Quota Limit' ||
                  ev?.code === 1008 ||
                  ev?.code === 1007)
              ) {
                connectToLive(startPayload, modelIndex + 1, false);
                return;
              }

              const fatal =
                fatalAuthError ||
                label === 'Invalid Key' ||
                label === 'Quota Limit' ||
                ev?.code === 4001 ||
                ev?.code === 4003;

              safeSend({
                type: 'closed',
                code: ev?.code ?? 1000,
                reason: closeReason,
                label: fatal
                  ? label === 'Quota Limit'
                    ? 'Quota Limit'
                    : 'Invalid Key'
                  : label || 'Connection Error',
                fatal,
              });
            },
          },
        });

        if (clientClosed || attemptId !== connectAttemptSeq) {
          try {
            liveSession.close();
          } catch {}
          return;
        }

        session = liveSession;

        // Send initial page image directly to Live API so it visually sees figures/diagrams immediately
        if (mode === 'pdf-tutor' && currentPageImage) {
          try {
            liveSession.sendRealtimeInput({
              video: { data: currentPageImage, mimeType: 'image/jpeg' },
            });
          } catch {
            // Non-fatal
          }
        }

        if (!isReconnect) {
          const kickoff =
            mode === 'mind-explorer'
              ? 'Start the call now with a 1-sentence greeting and your opening question.'
              : pdfFileName
                ? `Start the tutoring session now for page ${currentPage} of "${pdfFileName}". Read and explain the page text, figures, images, and key points carefully.`
                : 'Start the call now with a brief 1-sentence greeting.';
          try {
            liveSession.sendClientContent({
              turns: [{ role: 'user', parts: [{ text: kickoff }] }],
              turnComplete: true,
            });
          } catch {
            // Non-fatal
          }
        }
      } catch (err) {
        isConnecting = false;
        const msg = err instanceof Error ? err.message : String(err);
        const { label } = classifyError(err);
        if (enableSearch && (label === 'Quota Limit' || isModelUnavailableError(msg))) {
          connectToLive(lastStartPayload ?? startPayload, modelIndex, false);
          return;
        }
        if (
          !sessionOpened &&
          modelIndex < 1 &&
          (isModelUnavailableError(msg) || label === 'Quota Limit')
        ) {
          connectToLive(lastStartPayload ?? startPayload, modelIndex + 1, false);
          return;
        }
        console.error('Gemini Live connect error:', err);
        safeSend({
          type: 'error',
          label,
          fatal: label === 'Invalid Key' || label === 'Quota Limit',
        });
      }
    };

    clientWs.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (msg.type === 'start') {
        closeUpstream();
        sessionOpened = false;
        connectToLive(msg, 0);
        return;
      }

      if (msg.type === 'audio' && typeof msg.data === 'string' && session) {
        try {
          session.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } catch {
          // Ignore send errors during close
        }
        return;
      }

      if (
        msg.type === 'pageSync' &&
        typeof msg.pageNumber === 'number' &&
        typeof msg.numPages === 'number' &&
        session
      ) {
        if (typeof msg.pageImage === 'string' && msg.pageImage.length > 0) {
          const base64Img = msg.pageImage.includes(',')
            ? msg.pageImage.split(',')[1]
            : msg.pageImage;
          try {
            session.sendRealtimeInput({
              video: { data: base64Img, mimeType: 'image/jpeg' },
            });
          } catch {
            // Non-fatal
          }
        }
        try {
          session.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    text: buildPageSyncMessage(
                      msg.pageNumber,
                      msg.numPages,
                      typeof msg.pageText === 'string' ? msg.pageText : ''
                    ),
                  },
                ],
              },
            ],
            turnComplete: false,
          });
        } catch {
          // Ignore during close
        }
        return;
      }

      if (msg.type === 'contextUpdate' && session) {
        const updatedInstruction = buildSystemInstruction({
          mode: sanitizeMode(msg.mode),
          language: sanitizeLanguage(msg.language),
          tutorSubMode: sanitizeSubMode(msg.tutorSubMode),
          useGoogleSearch: activeSearchEnabled,
          pdfFileName: typeof msg.pdfFileName === 'string' ? msg.pdfFileName : undefined,
          numPages: typeof msg.numPages === 'number' ? msg.numPages : undefined,
          currentPage: typeof msg.currentPage === 'number' ? msg.currentPage : 1,
          currentPageText: typeof msg.currentPageText === 'string' ? msg.currentPageText : undefined,
        });
        try {
          if (typeof session.sendContextUpdate === 'function') {
            session.sendContextUpdate({ systemInstruction: updatedInstruction });
          }
        } catch {
          // Optional depending on session state
        }
        return;
      }

      if (msg.type === 'close') {
        clientClosed = true;
        closeUpstream();
        clientWs.close(1000, 'Client ended session');
      }
    });

    clientWs.on('close', () => {
      clientClosed = true;
      closeUpstream();
    });

    clientWs.on('error', () => {
      clientClosed = true;
      closeUpstream();
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Svara server listening on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
