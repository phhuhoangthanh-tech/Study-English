/**
 * Privacy-first in-memory microphone recorder (EchoStep V2 Wave 01).
 *
 * Guarantees:
 * - Never opens the microphone automatically; only on explicit user click.
 * - Explicit lifecycle states:
 *     idle -> requesting -> recording -> stopping -> recorded
 *   Terminal error/abort states: cancelled | micDenied | unsupported | empty | failed.
 * - Locks immutable RecordingContext (recordingId, lessonId, step, scope, sentenceIndex,
 *   locale, referenceTextVersion, referenceTextHash, mimeType, durationMs, consent).
 * - Prevents double-click races and cleans up late-resolving MediaStream tracks if user
 *   cancelled/switched sentence/closed room while the permission dialog was still open.
 * - Auto-stops at MAX_RECORD_SECONDS (120s).
 * - Rejects empty Blobs without creating fake playable URLs.
 * - NEVER writes Blobs to localStorage or the offline sync queue.
 */
import {
  hashReferenceText,
  REFERENCE_TEXT_VERSION,
  type RecordingConsentRecord,
  type RecordingContext,
  type RecordingLifecycleState,
  type RecordingMode,
  type RecordingScope,
} from '@shared/pronunciation';

export const MAX_RECORD_SECONDS = 120;

export function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

