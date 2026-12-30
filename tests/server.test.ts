import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createEchoStepServer } from '../server/app.js';
import { createSession } from '../server/auth.js';
import {
  DEFAULT_USER_ID,
  completeStepAtomic,
  ensureProfile,
  getLessonMasksForDay,
  getProgressRow,
  openDatabase,
  seedDatabase,
} from '../server/db.js';
import { createPushSender } from '../server/push.js';
import { runReminderCheck } from '../server/reminder-worker.js';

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
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode ?? 0, data: JSON.parse(text || '{}') });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function setupServer(nowIso = '2026-05-10T13:35:00Z') {
  const { db, close } = openDatabase(':memory:');
  seedDatabase(db, new Date(nowIso));
  const pushSender = createPushSender({
    vapidPublicKey: '',
    vapidPrivateKey: '',
    vapidSubject: '',
    dryRun: true,
  });
  const server = createEchoStepServer({
    db,
    pushSender,
    internalReminderToken: 'super-secret-internal-token-12345',
    now: () => new Date(nowIso),
    autoProvisionDefaultSession: false,
  });
  cleanups.push(() => {
    server.close();
    close();
  });
  return new Promise<{ db: typeof db; server: http.Server; pushSender: typeof pushSender }>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ db, server, pushSender }));
  });
}

describe('T15 & T06 & T07: Seed idempotency, atomic bitmask OR, multi-tab dedup', () => {
  it('seeds 14 lessons idempotently on empty DB with zero AI keys', () => {
    const { db, close } = openDatabase(':memory:');
    cleanups.push(close);
    const r1 = seedDatabase(db);
    const r2 = seedDatabase(db);
    expect(r1.lessonsSeeded).toBe(14);
    expect(r2.lessonsSeeded).toBe(14);
    const count = (db.prepare('SELECT COUNT(*) as c FROM lessons').get() as { c: number }).c;
    expect(count).toBe(14);
  });

  it('merges concurrent step completions via atomic OR and keeps per-lesson masks separate', async () => {
    const { db, server } = await setupServer();
    const token = createSession(db, DEFAULT_USER_ID);
    const authHeader = { Authorization: `Bearer ${token}` };

    // Simulate two tabs finishing listen (es-01) and dictation (es-02) concurrently
    const [r1, r2] = await Promise.all([
      requestJson(server, '/api/attempts', {
        method: 'POST',
        headers: authHeader,
        body: {
          clientOpId: 'tab1-listen-1',
          lessonId: 'es-01',
          localDay: '2026-05-10',
          step: 'listen',
          listenCount: 1,
          completeStep: true,
        },
      }),
      requestJson(server, '/api/attempts', {
        method: 'POST',
        headers: authHeader,
        body: {
          clientOpId: 'tab2-dict-1',
          lessonId: 'es-02',
          localDay: '2026-05-10',
          step: 'dictation',
          listenCount: 1,
          selfConfirmed: true,
          completeStep: true,
        },
      }),
    ]);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);

    const row = getProgressRow(db, DEFAULT_USER_ID, '2026-05-10').row!;
    expect(row.mask).toBe(3); // 1 | 2 preserved!

    const perLesson = getLessonMasksForDay(db, DEFAULT_USER_ID, '2026-05-10');
    expect(perLesson['es-01']).toBe(1);
    expect(perLesson['es-02']).toBe(2);

    // Retry same clientOpId must deduplicate without extra insert
    const dup = await requestJson(server, '/api/attempts', {
      method: 'POST',
      headers: authHeader,
      body: {
        clientOpId: 'tab1-listen-1',
        lessonId: 'es-01',
        localDay: '2026-05-10',
        step: 'listen',
        listenCount: 1,
        completeStep: true,
      },
    });
    expect(dup.status).toBe(200);
    expect(dup.data.deduplicated).toBe(true);
  });
});

describe('T02: No answer leak & interrupted playback guard', () => {
  it('hides correctChoiceId and refuses completion when listenCount is 0', async () => {
    const { db, server } = await setupServer();
    const token = createSession(db, DEFAULT_USER_ID);
    const authHeader = { Authorization: `Bearer ${token}` };

    const lessonRes = await requestJson(server, '/api/lessons/es-03', { headers: authHeader });
    expect(lessonRes.status).toBe(200);
    expect(lessonRes.data.correctChoiceId).toBeUndefined();
    expect(lessonRes.data.correct).toBeUndefined();

    const badComplete = await requestJson(server, '/api/attempts', {
      method: 'POST',
      headers: authHeader,
      body: {
        clientOpId: 'bad-listen-0',
        lessonId: 'es-03',
        localDay: '2026-05-10',
        step: 'listen',
        listenCount: 0,
        completeStep: true,
      },
    });
    expect(badComplete.status).toBe(400);
  });
});

