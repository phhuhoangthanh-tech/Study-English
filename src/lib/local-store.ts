/**
 * Static browser-only store used ONLY when built with VITE_STATIC_MODE=true (GitHub Pages).
 * Reuses the exact shared domain modules so all 14 lessons, 4 steps, dictation DP diff,
 * atomic bitmask OR, streak, 84-day schedule, and dry-run reminders work identically without a server.
 */
import { addStepBit, ALL_STEPS_MASK, normalizeMask } from '@shared/bitmask';
import { alignDictation } from '@shared/dictation';
import { LESSONS_SEED } from '@shared/lessons-seed';
import { evaluateReminderDecision, getInAppReminderBanner } from '@shared/reminders';
import {
  addCalendarDays,
  build84DaySchedule,
  calculateStreak,
  DEFAULT_TIMEZONE,
  getLocalDateString,
  isValidTimezone,
} from '@shared/time';
import type {
  AttemptRecord,
  DashboardPayload,
  DictationResult,
  GistCheckResult,
  LessonChoice,
  Profile,
  ProgressRow,
  PublicLesson,
  RawLessonSeed,
  ReviewItem,
  StepKey,
} from '@shared/types';

const STORAGE_KEY = 'echostep_static_db_v1';
const USER_ID = 'local-browser-user';

interface StaticDbState {
  profile: Profile;
  progressByDay: Record<string, ProgressRow>;
  lessonMasksByDay: Record<string, Record<string, number>>;
  attempts: AttemptRecord[];
  reviewItems: ReviewItem[];
}

function deterministicHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildStaticChoices(
  seedKey: string,
  correctText: string,
  distractorText: string
): { choices: LessonChoice[]; correctId: string } {
  const correctId = `c_${deterministicHash(`${seedKey}:ok`).toString(16)}`;
  const distractorId = `c_${deterministicHash(`${seedKey}:no`).toString(16)}`;
  const swap = (deterministicHash(`${seedKey}:order`) & 1) === 1;
  return {
    choices: swap
      ? [
          { id: distractorId, text: distractorText },
          { id: correctId, text: correctText },
        ]
      : [
          { id: correctId, text: correctText },
          { id: distractorId, text: distractorText },
        ],
    correctId,
  };
}

function mapSeedToPublic(seed: RawLessonSeed, idx: number): {
  pub: PublicLesson;
  correctId: string;
  variantCorrectId: string;
  seed: RawLessonSeed;
} {
  const main = buildStaticChoices(`${USER_ID}:${seed.id}:main`, seed.correct, seed.distractor);
  const variant = buildStaticChoices(
    `${USER_ID}:${seed.id}:variant`,
    seed.variantQuestion.correct,
    seed.variantQuestion.distractor
  );
  return {
    seed,
    correctId: main.correctId,
    variantCorrectId: variant.correctId,
    pub: {
      id: seed.id,
      orderIndex: idx + 1,
      title: seed.title,
      topic: seed.topic,
      sentenceCount: seed.sentences.length,
      sentences: seed.sentences,
      audioUrl: null,
      audioType: 'synthetic',
      question: seed.question,
      choices: main.choices,
      evidenceSentence: seed.evidenceSentence,
      speakingPrompt: seed.speakingPrompt,
      shadowChunks: seed.shadowChunks,
      speakingHintsVi: seed.speakingHintsVi,
      languageNotes: seed.languageNotes ?? [],
      variantQuestion: {
        question: seed.variantQuestion.question,
        choices: variant.choices,
        evidenceSentence: seed.variantQuestion.evidenceSentence,
      },
    },
  };
}

const COMPILED_LESSONS = LESSONS_SEED.map((s, i) => mapSeedToPublic(s, i));
const LESSON_MAP = new Map(COMPILED_LESSONS.map((l) => [l.pub.id, l]));

function createInitialState(now: Date): StaticDbState {
  const todayLocal = getLocalDateString(now, DEFAULT_TIMEZONE);
  const nowIso = now.toISOString();
  return {
    profile: {
      id: USER_ID,
      displayName: 'Hoàng',
      timezone: DEFAULT_TIMEZONE,
      startDate: todayLocal,
      goalText: 'IELTS 6.0–7.0 & Du học châu Âu (AI / Data Science)',
      preferredTopic: 'ALL',
      reminderChannel: 'in_app',
      reminders: {
        eveningFirst: { enabled: true, time: '20:30' },
        eveningLast: { enabled: true, time: '22:00' },
        midnightRollover: { enabled: true, time: '00:00' },
      },
      currentLessonId: 'es-01',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    progressByDay: {},
    lessonMasksByDay: {},
    attempts: [],
    reviewItems: [],
  };
}

function readState(): StaticDbState {
  const now = new Date();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState(now);
    const parsed = JSON.parse(raw) as StaticDbState;
    if (!parsed || !parsed.profile || !parsed.progressByDay) return createInitialState(now);
    return parsed;
  } catch {
    return createInitialState(now);
  }
}

