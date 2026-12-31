import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEchoStepServer } from '../server/app.js';
import { createSession } from '../server/auth.js';
import { DEFAULT_USER_ID, openDatabase, seedDatabase } from '../server/db.js';
import { createPushSender } from '../server/push.js';
import {
  FOUNDATION_DAYS_ALL,
  FOUNDATION_DAYS_WAVE02,
  MANIFEST_180,
} from '../shared/v3/days-wave01.js';
import { DIAGNOSTIC_FORM_A } from '../shared/v3/diagnostic-a.js';
import { IPA_44_CHART } from '../shared/v3/ipa44.js';
import { buildManifest180 } from '../shared/v3/manifest.js';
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

describe('V3 Wave 02 Validator, D014→D015 Seam, Stress Board & D028 Checkpoint', () => {
  it('passes cumulative validation D001-D028 (28/180) and Wave 02 standalone D015-D028 with zero duplicates', () => {
    const cumReport = validateFoundationCurriculum({
      days: FOUNDATION_DAYS_ALL,
      manifest: MANIFEST_180,
      ipaChart: IPA_44_CHART,
      diagnosticA: DIAGNOSTIC_FORM_A,
      expectedStartDay: 1,
      expectedEndDay: 28,
    });
    expect(cumReport.errors).toEqual([]);
    expect(cumReport.ok).toBe(true);
    expect(cumReport.authoredCount).toBe(28);
    expect(cumReport.manifestCount).toBe(180);

    const w2Report = validateFoundationCurriculum({
      days: FOUNDATION_DAYS_WAVE02,
      manifest: MANIFEST_180,
      ipaChart: IPA_44_CHART,
      diagnosticA: DIAGNOSTIC_FORM_A,
      expectedStartDay: 15,
      expectedEndDay: 28,
      expectedWave: 2,
    });
    expect(w2Report.errors).toEqual([]);
    expect(w2Report.ok).toBe(true);

    // Seam check D014 -> D015
    const d015 = FOUNDATION_DAYS_ALL.find((d) => d.id === 'D015')!;
    expect(d015.prerequisites).toEqual(['D014']);
    expect(d015.wave).toBe(2);

    // Stress board coverage on D024–D027
    for (const id of ['D024', 'D025', 'D026', 'D027']) {
      const d = FOUNDATION_DAYS_WAVE02.find((x) => x.id === id)!;
      expect(d.stressBoard && d.stressBoard.length >= 3).toBe(true);
    }

    // D028 checkpoint: 12 unseen items across 3 exact skill groups (4 each)
    const d028 = FOUNDATION_DAYS_WAVE02.find((d) => d.id === 'D028')!;
    expect(d028.recognitionItems).toHaveLength(12);
    expect(d028.recognitionItems.filter((r) => r.skillGroup === 'final_consonant')).toHaveLength(4);
    expect(d028.recognitionItems.filter((r) => r.skillGroup === 'morphology')).toHaveLength(4);
    expect(d028.recognitionItems.filter((r) => r.skillGroup === 'stress')).toHaveLength(4);

    // Every day D015–D027 has >= 8 decisions
    for (const d of FOUNDATION_DAYS_WAVE02.filter((x) => x.id !== 'D028')) {
      expect(d.recognitionItems.length).toBeGreaterThanOrEqual(8);
    }
  });

  it('PROVES validator rejects missing D020 or cross-wave duplicate corpus (D016 reusing D001)', () => {
    const missingD020 = FOUNDATION_DAYS_ALL.filter((d) => d.id !== 'D020');
    const missManifest = buildManifest180(new Set(missingD020.map((d) => d.id)));
    const missReport = validateFoundationCurriculum({
      days: missingD020,
      manifest: missManifest,
      ipaChart: IPA_44_CHART,
      diagnosticA: DIAGNOSTIC_FORM_A,
      expectedStartDay: 1,
      expectedEndDay: 28,
    });
    expect(missReport.ok).toBe(false);
    expect(missReport.missingIds).toEqual(['D020']);

    const crossDup = FOUNDATION_DAYS_ALL.map((d) =>
      d.id === 'D016'
        ? {
            ...d,
            breakdownSentence: FOUNDATION_DAYS_ALL[0].breakdownSentence,
            dictation: { ...d.dictation, audioText: FOUNDATION_DAYS_ALL[0].dictation.audioText },
            recognitionItems: FOUNDATION_DAYS_ALL[0].recognitionItems.map((r, i) => ({
              ...r,
              id: `D016-dup-${i}`,
            })),
          }
        : d
    );
    const dupReport = validateFoundationCurriculum({
      days: crossDup,
      manifest: MANIFEST_180,
      ipaChart: IPA_44_CHART,
      diagnosticA: DIAGNOSTIC_FORM_A,
      expectedStartDay: 1,
      expectedEndDay: 28,
    });
    expect(dupReport.ok).toBe(false);
    expect(dupReport.duplicateCorpusDays).toContainEqual(['D001', 'D016']);
  });
});

