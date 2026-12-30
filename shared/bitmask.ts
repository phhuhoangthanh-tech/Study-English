import type { StepBit, StepKey } from './types.js';

export const STEP_BITS: Record<StepKey, StepBit> = {
  listen: 1,
  dictation: 2,
  shadowing: 4,
  speaking: 8,
};

export const STEP_ORDER: StepKey[] = ['listen', 'dictation', 'shadowing', 'speaking'];

export const STEP_META: Record<
  StepKey,
  {
    bit: StepBit;
    labelVi: string;
    shortVi: string;
    englishName: string;
    minutes: number;
    summaryVi: string;
    requirementVi: string;
  }
> = {
  listen: {
    bit: 1,
    labelVi: 'Nghe lấy ý chính',
    shortVi: 'Nghe ý chính',
    englishName: 'Listening',
    minutes: 3,
    summaryVi: 'Nghe trọn đoạn không phụ đề và trả lời câu hỏi trọng tâm.',
    requirementVi: 'Phát hết đoạn âm thanh và trả lời đúng câu hỏi.',
  },
  dictation: {
    bit: 2,
    labelVi: 'Nghe chép',
    shortVi: 'Nghe chép',
    englishName: 'Dictation',
    minutes: 5,
    summaryVi: 'Nghe từng câu, tự gõ lại và đối chiếu từ thiếu, thừa, sai thứ tự.',
    requirementVi: 'Nghe xong ít nhất một lượt, nộp bản gõ và xác nhận đã đối chiếu.',
  },
  shadowing: {
    bit: 4,
    labelVi: 'Shadowing',
    shortVi: 'Shadowing',
    englishName: 'Shadowing',
    minutes: 8,
    summaryVi: 'Nói đuổi theo nhịp, luyện ngắt cụm, thu âm và nghe lại.',
    requirementVi: 'Nghe mẫu, thực hành nói đuổi và tự xác nhận nhịp, trọng âm, âm cuối.',
  },
  speaking: {
    bit: 8,
    labelVi: 'Nói tự do',
    shortVi: 'Speaking',
    englishName: 'Speaking',
    minutes: 4,
    summaryVi: 'Ẩn phụ đề, trả lời 45–60 giây bằng ý riêng trước khi mở gợi ý.',
    requirementVi: 'Tự xác nhận đã trả lời và chọn 1 điểm cần cải thiện.',
  },
};

export const ALL_STEPS_MASK = 15; // 1 | 2 | 4 | 8

/** Popcount: count number of completed steps (never confuse mask value with step count) */
export function countCompletedSteps(mask: number): number {
  const safe = normalizeMask(mask);
  let count = 0;
  for (const step of STEP_ORDER) {
    if ((safe & STEP_BITS[step]) !== 0) count += 1;
  }
  return count;
}

export function normalizeMask(mask: number): number {
  if (!Number.isFinite(mask)) return 0;
  return Math.trunc(mask) & ALL_STEPS_MASK;
}

export function hasStep(mask: number, step: StepKey): boolean {
  return (normalizeMask(mask) & STEP_BITS[step]) !== 0;
}

export function addStepBit(mask: number, step: StepKey): number {
  return normalizeMask(mask) | STEP_BITS[step];
}

export function getMissingSteps(mask: number): StepKey[] {
  const safe = normalizeMask(mask);
  return STEP_ORDER.filter((step) => (safe & STEP_BITS[step]) === 0);
}

export function getCompletionPercent(mask: number): number {
  return Math.round((countCompletedSteps(mask) / STEP_ORDER.length) * 100);
}

export function getRemainingMinutes(mask: number): number {
  return getMissingSteps(mask).reduce((sum, step) => sum + STEP_META[step].minutes, 0);
}

export function getNextIncompleteStep(mask: number): StepKey | null {
  const missing = getMissingSteps(mask);
  return missing.length > 0 ? missing[0] : null;
}

export function formatMissingStepsVi(mask: number): string {
  const missing = getMissingSteps(mask);
  if (missing.length === 0) return '';
  const names = missing.map((step) =>
    step === 'shadowing' || step === 'speaking' ? STEP_META[step].englishName : STEP_META[step].shortVi
  );
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} và ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} và ${names[names.length - 1]}`;
}