function writeState(state: StaticDbState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

function completeStep(
  state: StaticDbState,
  localDay: string,
  lessonId: string,
  step: StepKey,
  nowIso: string
): ProgressRow {
  const prev = state.progressByDay[localDay];
  const nextMask = addStepBit(prev?.mask ?? 0, step);
  const row: ProgressRow = {
    userId: USER_ID,
    day: localDay,
    mask: normalizeMask(nextMask),
    updatedAt: nowIso,
    completedAt: prev?.completedAt ?? (nextMask === ALL_STEPS_MASK ? nowIso : null),
    version: (prev?.version ?? 0) + 1,
  };
  state.progressByDay[localDay] = row;

  const lessonMap = state.lessonMasksByDay[localDay] ?? {};
  lessonMap[lessonId] = addStepBit(lessonMap[lessonId] ?? 0, step);
  state.lessonMasksByDay[localDay] = lessonMap;
  return row;
}

function summarize(attempts: AttemptRecord[]): DashboardPayload['attemptsSummary'] {
  let totalListens = 0;
  let firstTryGistCorrect = 0;
  let firstTryGistTotal = 0;
  let reviewGistCorrect = 0;
  let reviewGistTotal = 0;
  let dictationCount = 0;
  let werSum = 0;
  let speakingSelfReviews = 0;
  const wordCounts = new Map<string, number>();
  const focusCounts: Record<string, number> = {};

  for (const a of attempts) {
    totalListens += a.listenCount;
    if (a.step === 'listen' && a.correct !== null) {
      if (a.attemptType === 'first') {
        firstTryGistTotal += 1;
        if (a.correct) firstTryGistCorrect += 1;
      } else if (a.attemptType === 'review') {
        reviewGistTotal += 1;
        if (a.correct) reviewGistCorrect += 1;
      }
    }
    if (a.step === 'dictation' && a.wer !== null) {
      dictationCount += 1;
      werSum += a.wer;
      for (const w of a.missingWords) {
        const key = w.toLowerCase();
        wordCounts.set(key, (wordCounts.get(key) ?? 0) + 1);
      }
    }
    if (a.step === 'speaking' && a.selfConfirmed) {
      speakingSelfReviews += 1;
      const focus = a.speakingCriteria?.focusToImprove;
      if (focus) focusCounts[focus] = (focusCounts[focus] ?? 0) + 1;
    }
  }

  return {
    totalAttempts: attempts.length,
    totalListens,
    firstTryGistCorrect,
    firstTryGistTotal,
    reviewGistCorrect,
    reviewGistTotal,
    dictationCount,
    averageWerPercent: dictationCount > 0 ? Math.round((werSum / dictationCount) * 100) : null,
    topMissedWords: Array.from(wordCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([word, count]) => ({ word, count })),
    speakingSelfReviews,
    speakingFocusCounts: focusCounts,
  };
}

export function staticFetchDashboard(): DashboardPayload {
  const now = new Date();
  const state = readState();
  const todayLocal = getLocalDateString(now, state.profile.timezone);
  const todayProgress: ProgressRow = state.progressByDay[todayLocal] ?? {
    userId: USER_ID,
    day: todayLocal,
    mask: 0,
    updatedAt: now.toISOString(),
    completedAt: null,
    version: 0,
  };

  const recentDays: ProgressRow[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = addCalendarDays(todayLocal, -i);
    recentDays.push(
      state.progressByDay[d] ?? {
        userId: USER_ID,
        day: d,
        mask: 0,
        updatedAt: now.toISOString(),
        completedAt: null,
        version: 0,
      }
    );
  }

  const allProgressRows = Object.values(state.progressByDay).sort((a, b) => b.day.localeCompare(a.day));
  return {
    profile: state.profile,
    todayLocal,
    serverNowUtc: now.toISOString(),
    todayProgress,
    lessonProgressById: state.lessonMasksByDay[todayLocal] ?? {},
    recentDays,
    streak: calculateStreak(allProgressRows, todayLocal),
    lessons: COMPILED_LESSONS.map((l) => l.pub),
    schedule: build84DaySchedule(state.profile.startDate, LESSONS_SEED),
    attemptsSummary: summarize(state.attempts),
    recentAttempts: state.attempts.slice(0, 120),
    reviewItems: state.reviewItems.slice(0, 40),
    reminderLogs: [],
    pushStatus: {
      configured: false,
      dryRun: true,
      publicKey: null,
      subscriptionCount: 0,
      schedulerActive: false,
      pollIntervalSeconds: 0,
    },
    inAppReminder: getInAppReminderBanner({
      now,
      profile: state.profile,
      todayMask: todayProgress.mask,
    }),
    allProgressRows: allProgressRows.slice(0, 120),
  };
}

export function staticCheckGist(params: {
  lessonId: string;
  choiceId: string;
  mode: 'main' | 'variant';
  listenCount: number;
  localDay: string;
  clientOpId: string;
}): GistCheckResult & { progress: ProgressRow; lessonProgressById: Record<string, number> } {
  const entry = LESSON_MAP.get(params.lessonId);
  if (!entry) throw new Error('Không tìm thấy bài học.');
  const state = readState();
  const nowIso = new Date().toISOString();
  const expectedId = params.mode === 'variant' ? entry.variantCorrectId : entry.correctId;
  const isCorrect = params.choiceId === expectedId;
  const isFirst =
    params.mode === 'main' &&
    !state.attempts.some(
      (a) => a.lessonId === params.lessonId && a.localDay === params.localDay && a.step === 'listen'
    );

  if (!state.attempts.some((a) => a.clientOpId === params.clientOpId)) {
    state.attempts.unshift({
      id: params.clientOpId,
      clientOpId: params.clientOpId,
      userId: USER_ID,
      lessonId: params.lessonId,
      localDay: params.localDay,
      step: 'listen',
      attemptType: params.mode === 'variant' ? 'review' : isFirst ? 'first' : 'retry',
      correct: isCorrect,
      wer: null,
      missingWords: [],
      listenCount: params.listenCount,
      selfConfirmed: false,
      speakingCriteria: null,
      note: null,
      createdAt: nowIso,
    });
  }

  let progress = state.progressByDay[params.localDay] ?? {
    userId: USER_ID,
    day: params.localDay,
    mask: 0,
    updatedAt: nowIso,
    completedAt: null,
    version: 0,
  };
  if (isCorrect && params.listenCount >= 1) {
    progress = completeStep(state, params.localDay, params.lessonId, 'listen', nowIso);
  }
  writeState(state);

  const evidenceIndex =
    params.mode === 'variant' ? entry.seed.variantQuestion.evidenceSentence : entry.seed.evidenceSentence;

  return isCorrect
    ? {
        correct: true,
        isFirstAttempt: isFirst,
        evidenceSentence: evidenceIndex,
        evidenceText: entry.seed.sentences[evidenceIndex - 1] ?? '',
        explanationVi:
          params.mode === 'variant' ? entry.seed.variantQuestion.explanationVi : entry.seed.explanationVi,
        distractorReasonVi: params.mode === 'variant' ? undefined : entry.seed.distractorReasonVi,
        correctChoiceId: expectedId,
        progress,
        lessonProgressById: state.lessonMasksByDay[params.localDay] ?? {},
      }
    : {
        correct: false,
        isFirstAttempt: isFirst,
        hintVi: params.mode === 'variant' ? entry.seed.variantQuestion.hintVi : entry.seed.hintVi,
        progress,
        lessonProgressById: state.lessonMasksByDay[params.localDay] ?? {},
      };
}

export function staticCheckDictation(
  lessonId: string,
  text: string
): { expectedText: string; sentences: string[]; result: DictationResult; noteVi: string } {
  const entry = LESSON_MAP.get(lessonId);
  if (!entry) throw new Error('Không tìm thấy bài học.');
  if (!text.trim()) throw new Error('Hãy gõ những gì bạn nghe được trước khi đối chiếu.');
  const expectedText = entry.seed.sentences.join(' ');
  const result = alignDictation(expectedText, text, entry.seed.languageNotes ?? []);
  return {
    expectedText,
    sentences: entry.seed.sentences,
    result,
    noteVi: 'Tỷ lệ lỗi từ không suy ra lỗi phát âm khi chưa có bằng chứng âm thanh.',
  };
}

export function staticSubmitAttempt(
  body: Record<string, unknown> & { clientOpId: string }
): { queued: false; progress: ProgressRow; lessonProgressById: Record<string, number>; deduplicated?: boolean } {
  const state = readState();
  const nowIso = new Date().toISOString();
  const localDay =
    typeof body.localDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.localDay)
      ? body.localDay
      : getLocalDateString(new Date(), state.profile.timezone);
  const step = body.step as StepKey;
  const lessonId = String(body.lessonId ?? 'es-01');

  if (state.attempts.some((a) => a.clientOpId === body.clientOpId)) {
    return {
      queued: false,
      deduplicated: true,
      progress: state.progressByDay[localDay] ?? {
        userId: USER_ID,
        day: localDay,
        mask: 0,
        updatedAt: nowIso,
        completedAt: null,
        version: 0,
      },
      lessonProgressById: state.lessonMasksByDay[localDay] ?? {},
    };
  }

  const missingWords = Array.isArray(body.missingWords)
    ? body.missingWords.filter((w): w is string => typeof w === 'string')
    : [];
  const rawCriteria =
    body.speakingCriteria && typeof body.speakingCriteria === 'object'
      ? (body.speakingCriteria as Record<string, unknown>)
      : null;
  const speakingCriteria = rawCriteria
    ? {
        ...(typeof rawCriteria.rhythm === 'boolean' ? { rhythm: rawCriteria.rhythm } : {}),
        ...(typeof rawCriteria.stress === 'boolean' ? { stress: rawCriteria.stress } : {}),
        ...(typeof rawCriteria.finalSounds === 'boolean' ? { finalSounds: rawCriteria.finalSounds } : {}),
        ...(typeof rawCriteria.ownIdea === 'boolean' ? { ownIdea: rawCriteria.ownIdea } : {}),
        focusToImprove:
          rawCriteria.focusToImprove === 'rhythm' ||
          rawCriteria.focusToImprove === 'stress' ||
          rawCriteria.focusToImprove === 'final_sounds' ||
          rawCriteria.focusToImprove === 'own_idea'
            ? (rawCriteria.focusToImprove as 'rhythm' | 'stress' | 'final_sounds' | 'own_idea')
            : null,
      }
    : null;

  const attempt: AttemptRecord = {
    id: body.clientOpId,
    clientOpId: body.clientOpId,
    userId: USER_ID,
    lessonId,
    localDay,
    step,
    attemptType: body.attemptType === 'retry' || body.attemptType === 'review' ? body.attemptType : 'first',
    correct: typeof body.correct === 'boolean' ? body.correct : null,
    wer: typeof body.wer === 'number' && Number.isFinite(body.wer) ? body.wer : null,
    missingWords,
    listenCount: Math.max(0, Math.trunc(Number(body.listenCount ?? 0))),
    selfConfirmed: Boolean(body.selfConfirmed),
    speakingCriteria,
    note: typeof body.note === 'string' ? body.note : null,
    createdAt: nowIso,
  };
  state.attempts.unshift(attempt);

  if (step === 'dictation' && missingWords.length > 0) {
    for (const phrase of Array.from(new Set(missingWords.map((w) => w.toLowerCase()))).slice(0, 12)) {
      const existing = state.reviewItems.find((r) => r.lessonId === lessonId && r.phrase === phrase);
      if (existing) {
        existing.repeatCount += 1;
        existing.lastSeenAt = nowIso;
      } else {
        state.reviewItems.push({
          id: `${lessonId}:${phrase}`,
          userId: USER_ID,
          lessonId,
          phrase,
          source: 'dictation',
          errorType: 'missing',
          repeatCount: 1,
          nextReviewDay: null,
          lastSeenAt: nowIso,
        });
      }
    }
  }

  const progress = body.completeStep
    ? completeStep(state, localDay, lessonId, step, nowIso)
    : state.progressByDay[localDay] ?? {
        userId: USER_ID,
        day: localDay,
        mask: 0,
        updatedAt: nowIso,
        completedAt: null,
        version: 0,
      };

  writeState(state);
  return {
    queued: false,
    progress,
    lessonProgressById: state.lessonMasksByDay[localDay] ?? {},
  };
}

