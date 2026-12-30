import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEchoStepServer } from '../server/app.js';
import { createSession } from '../server/auth.js';
import { DEFAULT_USER_ID, listRecentAttempts, openDatabase, seedDatabase } from '../server/db.js';
import { createPushSender } from '../server/push.js';
import { LESSONS_SEED } from '../shared/lessons-seed.js';
import { hashReferenceText } from '../shared/pronunciation.js';
import { staticFetchDashboard, staticSubmitAttempt } from '../src/lib/local-store.js';
import { MAX_RECORD_SECONDS, MicRecorderController, revokeTakeUrl, type RecordedTake } from '../src/lib/recorder.js';
import type { RecordingLifecycleState } from '../shared/pronunciation.js';

// Minimal deterministic mocks for browser media APIs (never fabricate pronunciation scores)
class FakeTrack {
  stopped = false;
  stop() {
    this.stopped = true;
  }
}

class FakeMediaStream {
  tracks: FakeTrack[];
  constructor(count = 1) {
    this.tracks = Array.from({ length: count }, () => new FakeTrack());
  }
  getTracks() {
    return this.tracks;
  }
}

class FakeMediaRecorder {
  static isTypeSupported = () => true;
  static nextBlobSize = 1024;
  static instances: FakeMediaRecorder[] = [];
  state: 'inactive' | 'recording' = 'inactive';
  mimeType = 'audio/webm;codecs=opus';
  ondataavailable: ((ev: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(_stream: MediaStream, _opts?: { mimeType?: string }) {
    FakeMediaRecorder.instances.push(this);
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    const data =
      FakeMediaRecorder.nextBlobSize > 0
        ? new Blob([new Uint8Array(FakeMediaRecorder.nextBlobSize)], { type: this.mimeType })
        : new Blob([], { type: this.mimeType });
    this.ondataavailable?.({ data });
    this.onstop?.();
  }
}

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
        res.on('end', () => resolve({ status: res.statusCode ?? 0, data: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') }));
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const cleanups: Array<() => void> = [];
const revokedUrls: string[] = [];
let urlCounter = 0;

beforeEach(() => {
  FakeMediaRecorder.nextBlobSize = 1024;
  FakeMediaRecorder.instances = [];
  revokedUrls.length = 0;
  urlCounter = 0;

  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  vi.stubGlobal('localStorage', makeMemoryStorage());
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test-${++urlCounter}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u: string) => {
    revokedUrls.push(u);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  while (cleanups.length > 0) cleanups.pop()!();
});

function baseStartInput(overrides: Record<string, unknown> = {}) {
  const states: RecordingLifecycleState[] = [];
  const takes: RecordedTake[] = [];
  const errors: Array<{ state: string; msg: string }> = [];
  return {
    states,
    takes,
    errors,
    input: {
      lessonId: 'es-03',
      step: 'shadowing' as const,
      scope: 'sentence' as const,
      sentenceIndex: 0,
      referenceText: 'I used to memorise every formula.',
      locale: 'en-GB',
      mode: 'local_only' as const,
      consent: {
        status: 'local_only' as const,
        provider: null,
        purpose: 'local_playback' as const,
        scope: 'sentence' as const,
        decidedAtUtc: '2026-12-30T15:00:00Z',
      },
      onStateChange: (s: RecordingLifecycleState) => states.push(s),
      onTick: () => {},
      onRecorded: (t: RecordedTake) => takes.push(t),
      onError: (state: 'micDenied' | 'unsupported' | 'empty' | 'failed', msg: string) => errors.push({ state, msg }),
      ...overrides,
    },
  };
}

describe('Wave 01-A: All 14 lessons support shadowing & speaking recording context', () => {
  it('locks immutable recordingId, scope, hash and local_only consent for every lesson without touching localStorage', async () => {
    const stream = new FakeMediaStream();
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: vi.fn(async () => stream) },
    });

    for (const lesson of LESSONS_SEED) {
      const ctrl = new MicRecorderController();
      const ctx = baseStartInput({
        lessonId: lesson.id,
        step: 'shadowing',
        scope: 'sentence',
        sentenceIndex: 0,
        referenceText: lesson.sentences[0],
      });
      const handle = await ctrl.start(ctx.input);
      expect(handle).not.toBeNull();
      handle!.stop();

      expect(ctx.takes).toHaveLength(1);
      expect(ctx.takes[0].context.lessonId).toBe(lesson.id);
      expect(ctx.takes[0].context.referenceTextHash).toBe(hashReferenceText(lesson.sentences[0]));
      expect(ctx.takes[0].context.consent.status).toBe('local_only');
      expect(ctx.takes[0].hasPlayedBack).toBe(false);

      // Verify blob never persisted to localStorage
      expect(localStorage.getItem('echostep_static_db_v1')).toBeNull();
      revokeTakeUrl(ctx.takes[0]);
    }
    expect(revokedUrls).toHaveLength(14);
  });
});

describe('Wave 01-B: Recorder lifecycle edge cases & race safety', () => {
  it('handles micDenied, unsupported (no mic), and empty Blob cleanly without fake URLs', async () => {
    // 1. Permission denied
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          const err = new Error('denied');
          err.name = 'NotAllowedError';
          throw err;
        }),
      },
    });
    const c1 = new MicRecorderController();
    const r1 = baseStartInput();
    expect(await c1.start(r1.input)).toBeNull();
    expect(c1.state).toBe('micDenied');
    expect(r1.takes).toHaveLength(0);

