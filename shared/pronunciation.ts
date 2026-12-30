/**
 * Shared EchoStep V2 contracts (Wave 01).
 * Pure types and deterministic hashing helper — zero fake scores, zero external calls.
 */

export type RecordingLifecycleState =
  | 'idle'
  | 'requesting'
  | 'recording'
  | 'stopping'
  | 'recorded'
  | 'cancelled'
  | 'micDenied'
  | 'unsupported'
  | 'empty'
  | 'failed';

export type RecordingScope = 'full' | 'sentence';

export type RecordingMode = 'local_only' | 'auto_assess_on_stop';

export type ConsentStatus = 'local_only' | 'granted' | 'revoked';

export interface RecordingConsentRecord {
  status: ConsentStatus;
  /** Provider name when status === 'granted' (null in local_only mode). */
  provider: string | null;
  purpose: 'local_playback' | 'pronunciation_assessment';
  scope: RecordingScope;
  decidedAtUtc: string | null;
}

/**
 * Immutable context locked at the exact moment a recording starts.
 * Any change of lesson, step, scope, sentence, or a new take invalidates pending results.
 */
export interface RecordingContext {
  recordingId: string;
  lessonId: string;
  step: 'shadowing' | 'speaking';
  scope: RecordingScope;
  sentenceIndex: number | null; // 0-indexed when scope === 'sentence', null for 'full'
  locale: string; // e.g. 'en-GB' | 'en-US'
  referenceTextVersion: string;
  referenceTextHash: string;
  mimeType: string;
  durationMs: number;
  consent: RecordingConsentRecord;
  mode: RecordingMode;
  createdAtUtc: string;
}

export type PronunciationErrorCode =
  | 'SERVICE_NOT_CONFIGURED'
  | 'CONSENT_REQUIRED'
  | 'UNSUPPORTED_FORMAT'
  | 'EMPTY_AUDIO'
  | 'DURATION_EXCEEDED'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'AUTH_REQUIRED'
  | 'CANCELLED'
  | 'STALE_RECORDING'
  | 'PROVIDER_ERROR';

export interface PronunciationPhonemeEvidence {
  phoneme: string;
  accuracyScore: number | null; // 0..100 from real provider, or null if unavailable
  errorType: 'none' | 'mispronunciation' | 'omission' | 'insertion' | 'unknown';
}

export interface PronunciationWordEvidence {
  word: string;
  offsetMs: number | null;
  durationMs: number | null;
  accuracyScore: number | null;
  errorType: 'none' | 'mispronunciation' | 'omission' | 'insertion' | 'unexpected_break' | 'missing_break' | 'unknown';
  phonemes: PronunciationPhonemeEvidence[];
}

export interface PronunciationScores {
  /** All scores preserve genuine 0 from provider; missing data is strictly null (never 0). */
  accuracy: number | null;
  fluency: number | null;
  completeness: number | null;
  prosody: number | null;
  pronunciationOverall: number | null;
}

export interface AssessmentEvidenceResult {
  kind: 'scored';
  recordingId: string;
  lessonId: string;
  step: 'shadowing' | 'speaking';
  referenceTextHash: string;
  provider: string;
  providerRequestId: string | null;
  assessedAtUtc: string;
  recognizedText: string | null;
  scores: PronunciationScores;
  /** Optional reasons when an individual sub-score is null (e.g. prosody unsupported for locale). */
  missingScoreReasons: Partial<Record<keyof PronunciationScores, string>>;
  words: PronunciationWordEvidence[];
  isOfficialIeltsBand: false; // Hard invariant: never convert machine scores to IELTS band
}

export interface AssessmentNoScoreResult {
  kind: 'no_score';
  recordingId: string;
  reasonCode: PronunciationErrorCode;
  reasonVi: string;
  retryable: boolean;
}

export type PronunciationAssessmentOutcome = AssessmentEvidenceResult | AssessmentNoScoreResult;

/** Service capability summary exposed to client (never exposes API keys). */
export interface PronunciationServiceStatus {
  configured: boolean;
  provider: string | null;
  unavailableReasonVi: string | null;
  supportedLocales: string[];
  maxDurationSeconds: number;
  autoAssessAllowed: boolean;
}

/** Deterministic FNV-1a hex hash of reference text so recordings bind to the exact prompt version. */
export function hashReferenceText(text: string): string {
  const normalized = text.trim().replace(/\s+/g, ' ');
  let h = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    h ^= normalized.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv1a_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export const REFERENCE_TEXT_VERSION = 'v1-seed-14';
