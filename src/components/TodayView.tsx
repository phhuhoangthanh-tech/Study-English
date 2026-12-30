import {
  Headphones,
  Keyboard,
  AudioWaveform,
  Mic,
  Play,
  RotateCcw,
  Flame,
  CalendarClock,
  RefreshCw,
  ArrowRight,
  ChevronRight,
  Sparkles,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import {
  STEP_META,
  STEP_ORDER,
  countCompletedSteps,
  getNextIncompleteStep,
  getRemainingMinutes,
  hasStep,
} from '@shared/bitmask';
import { formatShortDayVi, formatVietnameseDate } from '@shared/time';
import type { DashboardPayload, PublicLesson, StepKey, SyncStatusState } from '@shared/types';
import { IS_STATIC_MODE } from '@/lib/api';
import { HeroIllustration } from './HeroIllustration';
import { ProgressRing } from './ProgressRing';
import { Button, Card, StatusPill, TopicBadge } from './ui';

const STEP_ICONS: Record<StepKey, typeof Headphones> = {
  listen: Headphones,
  dictation: Keyboard,
  shadowing: AudioWaveform,
  speaking: Mic,
};

export function TodayView({
  data,
  activeLesson,
  syncStatus,
  onStartStep,
  onChangeLesson,
  onRetrySync,
  onOpenSettings,
}: {
  data: DashboardPayload;
  activeLesson: PublicLesson;
  syncStatus: SyncStatusState;
  onStartStep: (step: StepKey, options?: { quickStart?: boolean }) => void;
  onChangeLesson: (lessonId: string) => void;
  onRetrySync: () => void;
  onOpenSettings: () => void;
}) {
  const mask = data.todayProgress.mask;
  const completedCount = countCompletedSteps(mask);
  const remainingMinutes = getRemainingMinutes(mask);
  const nextStep = getNextIncompleteStep(mask);
  const lessonMaskToday = data.lessonProgressById[activeLesson.id] ?? 0;

  const ctaLabel =
    completedCount === 0 ? 'Bắt đầu học' : completedCount < 4 ? 'Tiếp tục học' : 'Ôn lại bài';
  const CtaIcon = completedCount === 4 ? RotateCcw : Play;

  return (
    <div className="space-y-6">
      {/* Greeting & local date */}
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#20233E] sm:text-[28px]">
            Chào {data.profile.displayName}
          </h1>
          <p className="text-[15px] text-[#555B7A]">
            {formatVietnameseDate(data.todayLocal, data.profile.timezone)} · Múi giờ{' '}
            <span className="font-medium text-[#20233E]">{data.profile.timezone}</span>
          </p>
        </div>

        {/* Sync status chip */}
        <div className="flex flex-wrap items-center gap-2 pt-1 sm:pt-0">
          {!syncStatus.online ? (
            <StatusPill status="warning" label="Đang ngoại tuyến" />
          ) : syncStatus.pendingCount > 0 ? (
            <button
              type="button"
              onClick={onRetrySync}
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-full border border-[#F9D6A4] bg-[#FFF4E5] px-3 py-1 text-[13px] font-medium text-[#9A4700] hover:bg-[#FEE8C8]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncStatus.syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{syncStatus.pendingCount} thay đổi chưa đồng bộ · Thử lại</span>
            </button>
          ) : (
            <StatusPill
              status="done"
              label={IS_STATIC_MODE ? 'Lưu cục bộ (Pages)' : 'Đã đồng bộ'}
            />
          )}
        </div>
      </div>

      {/* In-app reminder banner if currently in reminder window and incomplete */}
      {data.inAppReminder && (
        <div
          role="status"
          className={`flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
            data.inAppReminder.severity === 'warning'
              ? 'border-[#F9D6A4] bg-[#FFF4E5] text-[#7A3800]'
              : 'border-[#D7CEF9] bg-[#F1EEFD] text-[#352087]'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <p className="text-[15px] leading-snug">{data.inAppReminder.message}</p>
          </div>
          <Button
            variant={data.inAppReminder.severity === 'warning' ? 'primary' : 'secondary'}
            onClick={() => onStartStep(nextStep ?? 'listen', { quickStart: completedCount === 0 })}
            className="shrink-0"
          >
            {completedCount === 0 ? 'Bắt đầu 3 phút' : 'Học tiếp'}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      )}

      {/* Main 2:1 desktop grid; mobile puts Goal+CTA near the top! */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Right column rendered FIRST on mobile (order-1 lg:order-2) so goal & quick resume stay near top */}
        <aside className="order-1 space-y-5 lg:order-2" aria-label="Mục tiêu và tiến độ hôm nay">
          <Card className="p-5">
            <div className="flex items-center gap-4">
              <ProgressRing mask={mask} />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-[13px] font-semibold uppercase tracking-wider text-[#6445DC]">
                  Mục tiêu hôm nay
                </p>
                <p className="text-[18px] font-bold text-[#20233E]">
                  {completedCount === 4
                    ? 'Hoàn thành trọn buổi'
                    : completedCount === 0
                      ? 'Sẵn sàng bắt đầu'
                      : `Còn khoảng ${remainingMinutes} phút`}
                </p>
                <p className="text-[14px] text-[#555B7A]">
                  {completedCount === 4
                    ? 'Bạn đã xong cả 4 bước hôm nay.'
                    : 'Chỉ cần xong 4 bước để giữ chuỗi ngày.'}
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2.5 sm:flex-row lg:flex-col">
              <Button
                onClick={() => onStartStep(nextStep ?? 'listen')}
                className="w-full"
              >
                <CtaIcon className="h-4 w-4" aria-hidden="true" />
                <span>{ctaLabel}</span>
              </Button>
              {completedCount === 0 && (
                <Button
                  variant="secondary"
                  onClick={() => onStartStep('listen', { quickStart: true })}
                  className="w-full"
                >
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>Bận? Nghe nhanh 3 phút</span>
                </Button>
              )}
            </div>

            {/* Key stats strip */}
            <div className="mt-5 grid grid-cols-2 gap-3 border-t border-[#E5E7F2] pt-4">
              <div className="rounded-xl bg-[#F7F8FC] p-3">
                <div className="flex items-center gap-1.5 text-[13px] text-[#555B7A]">
                  <Flame className="h-4 w-4 text-[#C25A00]" aria-hidden="true" />
                  <span>Chuỗi ngày</span>
                </div>
                <p className="mt-1 whitespace-nowrap text-[17px] font-bold text-[#20233E] sm:text-[19px]">
                  {data.streak.current} ngày
                </p>
                {data.streak.preservedFromYesterday && !data.streak.activeToday && (
                  <p className="text-[12px] text-[#9A4700]">Giữ từ hôm qua</p>
                )}
              </div>
              <div className="rounded-xl bg-[#F7F8FC] p-3">
                <div className="flex items-center gap-1.5 text-[13px] text-[#555B7A]">
                  <CalendarClock className="h-4 w-4 text-[#6445DC]" aria-hidden="true" />
                  <span>Nhắc học</span>
                </div>
                <p className="mt-1 whitespace-nowrap text-[17px] font-bold text-[#20233E] sm:text-[19px]">
                  {data.profile.reminders.eveningFirst.time} · {data.profile.reminders.eveningLast.time}
                </p>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="mt-0.5 cursor-pointer text-left text-[12px] font-medium text-[#6445DC] underline-offset-2 hover:underline"
                >
                  Hạn khuyến khích 22:00
                </button>
              </div>
            </div>
          </Card>

          {/* 7-day calendar strip */}
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-semibold text-[#20233E]">7 ngày gần nhất</h2>
              <span className="text-[13px] text-[#555B7A]">
                Tổng: {data.streak.completedDaysTotal} ngày đủ
              </span>
            </div>
            <div className="mt-3 grid grid-cols-7 gap-1.5">
              {data.recentDays.map((dayRow) => {
                const count = countCompletedSteps(dayRow.mask);
                const isToday = dayRow.day === data.todayLocal;
                const isDone = count === 4;
                const isPartial = count > 0 && count < 4;
                const shortLabel = formatShortDayVi(dayRow.day);
                return (
                  <div
                    key={dayRow.day}
                    className={`flex flex-col items-center rounded-xl border px-1 py-2 text-center ${
                      isToday
                        ? 'border-[#6445DC] bg-[#F4F1FE]'
                        : 'border-[#E5E7F2] bg-[#F7F8FC]'
                    }`}
                    aria-label={`${shortLabel}: ${count}/4 bước`}
                  >
                    <span className="text-[11px] font-medium text-[#555B7A]">
                      {shortLabel.split(' ')[0]}
                    </span>
                    <div
                      className={`mt-1.5 flex h-7 w-7 items-center justify-center rounded-full text-[12px] font-bold ${
                        isDone
                          ? 'bg-[#0D9488] text-white'
                          : isPartial
                            ? 'bg-[#FFF4E5] text-[#9A4700] ring-1 ring-[#F9D6A4]'
                            : 'bg-white text-[#6E7491] ring-1 ring-[#E5E7F2]'
                      }`}
                    >
                      {isDone ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : count}
                    </div>
                    <span className="mt-1 text-[10px] text-[#6E7491]">
                      {shortLabel.split(' ')[1]}
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-[#555B7A]">
              Lưu ý: Mục tiêu IELTS 6.0–7.0 cần luyện thêm <strong>Reading</strong> và{' '}
              <strong>Writing</strong>; ứng dụng không suy ra band từ chuỗi ngày học.
            </p>
          </Card>
        </aside>

        {/* Left column (2/3 width on desktop) */}
        <div className="order-2 space-y-5 lg:order-1 lg:col-span-2">
          {/* Hero Lesson Card with serene violet mountain-lake illustration */}
          <section
            aria-label="Bài học hôm nay"
            className="relative overflow-hidden rounded-[22px] border border-[#DFD8FA] bg-gradient-to-br from-[#F3F0FD] via-[#F7F5FE] to-[#FFFFFF] shadow-sm"
          >
            <div className="pointer-events-none absolute inset-y-0 right-0 hidden w-[56%] sm:block">
              <HeroIllustration className="h-full w-full" />
              <div className="absolute inset-0 bg-gradient-to-r from-[#F4F1FD] via-[#F4F1FD]/60 to-transparent" />
            </div>

            <div className="relative z-10 flex flex-col justify-between gap-4 p-6 sm:min-h-[228px] sm:p-7">
              <div className="max-w-md space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12px] font-bold uppercase tracking-wider text-[#6445DC]">
                    Bài học hôm nay
                  </span>
                  <TopicBadge topic={activeLesson.topic} />
                  {lessonMaskToday === 15 && <StatusPill status="done" label="Đã xong bài này" />}
                </div>
                <h2 className="text-[28px] font-bold tracking-tight text-[#20233E] sm:text-[34px]">
                  {activeLesson.title}
                </h2>
                <p className="text-[15px] text-[#4C516D]">
                  IELTS Listening &amp; Speaking · 20 phút · {activeLesson.sentenceCount} câu luyện
                  <br />
                  <span className="text-[13px] text-[#6E7491]">
                    Giọng đọc tổng hợp của thiết bị (có thể tải âm thanh riêng)
                  </span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  onClick={() => onStartStep(nextStep ?? 'listen')}
                  className="px-5"
                >
                  <CtaIcon className="h-4 w-4" aria-hidden="true" />
                  <span>{ctaLabel}</span>
                </Button>

                <label className="inline-flex min-h-[44px] max-w-full items-center gap-2 rounded-xl border border-[#DFD8FA] bg-white/90 px-3 text-[14px] text-[#20233E] backdrop-blur-sm">
                  <span className="shrink-0 whitespace-nowrap text-[#555B7A]">Đổi bài:</span>
                  <select
                    aria-label="Chọn bài học khác"
                    value={activeLesson.id}
                    onChange={(e) => onChangeLesson(e.target.value)}
                    className="min-w-0 max-w-[240px] cursor-pointer truncate whitespace-nowrap bg-transparent font-medium text-[#20233E] outline-none"
                  >
                    {data.lessons.map((l) => (
                      <option key={l.id} value={l.id}>
                        {String(l.orderIndex).padStart(2, '0')} · {l.title} ({l.topic})
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </section>

          {/* 4-Step Daily Mission List */}
          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
              <div>
                <h2 className="text-[18px] font-bold text-[#20233E]">Một buổi học 20 phút</h2>
                <p className="text-[14px] text-[#555B7A]">
                  Chỉ cộng tiến độ khi bạn bấm hoàn thành sau khi đủ điều kiện.
                </p>
              </div>
              <span className="text-[13px] font-medium text-[#555B7A]">
                {completedCount}/4 bước đã xong hôm nay
              </span>
            </div>

            <div className="divide-y divide-[#EEF0F7]">
              {STEP_ORDER.map((step, index) => {
                const meta = STEP_META[step];
                const Icon = STEP_ICONS[step];
                const done = hasStep(mask, step);
                const isNext = !done && nextStep === step;
                return (
                  <div
                    key={step}
                    className="flex flex-col gap-3 py-4 first:pt-2 last:pb-1 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-start gap-3.5">
                      <div
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                          done
                            ? 'bg-[#E6F7F5] text-[#0D9488]'
                            : isNext
                              ? 'bg-[#EFEBFD] text-[#6445DC]'
                              : 'bg-[#F3F4FA] text-[#555B7A]'
                        }`}
                      >
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-[16px] font-semibold text-[#20233E]">
                            {index + 1}. {meta.labelVi}
                          </h3>
                          <span className="text-[13px] text-[#6E7491]">{meta.minutes} phút</span>
                          <StatusPill
                            status={done ? 'done' : isNext ? 'due' : 'todo'}
                            label={done ? 'Hoàn thành' : isNext ? 'Tiếp theo' : 'Chưa làm'}
                          />
                        </div>
                        <p className="mt-0.5 text-[14px] text-[#555B7A]">{meta.summaryVi}</p>
                      </div>
                    </div>

                    <Button
                      variant={done ? 'ghost' : isNext ? 'primary' : 'secondary'}
                      onClick={() => onStartStep(step)}
                      className="shrink-0 sm:min-w-[116px]"
                    >
                      <span>{done ? 'Ôn lại' : 'Mở'}</span>
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Compact honest study note */}
          {syncStatus.lastError && (
            <div className="rounded-xl border border-[#F6C0C9] bg-[#FDECEF] px-4 py-3 text-[14px] text-[#8E1428]">
              Lỗi đồng bộ gần nhất: {syncStatus.lastError}. Bạn có thể bấm thử lại khi có mạng.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
