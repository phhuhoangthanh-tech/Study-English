import { DAYS_D001_D007 } from './days-d001-d007.js';
import { DAYS_D008_D014 } from './days-d008-d014.js';
import { DAYS_D015_D021 } from './days-d015-d021.js';
import { DAYS_D022_D028 } from './days-d022-d028.js';
import { shuffleChoicesDeterministic } from './diagnostic-a.js';
import { buildManifest180 } from './manifest.js';
import type { FoundationDay, PublicFoundationDay } from './types.js';

export const FOUNDATION_DAYS_WAVE01: FoundationDay[] = [
  ...DAYS_D001_D007,
  ...DAYS_D008_D014,
];

export const FOUNDATION_DAYS_WAVE02: FoundationDay[] = [
  ...DAYS_D015_D021,
  ...DAYS_D022_D028,
];

export const FOUNDATION_DAYS_ALL: FoundationDay[] = [
  ...FOUNDATION_DAYS_WAVE01,
  ...FOUNDATION_DAYS_WAVE02,
];

export const AUTHORED_DAY_MAP = new Map<string, FoundationDay>(
  FOUNDATION_DAYS_ALL.map((d) => [d.id, d])
);

export const AUTHORED_DAY_IDS = new Set<string>(FOUNDATION_DAYS_ALL.map((d) => d.id));

export const MANIFEST_180 = buildManifest180(AUTHORED_DAY_IDS);

export function toPublicFoundationDay(day: FoundationDay, seedPrefix: string): PublicFoundationDay {
  return {
    ...day,
    recognitionItems: day.recognitionItems.map(
      ({ correctChoiceId: _c, explanationVi: _e, distractorReasonVi: _d, choices, ...rest }) => ({
        ...rest,
        choices: shuffleChoicesDeterministic(choices, `${seedPrefix}:${rest.id}`),
      })
    ),
    dictation: {
      id: day.dictation.id,
      instructionVi: day.dictation.instructionVi,
      audioText: day.dictation.audioText,
      promptTemplate: day.dictation.promptTemplate,
      targetFocusWord: day.dictation.targetFocusWord,
      clueVi: day.dictation.clueVi,
      explanationVi: day.dictation.explanationVi,
      wordCountHint: day.dictation.expectedText.trim().split(/\s+/).length,
    },
    transfer: {
      transferId: day.transfer.transferId,
      instructionVi: day.transfer.instructionVi,
      sceneCueVi: day.transfer.sceneCueVi,
      audioText: day.transfer.audioText,
      voiceProfile: day.transfer.voiceProfile,
      questionVi: day.transfer.questionVi,
      choices: shuffleChoicesDeterministic(
        day.transfer.choices,
        `${seedPrefix}:${day.transfer.transferId}`
      ),
      hint1Vi: day.transfer.hint1Vi,
      slowChunksAudio: day.transfer.slowChunksAudio,
      remediationExampleVi: day.transfer.remediationExampleVi,
    },
  };
}
