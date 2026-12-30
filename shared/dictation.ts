import type { DictationResult, DictationTokenDiff } from './types.js';

/** Normalize curly quotes, punctuation, case, and whitespace while keeping contractions intact */
export function normalizeTextToWords(input: string): string[] {
  if (!input) return [];
  const cleaned = input
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2013\u2014]/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/(^|\s)'+|'+(\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return [];
  return cleaned.split(' ').filter(Boolean);
}

/**
 * Sequence-preserving word alignment (Levenshtein dynamic programming).
 * Preserves duplicate words ("I had had lunch" != "I had lunch") and detects reordering.
 * WER = (substitutions + missing + extra) / expectedCount (can exceed 100%).
 * Never divides by zero. Never infers pronunciation errors from typed input.
 */
export function alignDictation(
  expectedText: string,
  actualText: string,
  languageNotes: Array<{ phrase: string; sentenceIndex: number; noteVi: string }> = []
): DictationResult {
  const ref = normalizeTextToWords(expectedText);
  const hyp = normalizeTextToWords(actualText);
  const m = ref.length;
  const n = hyp.length;

  // dp[i][j] = minimum edit operations to transform ref[0..i) to hyp[0..j)
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      if (ref[i - 1] === hyp[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        const sub = dp[i - 1][j - 1] + 1;
        const del = dp[i - 1][j] + 1; // missing from user's input
        const ins = dp[i][j - 1] + 1; // extra word added by user
        dp[i][j] = Math.min(sub, del, ins);
      }
    }
  }

  // Backtrack deterministically: prefer diagonal equal, then substitution, missing, extra
  const reversed: DictationTokenDiff[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && ref[i - 1] === hyp[j - 1] && dp[i][j] === dp[i - 1][j - 1]) {
      reversed.push({
        op: 'equal',
        expected: ref[i - 1],
        actual: hyp[j - 1],
        expectedIndex: i - 1,
        actualIndex: j - 1,
      });
      i -= 1;
      j -= 1;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      reversed.push({
        op: 'substitute',
        expected: ref[i - 1],
        actual: hyp[j - 1],
        expectedIndex: i - 1,
        actualIndex: j - 1,
      });
      i -= 1;
      j -= 1;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      reversed.push({
        op: 'missing',
        expected: ref[i - 1],
        expectedIndex: i - 1,
      });
      i -= 1;
    } else {
      reversed.push({
        op: 'extra',
        actual: hyp[j - 1],
        actualIndex: j - 1,
      });
      j -= 1;
    }
  }

  const tokens = reversed.reverse();
  let substitutions = 0;
  let missing = 0;
  let extra = 0;
  const missingWords: string[] = [];

  for (const t of tokens) {
    if (t.op === 'substitute') {
      substitutions += 1;
      if (t.expected) missingWords.push(t.expected);
    } else if (t.op === 'missing') {
      missing += 1;
      if (t.expected) missingWords.push(t.expected);
    } else if (t.op === 'extra') {
      extra += 1;
    }
  }

  // Detect duplicate-word omission or excess (e.g. "I had had lunch" vs "I had lunch")
  const refCounts = countWords(ref);
  const hypCounts = countWords(hyp);
  let hasDuplicateIssue = false;
  for (const [word, refCnt] of refCounts.entries()) {
    if (refCnt >= 2 && (hypCounts.get(word) ?? 0) !== refCnt) {
      hasDuplicateIssue = true;
      break;
    }
  }

  // Detect word reordering: words marked missing/extra/sub that actually appear with same multiset
  const nonEqualExpected = tokens
    .filter((t) => (t.op === 'missing' || t.op === 'substitute') && t.expected)
    .map((t) => t.expected as string);
  const nonEqualActual = tokens
    .filter((t) => (t.op === 'extra' || t.op === 'substitute') && t.actual)
    .map((t) => t.actual as string);
  const hasOrderIssue = hasSharedMultisetWord(nonEqualExpected, nonEqualActual);

  const edits = substitutions + missing + extra;
  const wer = m === 0 ? (n === 0 ? 0 : 1) : edits / m;
  const werPercent = Math.round(wer * 100);

  // Trigger targeted notes if phrase is missing in user's normalized text
  const hypJoined = ` ${hyp.join(' ')} `;
  const triggeredNotes = languageNotes.filter((note) => {
    const phraseNorm = normalizeTextToWords(note.phrase).join(' ');
    return phraseNorm.length > 0 && !hypJoined.includes(` ${phraseNorm} `);
  });

  return {
    tokens,
    expectedCount: m,
    actualCount: n,
    substitutions,
    missing,
    extra,
    wer,
    werPercent,
    hasDuplicateIssue,
    hasOrderIssue,
    missingWords,
    triggeredNotes,
  };
}

function countWords(words: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const w of words) {
    map.set(w, (map.get(w) ?? 0) + 1);
  }
  return map;
}

function hasSharedMultisetWord(expected: string[], actual: string[]): boolean {
  if (expected.length === 0 || actual.length === 0) return false;
  const actualSet = new Set(actual);
  return expected.some((w) => actualSet.has(w));
}
