import { formatDayId } from './manifest.js';
import type {
  DiagnosticQuestion,
  FoundationDay,
  ManifestDaySlot,
  PhonemeEntry,
} from './types.js';

export interface ValidationReport {
  ok: boolean;
  rangeStart: string;
  rangeEnd: string;
  expectedCount: number;
  authoredCount: number;
  manifestCount: number;
  ipaCount: number;
  missingIds: string[];
  extraIds: string[];
  duplicateCorpusDays: Array<[string, string]>;
  errors: string[];
}

const PLACEHOLDER_REGEX = /\b(todo|tbd|lorem|ipsum|placeholder|coming soon|sample text)\b/i;
const RAW_IPA_IN_SPEECH_REGEX = /\/[^/]+\/|[ɪʊɒɔæʌɜəθðʃʒŋ]/;

export function normalizeCorpusForHash(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function fnv1aHex(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Automated validator for EchoStep V3 Listening Foundation.
 * Fails on: missing IDs, extra IDs, wrong order/wave, invalid prerequisites,
 * empty/placeholder content, duplicate primary corpora, teaching/transfer overlap,
 * raw IPA symbols leaked into TTS audioText, or incomplete 44-IPA chart.
 */
export function validateFoundationCurriculum(params: {
  days: FoundationDay[];
  manifest: ManifestDaySlot[];
  ipaChart: PhonemeEntry[];
  diagnosticA: DiagnosticQuestion[];
  expectedStartDay: number; // e.g. 1
  expectedEndDay: number; // e.g. 14
  expectedWave?: number; // e.g. 1
}): ValidationReport {
  const errors: string[] = [];
  const { days, manifest, ipaChart, diagnosticA, expectedStartDay, expectedEndDay, expectedWave } = params;

  // 1. Validate 180-slot manifest
  if (manifest.length !== 180) {
    errors.push(`Manifest must have exactly 180 slots, got ${manifest.length}.`);
  }
  manifest.forEach((slot, idx) => {
    const expectedId = formatDayId(idx + 1);
    if (slot.dayId !== expectedId || slot.dayNumber !== idx + 1) {
      errors.push(`Manifest slot ${idx} mismatch: expected ${expectedId}, got ${slot.dayId}.`);
    }
  });

  // 2. Validate 44 RP IPA chart (12 monophthongs + 8 diphthongs + 24 consonants, unique primary symbols)
  const uniqueIpa = new Set<string>();
  let mono = 0;
  let diph = 0;
  let cons = 0;
  for (const p of ipaChart) {
    if (uniqueIpa.has(p.ipa)) {
      errors.push(`Duplicate IPA symbol in 44-chart: ${p.ipa}`);
    }
    uniqueIpa.add(p.ipa);
    if (p.category === 'monophthong') mono += 1;
    else if (p.category === 'diphthong') diph += 1;
    else if (p.category === 'consonant') cons += 1;

    if (p.examples.length < 2) {
      errors.push(`IPA ${p.ipa} must have at least 2 examples.`);
    }
    for (const ex of p.examples) {
      if (!ex.trim() || RAW_IPA_IN_SPEECH_REGEX.test(ex)) {
        errors.push(`IPA ${p.ipa} example "${ex}" contains raw IPA or is empty.`);
      }
    }
    if (!p.mouthTipVi.trim() || PLACEHOLDER_REGEX.test(p.mouthTipVi)) {
      errors.push(`IPA ${p.ipa} has invalid mouthTipVi.`);
    }
  }
  if (uniqueIpa.size !== 44 || mono !== 12 || diph !== 8 || cons !== 24) {
    errors.push(
      `IPA chart must have 44 unique symbols (12 mono, 8 diph, 24 cons); got total=${uniqueIpa.size} (${mono}/${diph}/${cons}).`
    );
  }

  // 3. Validate Diagnostic A (12 items: 3+3+3+3)
  if (diagnosticA.length !== 12) {
    errors.push(`Diagnostic Form A must have 12 questions, got ${diagnosticA.length}.`);
  } else {
    for (const g of ['sound', 'word_chunk', 'detail', 'gist'] as const) {
      const cnt = diagnosticA.filter((q) => q.group === g).length;
      if (cnt !== 3) errors.push(`Diagnostic A group "${g}" must have 3 items, got ${cnt}.`);
    }
    for (const q of diagnosticA) {
      if (RAW_IPA_IN_SPEECH_REGEX.test(q.audioText)) {
        errors.push(`Diagnostic A ${q.id} audioText contains IPA symbols: "${q.audioText}"`);
      }
      if (!q.choices.some((c) => c.id === q.correctChoiceId)) {
        errors.push(`Diagnostic A ${q.id} correctChoiceId not found in choices.`);
      }
    }
  }

  // 4. Contiguous day ID check against expected range
  const expectedIds: string[] = [];
  for (let n = expectedStartDay; n <= expectedEndDay; n += 1) {
    expectedIds.push(formatDayId(n));
  }
  const expectedSet = new Set(expectedIds);
  const actualIds = days.map((d) => d.id);
  const actualSet = new Set<string>();
  for (const id of actualIds) {
    if (actualSet.has(id)) errors.push(`Duplicate dayId found: ${id}`);
    actualSet.add(id);
  }

  const missingIds = expectedIds.filter((id) => !actualSet.has(id));
  const extraIds = actualIds.filter((id) => !expectedSet.has(id));
  if (missingIds.length > 0) errors.push(`Missing day IDs: ${missingIds.join(', ')}`);
  if (extraIds.length > 0) errors.push(`Unexpected extra day IDs: ${extraIds.join(', ')}`);

  // Check strict ordering
  days.forEach((d, idx) => {
    const expNum = expectedStartDay + idx;
    const expId = formatDayId(expNum);
    if (d.id !== expId || d.dayNumber !== expNum) {
      errors.push(`Day order mismatch at index ${idx}: expected ${expId} (#${expNum}), got ${d.id} (#${d.dayNumber}).`);
    }
    if (expectedWave !== undefined && d.wave !== expectedWave) {
      errors.push(`Day ${d.id} wave mismatch: expected wave ${expectedWave}, got ${d.wave}.`);
    }
  });

  // 5. Deep per-day pedagogical & anti-duplication validation
  const validIpaIds = new Set(ipaChart.map((p) => p.id));
  const corpusHashOwner = new Map<string, string>();
  const transferHashOwner = new Map<string, string>();
  const duplicateCorpusDays: Array<[string, string]> = [];

  // Check prerequisites exist inside manifest (supports cross-wave seams like D014 -> D015!)
  const manifestMap = new Map(manifest.map((m) => [m.dayId, m]));
  for (const day of days) {
    if (!manifestMap.has(day.id)) {
      errors.push(`${day.id} is not registered in 180-day manifest.`);
    }
    for (const pre of day.prerequisites) {
      const preSlot = manifestMap.get(pre);
      if (!preSlot || !preSlot.authored || pre >= day.id) {
        errors.push(`${day.id} has invalid prerequisite "${pre}".`);
      }
    }
    for (const pid of day.phonemeIds) {
      if (!validIpaIds.has(pid)) {
        errors.push(`${day.id} references unknown phonemeId "${pid}".`);
      }
    }

    const requiredTexts = [
      day.titleVi,
      day.measurableGoalVi,
      day.teachingIntroVi,
      day.acousticTipVi,
      day.variationNoteVi,
      day.breakdownSentence,
      day.dictation.audioText,
      day.dictation.expectedText,
      day.shadowing.sentenceAudioText,
      day.speaking.promptVi,
      day.speaking.targetExampleEn,
      day.transfer.audioText,
      day.transfer.questionVi,
    ];
    for (const txt of requiredTexts) {
      if (!txt || !txt.trim()) {
        errors.push(`${day.id} contains an empty required field.`);
        break;
      }
      if (PLACEHOLDER_REGEX.test(txt)) {
        errors.push(`${day.id} contains placeholder text in "${txt.slice(0, 40)}".`);
      }
    }

    const minRec =
      day.id === 'D014' || day.id === 'D028'
        ? 12
        : day.dayNumber >= 15 && day.dayNumber <= 27
          ? 8
          : 6;
    if (day.recognitionItems.length < minRec) {
      errors.push(`${day.id} requires at least ${minRec} recognition items, got ${day.recognitionItems.length}.`);
    }
    if (day.id === 'D028') {
      for (const grp of ['final_consonant', 'morphology', 'stress'] as const) {
        if (!day.recognitionItems.some((r) => r.skillGroup === grp)) {
          errors.push(`D028 must include recognition items tagged with skillGroup "${grp}".`);
        }
      }
    }
    if (day.stressBoard) {
      for (const sb of day.stressBoard) {
        if (sb.syllables.length < 2 || sb.stressedIndex < 0 || sb.stressedIndex >= sb.syllables.length) {
          errors.push(`${day.id} stressBoard "${sb.id}" has invalid syllables/stressedIndex.`);
        }
        if (!sb.audioText.trim() || RAW_IPA_IN_SPEECH_REGEX.test(sb.audioText)) {
          errors.push(`${day.id} stressBoard "${sb.id}" has invalid/IPA audioText.`);
        }
      }
    }
    if (day.examples.length < 2) {
      errors.push(`${day.id} requires at least 2 lexical examples.`);
    }
    if (day.breakdownChunks.length < 2) {
      errors.push(`${day.id} requires at least 2 breakdown chunks.`);
    }

    // Ensure NO raw IPA symbols ever get spoken by TTS
    const speechFields = [
      ...day.examples.map((e) => e.audioText),
      ...day.recognitionItems.map((r) => r.audioText),
      ...day.breakdownChunks.map((c) => c.audioText),
      day.dictation.audioText,
      day.shadowing.sentenceAudioText,
      day.remediation.audioText,
      day.remediation.contrastAudioText,
      day.transfer.audioText,
      ...day.transfer.slowChunksAudio,
      ...(day.stressBoard?.map((sb) => sb.audioText) ?? []),
    ];
    for (const sf of speechFields) {
      if (!sf || !sf.trim() || RAW_IPA_IN_SPEECH_REGEX.test(sf)) {
        errors.push(`${day.id} has invalid/IPA-contaminated TTS audioText: "${sf}"`);
      }
    }

    // Validate choice mappings
    for (const rec of day.recognitionItems) {
      if (rec.choices.length < 2 || !rec.choices.some((c) => c.id === rec.correctChoiceId)) {
        errors.push(`${day.id} recognition item ${rec.id} has invalid choices/correctChoiceId.`);
      }
      // Blind anti-leak check: sceneCueVi must not literally reveal single-word English audioText
      const normAudio = normalizeCorpusForHash(rec.audioText);
      const normCue = normalizeCorpusForHash(rec.sceneCueVi);
      if (normAudio && normAudio.split(' ').length === 1 && normCue.split(' ').includes(normAudio)) {
        errors.push(`${day.id} recognition item ${rec.id} leaks answer "${rec.audioText}" in sceneCueVi.`);
      }
    }
    if (
      day.transfer.choices.length < 2 ||
      !day.transfer.choices.some((c) => c.id === day.transfer.correctChoiceId)
    ) {
      errors.push(`${day.id} transfer ${day.transfer.transferId} has invalid choices/correctChoiceId.`);
    }

    // Ensure transfer corpus is genuinely unseen (not equal to breakdown/dictation/recognition/examples)
    const taughtNorms = new Set(
      [
        day.breakdownSentence,
        day.dictation.audioText,
        day.shadowing.sentenceAudioText,
        ...day.examples.map((e) => e.audioText),
        ...day.recognitionItems.map((r) => r.audioText),
      ].map(normalizeCorpusForHash)
    );
    const transferNorm = normalizeCorpusForHash(day.transfer.audioText);
    if (taughtNorms.has(transferNorm)) {
      errors.push(`${day.id} transfer task reuses taught material instead of unseen context.`);
    }

    // Cross-day corpus uniqueness hash
    const primaryCorpusNorm = normalizeCorpusForHash(
      `${day.breakdownSentence} | ${day.dictation.audioText} | ${day.recognitionItems.map((r) => r.audioText).join(' ')}`
    );
    const corpusHash = fnv1aHex(primaryCorpusNorm);
    const prevOwner = corpusHashOwner.get(corpusHash);
    if (prevOwner) {
      duplicateCorpusDays.push([prevOwner, day.id]);
      errors.push(`Duplicate primary corpus detected between ${prevOwner} and ${day.id}.`);
    } else {
      corpusHashOwner.set(corpusHash, day.id);
    }

    const tHash = fnv1aHex(transferNorm);
    const prevTransferOwner = transferHashOwner.get(tHash);
    if (prevTransferOwner) {
      errors.push(`Duplicate transfer audioText between ${prevTransferOwner} and ${day.id}.`);
    } else {
      transferHashOwner.set(tHash, day.id);
    }
  }

  const authoredCount = manifest.filter((m) => m.authored).length;
  if (authoredCount < days.length) {
    errors.push(`Manifest authored count (${authoredCount}) is smaller than validated days (${days.length}).`);
  }

  return {
    ok: errors.length === 0,
    rangeStart: formatDayId(expectedStartDay),
    rangeEnd: formatDayId(expectedEndDay),
    expectedCount: expectedIds.length,
    authoredCount: authoredCount,
    manifestCount: manifest.length,
    ipaCount: uniqueIpa.size,
    missingIds,
    extraIds,
    duplicateCorpusDays,
    errors,
  };
}
