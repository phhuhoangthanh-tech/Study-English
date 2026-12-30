import type {
  DiagnosticGroup,
  DiagnosticGroupScore,
  DiagnosticQuestion,
  DiagnosticResultRecord,
  FoundationChoice,
  PublicDiagnosticQuestion,
} from './types.js';

export const DIAGNOSTIC_GROUP_LABELS: Record<DiagnosticGroup, string> = {
  sound: 'Nhận diện âm cơ bản',
  word_chunk: 'Nhận diện từ & cụm ngắn',
  detail: 'Bắt chi tiết (số, giờ, nơi chốn)',
  gist: 'Hiểu ý chính câu ngắn',
};

/**
 * Form A (12 fresh items, used on D001 optional entry check).
 * Completely distinct from D001–D014 lesson corpora and from sealed Form B.
 */
export const DIAGNOSTIC_FORM_A: DiagnosticQuestion[] = [
  // 1..3: Sound recognition
  {
    id: 'diagA-01',
    form: 'A',
    group: 'sound',
    order: 1,
    promptVi: 'Nghe từ và chọn đúng nghĩa bạn nghe được (chú ý âm nguyên âm):',
    audioText: 'peach',
    choices: [
      { id: 'a1-peach', label: 'Quả đào (nguyên âm căng /iː/)' },
      { id: 'a1-pitch', label: 'Sân bóng / cao độ (nguyên âm thả lỏng /ɪ/)' },
    ],
    correctChoiceId: 'a1-peach',
    explanationVi: 'Từ được phát là "peach" /piːtʃ/ với nguyên âm căng /iː/, khác "pitch" /pɪtʃ/.',
  },
  {
    id: 'diagA-02',
    form: 'A',
    group: 'sound',
    order: 2,
    promptVi: 'Nghe từ và chọn đồ vật tương ứng (chú ý âm đầu bật hơi):',
    audioText: 'pear',
    choices: [
      { id: 'a2-pear', label: 'Quả lê (âm đầu bật hơi vô thanh /p/)' },
      { id: 'a2-bear', label: 'Con gấu (âm đầu hữu thanh /b/)' },
    ],
    correctChoiceId: 'a2-pear',
    explanationVi: 'Từ được phát là "pear" với luồng hơi bật vô thanh /p/ đầu từ.',
  },
  {
    id: 'diagA-03',
    form: 'A',
    group: 'sound',
    order: 3,
    promptVi: 'Nghe từ và xác định âm đầu là âm xát răng-lưỡi hay âm bật:',
    audioText: 'three',
    choices: [
      { id: 'a3-three', label: 'Số 3 (âm xát giữa răng /θ/)' },
      { id: 'a3-tree', label: 'Cái cây (âm bật đầu lưỡi /t/)' },
    ],
    correctChoiceId: 'a3-three',
    explanationVi: 'Từ "three" bắt đầu bằng âm xát vô thanh /θ/, không bật tắc như "tree".',
  },

  // 4..6: Word & chunk recognition
  {
    id: 'diagA-04',
    form: 'A',
    group: 'word_chunk',
    order: 4,
    promptVi: 'Nghe cụm ngắn và chọn đúng hành động được nhắc tới:',
    audioText: 'catch an early bus',
    choices: [
      { id: 'a4-bus', label: 'Bắt chuyến xe buýt sớm' },
      { id: 'a4-lunch', label: 'Mua bữa trưa sớm' },
    ],
    correctChoiceId: 'a4-bus',
    explanationVi: 'Cụm được đọc là "catch an early bus".',
  },
  {
    id: 'diagA-05',
    form: 'A',
    group: 'word_chunk',
    order: 5,
    promptVi: 'Nghe cụm chỉ vị trí và chọn nơi đặt cuốn sổ:',
    audioText: 'next to the window',
    choices: [
      { id: 'a5-window', label: 'Ngay cạnh cửa sổ' },
      { id: 'a5-mirror', label: 'Phía dưới tấm gương' },
    ],
    correctChoiceId: 'a5-window',
    explanationVi: 'Cụm giới từ là "next to the window".',
  },
  {
    id: 'diagA-06',
    form: 'A',
    group: 'word_chunk',
    order: 6,
    promptVi: 'Nghe cụm học tập và chọn đúng việc sinh viên đang làm:',
    audioText: 'check the training data',
    choices: [
      { id: 'a6-data', label: 'Kiểm tra tập dữ liệu huấn luyện' },
      { id: 'a6-paper', label: 'In bài báo cáo cuối kỳ' },
    ],
    correctChoiceId: 'a6-data',
    explanationVi: 'Cụm từ là "check the training data".',
  },

  // 7..9: Detail catching
  {
    id: 'diagA-07',
    form: 'A',
    group: 'detail',
    order: 7,
    promptVi: 'Nghe câu thông báo và chọn số phòng đúng:',
    audioText: 'The seminar moved to Room fourteen on the ground floor.',
    choices: [
      { id: 'a7-14', label: 'Phòng 14' },
      { id: 'a7-40', label: 'Phòng 40' },
    ],
    correctChoiceId: 'a7-14',
    explanationVi: 'Người nói đọc "Room fourteen" (14), nhấn âm cuối -teen.',
  },
  {
    id: 'diagA-08',
    form: 'A',
    group: 'detail',
    order: 8,
    promptVi: 'Nghe lời nhắn và chọn ngày nộp bài cuối cùng:',
    audioText: 'We thought the deadline was Tuesday, yet the tutor extended it to Friday.',
    choices: [
      { id: 'a8-fri', label: 'Thứ Sáu' },
      { id: 'a8-tue', label: 'Thứ Ba' },
    ],
    correctChoiceId: 'a8-fri',
    explanationVi: 'Thứ Ba là suy nghĩ ban đầu; hạn chính thức được dời sang thứ Sáu ("extended it to Friday").',
  },
  {
    id: 'diagA-09',
    form: 'A',
    group: 'detail',
    order: 9,
    promptVi: 'Nghe câu ngắn và chọn món đồ người nói mang theo:',
    audioText: 'Leave the umbrella at home and bring a warm jacket instead.',
    choices: [
      { id: 'a9-jacket', label: 'Áo khoác ấm' },
      { id: 'a9-umbrella', label: 'Chiếc ô' },
    ],
    correctChoiceId: 'a9-jacket',
    explanationVi: 'Chiếc ô để ở nhà ("Leave the umbrella at home"), thứ cần mang là "a warm jacket".',
  },

  // 10..12: Gist understanding
  {
    id: 'diagA-10',
    form: 'A',
    group: 'gist',
    order: 10,
    promptVi: 'Nghe hai câu ngắn và chọn mục đích chính của người nói:',
    audioText: 'The café downstairs is too noisy for group coding. Let us book a quiet room upstairs.',
    choices: [
      { id: 'a10-quiet', label: 'Đề nghị chuyển lên phòng yên tĩnh hơn để làm việc nhóm' },
      { id: 'a10-coffee', label: 'Rủ bạn xuống quán cà phê tầng dưới nghỉ ngơi' },
    ],
    correctChoiceId: 'a10-quiet',
    explanationVi: 'Ý chính là quán dưới ồn nên đề nghị đặt phòng yên tĩnh ở tầng trên.',
  },
  {
    id: 'diagA-11',
    form: 'A',
    group: 'gist',
    order: 11,
    promptVi: 'Nghe nhận xét về buổi học và chọn cảm nhận của sinh viên:',
    audioText: 'At first the accent felt very fast, but reading the slides beforehand helped me follow the main points.',
    choices: [
      { id: 'a11-slides', label: 'Xem slide trước buổi học giúp theo kịp ý chính dù giọng đọc nhanh' },
      { id: 'a11-drop', label: 'Sinh viên quyết định bỏ môn vì giảng viên nói quá nhanh' },
    ],
    correctChoiceId: 'a11-slides',
    explanationVi: 'Đọc slide trước giúp nắm được ý chính ("helped me follow the main points").',
  },
  {
    id: 'diagA-12',
    form: 'A',
    group: 'gist',
    order: 12,
    promptVi: 'Nghe đoạn ngắn về dự án AI và chọn vấn đề nhóm đang gặp:',
    audioText: 'Our speech app works well in a silent room. On a busy street, background noise lowers its accuracy.',
    choices: [
      { id: 'a12-noise', label: 'Tiếng ồn ngoài đường làm giảm độ chính xác của ứng dụng' },
      { id: 'a12-battery', label: 'Ứng dụng làm điện thoại hết pin quá nhanh' },
    ],
    correctChoiceId: 'a12-noise',
    explanationVi: 'Trong phòng kín thì ổn, nhưng tiếng ồn ngoài phố làm giảm độ chính xác ("background noise lowers its accuracy").',
  },
];

