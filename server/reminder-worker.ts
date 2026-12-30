import type { DatabaseSync } from 'node:sqlite';
import {
  claimReminderSlot,
  deletePushSubscriptionById,
  finalizeReminderLog,
  getProgressRow,
  listAllProfiles,
  listPushSubscriptions,
} from './db.js';
import type { PushSender } from './push.js';
import { evaluateReminderDecision, getActiveReminderSlotForNow } from '../shared/reminders.js';
import { getLocalDateString } from '../shared/time.js';
import type { ReminderDeliveryState, ReminderSlot } from '../shared/types.js';

export interface ReminderRunItem {
  userId: string;
  localDay: string;
  slot: ReminderSlot;
  status: ReminderDeliveryState;
  skipReason: string | null;
  maskObserved: number | null;
  rowFound: boolean | null;
  messagePreview: string | null;
  sentCount: number;
  failedCount: number;
}

export interface ProgressReader {
  read: (userId: string, day: string) => { rowFound: boolean; mask: number | null };
}

/**
 * Independent reminder worker pass.
 * - Uses UNIQUE(user_id, local_day, slot) atomic claim so concurrent workers cannot duplicate sends.
 * - Re-reads latest progress immediately after claiming (protects against 21:59 completion race).
 * - Distinguishes empty row (0 completed) from query errors (never assumes unstudied on error).
 * - Reports scheduled / dry_run / provider_accepted / skipped / failed honestly.
 */
