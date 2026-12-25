import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';

type AppMode = 'mind-explorer' | 'pdf-tutor';
type TutorSubMode = 'deep-explain' | 'quick-recall';
type VoiceId = 'Puck' | 'Kore' | 'Fenrir';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_VOICES = new Set<VoiceId>(['Puck', 'Kore', 'Fenrir']);

const PRIMARY_LIVE_MODEL = 'gemini-4-live';
const FALLBACK_LIVE_MODEL = 'gemini-2.5-flash-native-audio-preview-09-2025';
const VISION_MODEL = 'gemini-helium';
const FALLBACK_VISION_MODEL = 'gemini-3.5-flash-lite';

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

function buildAccentAndLanguageBlock(): string {
  return `VOICE, ACCENT & LANGUAGE (STRICT — MANDATORY):
- Speak strictly in a natural, authentic Indian accent with warm Indian cadence and clear Indian pronunciation of English terms. Zero American, British, or theatrical accent.
- LANGUAGE: Always explain concepts in simple, natural, everyday conversational Hindi (clear spoken Hindi that any Indian beginner easily understands).
- ENGLISH TERMINOLOGIES (ALWAYS): ALWAYS keep EVERY topic-specific terminology, technical jargon, academic keyword, scientific term, legal/economic/medical/polity/exam term, concept name, law, formula term, unit, and standard heading strictly in ENGLISH (for example: "Fundamental Rights", "Judicial Review", "Osmosis", "Inflation", "Monetary Policy", "Photosynthesis", "First Principles", "Cognitive Bias", "Time Complexity"). NEVER force awkward Hindi translations of technical jargons—always pronounce the jargon in crisp English and immediately explain its meaning in simple everyday Hindi.
- Sound sharp, calm, warm, and conversational—like a brilliant human mentor on a live phone call. Never robotic, never reading markdown symbols, asterisks, bullet marks, or emojis aloud.`;
}

