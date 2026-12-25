export type AppMode = 'mind-explorer' | 'pdf-tutor';
export type SpokenLanguage = 'hindi' | 'hinglish';
export type TutorSubMode = 'deep-explain' | 'quick-recall';
export type VoiceId = 'Puck' | 'Kore' | 'Fenrir';

export interface VoiceOption {
  id: VoiceId;
  label: string;
}

export const VOICE_OPTIONS: VoiceOption[] = [
  { id: 'Puck', label: 'Aarav' },
  { id: 'Kore', label: 'Ananya' },
  { id: 'Fenrir', label: 'Kabir' },
];

export type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'ended';

export type OrbVisualState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'muted'
  | 'reconnecting';

export interface TranscriptEntry {
  role: 'user' | 'model';
  text: string;
  timestamp: number;
}

export interface PdfPageData {
  pageNumber: number;
  text: string;
  ocrText?: string;
  analyzed?: boolean;
}

export interface PdfDocumentState {
  fileName: string;
  numPages: number;
  pages: PdfPageData[];
}

export interface MindScorecard {
  overallScore: number;
  metrics: {
    clarity: number;
    depth: number;
    logic: number;
    originality: number;
  };
  takeaways: string[];
  blindSpots: string[];
  mentalModels: string[];
}

export interface PdfRevisionNotes {
  title: string;
  pagesCovered: number[];
  conceptsCovered: string[];
  weakAreas: string[];
  memoryHooks: string[];
  keyTakeaways: string[];
}

export type SessionSummary =
  | { kind: 'mind-explorer'; data: MindScorecard }
  | { kind: 'pdf-tutor'; data: PdfRevisionNotes };
