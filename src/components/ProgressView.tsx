import { countCompletedSteps } from '@shared/bitmask';
import { formatShortDayVi } from '@shared/time';
import type { DashboardPayload } from '@shared/types';
import { Card, StatusPill } from './ui';

const FOCUS_LABELS: Record<string, string> = {
  rhythm: 'Nhịp và ngắt cụm',
  final_sounds: 'Độ rõ của âm cuối',
  own_idea: 'Diễn đạt ý riêng',
};

export function ProgressView({ data }: { data: DashboardPayload }) {
  const s = data.attemptsSummary;
  const hasAnyData = s.totalAttempts > 0 || data.allProgressRows.length > 0;

  const firstRate =
    s.firstTryGistTotal > 0 ? Math.round((s.firstTryGistCorrect / s.firstTryGistTotal) * 100) : null;
  const reviewRate =
    s.reviewGistTotal > 0 ? Math.round((s.reviewGistCorrect / s.reviewGistTotal) * 100) : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[26px] font-bold text-[#20233E]">Tiến độ học tập</h1>
        <p className="text-[15px] text-[#555B7A]">
          Chỉ thống kê dữ liệu thật đã ghi nhận. Không dựng thành tích giả và không suy ra điểm IELTS từ chuỗi ngày học.
        </p>
      </div>

      {/* Honest summary metrics */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card className="p-4 sm:p-5">
          <div className="text-[13px] font-medium text-[#555B7A]">Ngày đủ 4/4 bước</div>
          <div className="mt-1 text-[26px] font-bold text-[#20233E]">
            {data.streak.completedDaysTotal}
          </div>
          <div className="text-[12px] text-[#6E7491]">Chuỗi dài nhất: {data.streak.longest} ngày</div>
        </Card>

        <Card className="p-4 sm:p-5">
          <div className="text-[13px] font-medium text-[#555B7A]">Lượt nghe trọn đoạn</div>
          <div className="mt-1 text-[26px] font-bold text-[#20233E]">{s.totalListens}</div>
          <div className="text-[12px] text-[#6E7491]">Chỉ tính lượt không bị ngắt</div>
        </Card>

        <Card className="p-4 sm:p-5">
          <div className="text-[13px] font-medium text-[#555B7A]">Nghe ý chính lần đầu</div>
          <div className="mt-1 text-[26px] font-bold text-[#20233E]">
            {firstRate !== null ? `${firstRate}%` : 'Chưa đủ dữ liệu'}
          </div>
          <div className="text-[12px] text-[#6E7491]">
            {s.firstTryGistTotal > 0
              ? `${s.firstTryGistCorrect}/${s.firstTryGistTotal} đúng lượt đầu`
              : 'Chưa có lượt trả lời chính thức'}
          </div>
        </Card>

        <Card className="p-4 sm:p-5">
          <div className="text-[13px] font-medium text-[#555B7A]">WER nghe chép trung bình</div>
          <div className="mt-1 text-[26px] font-bold text-[#20233E]">
            {s.averageWerPercent !== null ? `${s.averageWerPercent}%` : 'Chưa đủ dữ liệu'}
          </div>
          <div className="text-[12px] text-[#6E7491]">
            {s.dictationCount > 0 ? `${s.dictationCount} bản chép đã nộp` : 'Chưa nộp bản chép nào'}
          </div>
        </Card>
      </div>

      {/* 7-day accessible bar chart with plain-language explanation */}
      <Card className="p-5 sm:p-6">
        <h2 className="text-[18px] font-bold text-[#20233E]">Mức hoàn thành 7 ngày gần nhất</h2>
        <p className="mt-1 text-[14px] text-[#555B7A]">
          Mỗi cột thể hiện số bước hoàn thành trên tổng 4 bước mỗi ngày (nghe, chép, shadowing, nói tự do).
        </p>

        <div className="mt-5 grid grid-cols-7 items-end gap-2 sm:gap-4" role="img" aria-label="Biểu đồ cột số bước hoàn thành trong 7 ngày gần nhất">
          {data.recentDays.map((row) => {
            const steps = countCompletedSteps(row.mask);
            const heightPct = Math.max(8, (steps / 4) * 100);
            const isComplete = steps === 4;
            const label = formatShortDayVi(row.day);
            return (
              <div key={row.day} className="flex flex-col items-center gap-2">
                <span className="text-[13px] font-semibold text-[#20233E]">{steps}/4</span>
                <div className="flex h-32 w-full max-w-[54px] items-end rounded-xl bg-[#F2F4FA] p-1">
                  <div
                    className={`w-full rounded-lg transition-all ${
                      steps === 0 ? 'bg-[#DCE0EE]' : isComplete ? 'bg-[#0D9488]' : 'bg-[#6445DC]'
                    }`}
                    style={{ height: `${heightPct}%` }}
                  />
                </div>
                <span className="text-[12px] font-medium text-[#555B7A]">{label.split(' ')[0]}</span>
              </div>
            );
          })}
        </div>
      </Card>

      {/* First vs Review + Missed Words + Speaking Focus */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="p-5 sm:p-6">
          <h2 className="text-[17px] font-bold text-[#20233E]">Kết quả lần đầu và lần ôn</h2>
          {s.firstTryGistTotal === 0 && s.reviewGistTotal === 0 ? (
            <p className="mt-3 rounded-xl bg-[#F7F8FC] p-4 text-[14px] text-[#555B7A]">
              Chưa đủ dữ liệu. Hãy hoàn thành Bước 1 (Nghe lấy ý chính) ở ít nhất một bài để thấy số liệu tách riêng.
            </p>
          ) : (
            <div className="mt-4 space-y-3 text-[15px]">
              <div className="flex items-center justify-between rounded-xl bg-[#F7F8FC] p-3.5">
                <span className="text-[#555B7A]">Lần đầu (không gợi ý)</span>
                <span className="font-bold text-[#20233E]">
                  {firstRate !== null ? `${firstRate}% (${s.firstTryGistCorrect}/${s.firstTryGistTotal})` : 'Chưa đủ dữ liệu'}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-[#F7F8FC] p-3.5">
                <span className="text-[#555B7A]">Câu hỏi biến thể (Ôn lại)</span>
                <span className="font-bold text-[#20233E]">
                  {reviewRate !== null ? `${reviewRate}% (${s.reviewGistCorrect}/${s.reviewGistTotal})` : 'Chưa đủ dữ liệu'}
                </span>
              </div>
            </div>
          )}

          <h3 className="mt-5 text-[15px] font-bold text-[#20233E]">Điểm tự đánh giá cần ưu tiên khi nói</h3>
          {s.speakingSelfReviews === 0 ? (
            <p className="mt-2 text-[14px] text-[#555B7A]">Chưa đủ dữ liệu tự đánh giá nói.</p>
          ) : (
            <ul className="mt-2 space-y-1.5 text-[14px] text-[#20233E]">
              {Object.entries(s.speakingFocusCounts).map(([key, count]) => (
                <li key={key} className="flex items-center justify-between rounded-lg bg-[#F7F8FC] px-3 py-2">
                  <span>{FOCUS_LABELS[key] ?? key}</span>
                  <span className="font-semibold text-[#6445DC]">{count} lần</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="text-[17px] font-bold text-[#20233E]">Từ hay bỏ sót / cần ôn lại</h2>
          {s.topMissedWords.length === 0 ? (
            <p className="mt-3 rounded-xl bg-[#F7F8FC] p-4 text-[14px] text-[#555B7A]">
              Chưa đủ dữ liệu. Sau khi nộp bản nghe chép chính tả, các từ thiếu hoặc bị thay thế sẽ xuất hiện ở đây.
            </p>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {s.topMissedWords.map((item) => (
                <span
                  key={item.word}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#F6C0C9] bg-[#FDECEF] px-3 py-1.5 text-[14px] font-semibold text-[#9E142C]"
                >
                  <span>{item.word}</span>
                  <span className="rounded bg-white/80 px-1.5 text-[12px]">{item.count}×</span>
                </span>
              ))}
            </div>
          )}
          <p className="mt-3 text-[13px] text-[#555B7A]">
            Ghi chú: Dữ liệu này lấy từ bản gõ nghe chép; không tự quy kết là lỗi phát âm.
          </p>
        </Card>
      </div>

      {/* Daily history table */}
      <Card className="p-5 sm:p-6">
        <h2 className="text-[18px] font-bold text-[#20233E]">Lịch sử theo ngày</h2>
        {!hasAnyData ? (
          <p className="mt-3 rounded-xl bg-[#F7F8FC] p-4 text-[14px] text-[#555B7A]">
            Chưa đủ dữ liệu. Hoàn thành bước học đầu tiên ở mục <strong>Hôm nay</strong> để bắt đầu ghi lịch sử.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[480px] border-collapse text-left text-[14px]">
              <thead>
                <tr className="border-b border-[#E5E7F2] text-[13px] text-[#555B7A]">
                  <th className="py-2.5 pr-4 font-semibold">Ngày địa phương</th>
                  <th className="py-2.5 pr-4 font-semibold">Số bước</th>
                  <th className="py-2.5 pr-4 font-semibold">Mask bit</th>
                  <th className="py-2.5 font-semibold">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F7]">
                {data.allProgressRows.map((row) => {
                  const cnt = countCompletedSteps(row.mask);
                  return (
                    <tr key={row.day}>
                      <td className="py-3 pr-4 font-medium text-[#20233E]">{row.day}</td>
                      <td className="py-3 pr-4 text-[#20233E]">{cnt}/4 bước</td>
                      <td className="py-3 pr-4 font-mono text-[13px] text-[#555B7A]">{row.mask}</td>
                      <td className="py-3">
                        <StatusPill
                          status={cnt === 4 ? 'done' : cnt > 0 ? 'due' : 'todo'}
                          label={cnt === 4 ? 'Hoàn thành' : cnt > 0 ? 'Một phần' : 'Chưa xong'}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="rounded-xl border border-[#DDD4FB] bg-[#F4F1FE] p-4 text-[14px] text-[#352087]">
        <strong>Ghi chú mục tiêu IELTS 6.0–7.0:</strong> EchoStep V1 tập trung xây thói quen <strong>Listening &amp; Speaking</strong> 20 phút/ngày. Không suy ra band tổng từ số ngày học, điểm chép hay bài tự đánh giá — bạn cần luyện thêm <strong>Reading</strong> và <strong>Writing</strong>.
      </div>
    </div>
  );
}
