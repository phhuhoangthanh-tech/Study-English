import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { addStepBit, ALL_STEPS_MASK, normalizeMask } from '../shared/bitmask.js';
import { alignDictation, normalizeTextToWords } from '../shared/dictation.js';
import { addCalendarDays, getLocalDateString } from '../shared/time.js';
import type { StepKey } from '../shared/types.js';
import { AUTHORED_DAY_MAP, FOUNDATION_DAYS_WAVE01, MANIFEST_180 } from '../shared/v3/days-wave01.js';
import { DIAGNOSTIC_FORM_A, evaluateDiagnosticSubmission } from '../shared/v3/diagnostic-a.js';
import { IPA_44_CHART } from '../shared/v3/ipa44.js';
import type {
  CourseId,
  DiagnosticResultRecord,
  FoundationDayProgress,
  FoundationOverviewPayload,
  FoundationPace,
  FoundationSrsItem,
} from '../shared/v3/types.js';
import { completeStepAtomic, getAllProgressRows, getProfile } from './db.js';

export const V3_COURSE_VERSION = '3.1.0';

export interface CourseStateRow {
  userId: string;
  activeCourseId: CourseId;
  hasExplicitChoice: boolean;
  currentDayId: string;
  preferredPace: FoundationPace;
  updatedAt: string;
}

export function getOrInitCourseState(db: DatabaseSync, userId: string, now: Date = new Date()): CourseStateRow {
  const row = db
    .prepare('SELECT * FROM v3_course_state WHERE user_id = ?')
    .get(userId) as Record<string, unknown> | undefined;

  if (row) {
    return {
      userId: String(row.user_id),
      activeCourseId: (row.active_course_id === 'core-84' ? 'core-84' : 'foundation-180') as CourseId,
      hasExplicitChoice: Boolean(row.has_explicit_choice),
      currentDayId: String(row.current_day_id || 'D001'),
      preferredPace: (row.preferred_pace === '40m' || row.preferred_pace === '3m'
        ? row.preferred_pace
        : '20m') as FoundationPace,
      updatedAt: String(row.updated_at),
    };
  }

  // Upgrade rule: if user already has V1/V2 progress rows, preserve 'core-84' until they choose V3!
  // Fresh installs default directly to 'foundation-180'.
  const existingV1Progress = getAllProgressRows(db, userId);
  const defaultCourse: CourseId = existingV1Progress.some((r) => r.mask > 0) ? 'core-84' : 'foundation-180';
  const nowIso = now.toISOString();

  db.prepare(`
    INSERT INTO v3_course_state (user_id, active_course_id, has_explicit_choice, current_day_id, preferred_pace, updated_at)
    VALUES (?, ?, 0, 'D001', '20m', ?)
  `).run(userId, defaultCourse, nowIso);

  return {
    userId,
    activeCourseId: defaultCourse,
    hasExplicitChoice: false,
    currentDayId: 'D001',
    preferredPace: '20m',
    updatedAt: nowIso,
  };
}

export function updateCourseState(
  db: DatabaseSync,
  userId: string,
  patch: {
    activeCourseId?: CourseId;
    currentDayId?: string;
    preferredPace?: FoundationPace;
  },
  now: Date = new Date()
): CourseStateRow {
  const cur = getOrInitCourseState(db, userId, now);
  const nextCourse = patch.activeCourseId ?? cur.activeCourseId;
  let nextDay = cur.currentDayId;
  if (patch.currentDayId && AUTHORED_DAY_MAP.has(patch.currentDayId)) {
    nextDay = patch.currentDayId;
  }
  const nextPace = patch.preferredPace ?? cur.preferredPace;
  const explicit = patch.activeCourseId !== undefined ? 1 : cur.hasExplicitChoice ? 1 : 0;
  const nowIso = now.toISOString();

  db.prepare(`
    UPDATE v3_course_state SET
      active_course_id = ?,
      has_explicit_choice = ?,
      current_day_id = ?,
      preferred_pace = ?,
      updated_at = ?
    WHERE user_id = ?
  `).run(nextCourse, explicit, nextDay, nextPace, nowIso, userId);

  return getOrInitCourseState(db, userId, now);
}

export function listV3DayProgress(db: DatabaseSync, userId: string): Record<string, FoundationDayProgress> {
  const rows = db
    .prepare(`SELECT * FROM v3_day_progress WHERE user_id = ? AND course_id = 'foundation-180'`)
    .all(userId) as Array<Record<string, unknown>>;
  const out: Record<string, FoundationDayProgress> = {};
  for (const r of rows) {
    const dayId = String(r.day_id);
    out[dayId] = {
      userId: String(r.user_id),
      courseId: 'foundation-180',
      dayId,
      mask: normalizeMask(Number(r.mask)),
      lastStep: (r.last_step as StepKey) || 'listen',
      pace: (r.pace as FoundationPace) || '20m',
      draftJson: r.draft_json ? String(r.draft_json) : null,
      transferStatus:
        (r.transfer_status as FoundationDayProgress['transferStatus']) || 'pending',
      updatedAt: String(r.updated_at),
      completedAt: r.completed_at ? String(r.completed_at) : null,
    };
  }
  return out;
}