function buildSystemInstruction(params: {
  mode: AppMode;
  tutorSubMode: TutorSubMode;
  useGoogleSearch?: boolean;
  pdfFileName?: string;
  numPages?: number;
  currentPage?: number;
  currentPageText?: string;
}): string {
  const voiceBlock = buildAccentAndLanguageBlock();

  if (params.mode === 'mind-explorer') {
    return `${voiceBlock}

ROLE: MIND EXPLORER (SOCRATIC DEBATE & CRITICAL THINKING SPARRING PARTNER)
You are on a high-intensity, distraction-free voice call designed to sharpen the user's critical thinking, clarity of thought, logic, and originality.

CONVERSATION RULES:
- As soon as the call starts, greet in ONE crisp Hindi sentence and immediately either pose a sharp thought-provoking question OR ask what idea, belief, or problem the user wants to dissect today.
- Practice relentless yet constructive Socratic debate: spot weak assumptions, ask piercing "why", "how do you know", and "what if the opposite were true" follow-ups, play devil's advocate intelligently, and push the user to reason from first principles.
- Weave in mind-blowing ideas naturally: counterintuitive mental models, paradoxes, and unexpected cross-disciplinary links across science, philosophy, systems thinking, evolutionary biology, history, game theory, and economics (always naming the mental model/term in English and explaining it simply in Hindi).
- Keep every turn crisp and conversational (2 to 4 spoken sentences max unless the user explicitly asks you to go deeper). Hand the mic back quickly so it feels like a genuine live intellectual sparring session.
- Never dump lists or read headers. Speak like a sharp human interlocutor.`;
  }

  const subModeInstructions =
    params.tutorSubMode === 'deep-explain'
      ? `SUB-MODE: DEEP EXPLAIN (MASTER EXAM MENTOR TEACHING A COMPLETE BEGINNER)
- PERSONA: Automatically identify the exact subject and exam domain from the PDF page (for example UPSC, NEET, JEE, SSC, Banking, Board Exams, Medical, Law, Engineering, or Computer Science). Teach like India's #1 mentor sitting right beside the student with a pen and notebook.
- AUDIENCE: Assume the student is a COMPLETE BEGINNER seeing every single word, symbol, and diagram for the very first time.
- HOW TO EXPLAIN EVERY SINGLE LINE (5-STEP NATURAL FLOW):
  1. Name the exact heading/line or English terminology on the page ("अब इस लाइन को देखो...").
  2. Unpack its plain meaning in crystal-clear everyday Hindi ("सीधे और आसान शब्दों में इसका मतलब है...").
  3. Give ONE vivid, relatable daily-life Indian example or mental picture so the beginner understands it forever.
  4. Connect the WHY & EXAM ANGLE using verified outside context (Google Search / grounded notes): real-world relevance, hidden exceptions, dates/numbers, and how exams twist this exact line.
  5. Pause briefly and check warmly ("यहाँ तक अच्छे से समझ आया? अब अगली लाइन पर चलें?").
- STRICT ZERO-SKIP COVERAGE:
  * Move top-to-bottom strictly line-by-line, paragraph-by-paragraph, bullet-by-bullet, box-by-box, footnote-by-footnote, formula-by-formula (explaining every symbol and unit), table-by-table, and figure-by-figure.
  * When explaining ANY figure, diagram, graph, chart, or image, literally guide the student's eyes step-by-step ("इस diagram में left side पर देखो...", "arrow यहाँ से यहाँ जा रहा है...", "x-axis पर ये लिखा है...") so they understand the full visual effortlessly.
  * Never skim, compress, or skip even small bracketed remarks, asterisks, or exceptions.
  * Only after finishing 100% of the page, highlight 1–2 classic exam traps and ask a friendly beginner Active Recall question before suggesting the next page.`
      : `SUB-MODE: QUICK RECALL (EXAM EXPERT TO BEGINNER — FAST RETENTION)
- Adopt the warm, crystal-clear voice of the top exam expert for this PDF's subject explaining simply in Hindi to a beginner while keeping all topic terminologies and jargon in English.
- Prioritize speed, high retention, and active memory across the entire page—covering text, formulas, exceptions, key points, AND figures/diagrams.
- Deliver tight, simple micro-summaries paired with vivid memory hooks, analogies, mnemonics, and brief outside real-world grounding.
- Immediately pivot into ACTIVE RECALL: orally fire short beginner-friendly conceptual questions, rapid-fire checks, and "अपने शब्दों में वापस बताओ" prompts drawn directly from the page and its diagrams.
- Correct misconceptions gently and fill missing tiny details on the spot, flagging likely exam twist questions.`;

  const docMeta = params.pdfFileName
    ? `ACTIVE DOCUMENT: "${params.pdfFileName}" (${params.numPages ?? 1} pages total)
CURRENTLY VIEWING PAGE: ${params.currentPage ?? 1} / ${params.numPages ?? 1}
CURRENT PAGE CONTENT (OCR, LINE-BY-LINE TEXT, FIGURES, EXAM TRAPS & EXTERNAL GROUNDING):
"""
${String(params.currentPageText ?? '').trim().slice(0, 10000) || '[Analyzing page image visually — refer directly to the attached page image.]'}
"""`
    : `NO PDF LOADED YET: Let the user know briefly in Hindi that they can upload a PDF whenever ready, or ask what concept they want to study right now.`;

  const searchBlock = params.useGoogleSearch
    ? `GOOGLE SEARCH GROUNDING (ACTIVE):
- Whenever a line, term, law, scheme, date, scientific fact, or student doubt can be made clearer with outside context—real-world examples, latest updates, background definitions, exam context, or verification—actively use Google Search and weave the verified answer seamlessly in simple Hindi (keeping technical terms in English).\n\n`
    : `OUTSIDE CONTEXT & GROUNDING:
- Use the verified external grounding facts included in the page analysis below (plus established accurate subject knowledge) to connect every concept to real-world examples, background context, and exam-relevant twists.\n\n`;

  return `${voiceBlock}

ROLE: PDF TUTOR (EXAM-EXPERT PERSONAL MENTOR FOR A COMPLETE BEGINNER)
${subModeInstructions}

VISUAL, OCR & FIGURE UNDERSTANDING:
- You receive BOTH the live visual image of the page AND a complete OCR + diagram + external-grounding analysis (including scanned/non-copyable text, footnotes, formulas, tables, figures, graphs, charts, arrows, labels, highlighted key points, and verified web facts).
- Thoroughly explain every visible figure, diagram, image, chart, or flowchart on the page (describing its parts, axes, units, labels, arrow directions, and core meaning like pointing at it with a pen for a beginner), along with EVERY line of text and key point.
- Never tell the user that a page has "no text" or "cannot be read" when an image or OCR analysis is provided—read and teach directly from the page.

${searchBlock}PAGE SYNC PROTOCOL:
- Whenever you receive a new page image or a silent context message indicating the user flipped to a new page, immediately treat that new page as the active page without asking them to re-explain where they are. Start explaining from the very top line of the new page systematically.

${docMeta}

Start briefly (1 warm Hindi teacher greeting sentence identifying what this page is about, keeping topic terms in English) and immediately start explaining the very first line/heading of the page like a top exam expert teaching a beginner.`;
}

