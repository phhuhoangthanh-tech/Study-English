import { useEffect, useState } from 'react';
import { Volume2, X, CheckCircle2, AlertTriangle, SkipForward } from 'lucide-react';
import type { DiagnosticResultRecord, PublicDiagnosticQuestion } from '@shared/v3/types';
import { audioController } from '@/lib/audio';
import { fetchDiagnosticA, submitDiagnosticAApi } from '@/lib/v3-api';
import { Button, Card } from './ui';

export function DiagnosticModal({
  open,
  existingResult,
  onClose,
  onFinished,
}: {
  open: boolean;
  existingResult: DiagnosticResultRecord | null;
  onClose: () => void;
  onFinished: (res: DiagnosticResultRecord) => void;
}) {
  const [questions, setQuestions] = useState<PublicDiagnosticQuestion[]>([]);
  const [step, setStep] = useState<'speaker' | 'quiz' | 'result'>(existingResult ? 'result' : 'speaker');
  const [speakerChecked, setSpeakerChecked] = useState(false);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<DiagnosticResultRecord | null>(existingResult);

  useEffect(() => {
    if (!open) return;
    fetchDiagnosticA()
      .then((res) => setQuestions(res.questions))
      .catch(() => {});
    return () => {
      audioController.stop();
    };
  }, [open]);

  if (!open) return null;

  const playClip = (text: string) => {
    setAudioNotice(null);
    audioController.playSentences({
      sentences: [text],
      rate: 1,
      callbacks: {
        onError: (msg) => setAudioNotice(msg),
      },
    });
  };

  const handleSkip = async () => {
    audioController.stop();
    setSubmitting(true);
    try {
      const saved = await submitDiagnosticAApi({
        skipped: true,
        speakerChecked,
        answers: {},
      });
      setResult(saved);
      onFinished(saved);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSelectAnswer = async (qId: string, value: string) => {
    audioController.stop();
    const nextAnswers = { ...answers, [qId]: value };
    setAnswers(nextAnswers);
    if (currentIdx + 1 < questions.length) {
      setCurrentIdx(currentIdx + 1);
      return;
    }
    setSubmitting(true);
    try {
      const saved = await submitDiagnosticAApi({
        skipped: false,
        speakerChecked,
        answers: nextAnswers,
      });
      setResult(saved);
      setStep('result');
      onFinished(saved);
    } finally {
      setSubmitting(false);
    }
  };

  const currentQ = questions[currentIdx];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#20233E]/45 p-3 backdrop-blur-[2px] sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="diag-title"
    >
      <div className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#E5E7F2] bg-[#F7F8FC] p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-3 pb-4">
          <div>
            <span className="text-[12px] font-bold uppercase tracking-wider text-[#6445DC]">
              Đo đầu vào tùy chọn · Bộ A (12 câu · ~10 phút)
            </span>
            <h2 id="diag-title" className="text-[20px] font-bold text-[#20233E]">
              Kiểm tra điểm xuất phát Listening
            </h2>
          </div>
          <Button
            variant="ghost"
            onClick={() => {
              audioController.stop();
              onClose();
            }}
            aria-label="Đóng cửa sổ đo đầu vào"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        {step === 'speaker' && (
          <Card className="space-y-4 p-5">
            <p className="text-[15px] text-[#20233E]">
              Bài đo này <strong>tách riêng khỏi tiến độ 4 bước hằng ngày</strong>. Hệ thống không tự gán band IELTS hay tự miễn bài học — chỉ dùng để gợi ý nhịp nghe hỗ trợ phù hợp cho bạn.
            </p>
            <div className="rounded-xl border border-[#DDD4FB] bg-[#F4F1FE] p-4">
              <p className="text-[14px] font-semibold text-[#20233E]">Bước 0: Kiểm tra loa hoặc tai nghe trước khi làm</p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSpeakerChecked(true);
                    playClip('Hello, welcome to the EchoStep listening check.');
                  }}
                >
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                  <span>Phát âm thanh thử loa</span>
                </Button>
                {speakerChecked && (
                  <span className="text-[13px] font-medium text-[#0D9488]">Đã bấm kiểm tra âm thanh</span>
                )}
              </div>
              {audioNotice && (
                <p role="alert" className="mt-2 text-[13px] text-[#9A4700]">
                  {audioNotice}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Button variant="ghost" onClick={handleSkip} disabled={submitting}>
                <SkipForward className="h-4 w-4" aria-hidden="true" />
                <span>Bỏ qua, học ngay D001</span>
              </Button>
              <Button onClick={() => setStep('quiz')} disabled={questions.length === 0}>
                <span>Bắt đầu 12 câu Bộ A</span>
              </Button>
            </div>
          </Card>
        )}

        {step === 'quiz' && currentQ && (
          <Card className="space-y-4 p-5">
            <div className="flex items-center justify-between text-[13px] text-[#555B7A]">
              <span>
                Câu <strong>{currentIdx + 1}</strong> / {questions.length}
              </span>
              <button
                type="button"
                onClick={handleSkip}
                className="cursor-pointer font-semibold text-[#6445DC] hover:underline"
              >
                Bỏ qua bài đo
              </button>
            </div>

            <p className="text-[16px] font-semibold text-[#20233E]">{currentQ.promptVi}</p>

            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => playClip(currentQ.audioText)}>
                <Volume2 className="h-4 w-4" aria-hidden="true" />
                <span>Nghe câu {currentIdx + 1}</span>
              </Button>
              <span className="text-[12px] text-[#6E7491]">Giọng tổng hợp · Lời thoại đang ẩn</span>
            </div>

            {audioNotice && (
              <div role="alert" className="rounded-xl border border-[#F9D6A4] bg-[#FFF4E5] p-3 text-[13px] text-[#7A3800]">
                {audioNotice}
              </div>
            )}

            <div className="space-y-2 pt-1">
              {currentQ.choices.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSelectAnswer(currentQ.id, c.id)}
                  className="flex min-h-[48px] w-full cursor-pointer items-center rounded-xl border border-[#E5E7F2] bg-white px-4 py-2.5 text-left text-[15px] font-medium text-[#20233E] hover:border-[#6445DC] hover:bg-[#F4F1FE]"
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-2 border-t border-[#EEF0F7] pt-3">
              <Button
                variant="ghost"
                disabled={submitting}
                onClick={() => handleSelectAnswer(currentQ.id, 'UNKNOWN')}
                className="text-[13px]"
              >
                Chưa nghe ra
              </Button>
              <Button
                variant="ghost"
                disabled={submitting}
                onClick={() => handleSelectAnswer(currentQ.id, 'AUDIO_ERROR')}
                className="text-[13px] text-[#9A4700]"
              >
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Không phát được (không tính sai)</span>
              </Button>
            </div>
          </Card>
        )}

        {step === 'result' && result && (
          <Card className="space-y-4 p-5">
            <div className="flex items-center gap-2 text-[#0D9488]">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              <h3 className="text-[18px] font-bold text-[#20233E]">
                Kết quả điểm xuất phát: {result.totalCorrect}/{result.totalAttempted} câu đã thử
              </h3>
            </div>

            <div className="space-y-2">
              {result.groups.map((g) => (
                <div
                  key={g.group}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5E7F2] bg-[#F7F8FC] px-3.5 py-2.5 text-[14px]"
                >
                  <span className="font-medium text-[#20233E]">{g.labelVi}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-[#20233E]">
                      {g.correct}/{g.attempted} đã thử (trên {g.total})
                    </span>
                    {g.recommendSlowSupport && (
                      <span className="rounded-md bg-[#FFF4E5] px-2 py-0.5 text-[12px] font-semibold text-[#9A4700]">
                        Gợi ý nhịp 0.8×
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <p className="rounded-xl border border-[#DDD4FB] bg-[#F4F1FE] p-3.5 text-[14px] text-[#352087]">
              {result.supportNoteVi}
            </p>

            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setAnswers({});
                  setCurrentIdx(0);
                  setStep('speaker');
                }}
              >
                Làm lại Bộ A
              </Button>
              <Button onClick={onClose}>Vào học Ngày D001</Button>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
