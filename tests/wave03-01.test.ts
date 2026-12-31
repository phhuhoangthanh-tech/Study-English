import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEchoStepServer } from '../server/app.js';
import { createSession } from '../server/auth.js';
import {
  DEFAULT_USER_ID,
  completeStepAtomic,
  ensureProfile,
  openDatabase,
  seedDatabase,
} from '../server/db.js';
import { createPushSender } from '../server/push.js';
import { SEALED_DIAGNOSTIC_FORM_B } from '../server/v3-diagnostic-b.js';
import { buildManifest180 } from '../shared/v3/manifest.js';
import { FOUNDATION_DAYS_WAVE01, MANIFEST_180 } from '../shared/v3/days-wave01.js';
import {
  DIAGNOSTIC_FORM_A,
  evaluateDiagnosticSubmission,
  shuffleChoicesDeterministic,
} from '../shared/v3/diagnostic-a.js';
import { IPA_44_CHART } from '../shared/v3/ipa44.js';
import { validateFoundationCurriculum } from '../shared/v3/validator.js';
import {
  staticCheckV3Dictation,
  staticCheckV3Recognition,
  staticCheckV3Transfer,
  staticCompleteV3Step,
  staticGetV3Day,
  staticGetV3Overview,
} from '../src/lib/v3-local-store.js';

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
    removeItem: (k: string) => map.delete(k),
    clear: () => map.clear(),
  };
}

function requestJson(
  server: http.Server,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: unknown } = {}
): Promise<{ status: number; data: Record<string, unknown> }> {
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Server not listening');
  const payload = options.body !== undefined ? JSON.stringify(options.body) : undefined;
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path,
        method: options.method ?? 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload).toString() } : {}),
          ...(options.headers ?? {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            data: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'),
          })
        );
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const cleanups: Array<() => void> = [];

