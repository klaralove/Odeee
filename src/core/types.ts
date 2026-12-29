export type ParagraphKind =
  | 'heading'
  | 'paragraph'
  | 'list-item'
  | 'table'
  | 'code'
  | 'image';

export interface CourseParagraph {
  index: number; // 1-based paragraph number
  id: string; // stable DOM/source id
  kind: ParagraphKind;
  headingLevel?: number;
  headingContext?: string;
  pageNumber?: number;
  rawText: string;
  altOrCaption?: string;
  codeLanguage?: string;
  tableSummary?: string;
}

export type SourceType = 'website' | 'pdf' | 'epub';

export interface CourseSource {
  id: string; // normalized URL or file key (filename + size)
  title: string;
  type: SourceType;
  url?: string;
  isRemoteExtract?: boolean;
  fileName?: string;
  totalPages?: number;
  paragraphs: CourseParagraph[];
}

export type ReaderStatus =
  | 'idle'
  | 'listening'
  | 'reading'
  | 'searching'
  | 'expounding'
  | 'answering'
  | 'paused'
  | 'finished';

export interface LipSyncFrame {
  openness: number; // 0 to 1
  spread: number; // -1 (round "oo", low freq) to +1 (wide flat, high freq)
}

export type StudyLog = Record<string, number>; // YYYY-MM-DD -> minutes studied

export type TtsProviderPreference = 'auto' | 'fish' | 'gemini' | 'browser';

export interface ReaderSettings {
  speed: number; // 0.85 to 1.15
  volume: number; // 0 to 1
  voice: string; // Gemini voice id
  fishVoiceId: string; // Optional Fish Audio reference_id
  deviceVoice: string; // Browser SpeechSynthesis voice name or 'auto'
  ttsProvider: TtsProviderPreference;
  useAiCleaning: boolean;
  darkMode: boolean;
  micEnabled: boolean;
  serverBaseUrl: string;
}

export interface RelatedArticle {
  title: string;
  siteName: string;
  url: string;
  summary: string;
  isBestPick: boolean;
  bestPickReason?: string;
}

export interface ExpoundResult {
  paragraphIndex: number;
  question?: string;
  spokenAnswer: string;
  articles: RelatedArticle[];
  spokenArticlesSummary: string;
  webSearchQueries?: string[];
  grounded?: boolean;
}

export interface SavedNote {
  id: string;
  sourceId: string;
  sourceTitle: string;
  sourceUrl?: string;
  sourceType: SourceType;
  paragraphIndex: number;
  headingContext?: string;
  excerpt: string;
  createdAt: number;
}

export interface QuizQuestion {
  index: number;
  question: string;
  expectedAnswer: string;
  userAnswer?: string;
  correct?: boolean;
  feedback?: string;
}

export interface UnfinishedCourseEntry {
  id: string;
  title: string;
  type: SourceType;
  url?: string;
  fileName?: string;
  currentParagraph: number;
  totalParagraphs: number;
  updatedAt: number;
  completed?: boolean;
  finishedAt?: number;
}

export interface ServerHealth {
  ok: boolean;
  authRequired?: boolean;
  firebaseConfigured?: boolean;
  geminiConfigured: boolean;
  fishAudioConfigured?: boolean;
  fishAudioModel?: string;
  hasDefaultFishVoice?: boolean;
  cleanupModel: string;
  expoundModel: string;
  ttsModel: string;
  voiceStyle?: string;
}

export interface AssistantMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: number;
  source?: CourseSource;
  sourceId?: string;
  paragraphIndex?: number;
  articles?: RelatedArticle[];
  grounded?: boolean;
  needsSignIn?: boolean;
}

export interface QuizAttempt {
  id: string;
  sourceId: string;
  sourceTitle: string;
  score: number;
  total: number;
  completedAt: number;
}

export interface BookStudyEntry {
  sourceId: string;
  sourceTitle: string;
  minutes: number;
  lastStudiedAt: number;
}

export type ExploreTopicId =
  | 'law'
  | 'technology'
  | 'science'
  | 'philosophy'
  | 'literature'
  | 'history'
  | 'economics'
  | 'psychology';

export type ExploreItemKind = 'book' | 'paper' | 'essay';

export interface ExploreItem {
  id: string;
  kind: ExploreItemKind;
  title: string;
  author: string;
  year?: number;
  sourceName: string;
  summary: string;
  externalUrl: string;
  coverUrl?: string;
  subjectTags: string[];
  accentIndex: number;
  olKey?: string;
  wikiTitle?: string;
  archiveId?: string;
  readTimeLabel?: string;
}

export interface ExploreResponse {
  topic: ExploreTopicId;
  topicLabel: string;
  query: string;
  personalized: boolean;
  personalizedReason: string;
  detectedInterests: ExploreTopicId[];
  featured: ExploreItem | null;
  books: ExploreItem[];
  papers: ExploreItem[];
  essays: ExploreItem[];
  fetchedAt: number;
}

