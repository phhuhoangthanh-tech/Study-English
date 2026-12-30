import type { StepKey } from '@shared/types';

export interface QueuedOp {
  id: string;
  endpoint: '/api/attempts' | '/api/progress/complete';
  body: Record<string, unknown>;
  retries: number;
  createdAt: string;
  lastError?: string;
}

const KEYS = {
  queue: 'echostep_offline_queue_v1',
  tab: 'echostep_active_tab_v1',
  dictationPrefix: 'echostep_draft_dict_',
  speakingPrefix: 'echostep_draft_speak_',
  voiceUri: 'echostep_preferred_voice_v1',
  speed: 'echostep_playback_speed_v1',
  pauseMs: 'echostep_pause_gap_ms_v1',
  activeLesson: 'echostep_active_lesson_v1',
  activeStep: 'echostep_active_step_v1',
};

export function loadQueue(): QueuedOp[] {
  try {
    const raw = localStorage.getItem(KEYS.queue);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveQueue(ops: QueuedOp[]): void {
  try {
    localStorage.setItem(KEYS.queue, JSON.stringify(ops));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveDictationDraft(lessonId: string, text: string): void {
  try {
    localStorage.setItem(`${KEYS.dictationPrefix}${lessonId}`, text);
  } catch {}
}

export function loadDictationDraft(lessonId: string): string {
  try {
    return localStorage.getItem(`${KEYS.dictationPrefix}${lessonId}`) ?? '';
  } catch {
    return '';
  }
}

export function clearDictationDraft(lessonId: string): void {
  try {
    localStorage.removeItem(`${KEYS.dictationPrefix}${lessonId}`);
  } catch {}
}

export function saveSpeakingDraft(lessonId: string, text: string): void {
  try {
    localStorage.setItem(`${KEYS.speakingPrefix}${lessonId}`, text);
  } catch {}
}

export function loadSpeakingDraft(lessonId: string): string {
  try {
    return localStorage.getItem(`${KEYS.speakingPrefix}${lessonId}`) ?? '';
  } catch {
    return '';
  }
}

export function savePreferredVoice(uri: string): void {
  try {
    localStorage.setItem(KEYS.voiceUri, uri);
  } catch {}
}

export function loadPreferredVoice(): string {
  try {
    return localStorage.getItem(KEYS.voiceUri) ?? '';
  } catch {
    return '';
  }
}

export function savePlaybackPrefs(speed: number, pauseMs: number): void {
  try {
    localStorage.setItem(KEYS.speed, String(speed));
    localStorage.setItem(KEYS.pauseMs, String(pauseMs));
  } catch {}
}

export function loadPlaybackPrefs(): { speed: 0.8 | 1 | 1.15; pauseMs: number } {
  try {
    const sp = Number(localStorage.getItem(KEYS.speed));
    const speed: 0.8 | 1 | 1.15 = sp === 0.8 || sp === 1.15 ? sp : 1;
    const pm = Number(localStorage.getItem(KEYS.pauseMs));
    const pauseMs = Number.isFinite(pm) && pm >= 0 && pm <= 4000 ? pm : 600;
    return { speed, pauseMs };
  } catch {
    return { speed: 1, pauseMs: 600 };
  }
}

export function saveUiState(state: {
  tab?: 'today' | 'roadmap' | 'progress';
  lessonId?: string | null;
  step?: StepKey | null;
}): void {
  try {
    if (state.tab) localStorage.setItem(KEYS.tab, state.tab);
    if (state.lessonId !== undefined) {
      if (state.lessonId) localStorage.setItem(KEYS.activeLesson, state.lessonId);
      else localStorage.removeItem(KEYS.activeLesson);
    }
    if (state.step !== undefined) {
      if (state.step) localStorage.setItem(KEYS.activeStep, state.step);
      else localStorage.removeItem(KEYS.activeStep);
    }
  } catch {}
}

export function loadUiState(): {
  tab: 'today' | 'roadmap' | 'progress';
  lessonId: string | null;
  step: StepKey | null;
} {
  try {
    const t = localStorage.getItem(KEYS.tab);
    const tab = t === 'roadmap' || t === 'progress' ? t : 'today';
    const lessonId = localStorage.getItem(KEYS.activeLesson);
    const s = localStorage.getItem(KEYS.activeStep);
    const step = s === 'listen' || s === 'dictation' || s === 'shadowing' || s === 'speaking' ? s : null;
    return { tab, lessonId, step };
  } catch {
    return { tab: 'today', lessonId: null, step: null };
  }
}

export function generateOpId(prefix = 'op'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