export function generateRecordingId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `rec_${crypto.randomUUID()}`;
  }
  return `rec_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export interface RecordedTake {
  blob: Blob;
  url: string;
  durationSec: number;
  durationMs: number;
  mimeType: string;
  context: RecordingContext;
  /** True ONLY after the user actually triggers playback of this recording. */
  hasPlayedBack: boolean;
}

export interface StartRecordingInput {
  lessonId: string;
  step: 'shadowing' | 'speaking';
  scope: RecordingScope;
  sentenceIndex: number | null;
  referenceText: string;
  locale: string;
  mode: RecordingMode;
  consent: RecordingConsentRecord;
  onStateChange: (state: RecordingLifecycleState) => void;
  onTick: (elapsedMs: number) => void;
  onRecorded: (take: RecordedTake) => void;
  onError: (state: 'micDenied' | 'unsupported' | 'empty' | 'failed', messageVi: string) => void;
}

export interface RecorderHandle {
  readonly recordingId: string;
  stop: () => void;
  cancel: () => void;
}

/**
 * Single-flight controller that prevents overlapping permission requests or leaked streams.
 */
export class MicRecorderController {
  private generation = 0;
  private activeState: RecordingLifecycleState = 'idle';
  private activeRecorder: MediaRecorder | null = null;
  private activeStream: MediaStream | null = null;
  private activeTimer: number | null = null;
  private activeStopFn: (() => void) | null = null;
  private activeCancelFn: (() => void) | null = null;

  get state(): RecordingLifecycleState {
    return this.activeState;
  }

  private setState(next: RecordingLifecycleState, notify?: (s: RecordingLifecycleState) => void): void {
    this.activeState = next;
    notify?.(next);
  }

  private clearTimer(): void {
    if (this.activeTimer !== null) {
      globalThis.clearInterval(this.activeTimer);
      this.activeTimer = null;
    }
  }

  private stopStreamTracks(stream: MediaStream | null): void {
    if (!stream) return;
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore browser stop errors during teardown
      }
    });
  }

  /** Stop the active recording cleanly so onstop finalizes and produces a RecordedTake. */
  stop(): void {
    this.activeStopFn?.();
  }

  /** Cancel any in-flight permission prompt or active recording and release resources. */
  cancel(notify?: (s: RecordingLifecycleState) => void): void {
    this.generation += 1;
    this.clearTimer();
    this.activeStopFn = null;
    const cancelFn = this.activeCancelFn;
    this.activeCancelFn = null;
    if (cancelFn) {
      cancelFn();
    } else {
      const rec = this.activeRecorder;
      this.activeRecorder = null;
      if (rec && rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          // Ignore
        }
      }
      this.stopStreamTracks(this.activeStream);
      this.activeStream = null;
    }
    if (this.activeState === 'requesting' || this.activeState === 'recording' || this.activeState === 'stopping') {
      this.setState('cancelled', notify);
    }
  }

  /**
   * Start a new recording take. Ignores duplicate clicks while requesting/recording/stopping.
   */
  async start(input: StartRecordingInput): Promise<RecorderHandle | null> {
    if (
      this.activeState === 'requesting' ||
      this.activeState === 'recording' ||
      this.activeState === 'stopping'
    ) {
      return null;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      this.setState('unsupported', input.onStateChange);
      input.onError(
        'unsupported',
        'Thiết bị hoặc trình duyệt không hỗ trợ ghi âm (cần HTTPS hoặc localhost). Bạn vẫn có thể tự luyện nói và tự xác nhận.'
      );
      return null;
    }

    const gen = ++this.generation;
    const recordingId = generateRecordingId();
    const referenceTextHash = hashReferenceText(input.referenceText);
    this.setState('requesting', input.onStateChange);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      // Stale request: user already cancelled/closed/switched while permission prompt was open
      if (gen !== this.generation) return null;
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.setState('micDenied', input.onStateChange);
        input.onError(
          'micDenied',
          'Bạn đã từ chối quyền micro. Bạn vẫn có thể tự luyện nói thành tiếng và tự xác nhận bên dưới.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        this.setState('unsupported', input.onStateChange);
        input.onError(
          'unsupported',
          'Không tìm thấy micro trên thiết bị. Hãy kiểm tra kết nối hoặc tự luyện không ghi âm.'
        );
      } else {
        this.setState('failed', input.onStateChange);
        input.onError('failed', 'Không mở được micro. Bạn vẫn có thể tiếp tục tự luyện nói.');
      }
      return null;
    }

    // Critical race guard: if cancelled or unmounted while permission dialog was open, immediately release mic!
    if (gen !== this.generation) {
      this.stopStreamTracks(stream);
      return null;
    }

    const mimeType = pickSupportedMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      this.stopStreamTracks(stream);
      this.setState('failed', input.onStateChange);
      input.onError('failed', 'Không khởi tạo được bộ ghi âm trên trình duyệt này.');
      return null;
    }

    const chunks: BlobPart[] = [];
    const startedAt = Date.now();
    let stopped = false;
    let cancelled = false;
    let finalized = false;

    this.activeStream = stream;
    this.activeRecorder = recorder;

    const releaseAll = () => {
      this.clearTimer();
      this.stopStreamTracks(stream);
      if (this.activeStream === stream) this.activeStream = null;
      if (this.activeRecorder === recorder) this.activeRecorder = null;
      if (this.activeStopFn === stopThis) this.activeStopFn = null;
      if (this.activeCancelFn === cancelThis) this.activeCancelFn = null;
    };

    const stopThis = () => {
      if (stopped || finalized || gen !== this.generation) return;
      stopped = true;
      this.clearTimer();
      this.setState('stopping', input.onStateChange);
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          releaseAll();
          if (!cancelled) {
            this.setState('failed', input.onStateChange);
            input.onError('failed', 'Không dừng được bộ ghi âm đúng cách. Quyền micro đã được giải phóng.');
          }
        }
      } else {
        releaseAll();
      }
    };

    const cancelThis = () => {
      if (finalized) return;
      cancelled = true;
      stopped = true;
      this.clearTimer();
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore
        }
      }
      releaseAll();
    };

    this.activeStopFn = stopThis;
    this.activeCancelFn = cancelThis;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    recorder.onstop = () => {
      if (finalized) return;
      finalized = true;
      const elapsedMs = Math.max(0, Math.min(MAX_RECORD_SECONDS * 1000, Date.now() - startedAt));
      releaseAll();

      if (cancelled || gen !== this.generation) {
        return;
      }

      const finalMime = recorder.mimeType || mimeType || 'audio/webm';
      const blob = new Blob(chunks, { type: finalMime });
      if (blob.size === 0) {
        this.setState('empty', input.onStateChange);
        input.onError(
          'empty',
          'Bản ghi rỗng (không thu được dữ liệu âm thanh). Hãy kiểm tra micro và thử ghi lại.'
        );
        return;
      }

      const url = URL.createObjectURL(blob);
      const context: RecordingContext = {
        recordingId,
        lessonId: input.lessonId,
        step: input.step,
        scope: input.scope,
        sentenceIndex: input.scope === 'sentence' ? input.sentenceIndex : null,
        locale: input.locale,
        referenceTextVersion: REFERENCE_TEXT_VERSION,
        referenceTextHash,
        mimeType: finalMime,
        durationMs: elapsedMs,
        consent: input.consent,
        mode: input.mode,
        createdAtUtc: new Date().toISOString(),
      };

      this.setState('recorded', input.onStateChange);
      input.onRecorded({
        blob,
        url,
        durationSec: Math.max(1, Math.round(elapsedMs / 1000)),
        durationMs: elapsedMs,
        mimeType: finalMime,
        context,
        hasPlayedBack: false,
      });
    };

    recorder.onerror = () => {
      if (finalized) return;
      finalized = true;
      releaseAll();
      if (!cancelled && gen === this.generation) {
        this.setState('failed', input.onStateChange);
        input.onError('failed', 'Lỗi khi ghi âm. Quyền micro đã được giải phóng.');
      }
    };

    this.activeTimer = globalThis.setInterval(() => {
      const elapsedMs = Math.min(MAX_RECORD_SECONDS * 1000, Date.now() - startedAt);
      input.onTick(elapsedMs);
      if (elapsedMs >= MAX_RECORD_SECONDS * 1000) {
        stopThis();
      }
    }, 250) as unknown as number;

    try {
      recorder.start(250);
    } catch {
      finalized = true;
      releaseAll();
      this.setState('failed', input.onStateChange);
      input.onError('failed', 'Không bắt đầu ghi âm được. Quyền micro đã được giải phóng.');
      return null;
    }

    this.setState('recording', input.onStateChange);
    input.onTick(0);
    return {
      recordingId,
      stop: stopThis,
      cancel: () => this.cancel(input.onStateChange),
    };
  }
}

export function revokeTakeUrl(take: RecordedTake | null): void {
  if (take?.url) {
    try {
      URL.revokeObjectURL(take.url);
    } catch {
      // Ignore
    }
  }
}
