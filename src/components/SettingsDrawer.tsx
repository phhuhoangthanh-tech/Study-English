import { useState } from 'react';
import { Bell, X, CheckCircle2, AlertTriangle, ShieldCheck, Mic, Send } from 'lucide-react';
import type { DashboardPayload, Profile } from '@shared/types';
import {
  IS_STATIC_MODE,
  deletePushSubscriptionApi,
  previewDryRunReminder,
  savePushSubscriptionApi,
  updateProfileApi,
} from '@/lib/api';
import { Button, Card, StatusPill } from './ui';

const COMMON_TIMEZONES = [
  { id: 'Asia/Ho_Chi_Minh', label: 'Việt Nam (Asia/Ho_Chi_Minh)' },
  { id: 'Europe/Berlin', label: 'Châu Âu CET/CEST (Europe/Berlin)' },
  { id: 'Europe/Paris', label: 'Pháp (Europe/Paris)' },
  { id: 'Europe/Amsterdam', label: 'Hà Lan (Europe/Amsterdam)' },
  { id: 'Europe/London', label: 'Anh GMT/BST (Europe/London)' },
  { id: 'Europe/Stockholm', label: 'Thụy Điển (Europe/Stockholm)' },
];

export function SettingsDrawer({
  open,
  data,
  onClose,
  onProfileUpdated,
}: {
  open: boolean;
  data: DashboardPayload;
  onClose: () => void;
  onProfileUpdated: (profile: Profile) => void;
}) {
  const [displayName, setDisplayName] = useState(data.profile.displayName);
  const [timezone, setTimezone] = useState(data.profile.timezone);
  const [channel, setChannel] = useState(data.profile.reminderChannel);
  const [reminders, setReminders] = useState(data.profile.reminders);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dryRunResult, setDryRunResult] = useState<string | null>(null);
  const [pushMsg, setPushMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleSave = async () => {
    if (!displayName.trim()) {
      setErrorMsg('Tên hiển thị không được để trống.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setSaveMsg(null);
    try {
      const updated = await updateProfileApi({
        displayName: displayName.trim(),
        timezone,
        reminderChannel: channel,
        reminders,
      });
      onProfileUpdated(updated);
      setSaveMsg('Đã lưu cài đặt học tập và nhắc học.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không lưu được cài đặt.');
    } finally {
      setSaving(false);
    }
  };

  const handleDryRunTest = async (slot: '20:30' | '22:00' | '00:00') => {
    setDryRunResult(null);
    try {
      const res = await previewDryRunReminder(slot);
      if (res.decision.shouldSend && res.decision.message) {
        const stateNote = res.rowFound ? `đang lưu tiến độ (mask ${res.maskObserved})` : 'chưa ghi nhận bước nào hôm nay';
        setDryRunResult(
          `Xem trước nhắc học ${slot} (${stateNote} · không gửi thật): “${res.decision.message}”`
        );
      } else {
        setDryRunResult(
          `Xem trước nhắc học ${slot}: Im lặng (lý do: ${res.decision.skipReason ?? 'skipped'}).`
        );
      }
    } catch (err) {
      setDryRunResult(err instanceof Error ? err.message : 'Không thử được nhắc học.');
    }
  };

  const handleEnableWebPush = async () => {
    setPushMsg(null);
    if (!data.pushStatus.configured || !data.pushStatus.publicKey) {
      setPushMsg('Chưa kết nối: máy chủ chưa cấu hình khóa VAPID (xem .env.example & README).');
      return;
    }
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      setPushMsg('Trình duyệt này không hỗ trợ Web Push.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      setPushMsg('Bạn chưa cấp quyền thông báo. Hệ thống sẽ chỉ hiển thị nhắc trong ứng dụng.');
      return;
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: data.pushStatus.publicKey,
      });
      await savePushSubscriptionApi(sub.toJSON());
      setChannel('web_push');
      setPushMsg('Đã đăng ký thiết bị nhận Web Push (chờ nhà cung cấp khi không ở dry-run).');
    } catch (err) {
      setPushMsg(err instanceof Error ? err.message : 'Không đăng ký được Web Push.');
    }
  };

  const handleDisableWebPush = async () => {
    await deletePushSubscriptionApi();
    setChannel('in_app');
    setPushMsg('Đã hủy đăng ký Web Push trên máy chủ.');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#20233E]/35 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
    >
      <div className="h-full w-full max-w-lg overflow-y-auto bg-[#F7F8FC] p-5 shadow-2xl sm:p-6">
        <div className="flex items-center justify-between pb-4">
          <div className="flex items-center gap-2">
            <Bell className="h-5 w-5 text-[#6445DC]" aria-hidden="true" />
            <h2 id="settings-title" className="text-[20px] font-bold text-[#20233E]">
              Cài đặt &amp; Nhắc học
            </h2>
          </div>
          <Button variant="ghost" onClick={onClose} aria-label="Đóng cài đặt">
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        <div className="space-y-4">
          {/* Profile & timezone */}
          <Card className="space-y-3 p-4 sm:p-5">
            <h3 className="text-[16px] font-bold text-[#20233E]">Hồ sơ người học</h3>
            <div>
              <label htmlFor="profile-name" className="mb-1 block text-[14px] font-medium text-[#20233E]">
                Tên hiển thị
              </label>
              <input
                id="profile-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-[#D9DCEB] bg-white px-3.5 text-[15px] text-[#20233E]"
              />
            </div>

            <div>
              <label htmlFor="profile-tz" className="mb-1 block text-[14px] font-medium text-[#20233E]">
                Múi giờ (IANA, hỗ trợ đổi giờ mùa hè châu Âu)
              </label>
              <select
                id="profile-tz"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-[#D9DCEB] bg-white px-3 text-[15px] text-[#20233E]"
              >
                {COMMON_TIMEZONES.map((tz) => (
                  <option key={tz.id} value={tz.id}>
                    {tz.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[12px] text-[#6E7491]">
                Đổi múi giờ không viết lại các ngày lịch sử đã lưu trước đây.
              </p>
            </div>
          </Card>

          {/* Reminder slots */}
          <Card className="space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[16px] font-bold text-[#20233E]">Mốc nhắc học tự động</h3>
              {data.pushStatus.configured ? (
                <StatusPill status="done" label={data.pushStatus.dryRun ? 'VAPID OK (Dry-run)' : 'Web Push sẵn sàng'} />
              ) : (
                <StatusPill status="due" label="Chưa kết nối Push" />
              )}
            </div>

            <div className="space-y-2.5 text-[14px]">
              <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border border-[#E5E7F2] bg-[#F7F8FC] px-3.5">
                <span>
                  <strong>20:30</strong> · Nhắc bắt đầu (3 phút nghe nếu chưa học)
                </span>
                <input
                  type="checkbox"
                  checked={reminders.eveningFirst.enabled}
                  onChange={(e) =>
                    setReminders((r) => ({
                      ...r,
                      eveningFirst: { ...r.eveningFirst, enabled: e.target.checked },
                    }))
                  }
                  className="h-4 w-4 accent-[#6445DC]"
                />
              </label>

              <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border border-[#E5E7F2] bg-[#F7F8FC] px-3.5">
                <span>
                  <strong>22:00</strong> · Cảnh báo sắp hết ngày (nếu còn thiếu)
                </span>
                <input
                  type="checkbox"
                  checked={reminders.eveningLast.enabled}
                  onChange={(e) =>
                    setReminders((r) => ({
                      ...r,
                      eveningLast: { ...r.eveningLast, enabled: e.target.checked },
                    }))
                  }
                  className="h-4 w-4 accent-[#6445DC]"
                />
              </label>

              <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border border-[#E5E7F2] bg-[#F7F8FC] px-3.5">
                <span>
                  <strong>00:00</strong> · Mở ngày mới, giữ nguyên lịch sử cũ
                </span>
                <input
                  type="checkbox"
                  checked={reminders.midnightRollover.enabled}
                  onChange={(e) =>
                    setReminders((r) => ({
                      ...r,
                      midnightRollover: { ...r.midnightRollover, enabled: e.target.checked },
                    }))
                  }
                  className="h-4 w-4 accent-[#6445DC]"
                />
              </label>
            </div>

            <div>
              <label htmlFor="reminder-channel" className="mb-1 block text-[14px] font-medium text-[#20233E]">
                Kênh nhắc
              </label>
              <select
                id="reminder-channel"
                value={channel}
                onChange={(e) => setChannel(e.target.value as Profile['reminderChannel'])}
                className="min-h-[44px] w-full rounded-xl border border-[#D9DCEB] bg-white px-3 text-[15px] text-[#20233E]"
              >
                <option value="in_app">Chỉ nhắc trong ứng dụng</option>
                <option value="web_push">Web Push (cần VAPID &amp; cấp quyền trình duyệt)</option>
                <option value="none">Tắt tất cả nhắc học</option>
              </select>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="secondary" onClick={handleEnableWebPush} className="text-[14px]">
                Bật Web Push
              </Button>
              {data.pushStatus.subscriptionCount > 0 && (
                <Button variant="ghost" onClick={handleDisableWebPush} className="text-[14px]">
                  Hủy Push
                </Button>
              )}
              <Button variant="ghost" onClick={() => handleDryRunTest('20:30')} className="text-[14px]">
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>Thử dry-run 20:30</span>
              </Button>
              <Button variant="ghost" onClick={() => handleDryRunTest('22:00')} className="text-[14px]">
                <span>Thử dry-run 22:00</span>
              </Button>
            </div>

            {pushMsg && <p className="rounded-lg bg-[#FFF4E5] p-2.5 text-[13px] text-[#7A3800]">{pushMsg}</p>}
            {dryRunResult && (
              <p className="rounded-lg bg-[#EFEBFD] p-2.5 text-[13px] text-[#352087]">{dryRunResult}</p>
            )}

            <p className="text-[12px] text-[#555B7A]">
              {IS_STATIC_MODE ? (
                <>
                  Đang chạy chế độ <strong>GitHub Pages (tĩnh)</strong>: tiến độ lưu trong{' '}
                  <code>localStorage</code> của trình duyệt này. Để có <strong>nhắc học tự động khi đóng tab</strong> và đồng bộ SQLite đa thiết bị, hãy chạy máy chủ Node.js (<code>npm start</code> hoặc Render/Railway).
                </>
              ) : (
                <>
                  Scheduler máy chủ: <strong>{data.pushStatus.schedulerActive ? `Đang chạy (${data.pushStatus.pollIntervalSeconds}s)` : 'Chỉ chạy ngoài (cron/CLI)'}</strong> ·
                  Chế độ: <strong>{data.pushStatus.dryRun ? 'Dry-run (không gửi thật)' : 'Gửi thật'}</strong>.
                  Nếu chưa cấu hình VAPID, thông báo đẩy ngoài tab sẽ ở trạng thái <strong>Chưa kết nối</strong>.
                </>
              )}
            </p>
          </Card>

          {/* Privacy & Mic info */}
          <Card className="space-y-2 p-4 sm:p-5">
            <h3 className="flex items-center gap-2 text-[16px] font-bold text-[#20233E]">
              <ShieldCheck className="h-5 w-5 text-[#0D9488]" aria-hidden="true" />
              <span>Quyền micro &amp; riêng tư</span>
            </h3>
            <p className="flex items-start gap-2 text-[14px] text-[#555B7A]">
              <Mic className="mt-0.5 h-4 w-4 shrink-0 text-[#6445DC]" aria-hidden="true" />
              <span>
                Bản ghi âm chỉ được tạo khi bạn chủ động bấm Ghi âm, nằm trong bộ nhớ trình duyệt (tối đa 120 giây) và tự động xóa khi đổi bước hoặc đóng phòng luyện. Không gửi âm thanh ra máy chủ bên ngoài trong V1.
              </span>
            </p>
          </Card>

          {/* Save status */}
          {errorMsg && (
            <div role="alert" className="flex items-center gap-2 rounded-xl bg-[#FDECEF] p-3 text-[14px] text-[#8E1428]">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}
          {saveMsg && (
            <div role="status" className="flex items-center gap-2 rounded-xl bg-[#E6F7F5] p-3 text-[14px] text-[#0B5A53]">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{saveMsg}</span>
            </div>
          )}

          <div className="flex gap-3 pt-1">
            <Button onClick={handleSave} disabled={saving} className="flex-1">
              {saving ? 'Đang lưu...' : 'Lưu cài đặt'}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Đóng
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