describe('Per-Day Full Acceptance: All 14 Wave 02 Days D015–D028 (56 Core Step Cells + Static Parity)', () => {
  it('verifies D014→D015 seam, every day D015..D028 end-to-end, D028 3-group tags, and Pages parity', async () => {
    const clock = { iso: '2026-12-31T11:00:00Z' };
    const { db, server } = await bootTestServer(clock);
    const token = createSession(db, DEFAULT_USER_ID);
    const auth = { Authorization: `Bearer ${token}` };

    const ov = await requestJson(server, '/api/v3/overview', { headers: auth });
    expect(ov.status).toBe(200);
    expect(ov.data.authoredCount).toBe(28);
    expect(ov.data.courseVersion).toBe('3.2.0');

    // Seam: completing D014 and navigating to D015
    for (const st of ['listen', 'dictation', 'shadowing', 'speaking'] as const) {
      const r14 = await requestJson(server, '/api/v3/days/D014/complete-step', {
        method: 'POST',
        headers: auth,
        body: { step: st, listenCount: 1, selfConfirmed: true },
      });
      expect(r14.status).toBe(200);
    }

    // D029 stays locked (404)
    const locked29 = await requestJson(server, '/api/v3/days/D029', { headers: auth });
    expect(locked29.status).toBe(404);

    for (const daySeed of FOUNDATION_DAYS_WAVE02) {
      // 1. Open public day payload (no answer leak!)
      const openRes = await requestJson(server, `/api/v3/days/${daySeed.id}`, { headers: auth });
      expect(openRes.status).toBe(200);
      const pubDay = openRes.data.day as {
        id: string;
        recognitionItems: Array<{ id: string; correctChoiceId?: string; skillGroup?: string }>;
        transfer: { correctChoiceId?: string };
      };
      expect(pubDay.id).toBe(daySeed.id);
      expect(pubDay.recognitionItems[0].correctChoiceId).toBeUndefined();
      expect(pubDay.transfer.correctChoiceId).toBeUndefined();
      if (daySeed.id === 'D028') {
        expect(pubDay.recognitionItems.filter((r) => r.skillGroup === 'final_consonant')).toHaveLength(4);
        expect(pubDay.recognitionItems.filter((r) => r.skillGroup === 'morphology')).toHaveLength(4);
        expect(pubDay.recognitionItems.filter((r) => r.skillGroup === 'stress')).toHaveLength(4);
      }

      // 2. Step 1: tech error ignored, blind first attempt succeeds, assisted item not counted blind
      const r1 = daySeed.recognitionItems[0];
      const techRes = await requestJson(server, `/api/v3/days/${daySeed.id}/check-recognition`, {
        method: 'POST',
        headers: auth,
        body: {
          itemId: r1.id,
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
          itemId: r1.id,
          choiceId: r1.correctChoiceId,
          listenCount: 1,
          usedTranscriptAssist: false,
          clientOpId: `${daySeed.id}-blind`,
        },
      });
      expect(blindRes.data.correct).toBe(true);
      expect(blindRes.data.isFirstBlind).toBe(true);

      const s1 = await requestJson(server, `/api/v3/days/${daySeed.id}/complete-step`, {
        method: 'POST',
        headers: auth,
        body: { step: 'listen', listenCount: 2, selfConfirmed: true },
      });
      expect(s1.status).toBe(200);

      // 3. Step 2: dictation
      const dRes = await requestJson(server, `/api/v3/days/${daySeed.id}/check-dictation`, {
        method: 'POST',
        headers: auth,
        body: {
          text: daySeed.dictation.expectedText,
          listenCount: 1,
          clientOpId: `${daySeed.id}-dict`,
        },
      });
      expect(dRes.status).toBe(200);
      expect(dRes.data.exact).toBe(true);

      const s2 = await requestJson(server, `/api/v3/days/${daySeed.id}/complete-step`, {
        method: 'POST',
        headers: auth,
        body: { step: 'dictation', listenCount: 1, selfConfirmed: true },
      });
      expect(s2.status).toBe(200);

      // 4. Step 3: shadowing
      const s3 = await requestJson(server, `/api/v3/days/${daySeed.id}/complete-step`, {
        method: 'POST',
        headers: auth,
        body: { step: 'shadowing', listenCount: 1, selfConfirmed: true },
      });
      expect(s3.status).toBe(200);

      // 5. Step 4: transfer ladder (wrong -> hint1, then right)
      const wrongChoice = daySeed.transfer.choices.find(
        (c) => c.id !== daySeed.transfer.correctChoiceId
      )!;
      const txW = await requestJson(server, `/api/v3/days/${daySeed.id}/check-transfer`, {
        method: 'POST',
        headers: auth,
        body: {
          choiceId: wrongChoice.id,
          listenCount: 1,
          clientOpId: `${daySeed.id}-tx-w1`,
        },
      });
      expect(txW.data.correct).toBe(false);
      expect(txW.data.ladderStage).toBe(1);
      expect(txW.data.hint1Vi).toBeTruthy();

      const txOk = await requestJson(server, `/api/v3/days/${daySeed.id}/check-transfer`, {
        method: 'POST',
        headers: auth,
        body: {
          choiceId: daySeed.transfer.correctChoiceId,
          listenCount: 2,
          usedHint: true,
          clientOpId: `${daySeed.id}-tx-ok`,
        },
      });
      expect(txOk.data.correct).toBe(true);
      expect(txOk.data.isFirstBlind).toBe(false);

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
      expect((s4.data.progress as { mask: number }).mask).toBe(15);

      // Static GitHub Pages parity
      const stDay = staticGetV3Day(daySeed.id);
      expect(stDay.day.id).toBe(daySeed.id);
      expect(
        staticCheckV3Recognition(daySeed.id, {
          itemId: r1.id,
          choiceId: r1.correctChoiceId,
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
    expect(staticOv.authoredCount).toBe(28);
    const doneWave2 = FOUNDATION_DAYS_WAVE02.filter(
      (d) => staticOv.dayProgressById[d.id]?.mask === 15
    );
    expect(doneWave2).toHaveLength(14);
  });
});
