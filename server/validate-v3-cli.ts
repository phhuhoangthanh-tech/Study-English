import { FOUNDATION_DAYS_ALL, MANIFEST_180 } from '../shared/v3/days-wave01.js';
import { DIAGNOSTIC_FORM_A } from '../shared/v3/diagnostic-a.js';
import { IPA_44_CHART } from '../shared/v3/ipa44.js';
import { validateFoundationCurriculum } from '../shared/v3/validator.js';
import { SEALED_DIAGNOSTIC_FORM_B } from './v3-diagnostic-b.js';

const rangeArg = process.argv.find((a) => a.startsWith('--range='))?.split('=')[1] ?? 'D001-D028';
const match = rangeArg.match(/^D(\d{3})-D(\d{3})$/);
if (!match) {
  console.error(`[V3 Validator] Invalid --range format "${rangeArg}". Expected e.g. --range=D001-D028`);
  process.exit(1);
}

const startDay = Number(match[1]);
const endDay = Number(match[2]);
const filteredDays = FOUNDATION_DAYS_ALL.filter((d) => d.dayNumber >= startDay && d.dayNumber <= endDay);

const expectedWave =
  startDay === 1 && endDay === 14 ? 1 : startDay === 15 && endDay === 28 ? 2 : undefined;

const report = validateFoundationCurriculum({
  days: filteredDays,
  manifest: MANIFEST_180,
  ipaChart: IPA_44_CHART,
  diagnosticA: DIAGNOSTIC_FORM_A,
  expectedStartDay: startDay,
  expectedEndDay: endDay,
  expectedWave,
});

// Also check sealed Form B server-side integrity without exposing its content
const formBErrors: string[] = [];
if (SEALED_DIAGNOSTIC_FORM_B.length !== 12) {
  formBErrors.push(`Sealed Form B must have 12 items, got ${SEALED_DIAGNOSTIC_FORM_B.length}.`);
}
for (const g of ['sound', 'word_chunk', 'detail', 'gist'] as const) {
  const c = SEALED_DIAGNOSTIC_FORM_B.filter((q) => q.group === g).length;
  if (c !== 3) formBErrors.push(`Sealed Form B group "${g}" must have 3 items, got ${c}.`);
}

const allErrors = [...report.errors, ...formBErrors];
const summary = {
  ...report,
  ok: allErrors.length === 0,
  sealedDiagnosticBCount: SEALED_DIAGNOSTIC_FORM_B.length,
  errors: allErrors,
};

console.log(JSON.stringify(summary, null, 2));
if (!summary.ok) {
  process.exit(1);
}
