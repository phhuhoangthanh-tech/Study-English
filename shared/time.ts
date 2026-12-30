import type { ProgressRow, RawLessonSeed, ScheduleDay } from './types.js';
import { ALL_STEPS_MASK } from './bitmask.js';

export const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';

/** Return YYYY-MM-DD in the given IANA timezone (DST-safe via Intl.DateTimeFormat) */
export function getLocalDateString(date: Date, timeZone: string = DEFAULT_TIMEZONE): string {
  const safeTz = normalizeTimezone(timeZone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

/** Return { hour, minute, hhmm } in the given IANA timezone */
export function getLocalTimeParts(
  date: Date,
  timeZone: string = DEFAULT_TIMEZONE
): { hour: number; minute: number; hhmm: string } {
  const safeTz = normalizeTimezone(timeZone);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  let hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  if (hour === 24) hour = 0; // Some ICU builds emit 24 for midnight
  const hhmm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return { hour, minute, hhmm };
}

export function isValidTimezone(tz: string): boolean {
  if (!tz || typeof tz !== 'string') return false;
  try {
    Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimezone(tz?: string | null): string {
  return tz && isValidTimezone(tz) ? tz : DEFAULT_TIMEZONE;
}

/** Calendar-date arithmetic (immune to DST 23h/25h days because it operates purely on UTC midnight dates) */
export function addCalendarDays(localDay: string, deltaDays: number): string {
  const [y, m, d] = localDay.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m ?? 1) - 1, (d ?? 1) + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function diffCalendarDays(startDay: string, endDay: string): number {
  const [y1, m1, d1] = startDay.split('-').map(Number);
  const [y2, m2, d2] = endDay.split('-').map(Number);
  const t1 = Date.UTC(y1, (m1 ?? 1) - 1, d1 ?? 1);
  const t2 = Date.UTC(y2, (m2 ?? 1) - 1, d2 ?? 1);
  return Math.round((t2 - t1) / 86_400_000);
}

export function formatVietnameseDate(localDay: string, timeZone: string = DEFAULT_TIMEZONE): string {
  const [y, m, d] = localDay.split('-').map(Number);
  const safeDate = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1, 12, 0, 0));
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: normalizeTimezone(timeZone),
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(safeDate);
}

export function formatShortDayVi(localDay: string): string {
  const [y, m, d] = localDay.split('-').map(Number);
  const safeDate = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1, 12, 0, 0));
  const weekday = safeDate.getUTCDay();
  const names = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  return `${names[weekday]} ${d}/${m}`;
}

/**
 * Compute consecutive full days (mask === 15).
 * Rule: if today is NOT yet complete, yesterday's streak is preserved until midnight.
 * Missing a full calendar day resets current streak to 0 (no penalty, no shaming).
 */
export function calculateStreak(
  rows: ProgressRow[],
  todayLocal: string
): {
  current: number;
  longest: number;
  completedDaysTotal: number;
  activeToday: boolean;
  preservedFromYesterday: boolean;
} {
  const completeDays = new Set(
    rows.filter((r) => (r.mask & ALL_STEPS_MASK) === ALL_STEPS_MASK).map((r) => r.day)
  );
  const completedDaysTotal = completeDays.size;
  const activeToday = completeDays.has(todayLocal);

  let current = 0;
  let preservedFromYesterday = false;
  let cursor = activeToday ? todayLocal : addCalendarDays(todayLocal, -1);

  if (!activeToday && completeDays.has(cursor)) {
    preservedFromYesterday = true;
  }

  while (completeDays.has(cursor)) {
    current += 1;
    cursor = addCalendarDays(cursor, -1);
  }

  // Compute longest historical streak
  const sorted = Array.from(completeDays).sort();
  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const day of sorted) {
    if (prev && diffCalendarDays(prev, day) === 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longest) longest = run;
    prev = day;
  }

  return { current, longest, completedDaysTotal, activeToday, preservedFromYesterday };
}

/** Build the 84-day (12-week) study plan rotating the 14 real lessons honestly. */
export function build84DaySchedule(startDate: string, lessons: RawLessonSeed[]): ScheduleDay[] {
  if (lessons.length === 0) return [];
  const days: ScheduleDay[] = [];

  for (let i = 0; i < 84; i += 1) {
    const dayNumber = i + 1;
    const week = Math.floor(i / 7) + 1;
    const date = addCalendarDays(startDate, i);
    const lesson = lessons[i % lessons.length];
    const isReviewCycle = dayNumber > lessons.length;

    let phase: ScheduleDay['phase'];
    let phaseLabelVi: string;
    let recommendedSpeed: ScheduleDay['recommendedSpeed'];
    let taskSummaryVi: string;
    let extraTimeNoteVi: string | undefined;

    if (week <= 2) {
      phase = 'foundation';
      phaseLabelVi = 'Tuần 1–2 · Làm quen âm & chép chậm';
      recommendedSpeed = '0.8x';
      taskSummaryVi = isReviewCycle
        ? 'Ôn lại bài mẫu để củng cố từ bỏ sót ở lượt đầu.'
        : 'Nghe lần đầu ở 0.8×–1×, lưu kết quả thật và nhận diện từ hay thiếu.';
    } else if (week <= 6) {
      phase = 'fluency';
      phaseLabelVi = 'Tuần 3–6 · Nối âm, trọng âm & ngữ điệu';
      recommendedSpeed = '1x';
      taskSummaryVi =
        'Ôn lại ở 1×, luyện nối âm, trọng âm, nói không nhìn lời. Cuối tuần nghe thêm 1 phần đề nhiều giọng.';
      extraTimeNoteVi = 'Nghe thêm đề nhiều giọng có thể cần thêm 15–20 phút ngoài buổi 20 phút.';
    } else if (week <= 10) {
      phase = 'application';
      phaseLabelVi = 'Tuần 7–10 · Nói mở rộng & đề có giới hạn giờ';
      recommendedSpeed = '1x';
      taskSummaryVi =
        'Tự trả lời 1–2 phút, thêm lý do và ví dụ. Mỗi tuần làm thêm 1 đề nghe có giới hạn thời gian.';
      extraTimeNoteVi = 'Bài nghe giới hạn thời gian cần thêm khoảng 30 phút ngoài 20 phút hàng ngày.';
    } else {
      phase = 'review';
      phaseLabelVi = 'Tuần 11–12 · Thi thử & điều chỉnh';
      recommendedSpeed = '1.15x';
      taskSummaryVi =
        'Thi thử, so sánh với kết quả đầu vào, rà soát lỗi còn lặp và xin góp ý chuyên môn.';
      extraTimeNoteVi = 'Thi thử cần thêm thời gian ngoài buổi 20 phút. Cần luyện thêm Reading & Writing cho band tổng.';
    }

    days.push({
      dayNumber,
      week,
      date,
      phase,
      phaseLabelVi,
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      lessonTopic: lesson.topic,
      isReviewCycle,
      recommendedSpeed,
      taskSummaryVi,
      extraTimeNoteVi,
    });
  }

  return days;
}
