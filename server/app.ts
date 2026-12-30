import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { alignDictation } from '../shared/dictation.js';
import { getInAppReminderBanner } from '../shared/reminders.js';
import {
  addCalendarDays,
  build84DaySchedule,
  calculateStreak,
  getLocalDateString,
  isValidTimezone,
} from '../shared/time.js';
import type {
  DashboardPayload,
  GistCheckResult,
  LessonTopic,
  Profile,
  StepKey,
} from '../shared/types.js';
import { resolveAuthenticatedUser, setSessionCookie, verifyInternalToken } from './auth.js';
import {
  completeStepAtomic,
  deletePushSubscription,
  getAllProgressRows,
  getLessonInternal,
  getLessonMasksForDay,
  getProfile,
  getProgressRow,
  hasFirstGistAttempt,
  listLessonsInternal,
  listPushSubscriptions,
  listRecentAttempts,
  listReminderLogs,
  listReviewItems,
  recordAttempt,
  savePushSubscription,
  toPublicLesson,
  updateProfile,
} from './db.js';
import type { PushSender } from './push.js';
import { runReminderCheck } from './reminder-worker.js';
import { handleV3ApiRoute } from './v3-routes.js';

export interface AppOptions {
  db: DatabaseSync;
  pushSender: PushSender;
  internalReminderToken?: string;
  staticDir?: string;
  now?: () => Date;
  allowMockClock?: boolean;
  pollIntervalSeconds?: number;
  autoProvisionDefaultSession?: boolean;
}

