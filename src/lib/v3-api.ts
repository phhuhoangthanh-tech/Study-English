import type { DictationResult, StepKey } from '@shared/types';
import type {
  CourseId,
  DiagnosticResultRecord,
  FoundationDayProgress,
  FoundationOverviewPayload,
  FoundationPace,
  PhonemeEntry,
  PublicDiagnosticQuestion,
  PublicFoundationDay,
} from '@shared/v3/types';
import { ApiError, IS_STATIC_MODE } from './api';
import {
  staticCheckV3Dictation,
  staticCheckV3Recognition,
  staticCheckV3Transfer,
  staticCompleteV3Step,
  staticGetDiagnosticA,
  staticGetIpaChart,
  staticGetV3Day,
  staticGetV3Overview,
  staticSaveV3Draft,
  staticSubmitDiagnosticA,
  staticUpdateV3Course,
} from './v3-local-store';

async function v3Fetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) {
    const msg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Lỗi kết nối (${res.status})`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export async function fetchV3Overview(): Promise<FoundationOverviewPayload> {
  if (IS_STATIC_MODE) return staticGetV3Overview();
  return v3Fetch('/api/v3/overview');
}

export async function fetchIpaChart(): Promise<{ count: number; items: PhonemeEntry[] }> {
  if (IS_STATIC_MODE) return staticGetIpaChart();
  return v3Fetch('/api/v3/ipa');
}

export async function updateV3CourseApi(patch: {
  activeCourseId?: CourseId;
  currentDayId?: string;
  preferredPace?: FoundationPace;
}): Promise<FoundationOverviewPayload> {
  if (IS_STATIC_MODE) return staticUpdateV3Course(patch);
  return v3Fetch('/api/v3/course', { method: 'PATCH', body: JSON.stringify(patch) });
}

export async function fetchDiagnosticA(): Promise<{ form: 'A'; questions: PublicDiagnosticQuestion[] }> {
  if (IS_STATIC_MODE) return staticGetDiagnosticA();
  return v3Fetch('/api/v3/diagnostic/a');
}

export async function submitDiagnosticAApi(params: {
  skipped: boolean;
  speakerChecked: boolean;
  answers: Record<string, string>;
}): Promise<DiagnosticResultRecord> {
  if (IS_STATIC_MODE) return staticSubmitDiagnosticA(params);
  return v3Fetch('/api/v3/diagnostic/a/submit', { method: 'POST', body: JSON.stringify(params) });
}

export async function fetchV3Day(dayId: string): Promise<{
  day: PublicFoundationDay;
  progress: FoundationDayProgress | null;
}> {
  if (IS_STATIC_MODE) return staticGetV3Day(dayId);
  return v3Fetch(`/api/v3/days/${encodeURIComponent(dayId)}`);
}

export async function checkV3RecognitionApi(
  dayId: string,
  body: {
    itemId: string;
    choiceId: string;
    listenCount: number;
    speed?: number;
    usedHint?: boolean;
    usedTranscriptAssist?: boolean;
    technicalError?: boolean;
    clientOpId: string;
  }
): Promise<{
  technicalError: boolean;
  notHeard?: boolean;
  correct: boolean | null;
  isFirstBlind?: boolean;
  assisted?: boolean;
  correctChoiceId?: string;
  audioWordReveal?: string;
  contrastPairAudio?: [string, string] | null;
  explanationVi?: string;
  distractorReasonVi?: string;
  messageVi?: string;
}> {
  if (IS_STATIC_MODE) return staticCheckV3Recognition(dayId, body);
  return v3Fetch(`/api/v3/days/${encodeURIComponent(dayId)}/check-recognition`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function checkV3DictationApi(
  dayId: string,
  body: {
    text: string;
    unknownWord?: boolean;
    listenCount?: number;
    speed?: number;
    usedHint?: boolean;
    usedTranscriptAssist?: boolean;
    clientOpId: string;
  }
): Promise<{
  exact: boolean;
  expectedText: string;
  fullSentenceText: string;
  explanationVi: string;
  errorCategory: 'exact' | 'unknown_word' | 'missing_word' | 'spelling_or_sound';
  diff: DictationResult;
}> {
  if (IS_STATIC_MODE) return staticCheckV3Dictation(dayId, body);
  return v3Fetch(`/api/v3/days/${encodeURIComponent(dayId)}/check-dictation`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function checkV3TransferApi(
  dayId: string,
  body: {
    choiceId: string;
    listenCount?: number;
    speed?: number;
    usedHint?: boolean;
    usedTranscriptAssist?: boolean;
    technicalError?: boolean;
    clientOpId: string;
  }
): Promise<{
  technicalError: boolean;
  correct: boolean | null;
  isFirstBlind?: boolean;
  ladderStage: number;
  canRestAndQueueReview?: boolean;
  transferStatus?: FoundationDayProgress['transferStatus'];
  hint1Vi?: string;
  slowChunksAudio?: string[];
  remediationExampleVi?: string;
  evidenceExplanationVi?: string;
  distractorReasonVi?: string;
  audioTranscriptReveal?: string;
  messageVi?: string;
}> {
  if (IS_STATIC_MODE) return staticCheckV3Transfer(dayId, body);
  return v3Fetch(`/api/v3/days/${encodeURIComponent(dayId)}/check-transfer`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function saveV3DraftApi(
  dayId: string,
  body: { lastStep: StepKey; pace: FoundationPace; draft: unknown }
): Promise<{ progress: FoundationDayProgress }> {
  if (IS_STATIC_MODE) return staticSaveV3Draft(dayId, body);
  return v3Fetch(`/api/v3/days/${encodeURIComponent(dayId)}/draft`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function completeV3StepApi(
  dayId: string,
  body: {
    step: StepKey;
    listenCount: number;
    selfConfirmed: boolean;
    pace?: FoundationPace;
    transferStatus?: FoundationDayProgress['transferStatus'];
  }
): Promise<{ progress: FoundationDayProgress; overview: FoundationOverviewPayload }> {
  if (IS_STATIC_MODE) return staticCompleteV3Step(dayId, body);
  return v3Fetch(`/api/v3/days/${encodeURIComponent(dayId)}/complete-step`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