export function staticUpdateProfile(patch: Partial<Profile>): Profile {
  const state = readState();
  const tz = patch.timezone && isValidTimezone(patch.timezone) ? patch.timezone : state.profile.timezone;
  state.profile = {
    ...state.profile,
    ...patch,
    displayName: (patch.displayName ?? state.profile.displayName).trim().slice(0, 60) || state.profile.displayName,
    timezone: tz,
    reminders: patch.reminders ?? state.profile.reminders,
    updatedAt: new Date().toISOString(),
  };
  writeState(state);
  return state.profile;
}

export function staticDryRunReminder(slot: '20:30' | '22:00' | '00:00') {
  const state = readState();
  const localDay = getLocalDateString(new Date(), state.profile.timezone);
  const row = state.progressByDay[localDay];
  const decision = evaluateReminderDecision({
    profile: state.profile,
    slot,
    rowFound: Boolean(row),
    mask: row ? row.mask : null,
  });
  return {
    mode: 'dry_run_static',
    note: 'Chế độ GitHub Pages chỉ xem trước trong trình duyệt — cần máy chủ Node.js để nhắc tự động khi đóng tab.',
    localDay,
    slot,
    maskObserved: row ? row.mask : 0,
    rowFound: Boolean(row),
    decision,
  };
}
