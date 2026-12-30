import { useEffect, useState } from 'react';
import { Volume2, X, BookOpen } from 'lucide-react';
import type { PhonemeCategory, PhonemeEntry } from '@shared/v3/types';
import { audioController } from '@/lib/audio';
import { fetchIpaChart } from '@/lib/v3-api';
import { Button, Card } from './ui';

const CATEGORY_TITLES: Record<PhonemeCategory, string> = {
  monophthong: '12 Nguyên âm đơn (Monophthongs)',
  diphthong: '8 Nguyên âm đôi (Diphthongs)',
  consonant: '24 Phụ âm (Consonants)',
};

export function IpaChartModal({
  open,
  onClose,
  onSelectDay,
}: {
  open: boolean;
  onClose: () => void;
  onSelectDay?: (dayId: string) => void;
}) {
  const [items, setItems] = useState<PhonemeEntry[]>([]);
  const [selected, setSelected] = useState<PhonemeEntry | null>(null);
  const [audioWarn, setAudioWarn] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    fetchIpaChart()
      .then((res) => {
        setItems(res.items);
        setSelected((prev) => prev ?? res.items[0] ?? null);
      })
      .catch(() => {});
    return () => {
      audioController.stop();
    };
  }, [open]);

  if (!open) return null;

  const playWord = (word: string) => {
    setAudioWarn(null);
    // Strictly plays English lexical word — NEVER passes raw IPA symbol to TTS
    audioController.playSentences({
      sentences: [word],
      rate: 0.8,
      callbacks: {
        onError: (msg) => setAudioWarn(msg),
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#20233E]/45 p-3 backdrop-blur-[2px] sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ipa-modal-title"
    >
      <div className="max-h-[92dvh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-[#E5E7F2] bg-[#F7F8FC] p-4 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-3 pb-4">
          <div>
            <h2 id="ipa-modal-title" className="text-[20px] font-bold text-[#20233E] sm:text-[22px]">
              Bảng 44 âm IPA sư phạm (Anh-Anh chuẩn)
            </h2>
            <p className="text-[13px] text-[#555B7A]">
              12 nguyên âm đơn · 8 nguyên âm đôi · 24 phụ âm. Chạm ví dụ tiếng Anh để nghe từ thật (không dùng máy đọc chuỗi ký hiệu IPA).
            </p>
          </div>
          <Button
            variant="ghost"
            onClick={() => {
              audioController.stop();
              onClose();
            }}
            aria-label="Đóng bảng 44 âm IPA"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        {audioWarn && (
          <div role="alert" className="mb-4 rounded-xl border border-[#F9D6A4] bg-[#FFF4E5] p-3 text-[13px] text-[#7A3800]">
            {audioWarn}
          </div>
        )}

        {selected && (
          <Card className="mb-5 border-[#6445DC] bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <span className="inline-flex min-w-[56px] items-center justify-center rounded-xl bg-[#EFEBFD] px-3 py-2 font-mono text-[22px] font-bold text-[#4B2FC2]">
                  {selected.ipa}
                </span>
                <div>
                  <span className="text-[12px] font-semibold uppercase tracking-wider text-[#6445DC]">
                    Âm #{selected.order}/44 · {selected.dayId}
                  </span>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {selected.examples.map((word) => (
                      <button
                        key={word}
                        type="button"
                        onClick={() => playWord(word)}
                        className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#DDD4FB] bg-[#F6F4FE] px-3 text-[14px] font-semibold text-[#20233E] hover:bg-[#EFEBFD]"
                      >
                        <Volume2 className="h-3.5 w-3.5 text-[#6445DC]" aria-hidden="true" />
                        <span>{word}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {onSelectDay && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    audioController.stop();
                    onSelectDay(selected.dayId);
                    onClose();
                  }}
                >
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                  <span>Mở {selected.dayId}</span>
                </Button>
              )}
            </div>

            <div className="mt-3 space-y-1.5 text-[14px] text-[#20233E]">
              <p>
                <strong>Khẩu hình &amp; lưỡi:</strong> {selected.mouthTipVi}
              </p>
              <p className="text-[#555B7A]">
                <strong>Điểm dễ nhầm:</strong> {selected.vietnameseTrapVi}
              </p>
              {selected.variationNoteVi && (
                <p className="text-[13px] text-[#4B2FC2]">
                  <strong>Biến thể giọng:</strong> {selected.variationNoteVi}
                </p>
              )}
            </div>
          </Card>
        )}

        <div className="space-y-5">
          {(['monophthong', 'diphthong', 'consonant'] as const).map((cat) => {
            const group = items.filter((i) => i.category === cat);
            return (
              <section key={cat}>
                <h3 className="mb-2 text-[15px] font-bold text-[#20233E]">{CATEGORY_TITLES[cat]}</h3>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 md:grid-cols-8">
                  {group.map((entry) => {
                    const active = selected?.id === entry.id;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => {
                          setSelected(entry);
                          playWord(entry.examples[0]);
                        }}
                        className={`flex min-h-[58px] cursor-pointer flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-center transition-colors ${
                          active
                            ? 'border-[#6445DC] bg-[#6445DC] text-white shadow-sm'
                            : 'border-[#E5E7F2] bg-white text-[#20233E] hover:bg-[#EFEBFD]'
                        }`}
                      >
                        <span className="font-mono text-[16px] font-bold">{entry.ipa}</span>
                        <span className={`text-[12px] ${active ? 'text-white/90' : 'text-[#555B7A]'}`}>
                          {entry.examples[0]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
