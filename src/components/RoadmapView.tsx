import { useState } from 'react';
import { BookOpen, ExternalLink, Play, RotateCcw, CheckCircle2 } from 'lucide-react';
import type { DashboardPayload, LessonTopic, PublicLesson } from '@shared/types';
import { Button, Card, StatusPill, TopicBadge } from './ui';

const PHASES = [
  {
    weeks: 'Tuần 1–2',
    title: 'Làm quen âm & nghe chép chậm',
    detail: 'Mỗi ngày 1 trong 14 bài gốc, làm quen âm và chép ở 0.8× nếu cần.',
    evidence: 'Lưu kết quả lần đầu và nhận diện từ hay thiếu.',
  },
  {
    weeks: 'Tuần 3–6',
    title: 'Nối âm, trọng âm & ngữ điệu',
    detail: 'Ôn ở 1×, shadowing không nhìn lời. Cuối tuần nghe thêm 1 phần đề nhiều giọng.',
    evidence: 'So sánh bản chép và khả năng nói lại cùng tốc độ.',
  },
  {
    weeks: 'Tuần 7–10',
    title: 'Nói mở rộng & đề có giới hạn giờ',
    detail: 'Tự trả lời 1–2 phút, thêm lý do và ví dụ. Mỗi tuần làm 1 đề nghe giới hạn thời gian.',
    evidence: 'Nhật ký lỗi và một bài nói ứng dụng.',
  },
  {
    weeks: 'Tuần 11–12',
    title: 'Thi thử & điều chỉnh',
    detail: 'Thi thử, so sánh với đầu vào, rà soát lỗi còn lặp và xin góp ý chuyên môn.',
    evidence: 'Báo cáo điểm mạnh, lỗi lặp và kế hoạch tiếp theo.',
  },
];

