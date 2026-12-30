import { describe, expect, it } from 'vitest';
import {
  addStepBit,
  countCompletedSteps,
  getCompletionPercent,
  getMissingSteps,
} from '../shared/bitmask.js';
import { alignDictation, normalizeTextToWords } from '../shared/dictation.js';
import { LESSONS_SEED } from '../shared/lessons-seed.js';
import { evaluateReminderDecision, getActiveReminderSlotForNow } from '../shared/reminders.js';
import {
  build84DaySchedule,
  calculateStreak,
  getLocalDateString,
  getLocalTimeParts,
} from '../shared/time.js';
import type { Profile, ProgressRow } from '../shared/types.js';

const baseProfile: Pick<Profile, 'displayName' | 'timezone' | 'reminders'> = {
  displayName: 'Hoàng',
  timezone: 'Asia/Ho_Chi_Minh',
  reminders: {
    eveningFirst: { enabled: true, time: '20:30' },
    eveningLast: { enabled: true, time: '22:00' },
    midnightRollover: { enabled: true, time: '00:00' },
  },
};

describe('T01: 14 lessons integrity', () => {
  it('contains 14 unique lessons with complete required fields and valid evidenceSentence', () => {
    expect(LESSONS_SEED).toHaveLength(14);
    const ids = new Set<string>();
    for (const lesson of LESSONS_SEED) {
      expect(ids.has(lesson.id)).toBe(false);
      ids.add(lesson.id);
      expect(lesson.title.trim().length).toBeGreaterThan(0);
      expect(lesson.sentences.length).toBeGreaterThanOrEqual(2);
      expect(lesson.question.trim().length).toBeGreaterThan(0);
      expect(lesson.correct.trim().length).toBeGreaterThan(0);
      expect(lesson.distractor.trim().length).toBeGreaterThan(0);
      expect(lesson.correct).not.toBe(lesson.distractor);
      expect(lesson.evidenceSentence).toBeGreaterThanOrEqual(1);
      expect(lesson.evidenceSentence).toBeLessThanOrEqual(lesson.sentences.length);
      expect(lesson.speakingPrompt.trim().length).toBeGreaterThan(0);
      expect(lesson.explanationVi.trim().length).toBeGreaterThan(0);
      expect(lesson.hintVi.trim().length).toBeGreaterThan(0);
      expect(lesson.variantQuestion.evidenceSentence).toBeGreaterThanOrEqual(1);
      expect(lesson.variantQuestion.evidenceSentence).toBeLessThanOrEqual(lesson.sentences.length);
    }
  });
});

describe('T03: Dictation sequence-preserving alignment', () => {
  it('normalizes curly quotes, punctuation, case, and whitespace', () => {
    expect(normalizeTextToWords('  “Don’t,”   he  SAID! ')).toEqual(["don't", 'he', 'said']);
  });

  it('detects missing duplicate word: "I had had lunch" vs "I had lunch"', () => {
    const res = alignDictation('I had had lunch', 'I had lunch');
    expect(res.expectedCount).toBe(4);
    expect(res.actualCount).toBe(3);
    expect(res.missing).toBe(1);
    expect(res.hasDuplicateIssue).toBe(true);
    expect(res.missingWords).toContain('had');
  });

  it('detects swapped word order instead of comparing sets', () => {
    const res = alignDictation('I usually cycle today', 'I cycle usually today');
    expect(res.wer).toBeGreaterThan(0);
    expect(res.hasOrderIssue).toBe(true);
  });

  it('allows WER > 100% when extra words are inserted and never divides by zero', () => {
    const over = alignDictation('Hello world', 'Hello one two three four world');
    expect(over.wer).toBeGreaterThan(1);
    expect(over.werPercent).toBe(200);

    const empty = alignDictation('', 'test');
    expect(Number.isFinite(empty.wer)).toBe(true);
  });

  it('triggers "used to" language note when omitted in es-03', () => {
    const es03 = LESSONS_SEED.find((l) => l.id === 'es-03')!;
    const res = alignDictation(
      es03.sentences.join(' '),
      'I memorise every formula. Now I try to explain it with a simple example.',
      es03.languageNotes ?? []
    );
    expect(res.triggeredNotes.some((n) => n.phrase === 'used to')).toBe(true);
  });
});

describe('T06: Bitmask math & idempotent OR', () => {
  it('computes step counts by popcount (never mask value) and handles repeats', () => {
    expect(countCompletedSteps(0)).toBe(0);
    expect(countCompletedSteps(1)).toBe(1);
    expect(getCompletionPercent(1)).toBe(25);
    expect(countCompletedSteps(3)).toBe(2);
    expect(countCompletedSteps(5)).toBe(2);
    expect(getCompletionPercent(3)).toBe(50);
    expect(countCompletedSteps(7)).toBe(3);
    expect(getCompletionPercent(7)).toBe(75);
    expect(countCompletedSteps(15)).toBe(4);
    expect(getCompletionPercent(15)).toBe(100);

    let mask = 0;
    mask = addStepBit(mask, 'listen');
    mask = addStepBit(mask, 'listen'); // repeat must not inflate
    expect(mask).toBe(1);
    expect(getCompletionPercent(mask)).toBe(25);
  });
});

