export type LessonTopic = 'Daily' | 'AI' | 'EU' | 'Academic';

export type StepBit = 1 | 2 | 4 | 8;

export type StepKey = 'listen' | 'dictation' | 'shadowing' | 'speaking';

export interface LessonChoice {
  id: string;
  text: string;
}

export interface VariantQuestion {
  question: string;
  choices: LessonChoice[];
  correctId: string;
  evidenceSentence: number;
  explanationVi: string;
  hintVi: string;
}

export interface RawLessonSeed {
  id: string;
  title: string;
  topic: LessonTopic;
  sentences: string[];
  question: string;
  correct: string;
  distractor: string;
  evidenceSentence: number; // 1-indexed
  speakingPrompt: string;
  /** Careful Vietnamese explanation verified against the evidence sentence */
  explanationVi: string;
  /** Vietnamese hint shown after a wrong first attempt (never leaks full transcript) */
  hintVi: string;
  /** Verified reason why distractor is wrong */
  distractorReasonVi: string;
  /** Phrase-chunking guide for shadowing step (optional fallback splits naturally) */
  shadowChunks: string[];
  /** Optional targeted grammar/listening callout (e.g., 'used to' in es-03) */
  languageNotes?: Array<{
    phrase: string;
    sentenceIndex: number; // 1-indexed
    noteVi: string;
  }>;
  /** Optional speaking starter hints (only revealed on explicit user click AFTER trying) */
  speakingHintsVi: string[];
  /** Optional verified variant question for review mode */
  variantQuestion: {
    question: string;
    correct: string;
    distractor: string;
    evidenceSentence: number;
    explanationVi: string;
    hintVi: string;
  };
}

/** Public lesson payload sent to client before gist attempt is answered */
export interface PublicLesson {
  id: string;
  orderIndex: number;
  title: string;
  topic: LessonTopic;
  sentenceCount: number;
  /** Audio/TTS source metadata (never exposes text prematurely in step 1 UI) */
  sentences: string[];
  audioUrl: string | null;
  audioType: 'synthetic' | 'custom_file' | 'licensed_audio';
  question: string;
  choices: LessonChoice[];
  evidenceSentence: number;
  speakingPrompt: string;
  shadowChunks: string[];
  speakingHintsVi: string[];
  languageNotes: Array<{
    phrase: string;
    sentenceIndex: number;
    noteVi: string;
  }>;
  /** Variant question for review mode (choices shuffled, no correctId leaked) */
  variantQuestion: {
    question: string;
    choices: LessonChoice[];
    evidenceSentence: number;
  };
}

export interface GistCheckResult {
  correct: boolean;
  isFirstAttempt: boolean;
  hintVi?: string;
  evidenceSentence?: number;
  evidenceText?: string;
  explanationVi?: string;
  distractorReasonVi?: string;
  correctChoiceId?: string;
}

export interface DictationTokenDiff {
  op: 'equal' | 'missing' | 'extra' | 'substitute';
  expected?: string;
  actual?: string;
  expectedIndex?: number;
  actualIndex?: number;
}

export interface DictationResult {
  tokens: DictationTokenDiff[];
  expectedCount: number;
  actualCount: number;
  substitutions: number;
  missing: number;
  extra: number;
  wer: number; // (sub + del + ins) / refCount; can exceed 1 (100%)
  werPercent: number;
  hasDuplicateIssue: boolean;
  hasOrderIssue: boolean;
  missingWords: string[];
  triggeredNotes: Array<{
    phrase: string;
    sentenceIndex: number;
    noteVi: string;
  }>;
}

export interface ReminderSlotConfig {
  enabled: boolean;
  time: string; // HH:mm in user's local timezone
}

