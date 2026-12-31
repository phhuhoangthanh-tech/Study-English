export type CourseId = 'core-84' | 'foundation-180';

export type FoundationPace = '20m' | '40m' | '3m';

export type PhonemeCategory = 'monophthong' | 'diphthong' | 'consonant';

export interface PhonemeEntry {
  id: string; // e.g. 'ipa-i-long'
  ipa: string; // exact primary symbol e.g. '/iː/'
  category: PhonemeCategory;
  order: number; // 1..44
  examples: [string, string, ...string[]]; // plain English words safe for TTS
  mouthTipVi: string; // plain-language tongue/lip/voicing description
  vietnameseTrapVi: string; // why Vietnamese learners often miss/confuse it
  variationNoteVi?: string; // UK/US or modern RP variation (e.g. /ʊə/, /r/)
  dayId: string; // Day in Wave 01 introducing this symbol
}

export interface ManifestDaySlot {
  dayId: string; // 'D001'..'D180'
  dayNumber: number; // 1..180
  wave: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  stageLabelVi: string;
  skillTitleVi: string;
  targetPreview: string;
  authored: boolean;
}

export interface FoundationChoice {
  id: string;
  label: string; // Display text (neutral Vietnamese/picture cue or English option depending on item type)
  subLabelVi?: string;
}

export type Wave2SkillGroup = 'final_consonant' | 'morphology' | 'stress';

export interface StressBoardItem {
  id: string;
  word: string;
  /** Plain English spoken word/sentence (never raw IPA!) */
  audioText: string;
  /** Display syllable tokens (e.g. ['ho', 'tel'] or ['in', 'for', 'ma', 'tion']) */
  syllables: string[];
  /** 0-indexed primary stressed syllable */
  stressedIndex: number;
  contextVi?: string;
  tipVi: string;
}

export interface FoundationRecognitionItem {
  id: string; // e.g. 'D001-rec-1'
  promptVi: string;
  /** Semantic / situational cue shown BEFORE playing so beginner grasps meaning without seeing spelling */
  sceneCueVi: string;
  /** Exact plain-English word or short sentence spoken by TTS (NEVER raw IPA!) */
  audioText: string;
  voiceProfile: 'primary_a' | 'contrast_b';
  /** Optional reporting group (used on D028 checkpoint: final_consonant / morphology / stress) */
  skillGroup?: Wave2SkillGroup;
  choices: FoundationChoice[];
  correctChoiceId: string;
  /** Contrastive replay words when learner picks wrong choice (e.g. ['ship', 'sheep']) */
  contrastPairAudio?: [string, string];
  /** Articulatory / acoustic cue + why distractor is wrong */
  explanationVi: string;
  distractorReasonVi: string;
}

export interface FoundationBreakdownChunk {
  id: string;
  displayText: string;
  audioText: string;
  ipaHint: string;
  meaningVi: string;
  noteVi: string;
}

export interface FoundationDictationTask {
  id: string;
  instructionVi: string;
  /** Full spoken sentence */
  audioText: string;
  /** Beginner-friendly template, e.g. 'The ___ is here.' or full short sentence */
  promptTemplate: string;
  /** Expected target word/phrase/sentence */
  expectedText: string;
  acceptableVariants?: string[];
  targetFocusWord: string;
  clueVi: string;
  explanationVi: string;
}

export interface FoundationShadowingTask {
  id: string;
  sentenceAudioText: string;
  chunks: string[]; // tap-to-hear / pause-repeat chunks
  focusTipVi: string; // ONE actionable adjustment per round
}

export interface FoundationSpeakingTask {
  id: string;
  promptVi: string;
  /** Target communicative utterance or pattern learner produces */
  targetExampleEn: string;
  /** Hints hidden until after learner tries or explicitly requests help */
  supportHintVi: string;
  selfCheckVi: string;
}

export interface FoundationRemediationDrill {
  id: string;
  titleVi: string;
  audioText: string;
  contrastAudioText: string;
  tipVi: string;
}

export interface FoundationTransferTask {
  transferId: string;
  instructionVi: string;
  sceneCueVi: string;
  /** Must NEVER appear anywhere in the day's teaching examples/recognition/dictation! */
  audioText: string;
  voiceProfile: 'contrast_b';
  questionVi: string;
  choices: FoundationChoice[];
  correctChoiceId: string;
  hint1Vi: string;
  slowChunksAudio: string[];
  remediationExampleVi: string;
  evidenceExplanationVi: string;
  distractorReasonVi: string;
}