export function saveV3DayDraft(
  db: DatabaseSync,
  params: {
    userId: string;
    dayId: string;
    lastStep: StepKey;
    pace: FoundationPace;
    draftJson: string;
    nowIso: string;
  }
): FoundationDayProgress {
  db.prepare(`
    INSERT INTO v3_day_progress (
      user_id, course_id, day_id, mask, last_step, pace, draft_json, transfer_status, updated_at, completed_at
    ) VALUES (?, 'foundation-180', ?, 0, ?, ?, ?, 'pending', ?, NULL)
    ON CONFLICT(user_id, course_id, day_id) DO UPDATE SET
      last_step = excluded.last_step,
      pace = excluded.pace,
      draft_json = excluded.draft_json,
      updated_at = excluded.updated_at
  `).run(params.userId, params.dayId, params.lastStep, params.pace, params.draftJson.slice(0, 8000), params.nowIso);

  return listV3DayProgress(db, params.userId)[params.dayId];
}

/**
 * Complete a step on a specific Foundation dayId using atomic OR.
 * Also mirrors the step bit onto today's calendar progress table so 20:30 / 22:00 reminders remain accurate.
 * Never marks dayId complete unless THIS dayId has mask === 15.
 */
export function completeV3StepAtomic(
  db: DatabaseSync,
  params: {
    userId: string;
    dayId: string;
    step: StepKey;
    localDay: string;
    pace?: FoundationPace;
    transferStatus?: FoundationDayProgress['transferStatus'];
    nowIso: string;
  }
): FoundationDayProgress {
  const bit = addStepBit(0, params.step);
  const pace = params.pace ?? '20m';

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(`
      INSERT INTO v3_day_progress (
        user_id, course_id, day_id, mask, last_step, pace, draft_json, transfer_status, updated_at, completed_at
      ) VALUES (
        ?, 'foundation-180', ?, ?, ?, ?, NULL,
        ?, ?,
        CASE WHEN (? & ${ALL_STEPS_MASK}) = ${ALL_STEPS_MASK} THEN ? ELSE NULL END
      )
      ON CONFLICT(user_id, course_id, day_id) DO UPDATE SET
        mask = v3_day_progress.mask | excluded.mask,
        last_step = excluded.last_step,
        pace = excluded.pace,
        transfer_status = CASE
          WHEN excluded.transfer_status != 'pending' THEN excluded.transfer_status
          ELSE v3_day_progress.transfer_status
        END,
        updated_at = excluded.updated_at,
        completed_at = COALESCE(
          v3_day_progress.completed_at,
          CASE WHEN (v3_day_progress.mask | excluded.mask) = ${ALL_STEPS_MASK} THEN excluded.updated_at ELSE NULL END
        )
    `).run(
      params.userId,
      params.dayId,
      bit,
      params.step,
      pace,
      params.transferStatus ?? 'pending',
      params.nowIso,
      bit,
      params.nowIso
    );
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  // Mirror onto calendar day progress for reminder compatibility (use es-01 foreign-key anchor)
  completeStepAtomic(db, {
    userId: params.userId,
    day: params.localDay,
    lessonId: 'es-01',
    step: params.step,
    nowIso: params.nowIso,
  });

  return listV3DayProgress(db, params.userId)[params.dayId];
}

