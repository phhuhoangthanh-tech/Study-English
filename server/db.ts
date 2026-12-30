import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ALL_STEPS_MASK, addStepBit, normalizeMask } from '../shared/bitmask.js';
import { LESSONS_SEED } from '../shared/lessons-seed.js';
import { DEFAULT_TIMEZONE, getLocalDateString, normalizeTimezone } from '../shared/time.js';
import type {
  AttemptRecord,
  LessonChoice,
  LessonTopic,
  Profile,
  ProgressRow,
  PublicLesson,
  RawLessonSeed,
  ReminderDeliveryState,
  ReminderLogEntry,
  ReminderSlot,
  ReviewItem,
  StepKey,
} from '../shared/types.js';

export const DEFAULT_USER_ID = 'hoang-default';

export interface DbContext {
  db: DatabaseSync;
  dbPath: string;
  close: () => void;
}

export function openDatabase(dbPath: string): DbContext {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  runMigrations(db);
  return {
    db,
    dbPath,
    close: () => db.close(),
  };
}

const MIGRATIONS: Array<{ version: number; name: string; sql: string }> = [
  {
    version: 1,
    name: 'initial_echostep_v1',
    sql: `
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
        start_date TEXT NOT NULL,
        goal_text TEXT NOT NULL DEFAULT 'IELTS 6.0–7.0 & Du học châu Âu (AI / Data Science)',
        preferred_topic TEXT NOT NULL DEFAULT 'ALL',
        reminder_channel TEXT NOT NULL DEFAULT 'in_app',
        reminder_2030_enabled INTEGER NOT NULL DEFAULT 1,
        reminder_2030_time TEXT NOT NULL DEFAULT '20:30',
        reminder_2200_enabled INTEGER NOT NULL DEFAULT 1,
        reminder_2200_time TEXT NOT NULL DEFAULT '22:00',
        reminder_0000_enabled INTEGER NOT NULL DEFAULT 1,
        reminder_0000_time TEXT NOT NULL DEFAULT '00:00',
        current_lesson_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS lessons (
        id TEXT PRIMARY KEY,
        order_index INTEGER NOT NULL,
        title TEXT NOT NULL,
        topic TEXT NOT NULL,
        sentences_json TEXT NOT NULL,
        audio_url TEXT,
        audio_type TEXT NOT NULL DEFAULT 'synthetic',
        question TEXT NOT NULL,
        correct_text TEXT NOT NULL,
        distractor_text TEXT NOT NULL,
        evidence_sentence INTEGER NOT NULL,
        speaking_prompt TEXT NOT NULL,
        explanation_vi TEXT NOT NULL,
        hint_vi TEXT NOT NULL,
        distractor_reason_vi TEXT NOT NULL,
        shadow_chunks_json TEXT NOT NULL,
        language_notes_json TEXT NOT NULL,
        speaking_hints_vi_json TEXT NOT NULL,
        variant_question_json TEXT NOT NULL
      );

      -- Legacy-compatible progress table: progress(user_id, day, mask)
      -- bit 1=listen, 2=dictation, 4=shadowing, 8=speaking
      CREATE TABLE IF NOT EXISTS progress (
        user_id TEXT NOT NULL,
        day TEXT NOT NULL,
        mask INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (user_id, day),
        FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS lesson_daily_progress (
        user_id TEXT NOT NULL,
        day TEXT NOT NULL,
        lesson_id TEXT NOT NULL,
        mask INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, day, lesson_id),
        FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE,
        FOREIGN KEY (lesson_id) REFERENCES lessons(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS attempts (
        id TEXT PRIMARY KEY,
        client_op_id TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL,
        lesson_id TEXT NOT NULL,
        local_day TEXT NOT NULL,
        step TEXT NOT NULL,
        attempt_type TEXT NOT NULL,
        correct INTEGER,
        wer REAL,
        missing_words_json TEXT NOT NULL DEFAULT '[]',
        listen_count INTEGER NOT NULL DEFAULT 0,
        self_confirmed INTEGER NOT NULL DEFAULT 0,
        speaking_criteria_json TEXT,
        note TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE,
        FOREIGN KEY (lesson_id) REFERENCES lessons(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_attempts_user_day ON attempts(user_id, local_day);
      CREATE INDEX IF NOT EXISTS idx_attempts_user_lesson ON attempts(user_id, lesson_id);

      CREATE TABLE IF NOT EXISTS review_items (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        lesson_id TEXT NOT NULL,
        phrase TEXT NOT NULL,
        source TEXT NOT NULL,
        error_type TEXT NOT NULL,
        repeat_count INTEGER NOT NULL DEFAULT 1,
        next_review_day TEXT,
        last_seen_at TEXT NOT NULL,
        UNIQUE (user_id, lesson_id, phrase, error_type),
        FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS reminder_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        local_day TEXT NOT NULL,
        slot TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 1,
        skip_reason TEXT,
        message_preview TEXT,
        provider_message_id TEXT,
        mask_observed INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (user_id, local_day, slot),
        FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        endpoint TEXT NOT NULL UNIQUE,
        keys_json TEXT NOT NULL,
        user_agent TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS user_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
      );
    `,
  },
  {
    version: 2,
    name: 'echostep_v3_foundation_wave01',
    sql: `
      CREATE TABLE IF NOT EXISTS v3_course_state (
        user_id TEXT PRIMARY KEY,
        active_course_id TEXT NOT NULL DEFAULT 'foundation-180',
        has_explicit_choice INTEGER NOT NULL DEFAULT 0,
        current_day_id TEXT NOT NULL DEFAULT 'D001',
        preferred_pace TEXT NOT NULL DEFAULT '20m',
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS v3_day_progress (
        user_id TEXT NOT NULL,
        course_id TEXT NOT NULL DEFAULT 'foundation-180',
        day_id TEXT NOT NULL,
        mask INTEGER NOT NULL DEFAULT 0,
        last_step TEXT NOT NULL DEFAULT 'listen',
        pace TEXT NOT NULL DEFAULT '20m',
        draft_json TEXT,
        transfer_status TEXT NOT NULL DEFAULT 'pending',
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        PRIMARY KEY (user_id, course_id, day_id),
        FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS v3_attempts (
        attempt_id TEXT PRIMARY KEY,
        client_op_id TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL,
        course_id TEXT NOT NULL DEFAULT 'foundation-180',
        day_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        course_version TEXT NOT NULL DEFAULT '3.1.0',
        step TEXT NOT NULL,
        phase TEXT NOT NULL,
        speed REAL NOT NULL DEFAULT 1,
        listen_count INTEGER NOT NULL DEFAULT 0,
        used_hint INTEGER NOT NULL DEFAULT 0,
        used_transcript_assist INTEGER NOT NULL DEFAULT 0,
        technical_error INTEGER NOT NULL DEFAULT 0,
        unknown_word INTEGER NOT NULL DEFAULT 0,
        answer_text TEXT,
        correct INTEGER,
        is_first_blind INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_v3_attempts_user_day ON v3_attempts(user_id, day_id, item_id);

      CREATE TABLE IF NOT EXISTS v3_diagnostics (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        form TEXT NOT NULL,
        skipped INTEGER NOT NULL DEFAULT 0,
        speaker_checked INTEGER NOT NULL DEFAULT 0,
        total_correct INTEGER NOT NULL DEFAULT 0,
        total_attempted INTEGER NOT NULL DEFAULT 0,
        total_questions INTEGER NOT NULL DEFAULT 12,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS v3_srs_queue (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        day_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        skill_label TEXT NOT NULL,
        interval_days INTEGER NOT NULL DEFAULT 1,
        due_local_day TEXT NOT NULL,
        fail_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        UNIQUE (user_id, day_id, item_id),
        FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
      );
    `,
  },
];

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((r) => r.version));

  for (const mig of MIGRATIONS) {
    if (applied.has(mig.version)) continue;
    db.exec('BEGIN;');
    try {
      db.exec(mig.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        mig.version,
        mig.name,
        new Date().toISOString()
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
}

/** Idempotent seed of the 14 lessons + default Hoàng profile (safe to re-run repeatedly). */
export function seedDatabase(db: DatabaseSync, now: Date = new Date()): { lessonsSeeded: number } {
  const upsertLesson = db.prepare(`
    INSERT INTO lessons (
      id, order_index, title, topic, sentences_json, audio_url, audio_type,
      question, correct_text, distractor_text, evidence_sentence, speaking_prompt,
      explanation_vi, hint_vi, distractor_reason_vi, shadow_chunks_json,
      language_notes_json, speaking_hints_vi_json, variant_question_json
    ) VALUES (?, ?, ?, ?, ?, NULL, 'synthetic', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      order_index = excluded.order_index,
      title = excluded.title,
      topic = excluded.topic,
      sentences_json = excluded.sentences_json,
      question = excluded.question,
      correct_text = excluded.correct_text,
      distractor_text = excluded.distractor_text,
      evidence_sentence = excluded.evidence_sentence,
      speaking_prompt = excluded.speaking_prompt,
      explanation_vi = excluded.explanation_vi,
      hint_vi = excluded.hint_vi,
      distractor_reason_vi = excluded.distractor_reason_vi,
      shadow_chunks_json = excluded.shadow_chunks_json,
      language_notes_json = excluded.language_notes_json,
      speaking_hints_vi_json = excluded.speaking_hints_vi_json,
      variant_question_json = excluded.variant_question_json
  `);

  db.exec('BEGIN;');
  try {
    LESSONS_SEED.forEach((lesson, idx) => {
      upsertLesson.run(
        lesson.id,
        idx + 1,
        lesson.title,
        lesson.topic,
        JSON.stringify(lesson.sentences),
        lesson.question,
        lesson.correct,
        lesson.distractor,
        lesson.evidenceSentence,
        lesson.speakingPrompt,
        lesson.explanationVi,
        lesson.hintVi,
        lesson.distractorReasonVi,
        JSON.stringify(lesson.shadowChunks),
        JSON.stringify(lesson.languageNotes ?? []),
        JSON.stringify(lesson.speakingHintsVi),
        JSON.stringify(lesson.variantQuestion)
      );
    });

    const todayLocal = getLocalDateString(now, DEFAULT_TIMEZONE);
    const nowIso = now.toISOString();
    db.prepare(`
      INSERT OR IGNORE INTO profiles (
        id, display_name, timezone, start_date, goal_text, preferred_topic,
        reminder_channel, current_lesson_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'ALL', 'in_app', 'es-01', ?, ?)
    `).run(
      DEFAULT_USER_ID,
      'Hoàng',
      DEFAULT_TIMEZONE,
      todayLocal,
      'IELTS 6.0–7.0 & Du học châu Âu (AI / Data Science)',
      nowIso,
      nowIso
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { lessonsSeeded: LESSONS_SEED.length };
}

/** Create or fetch an isolated profile (used for multi-account tests / future auth). */
export function ensureProfile(
  db: DatabaseSync,
  params: { id: string; displayName: string; timezone?: string; startDate?: string },
  now: Date = new Date()
): Profile {
  const existing = getProfile(db, params.id);
  if (existing) return existing;
  const tz = normalizeTimezone(params.timezone ?? DEFAULT_TIMEZONE);
  const startDate = params.startDate ?? getLocalDateString(now, tz);
  const nowIso = now.toISOString();
  db.prepare(`
    INSERT INTO profiles (
      id, display_name, timezone, start_date, goal_text, preferred_topic,
      reminder_channel, current_lesson_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'IELTS 6.0–7.0 & Du học châu Âu (AI / Data Science)', 'ALL', 'in_app', 'es-01', ?, ?)
  `).run(params.id, params.displayName, tz, startDate, nowIso, nowIso);
  return getProfile(db, params.id)!;
}

export function getProfile(db: DatabaseSync, userId: string): Profile | null {
  const row = db.prepare('SELECT * FROM profiles WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return mapProfileRow(row);
}

export function listAllProfiles(db: DatabaseSync): Profile[] {
  const rows = db.prepare('SELECT * FROM profiles ORDER BY created_at ASC').all() as Array<Record<string, unknown>>;
  return rows.map(mapProfileRow);
}

function mapProfileRow(row: Record<string, unknown>): Profile {
  return {
    id: String(row.id),
    displayName: String(row.display_name),
    timezone: normalizeTimezone(String(row.timezone)),
    startDate: String(row.start_date),
    goalText: String(row.goal_text),
    preferredTopic: String(row.preferred_topic) as Profile['preferredTopic'],
    reminderChannel: String(row.reminder_channel) as Profile['reminderChannel'],
    reminders: {
      eveningFirst: {
        enabled: Boolean(row.reminder_2030_enabled),
        time: String(row.reminder_2030_time || '20:30'),
      },
      eveningLast: {
        enabled: Boolean(row.reminder_2200_enabled),
        time: String(row.reminder_2200_time || '22:00'),
      },
      midnightRollover: {
        enabled: Boolean(row.reminder_0000_enabled),
        time: String(row.reminder_0000_time || '00:00'),
      },
    },
    currentLessonId: row.current_lesson_id ? String(row.current_lesson_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function updateProfile(
  db: DatabaseSync,
  userId: string,
  patch: Partial<{
    displayName: string;
    timezone: string;
    preferredTopic: LessonTopic | 'ALL';
    reminderChannel: 'in_app' | 'web_push' | 'none';
    currentLessonId: string | null;
    reminders: Profile['reminders'];
  }>,
  now: Date = new Date()
): Profile | null {
  const existing = getProfile(db, userId);
  if (!existing) return null;

  const displayName = (patch.displayName ?? existing.displayName).trim().slice(0, 60) || existing.displayName;
  const timezone = patch.timezone ? normalizeTimezone(patch.timezone) : existing.timezone;
  const preferredTopic = patch.preferredTopic ?? existing.preferredTopic;
  const reminderChannel = patch.reminderChannel ?? existing.reminderChannel;
  const currentLessonId =
    patch.currentLessonId === undefined ? existing.currentLessonId : patch.currentLessonId;
  const reminders = patch.reminders ?? existing.reminders;

  db.prepare(`
    UPDATE profiles SET
      display_name = ?,
      timezone = ?,
      preferred_topic = ?,
      reminder_channel = ?,
      current_lesson_id = ?,
      reminder_2030_enabled = ?,
      reminder_2030_time = ?,
      reminder_2200_enabled = ?,
      reminder_2200_time = ?,
      reminder_0000_enabled = ?,
      reminder_0000_time = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    displayName,
    timezone,
    preferredTopic,
    reminderChannel,
    currentLessonId,
    reminders.eveningFirst.enabled ? 1 : 0,
    reminders.eveningFirst.time || '20:30',
    reminders.eveningLast.enabled ? 1 : 0,
    reminders.eveningLast.time || '22:00',
    reminders.midnightRollover.enabled ? 1 : 0,
    reminders.midnightRollover.time || '00:00',
    now.toISOString(),
    userId
  );

  return getProfile(db, userId);
}

/** Stable deterministic choice IDs + shuffled display order per user+lesson (never leaks correctId). */
function buildChoices(
  seedKey: string,
  correctText: string,
  distractorText: string
): { choices: LessonChoice[]; correctId: string } {
  const correctId = `c_${crypto.createHash('sha256').update(`${seedKey}:ok`).digest('hex').slice(0, 8)}`;
  const distractorId = `c_${crypto.createHash('sha256').update(`${seedKey}:no`).digest('hex').slice(0, 8)}`;
  const swapBit = crypto.createHash('sha256').update(`${seedKey}:order`).digest()[0] & 1;
  const choices: LessonChoice[] =
    swapBit === 0
      ? [
          { id: correctId, text: correctText },
          { id: distractorId, text: distractorText },
        ]
      : [
          { id: distractorId, text: distractorText },
          { id: correctId, text: correctText },
        ];
  return { choices, correctId };
}

export interface InternalLesson extends RawLessonSeed {
  orderIndex: number;
  audioUrl: string | null;
  audioType: 'synthetic' | 'custom_file' | 'licensed_audio';
  publicChoices: LessonChoice[];
  correctChoiceId: string;
  variantPublicChoices: LessonChoice[];
  variantCorrectChoiceId: string;
}

export function getLessonInternal(db: DatabaseSync, lessonId: string, userId: string): InternalLesson | null {
  const row = db.prepare('SELECT * FROM lessons WHERE id = ?').get(lessonId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return mapLessonInternal(row, userId);
}

export function listLessonsInternal(db: DatabaseSync, userId: string): InternalLesson[] {
  const rows = db.prepare('SELECT * FROM lessons ORDER BY order_index ASC').all() as Array<Record<string, unknown>>;
  return rows.map((row) => mapLessonInternal(row, userId));
}

function mapLessonInternal(row: Record<string, unknown>, userId: string): InternalLesson {
  const id = String(row.id);
  const correct = String(row.correct_text);
  const distractor = String(row.distractor_text);
  const variant = JSON.parse(String(row.variant_question_json)) as RawLessonSeed['variantQuestion'];

  const mainChoices = buildChoices(`${userId}:${id}:main`, correct, distractor);
  const variantChoices = buildChoices(`${userId}:${id}:variant`, variant.correct, variant.distractor);

  return {
    id,
    orderIndex: Number(row.order_index),
    title: String(row.title),
    topic: String(row.topic) as LessonTopic,
    sentences: JSON.parse(String(row.sentences_json)) as string[],
    audioUrl: row.audio_url ? String(row.audio_url) : null,
    audioType: String(row.audio_type) as InternalLesson['audioType'],
    question: String(row.question),
    correct,
    distractor,
    evidenceSentence: Number(row.evidence_sentence),
    speakingPrompt: String(row.speaking_prompt),
    explanationVi: String(row.explanation_vi),
    hintVi: String(row.hint_vi),
    distractorReasonVi: String(row.distractor_reason_vi),
    shadowChunks: JSON.parse(String(row.shadow_chunks_json)) as string[],
    languageNotes: JSON.parse(String(row.language_notes_json)) as RawLessonSeed['languageNotes'],
    speakingHintsVi: JSON.parse(String(row.speaking_hints_vi_json)) as string[],
    variantQuestion: variant,
    publicChoices: mainChoices.choices,
    correctChoiceId: mainChoices.correctId,
    variantPublicChoices: variantChoices.choices,
    variantCorrectChoiceId: variantChoices.correctId,
  };
}

export function toPublicLesson(internal: InternalLesson): PublicLesson {
  return {
    id: internal.id,
    orderIndex: internal.orderIndex,
    title: internal.title,
    topic: internal.topic,
    sentenceCount: internal.sentences.length,
    sentences: internal.sentences,
    audioUrl: internal.audioUrl,
    audioType: internal.audioType,
    question: internal.question,
    choices: internal.publicChoices,
    evidenceSentence: internal.evidenceSentence,
    speakingPrompt: internal.speakingPrompt,
    shadowChunks: internal.shadowChunks,
    speakingHintsVi: internal.speakingHintsVi,
    languageNotes: internal.languageNotes ?? [],
    variantQuestion: {
      question: internal.variantQuestion.question,
      choices: internal.variantPublicChoices,
      evidenceSentence: internal.variantQuestion.evidenceSentence,
    },
  };
}

export function getProgressRow(
  db: DatabaseSync,
  userId: string,
  day: string
): { rowFound: boolean; row: ProgressRow | null } {
  const res = db
    .prepare('SELECT user_id, day, mask, updated_at, completed_at, version FROM progress WHERE user_id = ? AND day = ?')
    .get(userId, day) as Record<string, unknown> | undefined;
  if (!res) return { rowFound: false, row: null };
  return {
    rowFound: true,
    row: {
      userId: String(res.user_id),
      day: String(res.day),
      mask: normalizeMask(Number(res.mask)),
      updatedAt: String(res.updated_at),
      completedAt: res.completed_at ? String(res.completed_at) : null,
      version: Number(res.version ?? 1),
    },
  };
}

export function getAllProgressRows(db: DatabaseSync, userId: string): ProgressRow[] {
  const rows = db
    .prepare(
      'SELECT user_id, day, mask, updated_at, completed_at, version FROM progress WHERE user_id = ? ORDER BY day DESC'
    )
    .all(userId) as Array<Record<string, unknown>>;
  return rows.map((res) => ({
    userId: String(res.user_id),
    day: String(res.day),
    mask: normalizeMask(Number(res.mask)),
    updatedAt: String(res.updated_at),
    completedAt: res.completed_at ? String(res.completed_at) : null,
    version: Number(res.version ?? 1),
  }));
}

export function getLessonMasksForDay(db: DatabaseSync, userId: string, day: string): Record<string, number> {
  const rows = db
    .prepare('SELECT lesson_id, mask FROM lesson_daily_progress WHERE user_id = ? AND day = ?')
    .all(userId, day) as Array<{ lesson_id: string; mask: number }>;
  const out: Record<string, number> = {};
  for (const r of rows) out[r.lesson_id] = normalizeMask(r.mask);
  return out;
}

/**
 * Atomic step completion via SQLite bitwise OR.
 * Safe under concurrent tabs / retries: repeated completions never double-count.
 * Also stores per-lesson progress separately without overwriting other lessons.
 */
export function completeStepAtomic(
  db: DatabaseSync,
  params: {
    userId: string;
    day: string;
    lessonId: string;
    step: StepKey;
    nowIso?: string;
  }
): ProgressRow {
  const bitToAdd = addStepBit(0, params.step);
  const nowIso = params.nowIso ?? new Date().toISOString();

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(`
      INSERT INTO progress (user_id, day, mask, updated_at, completed_at, version)
      VALUES (?, ?, ?, ?, CASE WHEN (? & ${ALL_STEPS_MASK}) = ${ALL_STEPS_MASK} THEN ? ELSE NULL END, 1)
      ON CONFLICT(user_id, day) DO UPDATE SET
        mask = progress.mask | excluded.mask,
        updated_at = excluded.updated_at,
        completed_at = COALESCE(
          progress.completed_at,
          CASE WHEN (progress.mask | excluded.mask) = ${ALL_STEPS_MASK} THEN excluded.updated_at ELSE NULL END
        ),
        version = progress.version + 1
    `).run(params.userId, params.day, bitToAdd, nowIso, bitToAdd, nowIso);

    db.prepare(`
      INSERT INTO lesson_daily_progress (user_id, day, lesson_id, mask, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, day, lesson_id) DO UPDATE SET
        mask = lesson_daily_progress.mask | excluded.mask,
        updated_at = excluded.updated_at
    `).run(params.userId, params.day, params.lessonId, bitToAdd, nowIso);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return getProgressRow(db, params.userId, params.day).row!;
}

export function recordAttempt(
  db: DatabaseSync,
  params: {
    clientOpId: string;
    userId: string;
    lessonId: string;
    localDay: string;
    step: StepKey;
    attemptType: 'first' | 'retry' | 'review';
    correct?: boolean | null;
    wer?: number | null;
    missingWords?: string[];
    listenCount?: number;
    selfConfirmed?: boolean;
    speakingCriteria?: AttemptRecord['speakingCriteria'];
    note?: string | null;
    completeStep?: boolean;
    createdAt?: string;
  }
): { attempt: AttemptRecord; deduplicated: boolean; progress: ProgressRow } {
  const existing = db
    .prepare('SELECT * FROM attempts WHERE client_op_id = ?')
    .get(params.clientOpId) as Record<string, unknown> | undefined;

  if (existing) {
    // Reject cross-account clientOpId collision silently without exposing other user's data
    if (String(existing.user_id) !== params.userId) {
      throw new Error('CONFLICT_OP_ID');
    }
    const progress =
      getProgressRow(db, params.userId, String(existing.local_day)).row ?? {
        userId: params.userId,
        day: String(existing.local_day),
        mask: 0,
        updatedAt: new Date().toISOString(),
        completedAt: null,
        version: 0,
      };
    return { attempt: mapAttemptRow(existing), deduplicated: true, progress };
  }

  const id = crypto.randomUUID();
  const createdAt = params.createdAt ?? new Date().toISOString();
  const missingWords = (params.missingWords ?? []).slice(0, 60);

  db.prepare(`
    INSERT INTO attempts (
      id, client_op_id, user_id, lesson_id, local_day, step, attempt_type,
      correct, wer, missing_words_json, listen_count, self_confirmed,
      speaking_criteria_json, note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    params.clientOpId,
    params.userId,
    params.lessonId,
    params.localDay,
    params.step,
    params.attemptType,
    params.correct == null ? null : params.correct ? 1 : 0,
    params.wer ?? null,
    JSON.stringify(missingWords),
    Math.max(0, Math.trunc(params.listenCount ?? 0)),
    params.selfConfirmed ? 1 : 0,
    params.speakingCriteria ? JSON.stringify(params.speakingCriteria) : null,
    params.note ? params.note.slice(0, 500) : null,
    createdAt
  );

  // Track missed dictation words & speaking focus in review_items
  if (params.step === 'dictation' && missingWords.length > 0) {
    const uniqueWords = Array.from(new Set(missingWords.map((w) => w.toLowerCase()).filter(Boolean))).slice(0, 12);
    for (const phrase of uniqueWords) {
      upsertReviewItem(db, {
        userId: params.userId,
        lessonId: params.lessonId,
        phrase,
        source: 'dictation',
        errorType: 'missing',
        nowIso: createdAt,
      });
    }
  }
  if (params.step === 'speaking' && params.speakingCriteria?.focusToImprove) {
    upsertReviewItem(db, {
      userId: params.userId,
      lessonId: params.lessonId,
      phrase: params.speakingCriteria.focusToImprove,
      source: 'speaking',
      errorType: 'speaking_focus',
      nowIso: createdAt,
    });
  }

  let progress: ProgressRow;
  if (params.completeStep) {
    progress = completeStepAtomic(db, {
      userId: params.userId,
      day: params.localDay,
      lessonId: params.lessonId,
      step: params.step,
      nowIso: createdAt,
    });
  } else {
    progress =
      getProgressRow(db, params.userId, params.localDay).row ?? {
        userId: params.userId,
        day: params.localDay,
        mask: 0,
        updatedAt: createdAt,
        completedAt: null,
        version: 0,
      };
  }

  const inserted = db.prepare('SELECT * FROM attempts WHERE id = ?').get(id) as Record<string, unknown>;
  return { attempt: mapAttemptRow(inserted), deduplicated: false, progress };
}

function upsertReviewItem(
  db: DatabaseSync,
  params: {
    userId: string;
    lessonId: string;
    phrase: string;
    source: ReviewItem['source'];
    errorType: ReviewItem['errorType'];
    nowIso: string;
  }
): void {
  db.prepare(`
    INSERT INTO review_items (id, user_id, lesson_id, phrase, source, error_type, repeat_count, next_review_day, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?)
    ON CONFLICT(user_id, lesson_id, phrase, error_type) DO UPDATE SET
      repeat_count = review_items.repeat_count + 1,
      last_seen_at = excluded.last_seen_at
  `).run(crypto.randomUUID(), params.userId, params.lessonId, params.phrase, params.source, params.errorType, params.nowIso);
}

function mapAttemptRow(row: Record<string, unknown>): AttemptRecord {
  return {
    id: String(row.id),
    clientOpId: String(row.client_op_id),
    userId: String(row.user_id),
    lessonId: String(row.lesson_id),
    localDay: String(row.local_day),
    step: String(row.step) as StepKey,
    attemptType: String(row.attempt_type) as AttemptRecord['attemptType'],
    correct: row.correct === null || row.correct === undefined ? null : Boolean(row.correct),
    wer: row.wer === null || row.wer === undefined ? null : Number(row.wer),
    missingWords: JSON.parse(String(row.missing_words_json || '[]')) as string[],
    listenCount: Number(row.listen_count ?? 0),
    selfConfirmed: Boolean(row.self_confirmed),
    speakingCriteria: row.speaking_criteria_json
      ? (JSON.parse(String(row.speaking_criteria_json)) as AttemptRecord['speakingCriteria'])
      : null,
    note: row.note ? String(row.note) : null,
    createdAt: String(row.created_at),
  };
}

export function listRecentAttempts(db: DatabaseSync, userId: string, limit = 100): AttemptRecord[] {
  const rows = db
    .prepare('SELECT * FROM attempts WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(userId, limit) as Array<Record<string, unknown>>;
  return rows.map(mapAttemptRow);
}

export function listReviewItems(db: DatabaseSync, userId: string, limit = 50): ReviewItem[] {
  const rows = db
    .prepare('SELECT * FROM review_items WHERE user_id = ? ORDER BY repeat_count DESC, last_seen_at DESC LIMIT ?')
    .all(userId, limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    lessonId: String(r.lesson_id),
    phrase: String(r.phrase),
    source: String(r.source) as ReviewItem['source'],
    errorType: String(r.error_type) as ReviewItem['errorType'],
    repeatCount: Number(r.repeat_count),
    nextReviewDay: r.next_review_day ? String(r.next_review_day) : null,
    lastSeenAt: String(r.last_seen_at),
  }));
}

export function hasFirstGistAttempt(db: DatabaseSync, userId: string, lessonId: string, localDay: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 FROM attempts WHERE user_id = ? AND lesson_id = ? AND local_day = ? AND step = 'listen' LIMIT 1`
    )
    .get(userId, lessonId, localDay);
  return Boolean(row);
}

export function savePushSubscription(
  db: DatabaseSync,
  userId: string,
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  userAgent?: string
): void {
  db.prepare(`
    INSERT INTO push_subscriptions (id, user_id, endpoint, keys_json, user_agent, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      user_id = excluded.user_id,
      keys_json = excluded.keys_json,
      user_agent = excluded.user_agent
  `).run(crypto.randomUUID(), userId, sub.endpoint, JSON.stringify(sub.keys), userAgent ?? null, new Date().toISOString());
}

export function listPushSubscriptions(
  db: DatabaseSync,
  userId: string
): Array<{ id: string; endpoint: string; keys: { p256dh: string; auth: string } }> {
  const rows = db
    .prepare('SELECT id, endpoint, keys_json FROM push_subscriptions WHERE user_id = ?')
    .all(userId) as Array<{ id: string; endpoint: string; keys_json: string }>;
  return rows.map((r) => ({
    id: r.id,
    endpoint: r.endpoint,
    keys: JSON.parse(r.keys_json) as { p256dh: string; auth: string },
  }));
}

export function deletePushSubscription(db: DatabaseSync, userId: string, endpoint?: string): number {
  const res = endpoint
    ? db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(userId, endpoint)
    : db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(userId);
  return Number(res.changes ?? 0);
}

export function deletePushSubscriptionById(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(id);
}

/**
 * Atomic claim of reminder slot via UNIQUE(user_id, local_day, slot).
 * Guarantees at most one worker claims and sends for a given day+slot.
 */
export function claimReminderSlot(
  db: DatabaseSync,
  params: { userId: string; localDay: string; slot: ReminderSlot; nowIso: string }
): { claimed: boolean; existingStatus: ReminderDeliveryState | null; id: string | null } {
  const id = crypto.randomUUID();
  const res = db
    .prepare(`
      INSERT OR IGNORE INTO reminder_logs (
        id, user_id, local_day, slot, status, attempts, skip_reason, message_preview,
        provider_message_id, mask_observed, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'checked', 1, NULL, NULL, NULL, NULL, ?, ?)
    `)
    .run(id, params.userId, params.localDay, params.slot, params.nowIso, params.nowIso);

  if (Number(res.changes ?? 0) === 1) {
    return { claimed: true, existingStatus: null, id };
  }

  const existing = db
    .prepare('SELECT id, status, attempts FROM reminder_logs WHERE user_id = ? AND local_day = ? AND slot = ?')
    .get(params.userId, params.localDay, params.slot) as
    | { id: string; status: ReminderDeliveryState; attempts: number }
    | undefined;

  return {
    claimed: false,
    existingStatus: existing?.status ?? null,
    id: existing?.id ?? null,
  };
}

export function finalizeReminderLog(
  db: DatabaseSync,
  params: {
    id: string;
    status: ReminderDeliveryState;
    skipReason?: string | null;
    messagePreview?: string | null;
    providerMessageId?: string | null;
    maskObserved?: number | null;
    nowIso: string;
  }
): void {
  db.prepare(`
    UPDATE reminder_logs SET
      status = ?,
      skip_reason = ?,
      message_preview = ?,
      provider_message_id = ?,
      mask_observed = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    params.status,
    params.skipReason ?? null,
    params.messagePreview ?? null,
    params.providerMessageId ?? null,
    params.maskObserved ?? null,
    params.nowIso,
    params.id
  );
}

export function listReminderLogs(db: DatabaseSync, userId: string, limit = 30): ReminderLogEntry[] {
  const rows = db
    .prepare('SELECT * FROM reminder_logs WHERE user_id = ? ORDER BY local_day DESC, slot DESC LIMIT ?')
    .all(userId, limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    localDay: String(r.local_day),
    slot: String(r.slot) as ReminderSlot,
    status: String(r.status) as ReminderDeliveryState,
    attempts: Number(r.attempts),
    skipReason: r.skip_reason ? String(r.skip_reason) : null,
    messagePreview: r.message_preview ? String(r.message_preview) : null,
    providerMessageId: r.provider_message_id ? String(r.provider_message_id) : null,
    maskObserved: r.mask_observed === null || r.mask_observed === undefined ? null : Number(r.mask_observed),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));
}