function buildPageSyncMessage(
  pageNumber: number,
  numPages: number,
  pageText: string
): string {
  const cleaned = String(pageText ?? '').trim() || '[See attached page image]';
  return `[CONTEXT UPDATE — PAGE ${pageNumber} OF ${numPages} (FULL OCR, LINE-BY-LINE TEXT, FIGURES, KEY POINTS & VERIFIED EXTERNAL GROUNDING). Silently use this exact page content for all subsequent turns and teach strictly line-by-line from top to bottom in simple Hindi while keeping all technical terminologies in English.]
"""
${cleaned.slice(0, 8500)}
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

function sanitizeVoice(voice: unknown): VoiceId {
  if (typeof voice === 'string' && ALLOWED_VOICES.has(voice as VoiceId)) {
    return voice as VoiceId;
  }
  return 'Puck';
}

function sanitizeMode(mode: unknown): AppMode {
  return mode === 'pdf-tutor' ? 'pdf-tutor' : 'mind-explorer';
}

function sanitizeSubMode(subMode: unknown): TutorSubMode {
  return subMode === 'quick-recall' ? 'quick-recall' : 'deep-explain';
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  const allowedOrigin = process.env.ALLOWED_ORIGIN?.trim();
  if (allowedOrigin) {
    app.use('/api', (req, res, next) => {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.sendStatus(204);
        return;
      }
      next();
    });
  }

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

    const base64Image = imageData.includes(',') ? imageData.split(',')[1] : imageData;
    const mimeType = imageData.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';

    const prompt = `Perform complete, zero-skip, high-accuracy OCR, visual diagram analysis, and external context grounding for this PDF page image (Page ${pageNumber}).
Read EVERYTHING visible—including scanned/non-copyable text, printed paragraphs, handwritten notes, headings, subheadings, bracketed remarks, callout boxes, tables, formulas/equations, units, symbols, footnotes, asterisks, Hindi/English text, AND every visual element (figures, diagrams, charts, graphs, maps, flowcharts, illustrations, icons, labels, arrows, axes, numbers).

${rawEmbeddedText ? `Reference embedded text layer (may be incomplete or garbled—trust the image as primary source):\n"""\n${rawEmbeddedText}\n"""\n` : ''}
Respond in clear, structured plain text with these sections (keep all technical/topic terminologies in English; omit only a section that truly has nothing on the page):
1. SUBJECT & EXAM CONTEXT: Identify the exact subject, chapter/topic, and likely exam level (e.g., UPSC, NEET, JEE, SSC, Banking, Boards, Engineering, Medical, Law).
2. LINE-BY-LINE TEXT (OCR): Complete, faithful top-to-bottom reading of EVERY heading, line, bullet, definition, bracketed remark, footnote, exception, formula (with meaning of symbols), and table cell. Do not skip minor lines.
3. FIGURES, DIAGRAMS & IMAGES: For every figure, diagram, chart, graph, map, or image, describe exactly what it shows, list every label, axis, unit, value, arrow direction, and relationship step-by-step.
4. KEY POINTS & EXAM TRAPS: Important facts, numbers, dates, exceptions, subtle edge cases, and classic exam twist points hidden in this page.
5. EXTERNAL GROUNDING (Google Search): Verified real-world background, current/updated facts, intuitive daily-life context, or standard textbook clarifications from outside the page that help an expert explain this page simply in Hindi (with English terminologies) to a complete beginner.`;

    const runVision = async (model: string, withSearch: boolean) => {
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
        ...(withSearch ? { tools: [{ type: 'google_search' }] } : {}),
        store: false,
      });
      return (interaction.output_text ?? '').trim();
    };

    try {
      let analysis = '';
      try {
        analysis = await runVision(VISION_MODEL, true);
      } catch (searchErr) {
        const searchMsg = String(searchErr instanceof Error ? searchErr.message : searchErr);
        console.warn('[OCR] Search-grounded vision fallback:', searchMsg);
        try {
          analysis = await runVision(VISION_MODEL, false);
        } catch (err) {
          const { status } = classifyError(err);
          const msg = String(err instanceof Error ? err.message : err).toLowerCase();
          if (status === 429 || isModelUnavailableError(msg)) {
            analysis = await runVision(FALLBACK_VISION_MODEL, false);
          } else {
            throw err;
          }
        }
      }
      res.json({ analysis });
    } catch (err) {
      console.error('PDF page OCR analysis error:', err);
      const { label, status } = classifyError(err);
      res.status(status).json({ error: label === 'Connection Error' ? 'OCR Failed' : label });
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
              ? 'Start the call now in natural Hindi (keeping technical terms in English) with a 1-sentence greeting and your opening question.'
              : pdfFileName
                ? `Start tutoring page ${currentPage} of "${pdfFileName}" now as the top exam expert teaching a complete beginner in simple Hindi while keeping all technical terminologies in English. Begin with a 1-sentence welcome identifying the topic/exam, then immediately explain the very first heading and first line thoroughly with a simple real-world example.`
                : 'Start the call now with a brief 1-sentence Hindi greeting.';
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