export function RoadmapView({
  data,
  activeLessonId,
  onSelectLesson,
  onStartReview,
}: {
  data: DashboardPayload;
  activeLessonId: string;
  onSelectLesson: (lesson: PublicLesson) => void;
  onStartReview: (lesson: PublicLesson) => void;
}) {
  const [topicFilter, setTopicFilter] = useState<LessonTopic | 'ALL'>('ALL');
  const [selectedWeek, setSelectedWeek] = useState<number>(() => {
    const todayItem = data.schedule.find((d) => d.date === data.todayLocal);
    return todayItem?.week ?? 1;
  });

  const filteredLessons =
    topicFilter === 'ALL'
      ? data.lessons
      : data.lessons.filter((l) => l.topic === topicFilter);

  const weekDays = data.schedule.filter((d) => d.week === selectedWeek);
  const completedLessonsSet = new Set(
    data.recentAttempts.filter((a) => a.selfConfirmed || a.correct === true).map((a) => a.lessonId)
  );
  const todayItem = data.schedule.find((d) => d.date === data.todayLocal) ?? data.schedule[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[26px] font-bold text-[#20233E]">Lộ trình 12 tuần</h1>
          <p className="text-[15px] text-[#555B7A]">
            84 ngày luân phiên có chủ đích trên <strong>14 bài học gốc</strong> (không gọi là 84 đoạn mới).
            Không khóa bài dù có lỡ đứt chuỗi.
          </p>
        </div>
        <a
          href="https://ielts.org/take-a-test/preparation-resources/sample-test-questions"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#DDD4FB] bg-[#EFEBFD] px-4 py-2 text-[14px] font-semibold text-[#4B2FC2] hover:bg-[#E4DDFB]"
        >
          <span>IELTS Sample Test Questions</span>
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
        </a>
      </div>

      {/* Quick pick AI or EU study topic */}
      <Card className="p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-[17px] font-bold text-[#20233E]">Chọn chủ đề ưu tiên ngay</h2>
            <p className="text-[14px] text-[#555B7A]">
              Phân bổ đề xuất khi mở rộng: 40% Đời sống · 30% IELTS/Học thuật · 20% AI/Data · 10% Du học EU.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['ALL', 'Tất cả (14)'],
                ['AI', 'AI / Data'],
                ['EU', 'Du học EU'],
                ['Academic', 'Học thuật'],
                ['Daily', 'Đời sống'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTopicFilter(key)}
                className={`min-h-[40px] cursor-pointer rounded-xl border px-3.5 text-[14px] font-medium transition-colors ${
                  topicFilter === key
                    ? 'border-[#6445DC] bg-[#6445DC] text-white'
                    : 'border-[#E5E7F2] bg-white text-[#20233E] hover:bg-[#F3F4FA]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </Card>

      {/* 4 Phases Overview */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {PHASES.map((phase) => (
          <Card key={phase.weeks} className="p-4">
            <span className="text-[12px] font-bold uppercase tracking-wider text-[#6445DC]">
              {phase.weeks}
            </span>
            <h3 className="mt-1 text-[16px] font-bold text-[#20233E]">{phase.title}</h3>
            <p className="mt-1.5 text-[14px] text-[#555B7A]">{phase.detail}</p>
            <p className="mt-2 border-t border-[#EEF0F7] pt-2 text-[13px] text-[#20233E]">
              <strong>Bằng chứng:</strong> {phase.evidence}
            </p>
          </Card>
        ))}
      </div>

      {/* 14-Lesson Library */}
      <section aria-label="Thư viện 14 bài học">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-[18px] font-bold text-[#20233E]">
            <BookOpen className="h-5 w-5 text-[#6445DC]" aria-hidden="true" />
            <span>Thư viện bài luyện ({filteredLessons.length})</span>
          </h2>
          {todayItem && (
            <span className="text-[13px] text-[#555B7A]">
              Bài đề xuất hôm nay: <strong>{todayItem.lessonTitle}</strong>
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredLessons.map((lesson) => {
            const isToday = lesson.id === activeLessonId;
            const todayMask = data.lessonProgressById[lesson.id] ?? 0;
            const practiced = completedLessonsSet.has(lesson.id) || todayMask > 0;
            return (
              <Card
                key={lesson.id}
                className={`flex flex-col justify-between p-5 ${
                  isToday ? 'border-[#6445DC] ring-1 ring-[#6445DC]/20' : ''
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-bold text-[#6E7491]">
                        {String(lesson.orderIndex).padStart(2, '0')}
                      </span>
                      <TopicBadge topic={lesson.topic} />
                    </div>
                    {todayMask === 15 ? (
                      <StatusPill status="done" label="Đã học" />
                    ) : practiced ? (
                      <StatusPill status="due" label="Đang luyện" />
                    ) : (
                      <StatusPill status="todo" label="Luyện tập" />
                    )}
                  </div>
                  <h3 className="mt-2.5 text-[18px] font-bold text-[#20233E]">{lesson.title}</h3>
                  <p className="mt-1 text-[14px] text-[#555B7A]">
                    {lesson.sentenceCount} câu · Đề nói: <em>{lesson.speakingPrompt}</em>
                  </p>
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  <Button
                    variant={isToday ? 'primary' : 'secondary'}
                    onClick={() => onSelectLesson(lesson)}
                    className="flex-1"
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    <span>{isToday ? 'Học bài này' : 'Mở bài'}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => onStartReview(lesson)}
                    aria-label={`Ôn lại bài ${lesson.title} bằng câu hỏi biến thể`}
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    <span>Ôn</span>
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      </section>

      {/* 84-day schedule explorer */}
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-[18px] font-bold text-[#20233E]">Lịch chi tiết 84 ngày</h2>
            <p className="text-[14px] text-[#555B7A]">
              Từ ngày {data.profile.startDate}. Các ngày 15–84 được gắn nhãn <strong>Ôn lại</strong> rõ ràng.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Chọn tuần">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((w) => (
              <button
                key={w}
                type="button"
                role="tab"
                aria-selected={selectedWeek === w}
                onClick={() => setSelectedWeek(w)}
                className={`min-h-[38px] min-w-[40px] cursor-pointer rounded-lg border px-2 text-[13px] font-semibold ${
                  selectedWeek === w
                    ? 'border-[#6445DC] bg-[#6445DC] text-white'
                    : 'border-[#E5E7F2] bg-white text-[#20233E] hover:bg-[#F3F4FA]'
                }`}
              >
                T{w}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-[14px]">
            <thead>
              <tr className="border-b border-[#E5E7F2] text-[13px] text-[#555B7A]">
                <th className="py-2.5 pr-3 font-semibold">Ngày</th>
                <th className="py-2.5 pr-3 font-semibold">Bài học</th>
                <th className="py-2.5 pr-3 font-semibold">Tốc độ gợi ý</th>
                <th className="py-2.5 pr-3 font-semibold">Nhiệm vụ giai đoạn</th>
                <th className="py-2.5 font-semibold text-right">Hành động</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF0F7]">
              {weekDays.map((day) => {
                const lesson = data.lessons.find((l) => l.id === day.lessonId);
                const isToday = day.date === data.todayLocal;
                const progressRow = data.allProgressRows.find((r) => r.day === day.date);
                const isComplete = progressRow?.mask === 15;
                return (
                  <tr key={day.dayNumber} className={isToday ? 'bg-[#F4F1FE]' : ''}>
                    <td className="py-3 pr-3 whitespace-nowrap">
                      <div className="font-semibold text-[#20233E]">
                        Ngày {day.dayNumber} {isToday && <span className="text-[#6445DC]">(Hôm nay)</span>}
                      </div>
                      <div className="text-[12px] text-[#6E7491]">{day.date}</div>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-[#20233E]">{day.lessonTitle}</span>
                        <TopicBadge topic={day.lessonTopic} />
                        {day.isReviewCycle && (
                          <span className="rounded bg-[#FFF4E5] px-1.5 py-0.5 text-[11px] font-semibold text-[#9A4700]">
                            Ôn lại
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 pr-3 whitespace-nowrap font-medium text-[#20233E]">
                      {day.recommendedSpeed}
                    </td>
                    <td className="py-3 pr-3 text-[#555B7A]">
                      <div>{day.taskSummaryVi}</div>
                      {day.extraTimeNoteVi && (
                        <div className="mt-0.5 text-[12px] text-[#9A4700]">{day.extraTimeNoteVi}</div>
                      )}
                    </td>
                    <td className="py-3 text-right whitespace-nowrap">
                      {lesson && (
                        <div className="inline-flex items-center gap-2">
                          {isComplete && (
                            <CheckCircle2 className="h-4 w-4 text-[#0D9488]" aria-label="Đã hoàn thành ngày này" />
                          )}
                          <Button
                            variant="ghost"
                            onClick={() => (day.isReviewCycle ? onStartReview(lesson) : onSelectLesson(lesson))}
                            className="min-h-[38px] px-3 py-1 text-[13px]"
                          >
                            {day.isReviewCycle ? 'Ôn bài' : 'Mở bài'}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-4 rounded-xl bg-[#F7F8FC] p-3 text-[13px] text-[#555B7A]">
          Lưu ý minh bạch: Đây là bộ bài tự soạn gắn nhãn <strong>Luyện tập</strong>, không phải đề thi IELTS chính thức. Muốn đạt band tổng 6.0–7.0, bạn cần kết hợp thêm Reading và Writing.
        </p>
      </Card>
    </div>
  );
}
