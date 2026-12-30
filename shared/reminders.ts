import type { Profile, ReminderSlot, StepKey } from './types.js';
import {
  ALL_STEPS_MASK,
  countCompletedSteps,
  formatMissingStepsVi,
  getMissingSteps,
  getRemainingMinutes,
  normalizeMask,
} from './bitmask.js';
import { getLocalTimeParts } from './time.js';

export interface ReminderDecision {
  shouldSend: boolean;
  skipReason: string | null;
  message: string | null;
  severity: 'info' | 'warning';
  missingSteps: StepKey[];
  remainingMinutes: number;
}

/**
 * Pure reminder message builder for all 16 masks across 20:30, 22:00 and 00:00.
 * Distinguishes:
 *   - queryError = true  -> NEVER claim user didn't study; return skipReason='query_error'
 *   - rowFound = false   -> treated as mask 0 (no steps completed yet), tracked separately
 *   - mask === 15        -> silent (no reminder)
 */
export function evaluateReminderDecision(params: {
  profile: Pick<Profile, 'displayName' | 'reminders'>;
  slot: ReminderSlot;
  rowFound: boolean;
  mask: number | null;
  queryError?: boolean;
}): ReminderDecision {
  const { profile, slot, rowFound, mask, queryError } = params;

  if (queryError) {
    return {
      shouldSend: false,
      skipReason: 'query_error',
      message: null,
      severity: 'info',
      missingSteps: [],
      remainingMinutes: 0,
    };
  }

  if (slot === '20:30' && !profile.reminders.eveningFirst.enabled) {
    return { shouldSend: false, skipReason: 'slot_disabled', message: null, severity: 'info', missingSteps: [], remainingMinutes: 0 };
  }
  if (slot === '22:00' && !profile.reminders.eveningLast.enabled) {
    return { shouldSend: false, skipReason: 'slot_disabled', message: null, severity: 'info', missingSteps: [], remainingMinutes: 0 };
  }
  if (slot === '00:00' && !profile.reminders.midnightRollover.enabled) {
    return { shouldSend: false, skipReason: 'slot_disabled', message: null, severity: 'info', missingSteps: [], remainingMinutes: 0 };
  }

  if (slot === '00:00') {
    return {
      shouldSend: true,
      skipReason: null,
      message: `${profile.displayName}, ngày học mới đã mở. Lịch sử các ngày trước vẫn được giữ nguyên. Khi sẵn sàng, hãy bắt đầu 3 phút nghe hôm nay.`,
      severity: 'info',
      missingSteps: ['listen', 'dictation', 'shadowing', 'speaking'],
      remainingMinutes: 20,
    };
  }

  const effectiveMask = rowFound ? normalizeMask(mask ?? 0) : 0;

  if (effectiveMask === ALL_STEPS_MASK) {
    return {
      shouldSend: false,
      skipReason: 'already_completed',
      message: null,
      severity: 'info',
      missingSteps: [],
      remainingMinutes: 0,
    };
  }

  const completed = countCompletedSteps(effectiveMask);
  const missingSteps = getMissingSteps(effectiveMask);
  const remainingMinutes = getRemainingMinutes(effectiveMask);
  const missingText = formatMissingStepsVi(effectiveMask);

  if (completed === 0) {
    if (slot === '20:30') {
      return {
        shouldSend: true,
        skipReason: null,
        message: `${profile.displayName}, hôm nay bạn chưa hoàn thành bước nào! Bạn đang hướng tới mục tiêu du học châu Âu. Hãy bắt đầu bằng 3 phút luyện nghe ngay bây giờ.`,
        severity: 'info',
        missingSteps,
        remainingMinutes,
      };
    }
    return {
      shouldSend: true,
      skipReason: null,
      message: `${profile.displayName}, sắp đến 00:00 rồi nhưng hôm nay bạn chưa hoàn thành bước nào. Vẫn kịp bắt đầu bằng 3 phút nghe ý chính trước khi đi ngủ.`,
      severity: 'warning',
      missingSteps,
      remainingMinutes,
    };
  }

  // Partial progress (1..3 steps completed)
  if (slot === '20:30') {
    return {
      shouldSend: true,
      skipReason: null,
      message: `Bạn đã hoàn thành ${completed}/4 bước. Hôm nay còn ${missingText} (gợi ý ~${remainingMinutes} phút). Cố gắng hoàn thành trước khi đi ngủ nhé!`,
      severity: 'info',
      missingSteps,
      remainingMinutes,
    };
  }

  return {
    shouldSend: true,
    skipReason: null,
    message: `Cảnh báo sắp hết ngày: bạn đã xong ${completed}/4 bước, còn ${missingText} (~${remainingMinutes} phút). Hãy mở lại để hoàn thành trước nửa đêm nhé.`,
    severity: 'warning',
    missingSteps,
    remainingMinutes,
  };
}

/**
 * Determine which reminder slot (if any) is due right now in the user's local timezone.
 * Prevents stale catch-up notifications after midnight rollover (each slot has a bounded window).
 */
export function getActiveReminderSlotForNow(
  now: Date,
  profile: Pick<Profile, 'timezone' | 'reminders'>
): ReminderSlot | null {
  const { hour, minute } = getLocalTimeParts(now, profile.timezone);
  const totalMinutes = hour * 60 + minute;

  const parseSlot = (hhmm: string): number => {
    const [h, m] = hhmm.split(':').map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };

  // Midnight rollover window: 00:00 - 00:15
  if (totalMinutes >= 0 && totalMinutes <= 15) {
    return '00:00';
  }

  const slot2030 = parseSlot(profile.reminders.eveningFirst.time || '20:30');
  const slot2200 = parseSlot(profile.reminders.eveningLast.time || '22:00');

  // 22:00 slot window: from 22:00 up to 23:55 (never fires after midnight)
  if (totalMinutes >= slot2200 && totalMinutes <= 23 * 60 + 55) {
    return '22:00';
  }

  // 20:30 slot window: from 20:30 up to right before 22:00 (avoids late catch-up after 22:00)
  if (totalMinutes >= slot2030 && totalMinutes < slot2200) {
    return '20:30';
  }

  return null;
}

/** Compute the current in-app reminder banner (always honest, never triggers push) */
export function getInAppReminderBanner(params: {
  now: Date;
  profile: Pick<Profile, 'displayName' | 'timezone' | 'reminders'>;
  todayMask: number;
}): { slot: ReminderSlot; message: string; severity: 'info' | 'warning'; missingSteps: StepKey[] } | null {
  const slot = getActiveReminderSlotForNow(params.now, params.profile);
  if (!slot || slot === '00:00') return null;
  const decision = evaluateReminderDecision({
    profile: params.profile,
    slot,
    rowFound: true,
    mask: params.todayMask,
  });
  if (!decision.shouldSend || !decision.message) return null;
  return {
    slot,
    message: decision.message,
    severity: decision.severity,
    missingSteps: decision.missingSteps,
  };
}