export interface Profile {
  id: string;
  displayName: string;
  timezone: string; // IANA timezone, default Asia/Ho_Chi_Minh
  startDate: string; // YYYY-MM-DD local date when 12-week plan started
  goalText: string;
  preferredTopic: LessonTopic | 'ALL';
  reminderChannel: 'in_app' | 'web_push' | 'none';
  reminders: {
    eveningFirst: ReminderSlotConfig; // 20:30
    eveningLast: ReminderSlotConfig; // 22:00
    midnightRollover: ReminderSlotConfig; // 00:00
  };
  currentLessonId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProgressRow {
  userId: string;
  day: string; // YYYY-MM-DD in user's timezone
  mask: number; // bit 1 listen, 2 dictation, 4 shadowing, 8 speaking
  updatedAt: string;
  completedAt: string | null;
  version: number;
}

export interface AttemptRecord {
  id: string;
  clientOpId: string;
  userId: string;
  lessonId: string;
  localDay: string;
  step: StepKey;
  attemptType: 'first' | 'retry' | 'review';
  correct: boolean | null;
  wer: number | null;
  missingWords: string[];
  listenCount: number;
  selfConfirmed: boolean;
  speakingCriteria: {
    rhythm?: boolean;
    stress?: boolean;
    finalSounds?: boolean;
    ownIdea?: boolean;
    focusToImprove?: 'rhythm' | 'stress' | 'final_sounds' | 'own_idea' | null;
  } | null;
  note: string | null;
  createdAt: string; // UTC ISO
}

export interface ReviewItem {
  id: string;
  userId: string;
  lessonId: string;
  phrase: string;
  source: 'dictation' | 'gist' | 'speaking';
  errorType: 'missing' | 'order' | 'substitute' | 'extra' | 'comprehension' | 'speaking_focus';
  repeatCount: number;
  nextReviewDay: string | null;
  lastSeenAt: string;
}

export type ReminderSlot = '20:30' | '22:00' | '00:00';

export type ReminderDeliveryState =
  | 'scheduled'
  | 'checked'
  | 'skipped'
  | 'dry_run'
  | 'provider_accepted'
  | 'device_received'
  | 'failed';

export interface ReminderLogEntry {
  id: string;
  userId: string;
  localDay: string;
  slot: ReminderSlot;
  status: ReminderDeliveryState;
  attempts: number;
  skipReason: string | null;
  messagePreview: string | null;
  providerMessageId: string | null;
  maskObserved: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleDay {
  dayNumber: number; // 1..84
  week: number; // 1..12
  date: string; // YYYY-MM-DD
  phase: 'foundation' | 'fluency' | 'application' | 'review';
  phaseLabelVi: string;
  lessonId: string;
  lessonTitle: string;
  lessonTopic: LessonTopic;
  isReviewCycle: boolean; // true for days 15..84
  recommendedSpeed: '0.8x' | '1x' | '1.15x';
  taskSummaryVi: string;
  extraTimeNoteVi?: string;
}

export interface SyncStatusState {
  online: boolean;
  pendingCount: number;
  syncing: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface PushStatus {
  configured: boolean;
  dryRun: boolean;
  publicKey: string | null;
  subscriptionCount: number;
  schedulerActive: boolean;
  pollIntervalSeconds: number;
}

export interface DashboardPayload {
  profile: Profile;
  todayLocal: string;
  serverNowUtc: string;
  todayProgress: ProgressRow;
  lessonProgressById: Record<string, number>; // bitmask per lesson today
  recentDays: ProgressRow[];
  streak: {
    current: number;
    longest: number;
    completedDaysTotal: number;
    activeToday: boolean;
    preservedFromYesterday: boolean;
  };
  lessons: PublicLesson[];
  schedule: ScheduleDay[];
  attemptsSummary: {
    totalAttempts: number;
    totalListens: number;
    firstTryGistCorrect: number;
    firstTryGistTotal: number;
    reviewGistCorrect: number;
    reviewGistTotal: number;
    dictationCount: number;
    averageWerPercent: number | null;
    topMissedWords: Array<{ word: string; count: number }>;
    speakingSelfReviews: number;
    speakingFocusCounts: Record<string, number>;
  };
  recentAttempts: AttemptRecord[];
  reviewItems: ReviewItem[];
  reminderLogs: ReminderLogEntry[];
  pushStatus: PushStatus;
  inAppReminder: {
    slot: ReminderSlot;
    message: string;
    severity: 'info' | 'warning';
    missingSteps: StepKey[];
  } | null;
  allProgressRows: ProgressRow[];
}