/** Shuffle choices deterministically by seed string without changing choice IDs or answer key. */
export function shuffleChoicesDeterministic(choices: FoundationChoice[], seed: string): FoundationChoice[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const arr = [...choices];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    h ^= i + 97;
    h = Math.imul(h, 16777619);
    const j = (h >>> 0) % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function toPublicDiagnosticQuestions(
  questions: DiagnosticQuestion[],
  seedPrefix: string
): PublicDiagnosticQuestion[] {
  return questions.map(({ correctChoiceId: _c, explanationVi: _e, choices, ...rest }) => ({
    ...rest,
    choices: shuffleChoicesDeterministic(choices, `${seedPrefix}:${rest.id}`),
  }));
}

/**
 * Pure grading for Diagnostic A/B.
 * - Counts only actually attempted non-technical-error answers in denominator (`attempted`).
 * - Recommends slow support (`0.8x` + extra chunking) if `< 2/3` on any group with `>= 3` attempts.
 * - Never assigns CEFR/IELTS band and never auto-completes or skips any lesson day.
 */
export function evaluateDiagnosticSubmission(params: {
  id: string;
  userId: string;
  form: 'A' | 'B';
  questions: DiagnosticQuestion[];
  skipped: boolean;
  speakerChecked: boolean;
  /** Map questionId -> chosen choiceId (or 'UNKNOWN' for "Chưa nghe ra", 'AUDIO_ERROR' for technical issue) */
  answers: Record<string, string>;
  nowIso: string;
}): DiagnosticResultRecord {
  const groupsOrder: DiagnosticGroup[] = ['sound', 'word_chunk', 'detail', 'gist'];

  if (params.skipped) {
    return {
      id: params.id,
      userId: params.userId,
      form: params.form,
      skipped: true,
      speakerChecked: params.speakerChecked,
      totalCorrect: 0,
      totalAttempted: 0,
      totalQuestions: params.questions.length,
      groups: groupsOrder.map((g) => ({
        group: g,
        labelVi: DIAGNOSTIC_GROUP_LABELS[g],
        correct: 0,
        attempted: 0,
        total: params.questions.filter((q) => q.group === g).length,
        recommendSlowSupport: false,
      })),
      recommendSlowPace: false,
      supportNoteVi:
        'Bạn đã chọn bỏ qua bài đo đầu vào để vào thẳng Ngày D001. Đây là lựa chọn hợp lệ; hệ thống không tự gán trình độ hay bỏ qua bài nào.',
      createdAt: params.nowIso,
    };
  }

  let totalCorrect = 0;
  let totalAttempted = 0;

  const groups: DiagnosticGroupScore[] = groupsOrder.map((group) => {
    const items = params.questions.filter((q) => q.group === group);
    let correct = 0;
    let attempted = 0;
    for (const q of items) {
      const ans = params.answers[q.id];
      if (!ans || ans === 'AUDIO_ERROR') {
        // Technical playback issue or unanswered is NOT counted as attempted/wrong
        continue;
      }
      attempted += 1;
      if (ans === q.correctChoiceId) {
        correct += 1;
      }
    }
    totalCorrect += correct;
    totalAttempted += attempted;
    const recommendSlowSupport = attempted >= 3 && correct / attempted < 2 / 3;
    return {
      group,
      labelVi: DIAGNOSTIC_GROUP_LABELS[group],
      correct,
      attempted,
      total: items.length,
      recommendSlowSupport,
    };
  });

  const recommendSlowPace = groups.some((g) => g.recommendSlowSupport);
  const weakLabels = groups.filter((g) => g.recommendSlowSupport).map((g) => g.labelVi.toLowerCase());

  const supportNoteVi =
    totalAttempted === 0
      ? 'Chưa có câu trả lời hoàn tất (hoặc thiết bị gặp lỗi âm thanh). Bạn vẫn bắt đầu bình thường từ Ngày D001.'
      : recommendSlowPace
        ? `Gợi ý bật nhịp hỗ trợ chậm (0.8× + tách cụm) cho nhóm: ${weakLabels.join(', ')}. Đây là quy tắc chọn mức hỗ trợ học tập, không phải xếp lớp hay điểm IELTS.`
        : 'Bạn nghe bắt âm ban đầu khá ổn định. Vẫn học tuần tự từ D001 ở nhịp chuẩn 1× (không tự động miễn bài).';

  return {
    id: params.id,
    userId: params.userId,
    form: params.form,
    skipped: false,
    speakerChecked: params.speakerChecked,
    totalCorrect,
    totalAttempted,
    totalQuestions: params.questions.length,
    groups,
    recommendSlowPace,
    supportNoteVi,
    createdAt: params.nowIso,
  };
}
