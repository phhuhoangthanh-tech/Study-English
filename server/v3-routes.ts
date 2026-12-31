import crypto from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { getLocalDateString } from '../shared/time.js';
import type { StepKey } from '../shared/types.js';
import { AUTHORED_DAY_MAP, toPublicFoundationDay } from '../shared/v3/days-wave01.js';
import { DIAGNOSTIC_FORM_A, toPublicDiagnosticQuestions } from '../shared/v3/diagnostic-a.js';
import { IPA_44_CHART } from '../shared/v3/ipa44.js';
import type { CourseId, FoundationPace } from '../shared/v3/types.js';
import { getProfile } from './db.js';
import {
  buildV3Overview,
  completeV3StepAtomic,
  evaluateFoundationDictation,
  listV3DayProgress,
  recordV3ItemAttempt,
  saveDiagnosticAResult,
  saveV3DayDraft,
  updateCourseState,
} from './v3-store.js';

const VALID_STEPS = new Set<StepKey>(['listen', 'dictation', 'shadowing', 'speaking']);

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

export async function handleV3ApiRoute(params: {
  pathname: string;
  method: string;
  db: DatabaseSync;
  userId: string;
  now: Date;
  readBody: () => Promise<Record<string, unknown>>;
  res: ServerResponse;
}): Promise<boolean> {
  const { pathname, method, db, userId, now, readBody, res } = params;
  if (!pathname.startsWith('/api/v3/')) return false;

  const profile = getProfile(db, userId);
  if (!profile) {
    sendJson(res, 404, { error: 'Không tìm thấy hồ sơ người học.' });
    return true;
  }
  const todayLocal = getLocalDateString(now, profile.timezone);

  // GET /api/v3/overview
  if (pathname === '/api/v3/overview' && method === 'GET') {
    sendJson(res, 200, buildV3Overview(db, userId, now));
    return true;
  }

  // GET /api/v3/ipa
  if (pathname === '/api/v3/ipa' && method === 'GET') {
    sendJson(res, 200, { count: IPA_44_CHART.length, items: IPA_44_CHART });
    return true;
  }

  // PATCH /api/v3/course
  if (pathname === '/api/v3/course' && (method === 'PATCH' || method === 'POST')) {
    const body = await readBody();
    if (body.userId && body.userId !== userId) {
      sendJson(res, 403, { error: 'Không được phép thao tác thay tài khoản khác.' });
      return true;
    }
    const activeCourseId =
      body.activeCourseId === 'core-84' || body.activeCourseId === 'foundation-180'
        ? (body.activeCourseId as CourseId)
        : undefined;
    const currentDayId = typeof body.currentDayId === 'string' ? body.currentDayId : undefined;
    if (currentDayId && !AUTHORED_DAY_MAP.has(currentDayId)) {
      sendJson(res, 400, { error: `Ngày ${currentDayId} chưa được mở trong đợt hiện tại.` });
      return true;
    }
    const preferredPace =
      body.preferredPace === '20m' || body.preferredPace === '40m' || body.preferredPace === '3m'
        ? (body.preferredPace as FoundationPace)
        : undefined;

    updateCourseState(db, userId, { activeCourseId, currentDayId, preferredPace }, now);
    sendJson(res, 200, buildV3Overview(db, userId, now));
    return true;
  }

  // GET /api/v3/diagnostic/a
  if (pathname === '/api/v3/diagnostic/a' && method === 'GET') {
    sendJson(res, 200, {
      form: 'A',
      questions: toPublicDiagnosticQuestions(DIAGNOSTIC_FORM_A, userId),
    });
    return true;
  }

  // POST /api/v3/diagnostic/a/submit
  if (pathname === '/api/v3/diagnostic/a/submit' && method === 'POST') {
    const body = await readBody();
    if (body.userId && body.userId !== userId) {
      sendJson(res, 403, { error: 'Không được phép thao tác thay tài khoản khác.' });
      return true;
    }
    const skipped = Boolean(body.skipped);
    const speakerChecked = Boolean(body.speakerChecked);
    const rawAnswers =
      body.answers && typeof body.answers === 'object' ? (body.answers as Record<string, unknown>) : {};
    const answers: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawAnswers)) {
      if (typeof v === 'string') answers[k] = v;
    }
    const record = saveDiagnosticAResult(db, {
      userId,
      skipped,
      speakerChecked,
      answers,
      nowIso: now.toISOString(),
    });
    sendJson(res, 200, record);
    return true;
  }

  // GET /api/v3/diagnostic/b -> STRICTLY SEALED until D179!
  if (pathname === '/api/v3/diagnostic/b') {
    const progressMap = listV3DayProgress(db, userId);
    if (!progressMap['D178']?.completedAt && !AUTHORED_DAY_MAP.has('D179')) {
      sendJson(res, 403, {
        error: 'Bộ đề song song B đang được niêm phong cho Ngày D179 (đo lại cuối khóa).',
      });
      return true;
    }
  }

  // GET /api/v3/days/:dayId
  const dayMatch = pathname.match(/^\/api\/v3\/days\/(D\d{3})$/);
  if (dayMatch && method === 'GET') {
    const dayId = dayMatch[1];
    const day = AUTHORED_DAY_MAP.get(dayId);
    if (!day) {
      sendJson(res, 404, { error: `Ngày ${dayId} chưa mở trong Đợt 02 (hiện mở D001–D028).` });
      return true;
    }
    const progress = listV3DayProgress(db, userId)[dayId] ?? null;
    sendJson(res, 200, {
      day: toPublicFoundationDay(day, userId),
      progress,
    });
    return true;
  }

  // POST /api/v3/days/:dayId/check-recognition
  const recMatch = pathname.match(/^\/api\/v3\/days\/(D\d{3})\/check-recognition$/);
  if (recMatch && method === 'POST') {
    const dayId = recMatch[1];
    const day = AUTHORED_DAY_MAP.get(dayId);
    if (!day) {
      sendJson(res, 404, { error: 'Không tìm thấy bài học.' });
      return true;
    }
    const body = await readBody();
    const itemId = typeof body.itemId === 'string' ? body.itemId : '';
    const item = day.recognitionItems.find((r) => r.id === itemId);
    if (!item) {
      sendJson(res, 404, { error: 'Không tìm thấy câu hỏi nhận diện.' });
      return true;
    }

    const choiceId = typeof body.choiceId === 'string' ? body.choiceId : '';
    const technicalError = choiceId === 'AUDIO_ERROR' || Boolean(body.technicalError);
    const notHeard = choiceId === 'NOT_HEARD';
    const usedTranscriptAssist = Boolean(body.usedTranscriptAssist);
    const usedHint = Boolean(body.usedHint);
    const listenCount = Math.max(0, Math.trunc(Number(body.listenCount ?? 0)));
    const speed = typeof body.speed === 'number' ? body.speed : 1;
    const clientOpId =
      typeof body.clientOpId === 'string' && body.clientOpId.length >= 4
        ? body.clientOpId.slice(0, 100)
        : crypto.randomUUID();

    if (technicalError) {
      recordV3ItemAttempt(db, {
        clientOpId,
        userId,
        dayId,
        itemId,
        step: 'listen',
        phase: 'recognition',
        speed,
        listenCount,
        usedHint,
        usedTranscriptAssist,
        technicalError: true,
        unknownWord: false,
        answerText: 'AUDIO_ERROR',
        correct: null,
        localDay: todayLocal,
        skillLabel: day.skillBadge,
        nowIso: now.toISOString(),
      });
      sendJson(res, 200, {
        technicalError: true,
        correct: null,
        messageVi:
          'Đã ghi nhận lỗi phát âm thanh kỹ thuật — hệ thống KHÔNG tính là câu trả lời sai. Hãy thử phát lại, chọn giọng đọc khác hoặc bật hỗ trợ chữ.',
      });
      return true;
    }

    const isCorrect = !notHeard && choiceId === item.correctChoiceId;
    const attemptMeta = recordV3ItemAttempt(db, {
      clientOpId,
      userId,
      dayId,
      itemId,
      step: 'listen',
      phase: 'recognition',
      speed,
      listenCount,
      usedHint,
      usedTranscriptAssist,
      technicalError: false,
      unknownWord: notHeard,
      answerText: choiceId,
      correct: isCorrect,
      localDay: todayLocal,
      skillLabel: day.skillBadge,
      nowIso: now.toISOString(),
    });

    sendJson(res, 200, {
      technicalError: false,
      notHeard,
      correct: isCorrect,
      isFirstBlind: attemptMeta.isFirstBlind,
      assisted: usedTranscriptAssist || usedHint,
      correctChoiceId: isCorrect ? item.correctChoiceId : undefined,
      audioWordReveal: isCorrect || notHeard ? item.audioText : undefined,
      contrastPairAudio: item.contrastPairAudio ?? null,
      explanationVi: item.explanationVi,
      distractorReasonVi: !isCorrect ? item.distractorReasonVi : undefined,
    });
    return true;
  }

  // POST /api/v3/days/:dayId/check-dictation
  const dictMatch = pathname.match(/^\/api\/v3\/days\/(D\d{3})\/check-dictation$/);
  if (dictMatch && method === 'POST') {
    const dayId = dictMatch[1];
    const day = AUTHORED_DAY_MAP.get(dayId);
    if (!day) {
      sendJson(res, 404, { error: 'Không tìm thấy bài học.' });
      return true;
    }
    const body = await readBody();
    const text = typeof body.text === 'string' ? body.text : '';
    const unknownWordMarked = Boolean(body.unknownWord);
    if (!text.trim() && !unknownWordMarked) {
      sendJson(res, 400, { error: 'Hãy gõ từ/cụm nghe được hoặc bấm "Chưa biết từ này".' });
      return true;
    }
    const evalRes = evaluateFoundationDictation({
      dayId,
      userText: unknownWordMarked && !text.trim() ? '' : text,
      unknownWordMarked,
    });

    recordV3ItemAttempt(db, {
      clientOpId:
        typeof body.clientOpId === 'string' ? body.clientOpId.slice(0, 100) : crypto.randomUUID(),
      userId,
      dayId,
      itemId: day.dictation.id,
      step: 'dictation',
      phase: 'dictation',
      speed: typeof body.speed === 'number' ? body.speed : 1,
      listenCount: Math.max(0, Math.trunc(Number(body.listenCount ?? 0))),
      usedHint: Boolean(body.usedHint),
      usedTranscriptAssist: Boolean(body.usedTranscriptAssist),
      technicalError: false,
      unknownWord: unknownWordMarked,
      answerText: text,
      correct: evalRes.exact,
      localDay: todayLocal,
      skillLabel: `${day.skillBadge} · Chép từ`,
      nowIso: now.toISOString(),
    });

    sendJson(res, 200, evalRes);
    return true;
  }

  // POST /api/v3/days/:dayId/check-transfer
  const txMatch = pathname.match(/^\/api\/v3\/days\/(D\d{3})\/check-transfer$/);
  if (txMatch && method === 'POST') {
    const dayId = txMatch[1];
    const day = AUTHORED_DAY_MAP.get(dayId);
    if (!day) {
      sendJson(res, 404, { error: 'Không tìm thấy bài học.' });
      return true;
    }
    const body = await readBody();
    const choiceId = typeof body.choiceId === 'string' ? body.choiceId : '';
    const technicalError = choiceId === 'AUDIO_ERROR' || Boolean(body.technicalError);
    const notHeard = choiceId === 'NOT_HEARD';
    const usedHint = Boolean(body.usedHint);
    const usedTranscriptAssist = Boolean(body.usedTranscriptAssist);
    const listenCount = Math.max(0, Math.trunc(Number(body.listenCount ?? 0)));
    const clientOpId =
      typeof body.clientOpId === 'string' ? body.clientOpId.slice(0, 100) : crypto.randomUUID();

    if (technicalError) {
      recordV3ItemAttempt(db, {
        clientOpId,
        userId,
        dayId,
        itemId: day.transfer.transferId,
        step: 'speaking',
        phase: 'transfer',
        speed: typeof body.speed === 'number' ? body.speed : 1,
        listenCount,
        usedHint,
        usedTranscriptAssist,
        technicalError: true,
        unknownWord: false,
        answerText: 'AUDIO_ERROR',
        correct: null,
        localDay: todayLocal,
        skillLabel: `${day.skillBadge} · Chuyển giao`,
        nowIso: now.toISOString(),
      });
      sendJson(res, 200, {
        technicalError: true,
        correct: null,
        ladderStage: 0,
        messageVi: 'Lỗi phát âm thanh không tính là sai. Hãy thử phát lại hoặc nghe từng cụm chậm.',
      });
      return true;
    }

    const isCorrect = !notHeard && choiceId === day.transfer.correctChoiceId;
    const attemptMeta = recordV3ItemAttempt(db, {
      clientOpId,
      userId,
      dayId,
      itemId: day.transfer.transferId,
      step: 'speaking',
      phase: 'transfer',
      speed: typeof body.speed === 'number' ? body.speed : 1,
      listenCount,
      usedHint,
      usedTranscriptAssist,
      technicalError: false,
      unknownWord: notHeard,
      answerText: choiceId,
      correct: isCorrect,
      localDay: todayLocal,
      skillLabel: `${day.skillBadge} · Chuyển giao`,
      nowIso: now.toISOString(),
    });

    const totalWrong = isCorrect ? attemptMeta.priorWrongCount : attemptMeta.priorWrongCount + 1;
    // Adaptive 3-level ladder:
    // wrong 1 -> hint1Vi
    // wrong 2 -> slowChunksAudio + remediationExampleVi
    // wrong >= 3 -> schedule SRS review, unlock continue without locking day, status = 'needs_more_check'
    const ladderStage = isCorrect ? 0 : Math.min(3, totalWrong);

    sendJson(res, 200, {
      technicalError: false,
      correct: isCorrect,
      isFirstBlind: attemptMeta.isFirstBlind,
      ladderStage,
      canRestAndQueueReview: !isCorrect && totalWrong >= 3,
      transferStatus: isCorrect
        ? attemptMeta.isFirstBlind
          ? 'passed_blind'
          : 'passed_assisted'
        : totalWrong >= 3
          ? 'needs_more_check'
          : 'pending',
      hint1Vi: !isCorrect && ladderStage >= 1 ? day.transfer.hint1Vi : undefined,
      slowChunksAudio: !isCorrect && ladderStage >= 2 ? day.transfer.slowChunksAudio : undefined,
      remediationExampleVi: !isCorrect && ladderStage >= 2 ? day.transfer.remediationExampleVi : undefined,
      evidenceExplanationVi: isCorrect || ladderStage >= 3 ? day.transfer.evidenceExplanationVi : undefined,
      distractorReasonVi: !isCorrect && ladderStage >= 2 ? day.transfer.distractorReasonVi : undefined,
      audioTranscriptReveal: isCorrect || ladderStage >= 3 ? day.transfer.audioText : undefined,
    });
    return true;
  }

  // POST /api/v3/days/:dayId/draft
  const draftMatch = pathname.match(/^\/api\/v3\/days\/(D\d{3})\/draft$/);
  if (draftMatch && method === 'POST') {
    const dayId = draftMatch[1];
    if (!AUTHORED_DAY_MAP.has(dayId)) {
      sendJson(res, 404, { error: 'Ngày học không tồn tại.' });
      return true;
    }
    const body = await readBody();
    const lastStep = VALID_STEPS.has(body.lastStep as StepKey) ? (body.lastStep as StepKey) : 'listen';
    const pace: FoundationPace =
      body.pace === '40m' || body.pace === '3m' ? body.pace : '20m';
    const draftJson = JSON.stringify(body.draft ?? {});
    const saved = saveV3DayDraft(db, {
      userId,
      dayId,
      lastStep,
      pace,
      draftJson,
      nowIso: now.toISOString(),
    });
    sendJson(res, 200, { progress: saved });
    return true;
  }

  // POST /api/v3/days/:dayId/complete-step
  const compMatch = pathname.match(/^\/api\/v3\/days\/(D\d{3})\/complete-step$/);
  if (compMatch && method === 'POST') {
    const dayId = compMatch[1];
    if (!AUTHORED_DAY_MAP.has(dayId)) {
      sendJson(res, 404, { error: 'Ngày học không tồn tại.' });
      return true;
    }
    const body = await readBody();
    const step = body.step as StepKey;
    if (!VALID_STEPS.has(step)) {
      sendJson(res, 400, { error: 'Bước học không hợp lệ.' });
      return true;
    }
    const listenCount = Math.max(0, Math.trunc(Number(body.listenCount ?? 0)));
    const selfConfirmed = Boolean(body.selfConfirmed);
    if (step === 'listen' && listenCount < 1) {
      sendJson(res, 400, { error: 'Cần nghe ít nhất 1 lượt trước khi hoàn thành bước 1.' });
      return true;
    }
    if ((step === 'dictation' || step === 'shadowing' || step === 'speaking') && !selfConfirmed) {
      sendJson(res, 400, { error: 'Cần hoàn thành yêu cầu và xác nhận trước khi lưu bước.' });
      return true;
    }

    const pace: FoundationPace = body.pace === '40m' || body.pace === '3m' ? body.pace : '20m';
    const transferStatus =
      body.transferStatus === 'passed_blind' ||
      body.transferStatus === 'passed_assisted' ||
      body.transferStatus === 'needs_more_check'
        ? body.transferStatus
        : undefined;

    const progress = completeV3StepAtomic(db, {
      userId,
      dayId,
      step,
      localDay: todayLocal,
      pace,
      transferStatus,
      nowIso: now.toISOString(),
    });

    // Keep current_day_id pointing to this active study day (never skips ahead on missed days!)
    updateCourseState(db, userId, { currentDayId: dayId, preferredPace: pace }, now);

    sendJson(res, 200, {
      progress,
      overview: buildV3Overview(db, userId, now),
    });
    return true;
  }

  sendJson(res, 404, { error: 'API V3 endpoint không tồn tại.' });
  return true;
}