const VALID_STEPS = new Set<StepKey>(['listen', 'dictation', 'shadowing', 'speaking']);
const VALID_TOPICS = new Set<LessonTopic | 'ALL'>(['Daily', 'AI', 'EU', 'Academic', 'ALL']);
const VALID_CHANNELS = new Set<Profile['reminderChannel']>(['in_app', 'web_push', 'none']);
const VALID_SLOTS = new Set(['20:30', '22:00', '00:00'] as const);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage, maxBytes = 64 * 1024): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new Error('INVALID_JSON'));
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function getEffectiveNow(req: IncomingMessage, options: AppOptions): Date {
  if (options.allowMockClock) {
    const mockHeader = req.headers['x-mock-now'];
    if (typeof mockHeader === 'string') {
      const parsed = new Date(mockHeader);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
  }
  return options.now ? options.now() : new Date();
}

export function createEchoStepServer(options: AppOptions): http.Server {
  const { db, pushSender, staticDir } = options;
  const autoProvision = options.autoProvisionDefaultSession ?? true;

  return http.createServer(async (req, res) => {
    const rawUrl = req.url ?? '/';
    const url = new URL(rawUrl, `http://${req.headers.host ?? '127.0.0.1'}`);
    const pathname = url.pathname;
    const method = (req.method ?? 'GET').toUpperCase();
    const now = getEffectiveNow(req, options);

    // Basic security headers for every response
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    try {
      // Health check (no private data)
      if (pathname === '/api/health' && method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          nowUtc: now.toISOString(),
          pushConfigured: pushSender.configured,
          dryRun: pushSender.dryRun,
        });
      }

      // Internal reminder trigger — STRICTLY protected by constant-time token
      if (pathname === '/api/internal/reminders/run' && method === 'POST') {
        if (!verifyInternalToken(req, options.internalReminderToken)) {
          return sendJson(res, 401, { error: 'Không có quyền gọi endpoint lịch nhắc nội bộ.' });
        }
        const body = await readJsonBody(req);
        const forceSlotRaw = typeof body.forceSlot === 'string' ? body.forceSlot : undefined;
        const forceSlot =
          forceSlotRaw && VALID_SLOTS.has(forceSlotRaw as '20:30' | '22:00' | '00:00')
            ? (forceSlotRaw as '20:30' | '22:00' | '00:00')
            : undefined;
        const dryRunOverride = typeof body.dryRun === 'boolean' ? body.dryRun : true;
        const runNow =
          typeof body.mockNow === 'string' && options.allowMockClock && !Number.isNaN(Date.parse(body.mockNow))
            ? new Date(body.mockNow)
            : now;

        const report = await runReminderCheck({
          db,
          pushSender,
          now: runNow,
          forceSlot,
          dryRunOverride,
        });
        return sendJson(res, 200, report);
      }

      // All other /api/* endpoints require authenticated session (never trust userId from client)
      if (pathname.startsWith('/api/')) {
        const auth = resolveAuthenticatedUser(db, req, { autoProvisionDefault: autoProvision });
        if (!auth) {
          return sendJson(res, 401, { error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
        }
        if (auth.newSessionToken) {
          const isHttps = req.headers['x-forwarded-proto'] === 'https';
          setSessionCookie(res, auth.newSessionToken, isHttps);
        }
        const userId = auth.userId;

        // Cross-account guard: if client passes userId query/body that doesn't match session, reject!
        const queryUserId = url.searchParams.get('userId');
        if (queryUserId && queryUserId !== userId) {
          return sendJson(res, 403, { error: 'Không được phép truy cập dữ liệu của tài khoản khác.' });
        }

        // Delegate EchoStep V3 Listening Foundation routes (/api/v3/*)
        if (
          await handleV3ApiRoute({
            pathname,
            method,
            db,
            userId,
            now,
            readBody: () => readJsonBody(req),
            res,
          })
        ) {
          return;
        }

        // GET /api/dashboard
        if (pathname === '/api/dashboard' && method === 'GET') {
          const profile = getProfile(db, userId);
          if (!profile) return sendJson(res, 404, { error: 'Không tìm thấy hồ sơ người học.' });

          const todayLocal = getLocalDateString(now, profile.timezone);
          const allProgress = getAllProgressRows(db, userId);
          const todayRes = getProgressRow(db, userId, todayLocal);
          const todayProgress = todayRes.row ?? {
            userId,
            day: todayLocal,
            mask: 0,
            updatedAt: now.toISOString(),
            completedAt: null,
            version: 0,
          };

          const byDay = new Map(allProgress.map((p) => [p.day, p]));
          const recentDays = [];
          for (let i = 6; i >= 0; i -= 1) {
            const d = addCalendarDays(todayLocal, -i);
            recentDays.push(
              byDay.get(d) ?? {
                userId,
                day: d,
                mask: 0,
                updatedAt: now.toISOString(),
                completedAt: null,
                version: 0,
              }
            );
          }

          const internalLessons = listLessonsInternal(db, userId);
          const lessons = internalLessons.map(toPublicLesson);
          const schedule = build84DaySchedule(profile.startDate, internalLessons);
          const streak = calculateStreak(allProgress, todayLocal);
          const recentAttempts = listRecentAttempts(db, userId, 120);
          const reviewItems = listReviewItems(db, userId, 40);
          const reminderLogs = listReminderLogs(db, userId, 30);
          const lessonProgressById = getLessonMasksForDay(db, userId, todayLocal);

          const summary = summarizeAttempts(recentAttempts);
          const subs = listPushSubscriptions(db, userId);

          const payload: DashboardPayload = {
            profile,
            todayLocal,
            serverNowUtc: now.toISOString(),
            todayProgress,
            lessonProgressById,
            recentDays,
            streak,
            lessons,
            schedule,
            attemptsSummary: summary,
            recentAttempts,
            reviewItems,
            reminderLogs,
            pushStatus: {
              configured: pushSender.configured,
              dryRun: pushSender.dryRun,
              publicKey: pushSender.publicKey,
              subscriptionCount: subs.length,
              schedulerActive: (options.pollIntervalSeconds ?? 0) > 0,
              pollIntervalSeconds: options.pollIntervalSeconds ?? 0,
            },
            inAppReminder: getInAppReminderBanner({
              now,
              profile,
              todayMask: todayProgress.mask,
            }),
            allProgressRows: allProgress.slice(0, 120),
          };
          return sendJson(res, 200, payload);
        }

        // GET /api/lessons/:id
        const lessonMatch = pathname.match(/^\/api\/lessons\/([^/]+)$/);
        if (lessonMatch && method === 'GET') {
          const lesson = getLessonInternal(db, decodeURIComponent(lessonMatch[1]), userId);
          if (!lesson) return sendJson(res, 404, { error: 'Không tìm thấy bài học.' });
          return sendJson(res, 200, toPublicLesson(lesson));
        }

        // POST /api/lessons/:id/check-gist
        const gistMatch = pathname.match(/^\/api\/lessons\/([^/]+)\/check-gist$/);
        if (gistMatch && method === 'POST') {
          const body = await readJsonBody(req);
          if (body.userId && body.userId !== userId) {
            return sendJson(res, 403, { error: 'Không được phép thao tác thay tài khoản khác.' });
          }
          const lesson = getLessonInternal(db, decodeURIComponent(gistMatch[1]), userId);
          if (!lesson) return sendJson(res, 404, { error: 'Không tìm thấy bài học.' });

          const profile = getProfile(db, userId)!;
          const choiceId = typeof body.choiceId === 'string' ? body.choiceId : '';
          const mode = body.mode === 'variant' ? 'variant' : 'main';
          const listenCount = Math.max(0, Math.trunc(Number(body.listenCount ?? 0)));
          const localDay = isValidDateStr(body.localDay)
            ? String(body.localDay)
            : getLocalDateString(now, profile.timezone);
          const clientOpId =
            typeof body.clientOpId === 'string' && body.clientOpId.length >= 6
              ? body.clientOpId.slice(0, 100)
              : crypto.randomUUID();

          const expectedId = mode === 'variant' ? lesson.variantCorrectChoiceId : lesson.correctChoiceId;
          const isCorrect = choiceId === expectedId;
          const evidenceIndex =
            mode === 'variant' ? lesson.variantQuestion.evidenceSentence : lesson.evidenceSentence;
          const isFirst = !hasFirstGistAttempt(db, userId, lesson.id, localDay) && mode === 'main';

          recordAttempt(db, {
            clientOpId,
            userId,
            lessonId: lesson.id,
            localDay,
            step: 'listen',
            attemptType: mode === 'variant' ? 'review' : isFirst ? 'first' : 'retry',
            correct: isCorrect,
            listenCount,
            selfConfirmed: false,
            completeStep: isCorrect && listenCount >= 1,
            createdAt: now.toISOString(),
          });

          const progress = getProgressRow(db, userId, localDay).row ?? {
            userId,
            day: localDay,
            mask: 0,
            updatedAt: now.toISOString(),
            completedAt: null,
            version: 0,
          };

          const result: GistCheckResult = isCorrect
            ? {
                correct: true,
                isFirstAttempt: isFirst,
                evidenceSentence: evidenceIndex,
                evidenceText: lesson.sentences[evidenceIndex - 1] ?? '',
                explanationVi:
                  mode === 'variant' ? lesson.variantQuestion.explanationVi : lesson.explanationVi,
                distractorReasonVi: mode === 'variant' ? undefined : lesson.distractorReasonVi,
                correctChoiceId: expectedId,
              }
            : {
                correct: false,
                isFirstAttempt: isFirst,
                hintVi: mode === 'variant' ? lesson.variantQuestion.hintVi : lesson.hintVi,
              };

          return sendJson(res, 200, {
            ...result,
            progress,
            lessonProgressById: getLessonMasksForDay(db, userId, localDay),
          });
        }

        // POST /api/lessons/:id/check-dictation
        const dictMatch = pathname.match(/^\/api\/lessons\/([^/]+)\/check-dictation$/);
        if (dictMatch && method === 'POST') {
          const body = await readJsonBody(req);
          if (body.userId && body.userId !== userId) {
            return sendJson(res, 403, { error: 'Không được phép thao tác thay tài khoản khác.' });
          }
          const lesson = getLessonInternal(db, decodeURIComponent(dictMatch[1]), userId);
          if (!lesson) return sendJson(res, 404, { error: 'Không tìm thấy bài học.' });
          const text = typeof body.text === 'string' ? body.text : '';
          if (!text.trim()) {
            return sendJson(res, 400, { error: 'Hãy gõ những gì bạn nghe được trước khi đối chiếu.' });
          }
          const expectedText = lesson.sentences.join(' ');
          const diff = alignDictation(expectedText, text, lesson.languageNotes ?? []);
          return sendJson(res, 200, {
            expectedText,
            sentences: lesson.sentences,
            result: diff,
            noteVi: 'Tỷ lệ lỗi từ không suy ra lỗi phát âm khi chưa có bằng chứng âm thanh.',
          });
        }

        // POST /api/attempts (records any step attempt + optional atomic step completion)
        if (pathname === '/api/attempts' && method === 'POST') {
          const body = await readJsonBody(req);
          if (body.userId && body.userId !== userId) {
            return sendJson(res, 403, { error: 'Không được phép ghi dữ liệu cho tài khoản khác.' });
          }
          const profile = getProfile(db, userId)!;
          const lessonId = typeof body.lessonId === 'string' ? body.lessonId : '';
          const step = typeof body.step === 'string' ? (body.step as StepKey) : ('' as StepKey);
          if (!VALID_STEPS.has(step)) return sendJson(res, 400, { error: 'Bước học không hợp lệ.' });
          const lesson = getLessonInternal(db, lessonId, userId);
          if (!lesson) return sendJson(res, 404, { error: 'Bài học không tồn tại.' });

          const clientOpId =
            typeof body.clientOpId === 'string' && body.clientOpId.length >= 4
              ? body.clientOpId.slice(0, 100)
              : crypto.randomUUID();
          const localDay = isValidDateStr(body.localDay)
            ? String(body.localDay)
            : getLocalDateString(now, profile.timezone);
          const attemptType =
            body.attemptType === 'retry' || body.attemptType === 'review' ? body.attemptType : 'first';
          const listenCount = Math.max(0, Math.trunc(Number(body.listenCount ?? 0)));
          const selfConfirmed = Boolean(body.selfConfirmed);
          const completeStep = Boolean(body.completeStep);

          // Server-side validation before awarding completion credit
          if (completeStep) {
            if (step === 'listen' && listenCount < 1) {
              return sendJson(res, 400, { error: 'Cần nghe hết đoạn âm thanh trước khi hoàn thành bước 1.' });
            }
            if (step === 'dictation' && (listenCount < 1 || !selfConfirmed)) {
              return sendJson(res, 400, {
                error: 'Cần nghe ít nhất 1 lượt và xác nhận đã đối chiếu bản chép.',
              });
            }
            if (step === 'shadowing' && (listenCount < 1 || !selfConfirmed)) {
              return sendJson(res, 400, {
                error: 'Cần nghe mẫu và tự xác nhận nhịp, trọng âm, âm cuối.',
              });
            }
            if (step === 'speaking' && !selfConfirmed) {
              return sendJson(res, 400, { error: 'Cần tự xác nhận đã trả lời câu hỏi nói tự do.' });
            }
          }

          const rawCriteria =
            body.speakingCriteria && typeof body.speakingCriteria === 'object'
              ? (body.speakingCriteria as Record<string, unknown>)
              : null;
          // Preserve stress and ownIdea independently; never coerce undefined historical fields.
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

          try {
            const out = recordAttempt(db, {
              clientOpId,
              userId,
              lessonId,
              localDay,
              step,
              attemptType,
              correct: typeof body.correct === 'boolean' ? body.correct : null,
              wer: typeof body.wer === 'number' && Number.isFinite(body.wer) ? body.wer : null,
              missingWords: Array.isArray(body.missingWords)
                ? body.missingWords.filter((w): w is string => typeof w === 'string')
                : [],
              listenCount,
              selfConfirmed,
              speakingCriteria,
              note: typeof body.note === 'string' ? body.note : null,
              completeStep,
              createdAt: now.toISOString(),
            });

            return sendJson(res, out.deduplicated ? 200 : 201, {
              attempt: out.attempt,
              deduplicated: out.deduplicated,
              progress: out.progress,
              lessonProgressById: getLessonMasksForDay(db, userId, localDay),
            });
          } catch (err) {
            if (err instanceof Error && err.message === 'CONFLICT_OP_ID') {
              return sendJson(res, 409, { error: 'Mã thao tác trùng lặp không hợp lệ.' });
            }
            throw err;
          }
        }

        // POST /api/progress/complete (atomic OR helper for direct completion sync)
        if (pathname === '/api/progress/complete' && method === 'POST') {
          const body = await readJsonBody(req);
          if (body.userId && body.userId !== userId) {
            return sendJson(res, 403, { error: 'Không được phép sửa tiến độ tài khoản khác.' });
          }
          const profile = getProfile(db, userId)!;
          const step = typeof body.step === 'string' ? (body.step as StepKey) : ('' as StepKey);
          const lessonId = typeof body.lessonId === 'string' ? body.lessonId : profile.currentLessonId ?? 'es-01';
          if (!VALID_STEPS.has(step)) return sendJson(res, 400, { error: 'Bước học không hợp lệ.' });
          const localDay = isValidDateStr(body.localDay)
            ? String(body.localDay)
            : getLocalDateString(now, profile.timezone);
          const progress = completeStepAtomic(db, {
            userId,
            day: localDay,
            lessonId,
            step,
            nowIso: now.toISOString(),
          });
          return sendJson(res, 200, {
            progress,
            lessonProgressById: getLessonMasksForDay(db, userId, localDay),
          });
        }

        // GET / PATCH /api/profile
        if (pathname === '/api/profile' && method === 'GET') {
          const profile = getProfile(db, userId);
          return sendJson(res, 200, profile);
        }
        if (pathname === '/api/profile' && (method === 'PATCH' || method === 'PUT')) {
          const body = await readJsonBody(req);
          if (body.userId && body.userId !== userId) {
            return sendJson(res, 403, { error: 'Không được phép sửa hồ sơ tài khoản khác.' });
          }
          const patch: Parameters<typeof updateProfile>[2] = {};
          if (typeof body.displayName === 'string' && body.displayName.trim()) {
            patch.displayName = body.displayName.trim().slice(0, 60);
          }
          if (typeof body.timezone === 'string') {
            if (!isValidTimezone(body.timezone)) {
              return sendJson(res, 400, { error: 'Múi giờ IANA không hợp lệ.' });
            }
            patch.timezone = body.timezone;
          }
          if (typeof body.preferredTopic === 'string' && VALID_TOPICS.has(body.preferredTopic as LessonTopic | 'ALL')) {
            patch.preferredTopic = body.preferredTopic as LessonTopic | 'ALL';
          }
          if (typeof body.reminderChannel === 'string' && VALID_CHANNELS.has(body.reminderChannel as Profile['reminderChannel'])) {
            patch.reminderChannel = body.reminderChannel as Profile['reminderChannel'];
          }
          if (typeof body.currentLessonId === 'string') {
            if (getLessonInternal(db, body.currentLessonId, userId)) {
              patch.currentLessonId = body.currentLessonId;
            }
          }
          if (body.reminders && typeof body.reminders === 'object') {
            const cur = getProfile(db, userId)!.reminders;
            const r = body.reminders as Record<string, { enabled?: boolean; time?: string }>;
            patch.reminders = {
              eveningFirst: {
                enabled: typeof r.eveningFirst?.enabled === 'boolean' ? r.eveningFirst.enabled : cur.eveningFirst.enabled,
                time: sanitizeTime(r.eveningFirst?.time, cur.eveningFirst.time),
              },
              eveningLast: {
                enabled: typeof r.eveningLast?.enabled === 'boolean' ? r.eveningLast.enabled : cur.eveningLast.enabled,
                time: sanitizeTime(r.eveningLast?.time, cur.eveningLast.time),
              },
              midnightRollover: {
                enabled:
                  typeof r.midnightRollover?.enabled === 'boolean'
                    ? r.midnightRollover.enabled
                    : cur.midnightRollover.enabled,
                time: '00:00',
              },
            };
          }
          const updated = updateProfile(db, userId, patch, now);
          return sendJson(res, 200, updated);
        }

        // Web Push subscription management
        if (pathname === '/api/push/subscribe' && method === 'POST') {
          const body = await readJsonBody(req);
          const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
          const keys = body.keys as { p256dh?: string; auth?: string } | undefined;
          if (!endpoint || !keys?.p256dh || !keys?.auth) {
            return sendJson(res, 400, { error: 'Thông tin đăng ký Web Push không hợp lệ.' });
          }
          savePushSubscription(
            db,
            userId,
            { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
            req.headers['user-agent']
          );
          return sendJson(res, 201, { ok: true, count: listPushSubscriptions(db, userId).length });
        }

        if (pathname === '/api/push/subscribe' && method === 'DELETE') {
          const body = await readJsonBody(req);
          const endpoint = typeof body.endpoint === 'string' ? body.endpoint : undefined;
          const deleted = deletePushSubscription(db, userId, endpoint);
          return sendJson(res, 200, { ok: true, deleted });
        }

        // User-consented dry-run reminder preview (never sends real push)
        if (pathname === '/api/reminders/test-dry-run' && method === 'POST') {
          const body = await readJsonBody(req);
          const slot =
            typeof body.slot === 'string' && VALID_SLOTS.has(body.slot as '20:30' | '22:00' | '00:00')
              ? (body.slot as '20:30' | '22:00' | '00:00')
              : '20:30';
          const profile = getProfile(db, userId)!;
          const localDay = getLocalDateString(now, profile.timezone);
          const progress = getProgressRow(db, userId, localDay);
          const { evaluateReminderDecision } = await import('../shared/reminders.js');
          const decision = evaluateReminderDecision({
            profile,
            slot,
            rowFound: progress.rowFound,
            mask: progress.row ? progress.row.mask : null,
          });
          return sendJson(res, 200, {
            mode: 'dry_run',
            note: 'Chế độ thử nghiệm không gửi thông báo đẩy thật ra ngoài.',
            localDay,
            slot,
            maskObserved: progress.rowFound ? progress.row?.mask ?? 0 : 0,
            rowFound: progress.rowFound,
            decision,
          });
        }

        // Never return private logs / audio / unknown api paths
        return sendJson(res, 404, { error: 'API endpoint không tồn tại.' });
      }

      // Static frontend serving (production mode)
      if (staticDir && fs.existsSync(staticDir)) {
        const safeRel = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
        let filePath = path.join(staticDir, safeRel === '/' || safeRel === '\\' ? 'index.html' : safeRel);
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(staticDir, 'index.html');
        }
        const ext = path.extname(filePath).toLowerCase();
        const content = fs.readFileSync(filePath);
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
        res.end(content);
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('EchoStep API server đang chạy. Chạy npm run build để phục vụ giao diện tĩnh.');
    } catch (err) {
      if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
        return sendJson(res, 413, { error: 'Dữ liệu gửi lên quá lớn.' });
      }
      if (err instanceof Error && err.message === 'INVALID_JSON') {
        return sendJson(res, 400, { error: 'Dữ liệu JSON không hợp lệ.' });
      }
      console.error('[EchoStep API Error]', err instanceof Error ? err.message : 'unknown');
      return sendJson(res, 500, { error: 'Lỗi máy chủ nội bộ. Vui lòng thử lại sau.' });
    }
  });
}

function summarizeAttempts(attempts: ReturnType<typeof listRecentAttempts>): DashboardPayload['attemptsSummary'] {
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

  const topMissedWords = Array.from(wordCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([word, count]) => ({ word, count }));

  return {
    totalAttempts: attempts.length,
    totalListens,
    firstTryGistCorrect,
    firstTryGistTotal,
    reviewGistCorrect,
    reviewGistTotal,
    dictationCount,
    averageWerPercent: dictationCount > 0 ? Math.round((werSum / dictationCount) * 100) : null,
    topMissedWords,
    speakingSelfReviews,
    speakingFocusCounts: focusCounts,
  };
}

function isValidDateStr(value: unknown): boolean {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function sanitizeTime(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(value) ? value : fallback;
}