    // 2. No microphone device
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          const err = new Error('missing');
          err.name = 'NotFoundError';
          throw err;
        }),
      },
    });
    const c2 = new MicRecorderController();
    const r2 = baseStartInput();
    expect(await c2.start(r2.input)).toBeNull();
    expect(c2.state).toBe('unsupported');

    // 3. Empty Blob
    const s3 = new FakeMediaStream();
    FakeMediaRecorder.nextBlobSize = 0;
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => s3) } });
    const c3 = new MicRecorderController();
    const r3 = baseStartInput();
    const h3 = await c3.start(r3.input);
    h3!.stop();
    expect(c3.state).toBe('empty');
    expect(r3.takes).toHaveLength(0);
    expect(s3.tracks[0].stopped).toBe(true);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('stops late-resolving MediaStream tracks if cancelled while permission prompt is open', async () => {
    const lateStream = new FakeMediaStream(2);
    let resolvePerm!: (s: FakeMediaStream) => void;
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: () =>
          new Promise<FakeMediaStream>((resolve) => {
            resolvePerm = resolve;
          }),
      },
    });

    const ctrl = new MicRecorderController();
    const ctx = baseStartInput();
    const pending = ctrl.start(ctx.input);
    expect(ctrl.state).toBe('requesting');

    // Double-click while requesting must be ignored
    const duplicate = await ctrl.start(ctx.input);
    expect(duplicate).toBeNull();

    // User switches sentence / closes room before clicking Allow
    ctrl.cancel(ctx.input.onStateChange);
    expect(ctrl.state).toBe('cancelled');

    // Permission resolves late -> tracks MUST stop immediately, zero recording created!
    resolvePerm(lateStream);
    expect(await pending).toBeNull();
    expect(lateStream.tracks.every((t) => t.stopped)).toBe(true);
    expect(ctx.takes).toHaveLength(0);
  });

  it('ignores repeated stop calls and auto-stops at 120 seconds', async () => {
    vi.useFakeTimers();
    const stream = new FakeMediaStream();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => stream) } });

    const ctrl = new MicRecorderController();
    const ctx = baseStartInput();
    const h = await ctrl.start(ctx.input);
    expect(h).not.toBeNull();

    // Repeated stops produce exactly 1 take
    h!.stop();
    h!.stop();
    expect(ctx.takes).toHaveLength(1);
    expect(stream.tracks[0].stopped).toBe(true);

    // Auto-stop at MAX_RECORD_SECONDS (120s)
    const stream2 = new FakeMediaStream();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => stream2) } });
    const ctx2 = baseStartInput();
    await ctrl.start(ctx2.input);
    vi.advanceTimersByTime(MAX_RECORD_SECONDS * 1000 + 500);
    expect(ctx2.takes).toHaveLength(1);
    expect(ctx2.takes[0].context.durationMs).toBeLessThanOrEqual(MAX_RECORD_SECONDS * 1000);
    expect(stream2.tracks[0].stopped).toBe(true);
  });
});

