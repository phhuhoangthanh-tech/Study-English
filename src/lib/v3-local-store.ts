/**
 * Browser localStorage engine for EchoStep V3 Listening Foundation (used ONLY in static GitHub Pages mode).
 * Shares identical domain logic with server/v3-store.ts; zero bytes of sealed Diagnostic Form B included.
 */
import { addStepBit, ALL_STEPS_MASK, normalizeMask } from '@shared/bitmask';
import { alignDictation, normalizeTextToWords } from '@shared/dictation';
import { addCalendarDays, DEFAULT_TIMEZONE, getLocalDateString } from '@shared/time';
import type { StepKey } from '@shared/types';
import { AUTHORED_DAY_MAP, FOUNDATION_DAYS_WAVE01, MANIFEST_180, toPublicFoundationDay } from '@shared/v3/days-wave01';
import {
  DIAGNOSTIC_FORM_A,
  evaluateDiagnosticSubmission,
  toPublicDiagnosticQuestions,
} from '@shared/v3/diagnostic-a';
import { IPA_44_CHART } from '@shared/v3/ipa44';
import type {
  CourseId,
  DiagnosticResultRecord,
  FoundationDayProgress,
  FoundationOverviewPayload,
  FoundationPace,
  FoundationSrsItem,
  PublicFoundationDay,
} from '@shared/v3/types';
import { staticFetchDashboard, staticSubmitAttempt } from './local-store';

const V3_STORAGE_KEY = 'echostep_v3_static_db_v1';
const USER_ID = 'local-browser-user';
const VERSION = '3.1.0';

interface StaticV3State {
  activeCourseId: CourseId;
  hasExplicitChoice: boolean;
  currentDayId: string;
  preferredPace: FoundationPace;
  dayProgressById: Record<string, FoundationDayProgress>;
  diagnosticA: DiagnosticResultRecord | null;
  srsByKey: Record<string, FoundationSrsItem>;
  itemAttempts: Record<string, { nonTechCount: number; wrongCount: number; seenOpIds: string[] }>;
}

function loadState(): StaticV3State {
  try {
    const raw = localStorage.getItem(V3_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StaticV3State;
      if (parsed && parsed.dayProgressById) return parsed;
    }
  } catch {}
  const v1Dash = staticFetchDashboard();
  const hasExistingV1 = v1Dash.allProgressRows.some((r) => r.mask > 0);
  return {
    activeCourseId: hasExistingV1 ? 'core-84' : 'foundation-180',
    hasExplicitChoice: false,
    currentDayId: 'D001',
    preferredPace: '20m',
    dayProgressById: {},
    diagnosticA: null,
    srsByKey: {},
    itemAttempts: {},
  };
}