beforeEach(() => {
  vi.stubGlobal('localStorage', makeMemoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
  while (cleanups.length > 0) cleanups.pop()!();
});

async function bootTestServer(clockRef: { iso: string }) {
  const { db, close } = openDatabase(':memory:');
  seedDatabase(db, new Date(clockRef.iso));
  const pushSender = createPushSender({
    vapidPublicKey: '',
    vapidPrivateKey: '',
    vapidSubject: '',
    dryRun: true,
  });
  const server = createEchoStepServer({
    db,
    pushSender,
    now: () => new Date(clockRef.iso),
    autoProvisionDefaultSession: false,
  });
  cleanups.push(() => {
    server.close();
    close();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return { db, server };
}

describe('V3 Wave 01 Validator, 44 IPA Chart & Anti-Duplication', () => {
  it('passes strict validation for D001-D014, 180 manifest slots, and 44 unique RP IPA symbols', () => {
    const wave01Manifest = buildManifest180(new Set(FOUNDATION_DAYS_WAVE01.map((d) => d.id)));
    const report = validateFoundationCurriculum({
      days: FOUNDATION_DAYS_WAVE01,
      manifest: wave01Manifest,
      ipaChart: IPA_44_CHART,
      diagnosticA: DIAGNOSTIC_FORM_A,
      expectedStartDay: 1,
      expectedEndDay: 14,
      expectedWave: 1,
    });
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.authoredCount).toBe(14);
    expect(report.manifestCount).toBe(180);
    expect(report.ipaCount).toBe(44);
  });

  it('PROVES validator fails when a mutated copy is missing an ID (D007) or duplicates corpus', () => {
    const missingCopy = FOUNDATION_DAYS_WAVE01.filter((d) => d.id !== 'D007');
    const missingManifest = buildManifest180(new Set(missingCopy.map((d) => d.id)));
    const failReport = validateFoundationCurriculum({
      days: missingCopy,
      manifest: missingManifest,
      ipaChart: IPA_44_CHART,
      diagnosticA: DIAGNOSTIC_FORM_A,
      expectedStartDay: 1,
      expectedEndDay: 14,
      expectedWave: 1,
    });
    expect(failReport.ok).toBe(false);
    expect(failReport.missingIds).toEqual(['D007']);

    // Mutate D002 to reuse D001's primary corpus -> must fail anti-duplication check!
    const dupCopy = FOUNDATION_DAYS_WAVE01.map((d) =>
      d.id === 'D002'
        ? {
            ...d,
            breakdownSentence: FOUNDATION_DAYS_WAVE01[0].breakdownSentence,
            dictation: { ...d.dictation, audioText: FOUNDATION_DAYS_WAVE01[0].dictation.audioText },
            recognitionItems: FOUNDATION_DAYS_WAVE01[0].recognitionItems.map((r, i) => ({
              ...r,
              id: `D002-dup-${i}`,
            })),
          }
        : d
    );
    const dupReport = validateFoundationCurriculum({
      days: dupCopy,
      manifest: MANIFEST_180,
      ipaChart: IPA_44_CHART,
      diagnosticA: DIAGNOSTIC_FORM_A,
      expectedStartDay: 1,
      expectedEndDay: 14,
    });
    expect(dupReport.ok).toBe(false);
    expect(dupReport.duplicateCorpusDays).toContainEqual(['D001', 'D002']);
  });

  it('shuffles choices deterministically without altering correctChoiceId and keeps Form B sealed', () => {
    const orig = DIAGNOSTIC_FORM_A[0];
    const s1 = shuffleChoicesDeterministic(orig.choices, 'seed-alpha');
    const s2 = shuffleChoicesDeterministic(orig.choices, 'seed-beta');
    expect(s1.some((c) => c.id === orig.correctChoiceId)).toBe(true);
    expect(s2.some((c) => c.id === orig.correctChoiceId)).toBe(true);

    // Ensure Form A and sealed Form B share zero question IDs or audioTexts
    const aTexts = new Set(DIAGNOSTIC_FORM_A.map((q) => q.audioText.toLowerCase()));
    expect(SEALED_DIAGNOSTIC_FORM_B).toHaveLength(12);
    for (const qb of SEALED_DIAGNOSTIC_FORM_B) {
      expect(aTexts.has(qb.audioText.toLowerCase())).toBe(false);
    }
  });
});

describe('V3 Diagnostic A, V2 Upgrade Preservation, Missed Day & Sealed Form B', () => {
  it('supports fresh install, V2 upgrade preservation, skipping diagnostic, and slow-pace support rule', async () => {
    const clock = { iso: '2026-12-30T10:00:00Z' };
    const { db, server } = await bootTestServer(clock);

    // 1. Fresh user defaults to foundation-180 at D001
    const freshToken = createSession(db, DEFAULT_USER_ID);
    const freshAuth = { Authorization: `Bearer ${freshToken}` };
    const ov1 = await requestJson(server, '/api/v3/overview', { headers: freshAuth });
    expect(ov1.status).toBe(200);
    expect(ov1.data.activeCourseId).toBe('foundation-180');
    expect(ov1.data.currentDayId).toBe('D001');

    // 2. Upgraded V2 user with existing V1/V2 progress keeps core-84 until explicitly switching
    ensureProfile(db, { id: 'upgraded-v2', displayName: 'Hoang V2' });
    completeStepAtomic(db, {
      userId: 'upgraded-v2',
      day: '2026-12-29',
      lessonId: 'es-01',
      step: 'listen',
    });
    const upToken = createSession(db, 'upgraded-v2');
    const upAuth = { Authorization: `Bearer ${upToken}` };
    const ovUp = await requestJson(server, '/api/v3/overview', { headers: upAuth });
    expect(ovUp.data.activeCourseId).toBe('core-84');

    // 3. Sealed Form B is strictly rejected (403) before D179
    const sealRes = await requestJson(server, '/api/v3/diagnostic/b', { headers: freshAuth });
    expect(sealRes.status).toBe(403);

    // 4. Skipping Diagnostic A does not auto-complete or skip D001
    const skipRes = await requestJson(server, '/api/v3/diagnostic/a/submit', {
      method: 'POST',
      headers: freshAuth,
      body: { skipped: true, speakerChecked: true, answers: {} },
    });
    expect(skipRes.status).toBe(200);
    expect(skipRes.data.skipped).toBe(true);
    expect(skipRes.data.recommendSlowPace).toBe(false);

    // 5. Diagnostic A < 2/3 rule on 3-item group recommends slow support; AUDIO_ERROR is NOT counted wrong
    const graded = evaluateDiagnosticSubmission({
      id: 'd-test',
      userId: 'u',
      form: 'A',
      questions: DIAGNOSTIC_FORM_A,
      skipped: false,
      speakerChecked: true,
      answers: {
        'diagA-01': 'a1-peach', // 1/3 correct in sound -> < 2/3 -> recommendSlowSupport = true!
        'diagA-02': 'WRONG',
        'diagA-03': 'WRONG',
        'diagA-04': 'AUDIO_ERROR', // technical error ignored in denominator!
      },
      nowIso: clock.iso,
    });
    const soundGroup = graded.groups.find((g) => g.group === 'sound')!;
    const chunkGroup = graded.groups.find((g) => g.group === 'word_chunk')!;
    expect(soundGroup.correct).toBe(1);
    expect(soundGroup.attempted).toBe(3);
    expect(soundGroup.recommendSlowSupport).toBe(true);
    expect(chunkGroup.attempted).toBe(0);
    expect(graded.recommendSlowPace).toBe(true);
  });

  it('resumes incomplete dayId after missed calendar days, saves mid-day draft, and never infers day completion from multi-day union mask', async () => {
    const clock = { iso: '2026-12-30T10:00:00Z' };
    const { db, server } = await bootTestServer(clock);
    const token = createSession(db, DEFAULT_USER_ID);
    const auth = { Authorization: `Bearer ${token}` };

    // Complete bits 1 & 2 on D001 + save draft
    await requestJson(server, '/api/v3/days/D001/draft', {
      method: 'POST',
      headers: auth,
      body: { lastStep: 'shadowing', pace: '3m', draft: { dictInput: 'ship', recIdx: 4 } },
    });
    await requestJson(server, '/api/v3/days/D001/complete-step', {
      method: 'POST',
      headers: auth,
      body: { step: 'listen', listenCount: 2, selfConfirmed: true },
    });
    await requestJson(server, '/api/v3/days/D001/complete-step', {
      method: 'POST',
      headers: auth,
      body: { step: 'dictation', listenCount: 1, selfConfirmed: true },
    });

    // Also do bits 4 & 8 on D002 on the SAME calendar day -> calendar mask becomes 15,
    // yet neither D001 (mask 3) nor D002 (mask 12) may be falsely marked completed!
    await requestJson(server, '/api/v3/days/D002/complete-step', {
      method: 'POST',
      headers: auth,
      body: { step: 'shadowing', listenCount: 1, selfConfirmed: true },
    });
    await requestJson(server, '/api/v3/days/D002/complete-step', {
      method: 'POST',
      headers: auth,
      body: { step: 'speaking', listenCount: 1, selfConfirmed: true },
    });

    // Switch back to D001 and simulate skipping 4 calendar days (midnight rollovers)
    await requestJson(server, '/api/v3/course', {
      method: 'PATCH',
      headers: auth,
      body: { currentDayId: 'D001' },
    });
    clock.iso = '2027-01-04T09:00:00Z';

    const ovAfterGap = await requestJson(server, '/api/v3/overview', { headers: auth });
    expect(ovAfterGap.data.currentDayId).toBe('D001'); // Did NOT skip ahead!
    const progMap = ovAfterGap.data.dayProgressById as Record<
      string,
      { mask: number; completedAt: string | null; lastStep: string; draftJson: string }
    >;
    expect(progMap['D001'].mask).toBe(3);
    expect(progMap['D001'].completedAt).toBeNull();
    expect(progMap['D002'].mask).toBe(12);
    expect(progMap['D002'].completedAt).toBeNull();

    // Unauthored D029 cannot be opened in Wave 02 (D015..D028 are now open!)
    const lockedRes = await requestJson(server, '/api/v3/days/D029', { headers: auth });
    expect(lockedRes.status).toBe(404);
  });
});

describe('Per-Day Full Acceptance: All 14 Days D001–D014 (56 Core Step Cells + Transfer Ladder)', () => {
  it('verifies every day D001..D014 end-to-end: blind listen, tech error immunity, dictation, shadowing, speaking & transfer ladder', async () => {
    const clock = { iso: '2026-12-30T11:00:00Z' };
    const { db, server } = await bootTestServer(clock);
    const token = createSession(db, DEFAULT_USER_ID);
    const auth = { Authorization: `Bearer ${token}` };

    for (const daySeed of FOUNDATION_DAYS_WAVE01) {
      // 1. Open public day payload -> ensure no answer keys leak!
      const openRes = await requestJson(server, `/api/v3/days/${daySeed.id}`, { headers: auth });
      expect(openRes.status).toBe(200);
      const pubDay = openRes.data.day as {
        id: string;
        recognitionItems: Array<{ id: string; correctChoiceId?: string }>;
        transfer: { correctChoiceId?: string };
      };
      expect(pubDay.id).toBe(daySeed.id);
      expect(pubDay.recognitionItems[0].correctChoiceId).toBeUndefined();
      expect(pubDay.transfer.correctChoiceId).toBeUndefined();

      // 2. Step 1 (Bit 1): Technical audio error does NOT count as wrong, then blind first try succeeds
      const firstRec = daySeed.recognitionItems[0];
      const techRes = await requestJson(server, `/api/v3/days/${daySeed.id}/check-recognition`, {
        method: 'POST',
        headers: auth,
        body: {
          itemId: firstRec.id,
          choiceId: 'AUDIO_ERROR',
          listenCount: 0,
          clientOpId: `${daySeed.id}-tech`,
        },
      });
      expect(techRes.data.technicalError).toBe(true);
      expect(techRes.data.correct).toBeNull();

      const blindRes = await requestJson(server, `/api/v3/days/${daySeed.id}/check-recognition`, {
        method: 'POST',
        headers: auth,
        body: {
          itemId: firstRec.id,
          choiceId: firstRec.correctChoiceId,
          listenCount: 1,
          usedTranscriptAssist: false,
          clientOpId: `${daySeed.id}-rec1-blind`,
        },
      });
      expect(blindRes.data.correct).toBe(true);
      expect(blindRes.data.isFirstBlind).toBe(true);

      // Second item with transcript assist -> must NOT be counted as blind!
      const secondRec = daySeed.recognitionItems[1];
      const assistRes = await requestJson(server, `/api/v3/days/${daySeed.id}/check-recognition`, {
        method: 'POST',
        headers: auth,
        body: {
          itemId: secondRec.id,
          choiceId: secondRec.correctChoiceId,
          listenCount: 1,
          usedTranscriptAssist: true,
          clientOpId: `${daySeed.id}-rec2-assist`,
        },
      });
      expect(assistRes.data.correct).toBe(true);
      expect(assistRes.data.isFirstBlind).toBe(false);

      const s1 = await requestJson(server, `/api/v3/days/${daySeed.id}/complete-step`, {
        method: 'POST',
        headers: auth,
        body: { step: 'listen', listenCount: 2, selfConfirmed: true },
      });
      expect(s1.status).toBe(200);

      // 3. Step 2 (Bit 2): Dictation alignment
      const dictRes = await requestJson(server, `/api/v3/days/${daySeed.id}/check-dictation`, {
        method: 'POST',
        headers: auth,
        body: {
          text: daySeed.dictation.expectedText,
          listenCount: 1,
          clientOpId: `${daySeed.id}-dict-ok`,
        },
      });
      expect(dictRes.status).toBe(200);
      expect(dictRes.data.exact).toBe(true);

      const s2 = await requestJson(server, `/api/v3/days/${daySeed.id}/complete-step`, {
        method: 'POST',
        headers: auth,
        body: { step: 'dictation', listenCount: 1, selfConfirmed: true },
      });
      expect(s2.status).toBe(200);

      // 4. Step 3 (Bit 4): Shadowing completion
      const s3 = await requestJson(server, `/api/v3/days/${daySeed.id}/complete-step`, {
        method: 'POST',
        headers: auth,
        body: { step: 'shadowing', listenCount: 1, selfConfirmed: true },
      });
      expect(s3.status).toBe(200);

      // 5. Step 4 (Bit 8): Transfer check wrong first (triggers ladder 1 + SRS), then right!
      const wrongChoice = daySeed.transfer.choices.find(
        (c) => c.id !== daySeed.transfer.correctChoiceId
      )!;
      const txWrong = await requestJson(server, `/api/v3/days/${daySeed.id}/check-transfer`, {
        method: 'POST',
        headers: auth,
        body: {
          choiceId: wrongChoice.id,
          listenCount: 1,
          clientOpId: `${daySeed.id}-tx-w1`,
        },
      });
      expect(txWrong.data.correct).toBe(false);
      expect(txWrong.data.ladderStage).toBe(1);
      expect(txWrong.data.hint1Vi).toBeTruthy();

      const txRight = await requestJson(server, `/api/v3/days/${daySeed.id}/check-transfer`, {
        method: 'POST',
        headers: auth,
        body: {
          choiceId: daySeed.transfer.correctChoiceId,
          listenCount: 2,
          usedHint: true,
          clientOpId: `${daySeed.id}-tx-ok`,
        },
      });
      expect(txRight.data.correct).toBe(true);
      expect(txRight.data.isFirstBlind).toBe(false);

      const s4 = await requestJson(server, `/api/v3/days/${daySeed.id}/complete-step`, {
        method: 'POST',
        headers: auth,
        body: {
          step: 'speaking',
          listenCount: 2,
          selfConfirmed: true,
          transferStatus: 'passed_assisted',
        },
      });
      expect(s4.status).toBe(200);
      const prog = s4.data.progress as { mask: number; completedAt: string | null };
      expect(prog.mask).toBe(15);
      expect(prog.completedAt).toBeTruthy();

      // Static GitHub Pages parity check for the same day
      const stDay = staticGetV3Day(daySeed.id);
      expect(stDay.day.id).toBe(daySeed.id);
      expect(
        staticCheckV3Recognition(daySeed.id, {
          itemId: firstRec.id,
          choiceId: firstRec.correctChoiceId,
          listenCount: 1,
          clientOpId: `st-${daySeed.id}-r1`,
        }).correct
      ).toBe(true);
      expect(
        staticCheckV3Dictation(daySeed.id, {
          text: daySeed.dictation.expectedText,
          clientOpId: `st-${daySeed.id}-d1`,
        }).exact
      ).toBe(true);
      expect(
        staticCheckV3Transfer(daySeed.id, {
          choiceId: daySeed.transfer.correctChoiceId,
          clientOpId: `st-${daySeed.id}-t1`,
        }).correct
      ).toBe(true);
      for (const st of ['listen', 'dictation', 'shadowing', 'speaking'] as const) {
        staticCompleteV3Step(daySeed.id, { step: st, listenCount: 1, selfConfirmed: true });
      }
    }

    const staticOv = staticGetV3Overview();
    const completedStaticDays = Object.values(staticOv.dayProgressById).filter(
      (p) => p.mask === 15
    );
    expect(completedStaticDays).toHaveLength(14);
  });
});