export async function runReminderCheck(params: {
  db: DatabaseSync;
  pushSender: PushSender;
  now: Date;
  forceSlot?: ReminderSlot;
  dryRunOverride?: boolean;
  progressReader?: ProgressReader;
  maxRetries?: number;
  targetUserId?: string;
}): Promise<{ checkedAtUtc: string; dryRun: boolean; results: ReminderRunItem[] }> {
  const { db, pushSender, now, forceSlot, dryRunOverride, targetUserId } = params;
  const maxRetries = params.maxRetries ?? 2;
  const dryRun = dryRunOverride ?? (pushSender.dryRun || !pushSender.configured);
  const profiles = targetUserId
    ? listAllProfiles(db).filter((p) => p.id === targetUserId)
    : listAllProfiles(db);
  const results: ReminderRunItem[] = [];

  const readProgress = (userId: string, day: string) => {
    if (params.progressReader) return params.progressReader.read(userId, day);
    const res = getProgressRow(db, userId, day);
    return { rowFound: res.rowFound, mask: res.row ? res.row.mask : null };
  };

  for (const profile of profiles) {
    if (profile.reminderChannel === 'none') continue;
    const localDay = getLocalDateString(now, profile.timezone);
    const slot = forceSlot ?? getActiveReminderSlotForNow(now, profile);
    if (!slot) continue;

    // Step 1: First read with bounded retry; distinguish query error vs empty row
    let readResult: { rowFound: boolean; mask: number | null } | null = null;
    let queryError = false;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        readResult = readProgress(profile.id, localDay);
        queryError = false;
        break;
      } catch {
        queryError = true;
      }
    }

    if (queryError || !readResult) {
      results.push({
        userId: profile.id,
        localDay,
        slot,
        status: 'failed',
        skipReason: 'query_error',
        maskObserved: null,
        rowFound: null,
        messagePreview: null,
        sentCount: 0,
        failedCount: 0,
      });
      continue;
    }

    const preDecision = evaluateReminderDecision({
      profile,
      slot,
      rowFound: readResult.rowFound,
      mask: readResult.mask,
      queryError: false,
    });

    if (!preDecision.shouldSend) {
      // Do not permanently lock slot if disabled? Wait: log skipped for already_completed cleanly.
      if (preDecision.skipReason === 'already_completed') {
        const claim = claimReminderSlot(db, { userId: profile.id, localDay, slot, nowIso: now.toISOString() });
        if (claim.claimed && claim.id) {
          finalizeReminderLog(db, {
            id: claim.id,
            status: 'skipped',
            skipReason: 'already_completed',
            maskObserved: readResult.rowFound ? readResult.mask : 0,
            nowIso: now.toISOString(),
          });
        }
      }
      results.push({
        userId: profile.id,
        localDay,
        slot,
        status: 'skipped',
        skipReason: preDecision.skipReason,
        maskObserved: readResult.rowFound ? readResult.mask : 0,
        rowFound: readResult.rowFound,
        messagePreview: null,
        sentCount: 0,
        failedCount: 0,
      });
      continue;
    }

    // Step 2: Atomic claim via UNIQUE(user_id, local_day, slot)
    const claim = claimReminderSlot(db, {
      userId: profile.id,
      localDay,
      slot,
      nowIso: now.toISOString(),
    });
    if (!claim.claimed || !claim.id) {
      results.push({
        userId: profile.id,
        localDay,
        slot,
        status: 'skipped',
        skipReason: `already_claimed:${claim.existingStatus ?? 'unknown'}`,
        maskObserved: readResult.rowFound ? readResult.mask : 0,
        rowFound: readResult.rowFound,
        messagePreview: null,
        sentCount: 0,
        failedCount: 0,
      });
      continue;
    }

    // Step 3: Re-read latest progress immediately before sending (avoids race if completed at 21:59)
    let latestRead: { rowFound: boolean; mask: number | null };
    try {
      latestRead = readProgress(profile.id, localDay);
    } catch {
      finalizeReminderLog(db, {
        id: claim.id,
        status: 'failed',
        skipReason: 'query_error_before_send',
        nowIso: now.toISOString(),
      });
      results.push({
        userId: profile.id,
        localDay,
        slot,
        status: 'failed',
        skipReason: 'query_error_before_send',
        maskObserved: null,
        rowFound: null,
        messagePreview: null,
        sentCount: 0,
        failedCount: 0,
      });
      continue;
    }

    const finalDecision = evaluateReminderDecision({
      profile,
      slot,
      rowFound: latestRead.rowFound,
      mask: latestRead.mask,
      queryError: false,
    });

    if (!finalDecision.shouldSend || !finalDecision.message) {
      finalizeReminderLog(db, {
        id: claim.id,
        status: 'skipped',
        skipReason: finalDecision.skipReason ?? 'completed_before_send',
        maskObserved: latestRead.rowFound ? latestRead.mask : 0,
        nowIso: now.toISOString(),
      });
      results.push({
        userId: profile.id,
        localDay,
        slot,
        status: 'skipped',
        skipReason: finalDecision.skipReason ?? 'completed_before_send',
        maskObserved: latestRead.rowFound ? latestRead.mask : 0,
        rowFound: latestRead.rowFound,
        messagePreview: null,
        sentCount: 0,
        failedCount: 0,
      });
      continue;
    }

    // Step 4: Send via push or record honest dry_run / in_app
    const subs = listPushSubscriptions(db, profile.id);
    const idempotencyKey = `${profile.id}:${localDay}:${slot}`;
    let sentCount = 0;
    let failedCount = 0;
    let finalStatus: ReminderDeliveryState = 'dry_run';
    let providerMessageId: string | null = null;
    let skipReason: string | null = null;

    if (dryRun) {
      finalStatus = 'dry_run';
      skipReason = pushSender.configured ? 'dry_run_mode' : 'push_not_configured';
      providerMessageId = `dry-${idempotencyKey}`;
    } else if (profile.reminderChannel !== 'web_push' || subs.length === 0) {
      finalStatus = 'skipped';
      skipReason = subs.length === 0 ? 'no_push_subscription' : 'in_app_only';
    } else {
      for (const sub of subs) {
        const sendRes = await pushSender.send({
          subscription: sub,
          payload: {
            title: slot === '22:00' ? 'EchoStep · Sắp hết ngày' : 'EchoStep · Nhắc luyện tập',
            body: finalDecision.message,
            url: `/?lesson=${encodeURIComponent(profile.currentLessonId ?? 'es-01')}`,
            tag: `echostep-${localDay}-${slot}`,
            slot,
            localDay,
          },
          idempotencyKey: `${idempotencyKey}:${sub.id}`,
        });
        if (sendRes.status === 'provider_accepted') {
          sentCount += 1;
          providerMessageId = sendRes.providerMessageId;
        } else if (sendRes.status === 'failed') {
          failedCount += 1;
          if (sendRes.gone) deletePushSubscriptionById(db, sub.id);
        }
      }
      finalStatus = sentCount > 0 ? 'provider_accepted' : 'failed';
      if (sentCount === 0 && failedCount > 0) skipReason = 'all_push_failed';
    }

    finalizeReminderLog(db, {
      id: claim.id,
      status: finalStatus,
      skipReason,
      messagePreview: finalDecision.message,
      providerMessageId,
      maskObserved: latestRead.rowFound ? latestRead.mask : 0,
      nowIso: now.toISOString(),
    });

    results.push({
      userId: profile.id,
      localDay,
      slot,
      status: finalStatus,
      skipReason,
      maskObserved: latestRead.rowFound ? latestRead.mask : 0,
      rowFound: latestRead.rowFound,
      messagePreview: finalDecision.message,
      sentCount,
      failedCount,
    });
  }

  return { checkedAtUtc: now.toISOString(), dryRun, results };
}