function saveState(state: StaticV3State): void {
  try {
    localStorage.setItem(V3_STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

function getTodayLocal(): string {
  const tz = staticFetchDashboard().profile.timezone || DEFAULT_TIMEZONE;
  return getLocalDateString(new Date(), tz);
}

export function staticGetV3Overview(): FoundationOverviewPayload {
  const state = loadState();
  const todayLocal = getTodayLocal();
  const currentDayId = AUTHORED_DAY_MAP.has(state.currentDayId) ? state.currentDayId : 'D001';
  const srsDueItems = Object.values(state.srsByKey)
    .filter((i) => i.dueLocalDay <= todayLocal)
    .sort((a, b) => a.dueLocalDay.localeCompare(b.dueLocalDay));

  return {
    activeCourseId: state.activeCourseId,
    courseVersion: VERSION,
    currentDayId,
    authoredCount: FOUNDATION_DAYS_WAVE01.length,
    totalManifestSlots: MANIFEST_180.length,
    manifest: MANIFEST_180,
    dayProgressById: state.dayProgressById,
    diagnosticA: state.diagnosticA,
    srsDueItems,
    ipaCount: IPA_44_CHART.length,
  };
}

export function staticGetIpaChart() {
  return { count: IPA_44_CHART.length, items: IPA_44_CHART };
}

export function staticUpdateV3Course(patch: {
  activeCourseId?: CourseId;
  currentDayId?: string;
  preferredPace?: FoundationPace;
}): FoundationOverviewPayload {
  const state = loadState();
  if (patch.activeCourseId) {
    state.activeCourseId = patch.activeCourseId;
    state.hasExplicitChoice = true;
  }
  if (patch.currentDayId) {
    if (!AUTHORED_DAY_MAP.has(patch.currentDayId)) {
      throw new Error(`Ngày ${patch.currentDayId} chưa mở trong đợt hiện tại.`);
    }
    state.currentDayId = patch.currentDayId;
  }
  if (patch.preferredPace) state.preferredPace = patch.preferredPace;
  saveState(state);
  return staticGetV3Overview();
}

export function staticGetDiagnosticA() {
  return {
    form: 'A' as const,
    questions: toPublicDiagnosticQuestions(DIAGNOSTIC_FORM_A, USER_ID),
  };
}

export function staticSubmitDiagnosticA(params: {
  skipped: boolean;
  speakerChecked: boolean;
  answers: Record<string, string>;
}): DiagnosticResultRecord {
  const state = loadState();
  const res = evaluateDiagnosticSubmission({
    id: `diag_${Date.now()}`,
    userId: USER_ID,
    form: 'A',
    questions: DIAGNOSTIC_FORM_A,
    skipped: params.skipped,
    speakerChecked: params.speakerChecked,
    answers: params.answers,
    nowIso: new Date().toISOString(),
  });
  state.diagnosticA = res;
  saveState(state);
  return res;
}

export function staticGetV3Day(dayId: string): {
  day: PublicFoundationDay;
  progress: FoundationDayProgress | null;
} {
  const day = AUTHORED_DAY_MAP.get(dayId);
  if (!day) throw new Error(`Ngày ${dayId} chưa mở trong Đợt 01.`);
  const state = loadState();
  return {
    day: toPublicFoundationDay(day, USER_ID),
    progress: state.dayProgressById[dayId] ?? null,
  };
}

function trackStaticAttempt(
  state: StaticV3State,
  params: {
    dayId: string;
    itemId: string;
    clientOpId: string;
    usedHint: boolean;
    usedTranscriptAssist: boolean;
    technicalError: boolean;
    correct: boolean | null;
    skillLabel: string;
  }
) {
  const key = `${params.dayId}:${params.itemId}`;
  const rec = state.itemAttempts[key] ?? { nonTechCount: 0, wrongCount: 0, seenOpIds: [] };
  if (rec.seenOpIds.includes(params.clientOpId)) {
    return { isFirstBlind: false, priorWrongCount: rec.wrongCount };
  }
  rec.seenOpIds.push(params.clientOpId);
  const priorWrongCount = rec.wrongCount;
  const isFirstBlind =
    rec.nonTechCount === 0 && !params.usedHint && !params.usedTranscriptAssist && !params.technicalError;

  if (!params.technicalError) {
    rec.nonTechCount += 1;
    if (params.correct === false) rec.wrongCount += 1;

    if (params.correct !== null) {
      const today = getTodayLocal();
      const nowIso = new Date().toISOString();
      const existingSrs = state.srsByKey[key];
      const cleanSuccess = params.correct && !params.usedTranscriptAssist;
      if (!existingSrs && !cleanSuccess) {
        state.srsByKey[key] = {
          id: key,
          userId: USER_ID,
          dayId: params.dayId,
          itemId: params.itemId,
          skillLabel: params.skillLabel,
          intervalDays: 1,
          dueLocalDay: addCalendarDays(today, 1),
          failCount: 1,
          updatedAt: nowIso,
        };
      } else if (existingSrs) {
        const steps: Array<1 | 3 | 7 | 14> = [1, 3, 7, 14];
        const nextInt = cleanSuccess
          ? steps[Math.min(3, steps.indexOf(existingSrs.intervalDays) + 1)] ?? 3
          : 1;
        existingSrs.intervalDays = nextInt;
        existingSrs.dueLocalDay = addCalendarDays(today, nextInt);
        if (!cleanSuccess) existingSrs.failCount += 1;
        existingSrs.updatedAt = nowIso;
      }
    }
  }
  state.itemAttempts[key] = rec;
  return { isFirstBlind, priorWrongCount };
}

export function staticCheckV3Recognition(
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
) {
  const day = AUTHORED_DAY_MAP.get(dayId);
  if (!day) throw new Error('Không tìm thấy bài học.');
  const item = day.recognitionItems.find((r) => r.id === body.itemId);
  if (!item) throw new Error('Không tìm thấy câu hỏi.');
  const state = loadState();
  const tech = body.choiceId === 'AUDIO_ERROR' || Boolean(body.technicalError);
  const notHeard = body.choiceId === 'NOT_HEARD';

  if (tech) {
    trackStaticAttempt(state, {
      dayId,
      itemId: item.id,
      clientOpId: body.clientOpId,
      usedHint: Boolean(body.usedHint),
      usedTranscriptAssist: Boolean(body.usedTranscriptAssist),
      technicalError: true,
      correct: null,
      skillLabel: day.skillBadge,
    });
    saveState(state);
    return {
      technicalError: true,
      correct: null as boolean | null,
      messageVi:
        'Đã ghi nhận lỗi phát âm thanh kỹ thuật — KHÔNG tính là trả lời sai. Hãy thử phát lại hoặc bật hỗ trợ chữ.',
    };
  }

  const isCorrect = !notHeard && body.choiceId === item.correctChoiceId;
  const meta = trackStaticAttempt(state, {
    dayId,
    itemId: item.id,
    clientOpId: body.clientOpId,
    usedHint: Boolean(body.usedHint),
    usedTranscriptAssist: Boolean(body.usedTranscriptAssist),
    technicalError: false,
    correct: isCorrect,
    skillLabel: day.skillBadge,
  });
  saveState(state);

  return {
    technicalError: false,
    notHeard,
    correct: isCorrect,
    isFirstBlind: meta.isFirstBlind,
    assisted: Boolean(body.usedTranscriptAssist || body.usedHint),
    correctChoiceId: isCorrect ? item.correctChoiceId : undefined,
    audioWordReveal: isCorrect || notHeard ? item.audioText : undefined,
    contrastPairAudio: item.contrastPairAudio ?? null,
    explanationVi: item.explanationVi,
    distractorReasonVi: !isCorrect ? item.distractorReasonVi : undefined,
  };
}

export function staticCheckV3Dictation(
  dayId: string,
  body: { text: string; unknownWord?: boolean; clientOpId: string; usedHint?: boolean; usedTranscriptAssist?: boolean }
) {
  const day = AUTHORED_DAY_MAP.get(dayId);
  if (!day) throw new Error('Không tìm thấy bài học.');
  const unknownWord = Boolean(body.unknownWord);
  if (!body.text.trim() && !unknownWord) {
    throw new Error('Hãy gõ từ/cụm nghe được hoặc bấm "Chưa biết từ này".');
  }
  const normUser = normalizeTextToWords(body.text).join(' ');
  const candidates = [day.dictation.expectedText, ...(day.dictation.acceptableVariants ?? [])];
  let bestDiff = alignDictation(day.dictation.expectedText, body.text);
  let exact = false;
  for (const c of candidates) {
    if (normalizeTextToWords(c).join(' ') === normUser && normUser.length > 0) {
      exact = true;
      bestDiff = alignDictation(c, body.text);
      break;
    }
  }
  const errorCategory = exact
    ? ('exact' as const)
    : unknownWord
      ? ('unknown_word' as const)
      : bestDiff.missing > 0 && bestDiff.substitutions === 0
        ? ('missing_word' as const)
        : ('spelling_or_sound' as const);

  const state = loadState();
  trackStaticAttempt(state, {
    dayId,
    itemId: day.dictation.id,
    clientOpId: body.clientOpId,
    usedHint: Boolean(body.usedHint),
    usedTranscriptAssist: Boolean(body.usedTranscriptAssist),
    technicalError: false,
    correct: exact,
    skillLabel: `${day.skillBadge} · Chép từ`,
  });
  saveState(state);

  return {
    exact,
    expectedText: day.dictation.expectedText,
    fullSentenceText: day.dictation.audioText,
    explanationVi: day.dictation.explanationVi,
    errorCategory,
    diff: bestDiff,
  };
}

export function staticCheckV3Transfer(
  dayId: string,
  body: {
    choiceId: string;
    usedHint?: boolean;
    usedTranscriptAssist?: boolean;
    technicalError?: boolean;
    clientOpId: string;
  }
) {
  const day = AUTHORED_DAY_MAP.get(dayId);
  if (!day) throw new Error('Không tìm thấy bài học.');
  const state = loadState();
  const tech = body.choiceId === 'AUDIO_ERROR' || Boolean(body.technicalError);
  if (tech) {
    return {
      technicalError: true,
      correct: null as boolean | null,
      ladderStage: 0,
      messageVi: 'Lỗi phát âm thanh không tính là sai. Hãy thử phát lại hoặc nghe chậm từng cụm.',
    };
  }
  const notHeard = body.choiceId === 'NOT_HEARD';
  const isCorrect = !notHeard && body.choiceId === day.transfer.correctChoiceId;
  const meta = trackStaticAttempt(state, {
    dayId,
    itemId: day.transfer.transferId,
    clientOpId: body.clientOpId,
    usedHint: Boolean(body.usedHint),
    usedTranscriptAssist: Boolean(body.usedTranscriptAssist),
    technicalError: false,
    correct: isCorrect,
    skillLabel: `${day.skillBadge} · Chuyển giao`,
  });
  saveState(state);

  const totalWrong = isCorrect ? meta.priorWrongCount : meta.priorWrongCount + 1;
  const ladderStage = isCorrect ? 0 : Math.min(3, totalWrong);

  return {
    technicalError: false,
    correct: isCorrect,
    isFirstBlind: meta.isFirstBlind,
    ladderStage,
    canRestAndQueueReview: !isCorrect && totalWrong >= 3,
    transferStatus: (isCorrect
      ? meta.isFirstBlind
        ? 'passed_blind'
        : 'passed_assisted'
      : totalWrong >= 3
        ? 'needs_more_check'
        : 'pending') as FoundationDayProgress['transferStatus'],
    hint1Vi: !isCorrect && ladderStage >= 1 ? day.transfer.hint1Vi : undefined,
    slowChunksAudio: !isCorrect && ladderStage >= 2 ? day.transfer.slowChunksAudio : undefined,
    remediationExampleVi: !isCorrect && ladderStage >= 2 ? day.transfer.remediationExampleVi : undefined,
    evidenceExplanationVi: isCorrect || ladderStage >= 3 ? day.transfer.evidenceExplanationVi : undefined,
    distractorReasonVi: !isCorrect && ladderStage >= 2 ? day.transfer.distractorReasonVi : undefined,
    audioTranscriptReveal: isCorrect || ladderStage >= 3 ? day.transfer.audioText : undefined,
  };
}

export function staticSaveV3Draft(
  dayId: string,
  body: { lastStep: StepKey; pace: FoundationPace; draft: unknown }
) {
  const state = loadState();
  const nowIso = new Date().toISOString();
  const prev = state.dayProgressById[dayId];
  state.dayProgressById[dayId] = {
    userId: USER_ID,
    courseId: 'foundation-180',
    dayId,
    mask: prev?.mask ?? 0,
    lastStep: body.lastStep,
    pace: body.pace,
    draftJson: JSON.stringify(body.draft ?? {}),
    transferStatus: prev?.transferStatus ?? 'pending',
    updatedAt: nowIso,
    completedAt: prev?.completedAt ?? null,
  };
  saveState(state);
  return { progress: state.dayProgressById[dayId] };
}

export function staticCompleteV3Step(
  dayId: string,
  body: {
    step: StepKey;
    listenCount: number;
    selfConfirmed: boolean;
    pace?: FoundationPace;
    transferStatus?: FoundationDayProgress['transferStatus'];
  }
) {
  const state = loadState();
  const nowIso = new Date().toISOString();
  const prev = state.dayProgressById[dayId];
  const nextMask = normalizeMask(addStepBit(prev?.mask ?? 0, body.step));
  const row: FoundationDayProgress = {
    userId: USER_ID,
    courseId: 'foundation-180',
    dayId,
    mask: nextMask,
    lastStep: body.step,
    pace: body.pace ?? prev?.pace ?? '20m',
    draftJson: prev?.draftJson ?? null,
    transferStatus: body.transferStatus ?? prev?.transferStatus ?? 'pending',
    updatedAt: nowIso,
    completedAt: prev?.completedAt ?? (nextMask === ALL_STEPS_MASK ? nowIso : null),
  };
  state.dayProgressById[dayId] = row;
  state.currentDayId = dayId;
  saveState(state);

  // Mirror onto calendar progress for daily ring & streak parity
  staticSubmitAttempt({
    clientOpId: `v3_mirror_${dayId}_${body.step}_${Date.now()}`,
    lessonId: 'es-01',
    localDay: getTodayLocal(),
    step: body.step,
    listenCount: Math.max(1, body.listenCount),
    selfConfirmed: true,
    completeStep: true,
  });

  return {
    progress: row,
    overview: staticGetV3Overview(),
  };
}