describe('Wave 01-C: stress vs ownIdea separation on server and local-store (no fake scores)', () => {
  it('stores stress separately from ownIdea on both SQLite API and static local-store', async () => {
    const { db, close } = openDatabase(':memory:');
    seedDatabase(db, new Date('2026-12-30T15:00:00Z'));
    const pushSender = createPushSender({ vapidPublicKey: '', vapidPrivateKey: '', vapidSubject: '', dryRun: true });
    const server = createEchoStepServer({
      db,
      pushSender,
      now: () => new Date('2026-12-30T15:00:00Z'),
      autoProvisionDefaultSession: false,
    });
    cleanups.push(() => {
      server.close();
      close();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));

    const token = createSession(db, DEFAULT_USER_ID);
    const headers = { Authorization: `Bearer ${token}` };

    // Shadowing: rhythm + stress + finalSounds (NO ownIdea!)
    const sRes = await requestJson(server, '/api/attempts', {
      method: 'POST',
      headers,
      body: {
        clientOpId: 'wave01-shadow-1',
        lessonId: 'es-03',
        localDay: '2026-12-30',
        step: 'shadowing',
        listenCount: 1,
        selfConfirmed: true,
        speakingCriteria: { rhythm: true, stress: true, finalSounds: false },
        completeStep: true,
      },
    });
    expect(sRes.status).toBe(201);

    // Speaking: ownIdea + focusToImprove (NO fabricated rhythm/finalSounds/stress!)
    const kRes = await requestJson(server, '/api/attempts', {
      method: 'POST',
      headers,
      body: {
        clientOpId: 'wave01-speak-1',
        lessonId: 'es-03',
        localDay: '2026-12-30',
        step: 'speaking',
        listenCount: 0,
        selfConfirmed: true,
        speakingCriteria: { ownIdea: true, focusToImprove: 'stress' },
        completeStep: true,
      },
    });
    expect(kRes.status).toBe(201);

    const saved = listRecentAttempts(db, DEFAULT_USER_ID, 10);
    const shadowAttempt = saved.find((a) => a.step === 'shadowing')!;
    const speakAttempt = saved.find((a) => a.step === 'speaking')!;

    expect(shadowAttempt.speakingCriteria?.stress).toBe(true);
    expect(shadowAttempt.speakingCriteria?.ownIdea).toBeUndefined();
    expect(shadowAttempt.speakingCriteria?.finalSounds).toBe(false);

    expect(speakAttempt.speakingCriteria?.ownIdea).toBe(true);
    expect(speakAttempt.speakingCriteria?.stress).toBeUndefined();
    expect(speakAttempt.speakingCriteria?.rhythm).toBeUndefined();
    expect(speakAttempt.speakingCriteria?.focusToImprove).toBe('stress');

    // Static local-store parity
    staticSubmitAttempt({
      clientOpId: 'static-shadow-1',
      lessonId: 'es-03',
      localDay: '2026-12-30',
      step: 'shadowing',
      listenCount: 1,
      selfConfirmed: true,
      speakingCriteria: { rhythm: true, stress: true, finalSounds: true },
      completeStep: true,
    });
    const dash = staticFetchDashboard();
    const localShadow = dash.recentAttempts.find((a) => a.clientOpId === 'static-shadow-1')!;
    expect(localShadow.speakingCriteria?.stress).toBe(true);
    expect(localShadow.speakingCriteria?.ownIdea).toBeUndefined();
    expect(dash.attemptsSummary.averageWerPercent).toBeNull();
  });
});
