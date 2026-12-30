/**
 * Privacy-first in-memory microphone recorder.
 * - Requests mic ONLY when user clicks Record.
 * - Auto-stops after MAX_RECORD_SECONDS (120s).
 * - Releases MediaStream tracks, Object URLs, and timers cleanly on stop/unmount.
 * - Audio never leaves the device unless user explicitly opts in (not in V1).
 */

export const MAX_RECORD_SECONDS = 120;

export function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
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

export interface RecorderSession {
  stop: () => void;
  dispose: () => void;
}

export async function startMicRecording(callbacks: {
  onTick: (elapsedSec: number) => void;
  onStop: (result: { blob: Blob; url: string; durationSec: number; mimeType: string }) => void;
  onError: (messageVi: string) => void;
}): Promise<RecorderSession | null> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function' ||
    typeof MediaRecorder === 'undefined'
  ) {
    callbacks.onError(
      'Thiết bị hoặc trình duyệt không hỗ trợ ghi âm (cần HTTPS hoặc localhost). Bạn vẫn có thể tự luyện nói và tự đánh giá.'
    );
    return null;
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      callbacks.onError(
        'Bạn đã từ chối quyền micro. Vẫn có thể tự luyện nói thành tiếng và tự đánh giá bên dưới.'
      );
    } else if (name === 'NotFoundError') {
      callbacks.onError('Không tìm thấy micro trên thiết bị. Hãy kiểm tra kết nối hoặc tự luyện không ghi âm.');
    } else {
      callbacks.onError('Không mở được micro. Bạn vẫn có thể tiếp tục tự luyện nói.');
    }
    return null;
  }

  const mimeType = pickSupportedMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    callbacks.onError('Không khởi tạo được bộ ghi âm trên trình duyệt này.');
    return null;
  }

  const chunks: BlobPart[] = [];
  const startedAt = Date.now();
  let disposed = false;
  let stopped = false;

  const stopTracks = () => {
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {}
    });
  };

  const timer = window.setInterval(() => {
    const elapsed = Math.min(MAX_RECORD_SECONDS, Math.floor((Date.now() - startedAt) / 1000));
    callbacks.onTick(elapsed);
    if (elapsed >= MAX_RECORD_SECONDS) {
      stop();
    }
  }, 250);

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  recorder.onstop = () => {
    window.clearInterval(timer);
    stopTracks();
    if (disposed) return;
    const durationSec = Math.max(1, Math.min(MAX_RECORD_SECONDS, Math.round((Date.now() - startedAt) / 1000)));
    const finalMime = recorder.mimeType || mimeType || 'audio/webm';
    const blob = new Blob(chunks, { type: finalMime });
    const url = URL.createObjectURL(blob);
    callbacks.onStop({ blob, url, durationSec, mimeType: finalMime });
  };

  recorder.onerror = () => {
    window.clearInterval(timer);
    stopTracks();
    if (!disposed) callbacks.onError('Lỗi khi ghi âm. Quyền micro đã được giải phóng.');
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.clearInterval(timer);
    if (recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        stopTracks();
      }
    } else {
      stopTracks();
    }
  };

  const dispose = () => {
    disposed = true;
    stop();
  };

  recorder.start(250);
  callbacks.onTick(0);
  return { stop, dispose };
}
