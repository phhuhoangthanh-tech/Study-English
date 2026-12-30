import type { DashboardPayload, DictationResult, GistCheckResult, Profile, ProgressRow } from '@shared/types';
import {
  staticCheckDictation,
  staticCheckGist,
  staticDryRunReminder,
  staticFetchDashboard,
  staticSubmitAttempt,
  staticUpdateProfile,
} from './local-store';
import { loadQueue, saveQueue, type QueuedOp } from './storage';

const MAX_RETRIES = 5;
export const IS_STATIC_MODE = import.meta.env.VITE_STATIC_MODE === 'true';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // Non-JSON response
  }
  if (!res.ok) {
    const msg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Lỗi kết nối (${res.status})`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export async function fetchDashboard(): Promise<DashboardPayload> {
  if (IS_STATIC_MODE) return staticFetchDashboard();
  return fetchJson<DashboardPayload>('/api/dashboard');
}

export async function checkGistAnswer(params: {
  lessonId: string;
  choiceId: string;
  mode: 'main' | 'variant';
  listenCount: number;
  localDay: string;
  clientOpId: string;
}): Promise<GistCheckResult & { progress: ProgressRow; lessonProgressById: Record<string, number> }> {
  if (IS_STATIC_MODE) return staticCheckGist(params);
  return fetchJson(`/api/lessons/${encodeURIComponent(params.lessonId)}/check-gist`, {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function checkDictationText(
  lessonId: string,
  text: string
): Promise<{ expectedText: string; sentences: string[]; result: DictationResult; noteVi: string }> {
  if (IS_STATIC_MODE) return staticCheckDictation(lessonId, text);
  return fetchJson(`/api/lessons/${encodeURIComponent(lessonId)}/check-dictation`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  });
}

export async function updateProfileApi(patch: Partial<Profile>): Promise<Profile> {
  if (IS_STATIC_MODE) return staticUpdateProfile(patch);
  return fetchJson<Profile>('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function previewDryRunReminder(slot: '20:30' | '22:00' | '00:00'): Promise<{
  mode: string;
  note: string;
  localDay: string;
  slot: string;
  maskObserved: number;
  rowFound: boolean;
  decision: { shouldSend: boolean; skipReason: string | null; message: string | null };
}> {
  if (IS_STATIC_MODE) return staticDryRunReminder(slot);
  return fetchJson('/api/reminders/test-dry-run', {
    method: 'POST',
    body: JSON.stringify({ slot }),
  });
}

export async function savePushSubscriptionApi(sub: PushSubscriptionJSON): Promise<{ ok: boolean; count: number }> {
  if (IS_STATIC_MODE) return { ok: false, count: 0 };
  return fetchJson('/api/push/subscribe', {
    method: 'POST',
    body: JSON.stringify(sub),
  });
}

export async function deletePushSubscriptionApi(endpoint?: string): Promise<{ ok: boolean; deleted: number }> {
  if (IS_STATIC_MODE) return { ok: true, deleted: 0 };
  return fetchJson('/api/push/subscribe', {
    method: 'DELETE',
    body: JSON.stringify({ endpoint }),
  });
}

/**
 * Submit an attempt/completion with offline queue fallback.
 * If offline or network fails, queues the op with its stable clientOpId for bounded retry.
 */
export async function submitAttemptWithQueue(
  body: Record<string, unknown> & { clientOpId: string }
): Promise<
  | { queued: false; progress: ProgressRow; lessonProgressById: Record<string, number>; deduplicated?: boolean }
  | { queued: true; error: string }
> {
  if (IS_STATIC_MODE) return staticSubmitAttempt(body);
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    enqueueOp('/api/attempts', body, 'Đang ngoại tuyến');
    return { queued: true, error: 'Mất kết nối mạng — đã lưu vào hàng đợi đồng bộ cục bộ.' };
  }

  try {
    const res = await fetchJson<{
      progress: ProgressRow;
      lessonProgressById: Record<string, number>;
      deduplicated?: boolean;
    }>('/api/attempts', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return { queued: false, ...res };
  } catch (err) {
    // Only queue network/5xx errors; surface 4xx validation errors immediately
    if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : 'Lỗi mạng';
    enqueueOp('/api/attempts', body, msg);
    return { queued: true, error: `Chưa đồng bộ được (${msg}) — sẽ tự thử lại khi có mạng.` };
  }
}

export function enqueueOp(
  endpoint: '/api/attempts' | '/api/progress/complete',
  body: Record<string, unknown>,
  lastError?: string
): void {
  const queue = loadQueue();
  const id = typeof body.clientOpId === 'string' ? body.clientOpId : `op_${Date.now()}`;
  if (queue.some((q) => q.id === id)) return;
  queue.push({ id, endpoint, body, retries: 0, createdAt: new Date().toISOString(), lastError });
  saveQueue(queue);
}

/** Flush queued offline ops with bounded retries (max 5). */
export async function flushOfflineQueue(): Promise<{
  synced: number;
  remaining: number;
  lastError: string | null;
}> {
  const queue = loadQueue();
  if (queue.length === 0 || IS_STATIC_MODE) return { synced: 0, remaining: 0, lastError: null };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { synced: 0, remaining: queue.length, lastError: 'Thiết bị đang ngoại tuyến.' };
  }

  const nextQueue: QueuedOp[] = [];
  let synced = 0;
  let lastError: string | null = null;

  for (const op of queue) {
    try {
      await fetchJson(op.endpoint, {
        method: 'POST',
        body: JSON.stringify(op.body),
      });
      synced += 1;
    } catch (err) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        // Drop invalid 4xx payloads so they don't stall the queue forever
        lastError = err.message;
        continue;
      }
      const msg = err instanceof Error ? err.message : 'Lỗi đồng bộ';
      lastError = msg;
      if (op.retries + 1 < MAX_RETRIES) {
        nextQueue.push({ ...op, retries: op.retries + 1, lastError: msg });
      }
    }
  }

  saveQueue(nextQueue);
  return { synced, remaining: nextQueue.length, lastError };
}

/** Cross-tab BroadcastChannel so completing a step in tab A immediately refreshes tab B. */
export function createSyncChannel(onRemoteUpdate: () => void): {
  notify: () => void;
  close: () => void;
} {
  if (typeof BroadcastChannel === 'undefined') {
    return { notify: () => {}, close: () => {} };
  }
  const ch = new BroadcastChannel('echostep-sync-v1');
  ch.onmessage = () => onRemoteUpdate();
  return {
    notify: () => ch.postMessage({ type: 'progress-updated', ts: Date.now() }),
    close: () => ch.close(),
  };
}
