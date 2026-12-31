import { useState } from 'react';
import {
  AudioWaveform,
  BookOpen,
  ChevronRight,
  Headphones,
  Keyboard,
  Lock,
  Mic,
  Play,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { countCompletedSteps, getNextIncompleteStep, hasStep } from '@shared/bitmask';
import { formatVietnameseDate } from '@shared/time';
import type { DashboardPayload, StepKey, SyncStatusState } from '@shared/types';
import type { CourseId, FoundationOverviewPayload } from '@shared/v3/types';
import { IS_STATIC_MODE } from '@/lib/api';
import { HeroIllustration } from './HeroIllustration';
import { ProgressRing } from './ProgressRing';
import { Button, Card, StatusPill } from './ui';

export function CourseSwitcherBar({
  activeCourseId,
  authoredCount,
  onSwitchCourse,
  onOpenIpa,
}: {
  activeCourseId: CourseId;
  authoredCount: number;
  onSwitchCourse: (courseId: CourseId) => void;
  onOpenIpa: () => void;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#DFD8FA] bg-white px-4 py-3 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-semibold text-[#555B7A]">Khóa đang học:</span>
        <button
          type="button"
          onClick={() => onSwitchCourse('foundation-180')}
          aria-pressed={activeCourseId === 'foundation-180'}
          className={`min-h-[38px] cursor-pointer rounded-xl border px-3.5 text-[13px] font-bold transition-colors ${
            activeCourseId === 'foundation-180'
              ? 'border-[#6445DC] bg-[#6445DC] text-white'
              : 'border-[#E5E7F2] bg-[#F7F8FC] text-[#20233E] hover:bg-[#EFEBFD]'
          }`}
        >
          V3 Foundation 180 ngày ({authoredCount}/180 đã mở)
        </button>
        <button
          type="button"
          onClick={() => onSwitchCourse('core-84')}
          aria-pressed={activeCourseId === 'core-84'}
          className={`min-h-[38px] cursor-pointer rounded-xl border px-3.5 text-[13px] font-bold transition-colors ${
            activeCourseId === 'core-84'
              ? 'border-[#6445DC] bg-[#6445DC] text-white'
              : 'border-[#E5E7F2] bg-[#F7F8FC] text-[#20233E] hover:bg-[#EFEBFD]'
          }`}
        >
          V1/V2 Lộ trình 84 ngày (14 bài gốc)
        </button>
      </div>

      <Button variant="ghost" onClick={onOpenIpa} className="min-h-[38px] px-3 py-1 text-[13px]">
        <BookOpen className="h-4 w-4 text-[#6445DC]" />
        <span>Bảng 44 âm IPA</span>
      </Button>
    </div>
  );
}

export function FoundationTodayView({
  dashboard,
  overview,
  syncStatus,
  onOpenDay,
  onChangeCurrentDay,
  onOpenDiagnostic,
  onOpenIpa,
}: {
  dashboard: DashboardPayload;
  overview: FoundationOverviewPayload;
  syncStatus: SyncStatusState;
  onOpenDay: (dayId: string, step?: StepKey) => void;
  onChangeCurrentDay: (dayId: string) => void;
  onOpenDiagnostic: () => void;
  onOpenIpa: () => void;
}) {
  const currentSlot =
    overview.manifest.find((m) => m.dayId === overview.currentDayId && m.authored) ??
    overview.manifest[0];
  const dayProg = overview.dayProgressById[currentSlot.dayId];
  const dayMask = dayProg?.mask ?? 0;
  const completedSteps = countCompletedSteps(dayMask);
  const nextStep = getNextIncompleteStep(dayMask) ?? dayProg?.lastStep ?? 'listen';
  const authoredSlots = overview.manifest.filter((m) => m.authored);
  const completedFoundationDays = Object.values(overview.dayProgressById).filter(
    (p) => p.mask === 15
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#20233E] sm:text-[28px]">
            Chào {dashboard.profile.displayName}
          </h1>
          <p className="text-[15px] text-[#555B7A]">
            {formatVietnameseDate(dashboard.todayLocal, dashboard.profile.timezone)} · Khóa{' '}
            <strong className="text-[#20233E]">Listening Foundation 180 ngày (v{overview.courseVersion})</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!syncStatus.online ? (
            <StatusPill status="warning" label="Đang ngoại tuyến" />
          ) : (
            <StatusPill
              status="done"
              label={IS_STATIC_MODE ? 'Lưu cục bộ (Pages — không đồng bộ server)' : 'Đã đồng bộ SQLite'}
            />
          )}
        </div>
      </div>

      {/* Optional Entry Diagnostic Banner on D001 */}
      {currentSlot.dayId === 'D001' && !overview.diagnosticA && (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#DDD4FB] bg-[#F4F1FE] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[14px] font-bold text-[#352087]">
              Bài đo đầu vào tùy chọn (Bộ A · 12 câu · ~10 phút)
            </p>
            <p className="text-[13px] text-[#555B7A]">
              Kiểm tra loa trước, có thể bỏ qua bất cứ lúc nào. Giúp gợi ý nhịp nghe 0.8× hay 1×, không tự xếp lớp hay bỏ qua ngày học.
            </p>
          </div>
          <Button variant="secondary" onClick={onOpenDiagnostic} className="shrink-0">
            <Sparkles className="h-4 w-4" />
            <span>Đo đầu vào hoặc bỏ qua</span>
          </Button>
        </div>
      )}

      {/* Due SRS Review items (only from real previously studied days!) */}
      {overview.srsDueItems.length > 0 && (
        <Card className="border-[#F9D6A4] bg-[#FFF9F0] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[14px] font-bold text-[#7A3800]">
                Hàng đợi ôn cách quãng hôm nay ({overview.srsDueItems.length} mục đến hạn)
              </p>
              <p className="text-[13px] text-[#9A4700]">
                {overview.srsDueItems
                  .slice(0, 3)
                  .map((s) => `${s.dayId} (${s.skillLabel}, chu kỳ ${s.intervalDays} ngày)`)
                  .join(' · ')}
              </p>
            </div>
            <Button
              variant="secondary"
              onClick={() => onOpenDay(overview.srsDueItems[0].dayId, 'listen')}
              className="text-[13px]"
            >
              <span>Ôn ngay {overview.srsDueItems[0].dayId}</span>
            </Button>
          </div>
        </Card>
      )}

      {/* 2:1 grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <aside className="order-1 space-y-5 lg:order-2">
          <Card className="p-5">
            <div className="flex items-center gap-4">
              <ProgressRing mask={dayMask} />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-[12px] font-bold uppercase tracking-wider text-[#6445DC]">
                  Tiến độ {currentSlot.dayId}
                </p>
                <p className="text-[18px] font-bold text-[#20233E]">
                  {completedSteps === 4
                    ? `Đã xong ${currentSlot.dayId}`
                    : completedSteps === 0
                      ? 'Sẵn sàng vào bài'
                      : `Đang học dở (${completedSteps}/4 bước)`}
                </p>
                <p className="text-[13px] text-[#555B7A]">
                  Nghỉ 1 hôm vẫn tiếp tục đúng {currentSlot.dayId}, không tự nhảy cóc.
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2">
              <Button onClick={() => onOpenDay(currentSlot.dayId, nextStep)} className="w-full">
                {completedSteps === 4 ? <RotateCcw className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                <span>
                  {completedSteps === 0
                    ? `Bắt đầu ${currentSlot.dayId}`
                    : completedSteps < 4
                      ? `Tiếp tục ${currentSlot.dayId}`
                      : `Ôn lại ${currentSlot.dayId}`}
                </span>
              </Button>
              <Button variant="ghost" onClick={onOpenIpa} className="w-full text-[14px]">
                <BookOpen className="h-4 w-4 text-[#6445DC]" />
                <span>Tra cứu 44 âm IPA ({overview.ipaCount} âm)</span>
              </Button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-[#E5E7F2] pt-4 text-[13px]">
              <div className="rounded-xl bg-[#F7F8FC] p-3">
                <span className="text-[#555B7A]">Ngày V3 hoàn tất</span>
                <p className="mt-0.5 text-[18px] font-bold text-[#20233E]">
                  {completedFoundationDays}/{overview.authoredCount}
                </p>
              </div>
              <div className="rounded-xl bg-[#F7F8FC] p-3">
                <span className="text-[#555B7A]">Chuỗi ngày lịch</span>
                <p className="mt-0.5 text-[18px] font-bold text-[#20233E]">
                  {dashboard.streak.current} ngày
                </p>
              </div>
            </div>
          </Card>
        </aside>

        <div className="order-2 space-y-5 lg:order-1 lg:col-span-2">
          <section className="relative overflow-hidden rounded-[22px] border border-[#DFD8FA] bg-gradient-to-br from-[#F3F0FD] via-[#F7F5FE] to-white shadow-xs">
            <div className="pointer-events-none absolute inset-y-0 right-0 hidden w-[54%] sm:block">
              <HeroIllustration className="h-full w-full" />
              <div className="absolute inset-0 bg-gradient-to-r from-[#F4F1FD] via-[#F4F1FD]/65 to-transparent" />
            </div>

            <div className="relative z-10 space-y-3 p-6 sm:p-7">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-lg bg-[#6445DC] px-2.5 py-0.5 text-[12px] font-bold text-white">
                  {currentSlot.dayId}
                </span>
                <span className="text-[12px] font-bold uppercase tracking-wider text-[#6445DC]">
                  {currentSlot.stageLabelVi}
                </span>
              </div>
              <h2 className="max-w-lg text-[26px] font-bold tracking-tight text-[#20233E] sm:text-[32px]">
                {currentSlot.skillTitleVi}
              </h2>
              <p className="max-w-md text-[15px] text-[#4C516D]">
                Ngữ liệu trọng tâm: <strong>{currentSlot.targetPreview}</strong>
                <br />
                <span className="text-[13px] text-[#6E7491]">
                  Dành cho người mất gốc Listening · Nghe trước khi nhìn chữ · Không dùng điểm phát âm giả.
                </span>
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Button onClick={() => onOpenDay(currentSlot.dayId, nextStep)}>
                  <Play className="h-4 w-4" />
                  <span>{completedSteps === 0 ? 'Vào bài học' : 'Học tiếp đúng chỗ'}</span>
                </Button>

                <label className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#DFD8FA] bg-white/90 px-3 text-[14px]">
                  <span className="text-[#555B7A]">Chọn ngày:</span>
                  <select
                    aria-label="Chọn ngày học Foundation"
                    value={currentSlot.dayId}
                    onChange={(e) => onChangeCurrentDay(e.target.value)}
                    className="max-w-[210px] cursor-pointer truncate bg-transparent font-semibold text-[#20233E] outline-none"
                  >
                    {authoredSlots.map((s) => (
                      <option key={s.dayId} value={s.dayId}>
                        {s.dayId} · {s.skillTitleVi}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </section>

          {/* 4 Tasks of THIS dayId */}
          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
              <div>
                <h3 className="text-[18px] font-bold text-[#20233E]">
                  4 nhiệm vụ cốt lõi của {currentSlot.dayId}
                </h3>
                <p className="text-[13px] text-[#555B7A]">
                  Chỉ đánh dấu xong {currentSlot.dayId} khi hoàn thành đủ cả 4 bước của chính ngày này.
                </p>
              </div>
              <span className="text-[13px] font-semibold text-[#6445DC]">{completedSteps}/4 bước</span>
            </div>

            <div className="divide-y divide-[#EEF0F7]">
              {(
                [
                  ['listen', 'Nghe trước & Nhận diện âm', 'Ẩn chữ lượt đầu, có "Chưa nghe ra" & "Không phát được".', Headphones],
                  ['dictation', 'Gỡ chỗ khó & Nghe chép từ/cụm', 'Tách từ → cụm → câu, điền từ đúng thứ tự.', Keyboard],
                  ['shadowing', 'Nhắc sau quãng dừng & Shadowing', 'Tập sửa 1 điểm mỗi lượt, thu âm RAM tùy chọn.', AudioWaveform],
                  ['speaking', 'Tự nói & Kiểm tra chuyển giao', 'Tự nói câu ngắn và làm bài chuyển giao ngữ cảnh mới.', Mic],
                ] as const
              ).map(([stepKey, title, desc, Icon], idx) => {
                const done = hasStep(dayMask, stepKey);
                const isNext = !done && nextStep === stepKey;
                return (
                  <div
                    key={stepKey}
                    className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                          done
                            ? 'bg-[#E6F7F5] text-[#0D9488]'
                            : isNext
                              ? 'bg-[#EFEBFD] text-[#6445DC]'
                              : 'bg-[#F3F4FA] text-[#555B7A]'
                        }`}
                      >
                        <Icon className="h-5 w-5" />
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[15px] font-semibold text-[#20233E]">
                            {idx + 1}. {title}
                          </span>
                          <StatusPill
                            status={done ? 'done' : isNext ? 'due' : 'todo'}
                            label={done ? 'Hoàn thành' : isNext ? 'Đang tới' : 'Chưa làm'}
                          />
                        </div>
                        <p className="text-[13px] text-[#555B7A]">{desc}</p>
                      </div>
                    </div>
                    <Button
                      variant={done ? 'ghost' : isNext ? 'primary' : 'secondary'}
                      onClick={() => onOpenDay(currentSlot.dayId, stepKey)}
                      className="shrink-0 sm:min-w-[110px]"
                    >
                      <span>{done ? 'Xem lại' : 'Mở'}</span>
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function FoundationRoadmapView({
  overview,
  onOpenDay,
  onOpenDiagnostic,
  onOpenIpa,
}: {
  overview: FoundationOverviewPayload;
  onOpenDay: (dayId: string) => void;
  onOpenDiagnostic: () => void;
  onOpenIpa: () => void;
}) {
  const [selectedWave, setSelectedWave] = useState<number>(() => {
    const cur = overview.manifest.find((m) => m.dayId === overview.currentDayId);
    return cur?.wave ?? 1;
  });
  const waveSlots = overview.manifest.filter((m) => m.wave === selectedWave);
  const authoredIds = overview.manifest.filter((m) => m.authored).map((m) => m.dayId);
  const lastAuthoredId = authoredIds[authoredIds.length - 1] ?? 'D001';
  const waveDefs: Array<[number, string]> = [
    [1, 'Đợt 01 (D001–D014)'],
    [2, 'Đợt 02 (D015–D028)'],
    [3, 'Đợt 03 (D029–D049)'],
    [4, 'Đợt 04 (D050–D070)'],
    [5, 'Đợt 05 (D071–D100)'],
    [6, 'Đợt 06 (D101–D130)'],
    [7, 'Đợt 07 (D131–D160)'],
    [8, 'Đợt 08 (D161–D180)'],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[26px] font-bold text-[#20233E]">
            Lộ trình Listening Foundation 180 ngày
          </h1>
          <p className="text-[15px] text-[#555B7A]">
            8 đợt tích lũy (14 + 14 + 21 + 21 + 30 + 30 + 30 + 20 = 180 ngày). Hiện đã biên soạn và mở{' '}
            <strong>{overview.authoredCount}/180 ngày (D001–{lastAuthoredId})</strong>; không dùng vòng lặp 14 bài để lấp lịch.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={onOpenDiagnostic} className="text-[13px]">
            <span>Đo đầu vào Bộ A</span>
          </Button>
          <Button variant="ghost" onClick={onOpenIpa} className="text-[13px]">
            <BookOpen className="h-4 w-4" />
            <span>Bảng 44 IPA</span>
          </Button>
        </div>
      </div>

      {/* Wave tabs 1..8 */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Chọn đợt học 01 đến 08">
        {waveDefs.map(([w, baseLabel]) => {
          const isOpen = overview.manifest.some((m) => m.wave === w && m.authored);
          const label = isOpen ? `${baseLabel} · Mở` : baseLabel;
          return (
            <button
              key={w}
              type="button"
              role="tab"
              aria-selected={selectedWave === w}
              onClick={() => setSelectedWave(w)}
              className={`min-h-[40px] cursor-pointer rounded-xl border px-3.5 text-[13px] font-semibold ${
                selectedWave === w
                  ? 'border-[#6445DC] bg-[#6445DC] text-white'
                  : 'border-[#E5E7F2] bg-white text-[#20233E] hover:bg-[#F3F4FA]'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {waveSlots.map((slot) => {
          const prog = overview.dayProgressById[slot.dayId];
          const mask = prog?.mask ?? 0;
          const stepsDone = countCompletedSteps(mask);
          const isCurrent = slot.dayId === overview.currentDayId;

          return (
            <Card
              key={slot.dayId}
              className={`flex flex-col justify-between p-5 ${
                isCurrent ? 'border-[#6445DC] ring-1 ring-[#6445DC]/20' : ''
              } ${!slot.authored ? 'opacity-75' : ''}`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-lg bg-[#EFEBFD] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#4B2FC2]">
                    {slot.dayId}
                  </span>
                  {!slot.authored ? (
                    <StatusPill status="todo" label={`Chưa mở (Đợt 0${slot.wave})`} />
                  ) : mask === 15 ? (
                    <StatusPill status="done" label="Hoàn thành 4/4" />
                  ) : stepsDone > 0 ? (
                    <StatusPill status="due" label={`Đang dở ${stepsDone}/4`} />
                  ) : (
                    <StatusPill status="todo" label="Sẵn sàng" />
                  )}
                </div>

                <h2 className="mt-2.5 text-[17px] font-bold text-[#20233E]">{slot.skillTitleVi}</h2>
                <p className="mt-1 text-[14px] text-[#555B7A]">Ngữ liệu: {slot.targetPreview}</p>
              </div>

              <div className="mt-4">
                {slot.authored ? (
                  <Button
                    variant={isCurrent ? 'primary' : 'secondary'}
                    onClick={() => onOpenDay(slot.dayId)}
                    className="w-full"
                  >
                    <Play className="h-4 w-4" />
                    <span>{stepsDone > 0 && stepsDone < 4 ? `Học tiếp (${stepsDone}/4)` : `Mở ${slot.dayId}`}</span>
                  </Button>
                ) : (
                  <div className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E5E7F2] bg-[#F7F8FC] px-3 text-[13px] font-medium text-[#6E7491]">
                    <Lock className="h-4 w-4" />
                    <span>Mở ở Đợt 0{slot.wave}/08</span>
                  </div>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