export function recordV3ItemAttempt(
  db: DatabaseSync,
  params: {
    clientOpId: string;
    userId: string;
    dayId: string;
    itemId: string;
    step: StepKey;
    phase: 'recognition' | 'dictation' | 'shadowing' | 'speaking' | 'transfer';
    speed: number;
    listenCount: number;
    usedHint: boolean;
    usedTranscriptAssist: boolean;
    technicalError: boolean;
    unknownWord: boolean;
    answerText: string | null;
    correct: boolean | null;
    localDay: string;
    skillLabel: string;
    nowIso: string;
  }
): { deduplicated: boolean; isFirstBlind: boolean; priorWrongCount: number } {
  const dup = db
    .prepare('SELECT attempt_id, user_id, is_first_blind FROM v3_attempts WHERE client_op_id = ?')
    .get(params.clientOpId) as { attempt_id: string; user_id: string; is_first_blind: number } | undefined;

  if (dup) {
    if (dup.user_id !== params.userId) throw new Error('CONFLICT_OP_ID');
    return { deduplicated: true, isFirstBlind: Boolean(dup.is_first_blind), priorWrongCount: 0 };
  }

  const priorRows = db
    .prepare(
      'SELECT correct, technical_error FROM v3_attempts WHERE user_id = ? AND day_id = ? AND item_id = ?'
    )
    .all(params.userId, params.dayId, params.itemId) as Array<{ correct: number | null; technical_error: number }>;

  const nonTechPriors = priorRows.filter((r) => !r.technical_error);
  const priorWrongCount = nonTechPriors.filter((r) => r.correct === 0).length;

  // Blind first attempt ONLY if zero prior non-tech attempts AND no hint AND no transcript assist AND not a tech error
  const isFirstBlind =
    nonTechPriors.length === 0 &&
    !params.usedHint &&
    !params.usedTranscriptAssist &&
    !params.technicalError;

  db.prepare(`
    INSERT INTO v3_attempts (
      attempt_id, client_op_id, user_id, course_id, day_id, item_id, course_version,
      step, phase, speed, listen_count, used_hint, used_transcript_assist,
      technical_error, unknown_word, answer_text, correct, is_first_blind, created_at
    ) VALUES (?, ?, ?, 'foundation-180', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    params.clientOpId,
    params.userId,
    params.dayId,
    params.itemId,
    V3_COURSE_VERSION,
    params.step,
    params.phase,
    params.speed,
    Math.max(0, Math.trunc(params.listenCount)),
    params.usedHint ? 1 : 0,
    params.usedTranscriptAssist ? 1 : 0,
    params.technicalError ? 1 : 0,
    params.unknownWord ? 1 : 0,
    params.answerText ? params.answerText.slice(0, 500) : null,
    params.correct === null ? null : params.correct ? 1 : 0,
    isFirstBlind ? 1 : 0,
    params.nowIso
  );

  // Schedule SRS (+1, +3, +7, +14 days) strictly on real learner attempts (never on unseen days!)
  if (!params.technicalError && params.correct !== null) {
    updateSrsSchedule(db, {
      userId: params.userId,
      dayId: params.dayId,
      itemId: params.itemId,
      skillLabel: params.skillLabel,
      correct: params.correct && !params.usedTranscriptAssist,
      localDay: params.localDay,
      nowIso: params.nowIso,
    });
  }

  return { deduplicated: false, isFirstBlind, priorWrongCount };
}

const SRS_STEPS: Array<1 | 3 | 7 | 14> = [1, 3, 7, 14];

function updateSrsSchedule(
  db: DatabaseSync,
  params: {
    userId: string;
    dayId: string;
    itemId: string;
    skillLabel: string;
    correct: boolean;
    localDay: string;
    nowIso: string;
  }
): void {
  const existing = db
    .prepare('SELECT id, interval_days, fail_count FROM v3_srs_queue WHERE user_id = ? AND day_id = ? AND item_id = ?')
    .get(params.userId, params.dayId, params.itemId) as
    | { id: string; interval_days: number; fail_count: number }
    | undefined;

  if (!existing) {
    // Only queue SRS when learner makes an error or needs reinforcement
    if (params.correct) return;
    const due = addCalendarDays(params.localDay, 1);
    db.prepare(`
      INSERT INTO v3_srs_queue (id, user_id, day_id, item_id, skill_label, interval_days, due_local_day, fail_count, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, 1, ?)
    `).run(crypto.randomUUID(), params.userId, params.dayId, params.itemId, params.skillLabel, due, params.nowIso);
    return;
  }

  let nextInterval: 1 | 3 | 7 | 14 = 1;
  let nextFail = existing.fail_count;
  if (params.correct) {
    const idx = SRS_STEPS.indexOf(existing.interval_days as 1 | 3 | 7 | 14);
    nextInterval = SRS_STEPS[Math.min(SRS_STEPS.length - 1, idx + 1)] ?? 3;
  } else {
    nextInterval = 1;
    nextFail += 1;
  }
  const due = addCalendarDays(params.localDay, nextInterval);
  db.prepare(`
    UPDATE v3_srs_queue SET interval_days = ?, due_local_day = ?, fail_count = ?, updated_at = ?
    WHERE id = ?
  `).run(nextInterval, due, nextFail, params.nowIso, existing.id);
}

export function listDueSrsItems(db: DatabaseSync, userId: string, todayLocal: string): FoundationSrsItem[] {
  const rows = db
    .prepare(
      'SELECT * FROM v3_srs_queue WHERE user_id = ? AND due_local_day <= ? ORDER BY due_local_day ASC LIMIT 20'
    )
    .all(userId, todayLocal) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    dayId: String(r.day_id),
    itemId: String(r.item_id),
    skillLabel: String(r.skill_label),
    intervalDays: (Number(r.interval_days) as 1 | 3 | 7 | 14) || 1,
    dueLocalDay: String(r.due_local_day),
    failCount: Number(r.fail_count),
    updatedAt: String(r.updated_at),
  }));
}

export function saveDiagnosticAResult(
  db: DatabaseSync,
  params: {
    userId: string;
    skipped: boolean;
    speakerChecked: boolean;
    answers: Record<string, string>;
    nowIso: string;
  }
): DiagnosticResultRecord {
  const evaluated = evaluateDiagnosticSubmission({
    id: crypto.randomUUID(),
    userId: params.userId,
    form: 'A',
    questions: DIAGNOSTIC_FORM_A,
    skipped: params.skipped,
    speakerChecked: params.speakerChecked,
    answers: params.answers,
    nowIso: params.nowIso,
  });

  db.prepare(`
    INSERT INTO v3_diagnostics (
      id, user_id, form, skipped, speaker_checked, total_correct, total_attempted, total_questions, result_json, created_at
    ) VALUES (?, ?, 'A', ?, ?, ?, ?, ?, ?, ?)
  `).run(
    evaluated.id,
    params.userId,
    evaluated.skipped ? 1 : 0,
    evaluated.speakerChecked ? 1 : 0,
    evaluated.totalCorrect,
    evaluated.totalAttempted,
    evaluated.totalQuestions,
    JSON.stringify(evaluated),
    params.nowIso
  );

  return evaluated;
}

export function getLatestDiagnosticA(db: DatabaseSync, userId: string): DiagnosticResultRecord | null {
  const row = db
    .prepare(`SELECT result_json FROM v3_diagnostics WHERE user_id = ? AND form = 'A' ORDER BY created_at DESC LIMIT 1`)
    .get(userId) as { result_json: string } | undefined;
  if (!row) return null;
  return JSON.parse(row.result_json) as DiagnosticResultRecord;
}

export function evaluateFoundationDictation(params: {
  dayId: string;
  userText: string;
  unknownWordMarked: boolean;
}) {
  const day = AUTHORED_DAY_MAP.get(params.dayId);
  if (!day) throw new Error('DAY_NOT_FOUND');

  const normUser = normalizeTextToWords(params.userText).join(' ');
  const candidates = [day.dictation.expectedText, ...(day.dictation.acceptableVariants ?? [])];
  let bestDiff = alignDictation(day.dictation.expectedText, params.userText);
  let matchedExact = false;

  for (const cand of candidates) {
    if (normalizeTextToWords(cand).join(' ') === normUser && normUser.length > 0) {
      matchedExact = true;
      bestDiff = alignDictation(cand, params.userText);
      break;
    }
  }

  // Classify error type for beginner pedagogy: exact, missing_word, spelling_or_sound, unknown_word
  let errorCategory: 'exact' | 'unknown_word' | 'missing_word' | 'spelling_or_sound' = 'exact';
  if (!matchedExact) {
    if (params.unknownWordMarked) errorCategory = 'unknown_word';
    else if (bestDiff.missing > 0 && bestDiff.substitutions === 0) errorCategory = 'missing_word';
    else errorCategory = 'spelling_or_sound';
  }

  return {
    exact: matchedExact,
    expectedText: day.dictation.expectedText,
    fullSentenceText: day.dictation.audioText,
    explanationVi: day.dictation.explanationVi,
    errorCategory,
    diff: bestDiff,
  };
}

export function buildV3Overview(db: DatabaseSync, userId: string, now: Date = new Date()): FoundationOverviewPayload {
  const profile = getProfile(db, userId)!;
  const todayLocal = getLocalDateString(now, profile.timezone);
  const state = getOrInitCourseState(db, userId, now);
  const dayProgressById = listV3DayProgress(db, userId);

  // Study day resume logic: never jump ahead on calendar change; stay on currentDayId until completed!
  let currentDayId = state.currentDayId;
  if (!AUTHORED_DAY_MAP.has(currentDayId)) {
    currentDayId = 'D001';
  }

  return {
    activeCourseId: state.activeCourseId,
    courseVersion: V3_COURSE_VERSION,
    currentDayId,
    authoredCount: FOUNDATION_DAYS_WAVE01.length,
    totalManifestSlots: MANIFEST_180.length,
    manifest: MANIFEST_180,
    dayProgressById,
    diagnosticA: getLatestDiagnosticA(db, userId),
    srsDueItems: listDueSrsItems(db, userId, todayLocal),
    ipaCount: IPA_44_CHART.length,
  };
}