describe('T08: All 16 masks across 20:30 and 22:00 (32 cases)', () => {
  it('produces exact missing steps for every mask and stays silent on mask 15', () => {
    for (const slot of ['20:30', '22:00'] as const) {
      for (let mask = 0; mask <= 15; mask += 1) {
        const decision = evaluateReminderDecision({
          profile: baseProfile,
          slot,
          rowFound: true,
          mask,
        });
        if (mask === 15) {
          expect(decision.shouldSend).toBe(false);
          expect(decision.skipReason).toBe('already_completed');
        } else {
          expect(decision.shouldSend).toBe(true);
          expect(decision.missingSteps).toEqual(getMissingSteps(mask));
          expect(decision.message).toBeTruthy();
        }
      }
    }
  });

  it('distinguishes empty row (no record) from query error', () => {
    const empty = evaluateReminderDecision({
      profile: baseProfile,
      slot: '20:30',
      rowFound: false,
      mask: null,
    });
    expect(empty.shouldSend).toBe(true);
    expect(empty.missingSteps).toHaveLength(4);

    const err = evaluateReminderDecision({
      profile: baseProfile,
      slot: '22:00',
      rowFound: false,
      mask: null,
      queryError: true,
    });
    expect(err.shouldSend).toBe(false);
    expect(err.skipReason).toBe('query_error');
    expect(err.message).toBeNull();
  });
});

describe('T10: Midnight rollover, streak, timezone & DST', () => {
  it('computes Vietnam local date and time properly around 23:59 -> 00:00', () => {
    // 2026-05-10 16:59Z = 2026-05-10 23:59 ICT
    const before = new Date('2026-05-10T16:59:00Z');
    // 2026-05-10 17:00Z = 2026-05-11 00:00 ICT
    const after = new Date('2026-05-10T17:00:00Z');
    expect(getLocalDateString(before, 'Asia/Ho_Chi_Minh')).toBe('2026-05-10');
    expect(getLocalTimeParts(before, 'Asia/Ho_Chi_Minh').hhmm).toBe('23:59');
    expect(getLocalDateString(after, 'Asia/Ho_Chi_Minh')).toBe('2026-05-11');
    expect(getLocalTimeParts(after, 'Asia/Ho_Chi_Minh').hhmm).toBe('00:00');
  });

  it('handles European DST transition correctly (Europe/Berlin)', () => {
    // Last Sunday of March 2026: 2026-03-29 clocks jump 02:00 -> 03:00 CEST
    const beforeDst = new Date('2026-03-29T00:30:00Z'); // 01:30 CET
    const afterDst = new Date('2026-03-29T01:30:00Z'); // 03:30 CEST
    expect(getLocalTimeParts(beforeDst, 'Europe/Berlin').hhmm).toBe('01:30');
    expect(getLocalTimeParts(afterDst, 'Europe/Berlin').hhmm).toBe('03:30');
    expect(getLocalDateString(afterDst, 'Europe/Berlin')).toBe('2026-03-29');
  });

  it('preserves yesterday streak before midnight and resets after a missed day', () => {
    const mk = (day: string, mask: number): ProgressRow => ({
      userId: 'u',
      day,
      mask,
      updatedAt: '',
      completedAt: null,
      version: 1,
    });
    const rows = [mk('2026-05-08', 15), mk('2026-05-09', 15)];
    const sameDay = calculateStreak(rows, '2026-05-10');
    expect(sameDay.current).toBe(2);
    expect(sameDay.preservedFromYesterday).toBe(true);

    const missed = calculateStreak(rows, '2026-05-11');
    expect(missed.current).toBe(0);
    expect(missed.longest).toBe(2);
  });

  it('never fires stale 20:30 catch-up after midnight', () => {
    const afterMidnight = new Date('2026-05-10T17:05:00Z'); // 00:05 ICT
    expect(getActiveReminderSlotForNow(afterMidnight, baseProfile)).toBe('00:00');
  });
});

describe('T14: 84-day schedule & review labeling', () => {
  it('builds 84 valid days and marks days 15..84 as review cycle', () => {
    const schedule = build84DaySchedule('2026-05-01', LESSONS_SEED);
    expect(schedule).toHaveLength(84);
    const validIds = new Set(LESSONS_SEED.map((l) => l.id));
    for (const day of schedule) {
      expect(validIds.has(day.lessonId)).toBe(true);
      if (day.dayNumber <= 14) {
        expect(day.isReviewCycle).toBe(false);
      } else {
        expect(day.isReviewCycle).toBe(true);
      }
      expect(day.taskSummaryVi.length).toBeGreaterThan(0);
    }
    expect(schedule[0].week).toBe(1);
    expect(schedule[83].week).toBe(12);
  });
});