export interface FoundationDay {
  id: string; // 'D001'..'D014'
  dayNumber: number;
  wave: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  stageLabelVi: string;
  prerequisites: string[]; // e.g. [] for D001, ['D001'] for D002
  titleVi: string;
  skillBadge: string; // e.g. '/iː/ vs /ɪ/'
  measurableGoalVi: string;
  phonemeIds: string[];
  teachingIntroVi: string;
  acousticTipVi: string;
  variationNoteVi: string;
  /** Core contrast pairs / lexical examples with plain English audioText */
  examples: Array<{
    word: string;
    ipa: string;
    meaningVi: string;
    contrastWith?: string;
    audioText: string;
  }>;
  /** Optional keyboard-accessible syllable/contrastive stress board (Wave 02 D024-D027) */
  stressBoard?: StressBoardItem[];
  /** 6 items for D001–D013; 8 items for D015–D027; 12 unseen items for D014 & D028 checkpoints */
  recognitionItems: FoundationRecognitionItem[];
  breakdownSentence: string;
  breakdownSentenceMeaningVi: string;
  breakdownChunks: FoundationBreakdownChunk[];
  dictation: FoundationDictationTask;
  shadowing: FoundationShadowingTask;
  speaking: FoundationSpeakingTask;
  remediation: FoundationRemediationDrill;
  transfer: FoundationTransferTask;
  audioMeta: {
    sourceType: 'device_tts_fallback' | 'verified_audio_file';
    audioUrl: string | null;
    licenseNote: string;
    humanVerified: boolean;
  };
  completionRuleVi: string;
}

/** Public payload sent to browser: strips correctChoiceId until learner answers! */
export interface PublicFoundationRecognitionItem
  extends Omit<FoundationRecognitionItem, 'correctChoiceId' | 'explanationVi' | 'distractorReasonVi'> {}

export interface PublicFoundationTransferTask
  extends Omit<FoundationTransferTask, 'correctChoiceId' | 'evidenceExplanationVi' | 'distractorReasonVi'> {}

export interface PublicFoundationDay
  extends Omit<FoundationDay, 'recognitionItems' | 'transfer' | 'dictation'> {
  recognitionItems: PublicFoundationRecognitionItem[];
  dictation: Omit<FoundationDictationTask, 'expectedText' | 'acceptableVariants'> & {
    wordCountHint: number;
  };
  transfer: PublicFoundationTransferTask;
}

export type DiagnosticGroup = 'sound' | 'word_chunk' | 'detail' | 'gist';

export interface DiagnosticQuestion {
  id: string;
  form: 'A' | 'B';
  group: DiagnosticGroup;
  order: number; // 1..12
  promptVi: string;
  audioText: string;
  choices: FoundationChoice[];
  correctChoiceId: string;
  explanationVi: string;
}

export interface PublicDiagnosticQuestion extends Omit<DiagnosticQuestion, 'correctChoiceId' | 'explanationVi'> {}

export interface DiagnosticGroupScore {
  group: DiagnosticGroup;
  labelVi: string;
  correct: number;
  attempted: number;
  total: number;
  recommendSlowSupport: boolean; // true if attempted >= 3 && correct / attempted < 2/3
}

export interface DiagnosticResultRecord {
  id: string;
  userId: string;
  form: 'A' | 'B';
  skipped: boolean;
  speakerChecked: boolean;
  totalCorrect: number;
  totalAttempted: number;
  totalQuestions: number;
  groups: DiagnosticGroupScore[];
  recommendSlowPace: boolean;
  supportNoteVi: string;
  createdAt: string;
}

export interface FoundationDayProgress {
  userId: string;
  courseId: 'foundation-180';
  dayId: string;
  mask: number; // 1 | 2 | 4 | 8 on THIS specific dayId
  lastStep: 'listen' | 'dictation' | 'shadowing' | 'speaking';
  pace: FoundationPace;
  draftJson: string | null;
  transferStatus: 'pending' | 'passed_blind' | 'passed_assisted' | 'needs_more_check';
  updatedAt: string;
  completedAt: string | null;
}

export interface FoundationSrsItem {
  id: string;
  userId: string;
  dayId: string;
  itemId: string;
  skillLabel: string;
  intervalDays: 1 | 3 | 7 | 14;
  dueLocalDay: string;
  failCount: number;
  updatedAt: string;
}

export interface FoundationOverviewPayload {
  activeCourseId: CourseId;
  courseVersion: string;
  currentDayId: string;
  authoredCount: number;
  totalManifestSlots: number;
  manifest: ManifestDaySlot[];
  dayProgressById: Record<string, FoundationDayProgress>;
  diagnosticA: DiagnosticResultRecord | null;
  srsDueItems: FoundationSrsItem[];
  ipaCount: number;
}