describe('T09 & T11: Reminder worker safety (race, query error, dedup, disabled)', () => {
  it('skips 22:00 reminder if completed at 21:59, handles query error, and deduplicates concurrent runs', async () => {
    const { db, pushSender } = await setupServer('2026-05-10T15:00:00Z'); // 22:00 ICT

    // Case 1: query error -> NEVER claims user didn't study
    const errRun = await runReminderCheck({
      db,
      pushSender,
      now: new Date('2026-05-10T15:00:00Z'),
      forceSlot: '22:00',
      dryRunOverride: true,
      maxRetries: 1,
      progressReader: {
        read: () => {
          throw new Error('DB unavailable');
        },
      },
    });
    expect(errRun.results[0].status).toBe('failed');
    expect(errRun.results[0].skipReason).toBe('query_error');

    // Case 2: concurrent runs at 20:30 claim slot only once (no duplicate send!)
    const [runA, runB] = await Promise.all([
      runReminderCheck({
        db,
        pushSender,
        now: new Date('2026-05-10T13:35:00Z'), // 20:35 ICT
        forceSlot: '20:30',
        dryRunOverride: true,
      }),
      runReminderCheck({
        db,
        pushSender,
        now: new Date('2026-05-10T13:35:00Z'),
        forceSlot: '20:30',
        dryRunOverride: true,
      }),
    ]);
    const dryRuns = [...runA.results, ...runB.results].filter((r) => r.status === 'dry_run');
    expect(dryRuns).toHaveLength(1);

    // Case 3: completed all 4 steps at 21:59 -> 22:00 stays silent
    completeStepAtomic(db, { userId: DEFAULT_USER_ID, day: '2026-05-10', lessonId: 'es-01', step: 'listen' });
    completeStepAtomic(db, { userId: DEFAULT_USER_ID, day: '2026-05-10', lessonId: 'es-01', step: 'dictation' });
    completeStepAtomic(db, { userId: DEFAULT_USER_ID, day: '2026-05-10', lessonId: 'es-01', step: 'shadowing' });
    completeStepAtomic(db, { userId: DEFAULT_USER_ID, day: '2026-05-10', lessonId: 'es-01', step: 'speaking' });

    const lateCheck = await runReminderCheck({
      db,
      pushSender,
      now: new Date('2026-05-10T15:00:00Z'),
      forceSlot: '22:00',
      dryRunOverride: true,
    });
    expect(lateCheck.results[0].status).toBe('skipped');
    expect(lateCheck.results[0].skipReason).toBe('already_completed');
  });
});

describe('T12: Cross-account isolation & protected internal endpoint', () => {
  it('blocks spoofed userId and rejects unauthorized calls to /api/internal/reminders/run', async () => {
    const { db, server } = await setupServer();
    ensureProfile(db, { id: 'other-user', displayName: 'Other' });
    const hoangToken = createSession(db, DEFAULT_USER_ID);

    const crossRead = await requestJson(server, '/api/dashboard?userId=other-user', {
      headers: { Authorization: `Bearer ${hoangToken}` },
    });
    expect(crossRead.status).toBe(403);

    const crossWrite = await requestJson(server, '/api/attempts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${hoangToken}` },
      body: {
        userId: 'other-user',
        clientOpId: 'spoof-op-1',
        lessonId: 'es-01',
        step: 'listen',
        listenCount: 1,
        completeStep: true,
      },
    });
    expect(crossWrite.status).toBe(403);

    const noToken = await requestJson(server, '/api/internal/reminders/run', { method: 'POST', body: {} });
    expect(noToken.status).toBe(401);

    const badToken = await requestJson(server, '/api/internal/reminders/run', {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-token' },
      body: {},
    });
    expect(badToken.status).toBe(401);

    const okInternal = await requestJson(server, '/api/internal/reminders/run', {
      method: 'POST',
      headers: { Authorization: 'Bearer super-secret-internal-token-12345' },
      body: { forceSlot: '20:30', dryRun: true },
    });
    expect(okInternal.status).toBe(200);
  });
});
