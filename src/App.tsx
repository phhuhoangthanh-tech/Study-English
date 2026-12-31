import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, CalendarDays, BarChart3, Home, WifiOff, RefreshCw } from 'lucide-react';
import { getLocalDateString } from '@shared/time';
import type { DashboardPayload, Profile, PublicLesson, StepKey, SyncStatusState } from '@shared/types';
import type { CourseId, FoundationOverviewPayload } from '@shared/v3/types';
import { createSyncChannel, fetchDashboard, flushOfflineQueue, updateProfileApi } from './lib/api';
import { fetchV3Overview, updateV3CourseApi } from './lib/v3-api';
import { loadQueue, loadUiState, saveUiState } from './lib/storage';
import { TodayView } from './components/TodayView';
import { RoadmapView } from './components/RoadmapView';
import { ProgressView } from './components/ProgressView';
import { PracticeRoom } from './components/PracticeRoom';
import {
  CourseSwitcherBar,
  FoundationRoadmapView,
  FoundationTodayView,
} from './components/FoundationCourseViews';
import { FoundationDayRoom } from './components/FoundationDayRoom';
import { DiagnosticModal } from './components/DiagnosticModal';
import { IpaChartModal } from './components/IpaChartModal';
import { SettingsDrawer } from './components/SettingsDrawer';
import { Button, Card } from './components/ui';

type TabKey = 'today' | 'roadmap' | 'progress';

export function App() {
  const initialUi = useMemo(() => loadUiState(), []);
  const [tab, setTab] = useState<TabKey>(initialUi.tab);
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [v3Overview, setV3Overview] = useState<FoundationOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ipaModalOpen, setIpaModalOpen] = useState(false);
  const [diagnosticModalOpen, setDiagnosticModalOpen] = useState(false);

  // V3 Foundation day room state (supports direct URL ?day=D001..D028)
  const [foundationRoom, setFoundationRoom] = useState<{
    dayId: string;
    step?: StepKey;
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const d = params.get('day');
    return d && /^D0(0[1-9]|1[0-9]|2[0-8])$/.test(d) ? { dayId: d } : null;
  });

  // Practice room state
  const [practiceState, setPracticeState] = useState<{
    lessonId: string;
    step: StepKey;
    localDayAtOpen: string;
    reviewMode?: boolean;
    quickStart?: boolean;
  } | null>(null);

  const [toast, setToast] = useState<{ text: string; kind: 'info' | 'warning' | 'success' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [syncStatus, setSyncStatus] = useState<SyncStatusState>({
    online: typeof navigator === 'undefined' ? true : navigator.onLine,
    pendingCount: loadQueue().length,
    syncing: false,
    lastSyncedAt: null,
    lastError: null,
  });

  const [localNowDay, setLocalNowDay] = useState<string | null>(null);
  const syncChannelRef = useRef<ReturnType<typeof createSyncChannel> | null>(null);

  const showToast = useCallback((text: string, kind: 'info' | 'warning' | 'success' = 'info') => {
    setToast({ text, kind });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  const refreshDashboard = useCallback(async () => {
    try {
      const [payload, v3] = await Promise.all([fetchDashboard(), fetchV3Overview()]);
      setData((prev) => {
        // Reject stale responses if an older fetch resolves after a newer progress version
        if (
          prev &&
          prev.todayLocal === payload.todayLocal &&
          prev.todayProgress.version > payload.todayProgress.version
        ) {
          return prev;
        }
        return payload;
      });
      const urlCourse =
        typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('course') : null;
      if (urlCourse === 'foundation-180' || urlCourse === 'core-84') {
        setV3Overview({ ...v3, activeCourseId: urlCourse });
      } else {
        setV3Overview(v3);
      }
      setLocalNowDay(payload.todayLocal);
      setLoadError(null);
      setSyncStatus((s) => ({
        ...s,
        lastSyncedAt: new Date().toISOString(),
        pendingCount: loadQueue().length,
      }));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Không tải được dữ liệu từ máy chủ.');
    } finally {
      setLoading(false);
    }
  }, []);

  const retrySync = useCallback(async () => {
    setSyncStatus((s) => ({ ...s, syncing: true }));
    const res = await flushOfflineQueue();
    setSyncStatus((s) => ({
      ...s,
      syncing: false,
      pendingCount: res.remaining,
      lastError: res.lastError,
      online: typeof navigator === 'undefined' ? true : navigator.onLine,
    }));
    if (res.synced > 0) {
      showToast(`Đã đồng bộ ${res.synced} thay đổi lên máy chủ.`, 'success');
      await refreshDashboard();
      syncChannelRef.current?.notify();
    }
  }, [refreshDashboard, showToast]);

  // Initial load + BroadcastChannel multi-tab sync + online/offline listeners
  useEffect(() => {
    refreshDashboard();
    const channel = createSyncChannel(() => {
      refreshDashboard();
    });
    syncChannelRef.current = channel;

    const handleOnline = () => {
      setSyncStatus((s) => ({ ...s, online: true }));
      retrySync();
    };
    const handleOffline = () => {
      setSyncStatus((s) => ({ ...s, online: false }));
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Flush any leftover offline ops on startup
    if (loadQueue().length > 0 && navigator.onLine) {
      retrySync();
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      channel.close();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [refreshDashboard, retrySync]);

  // Midnight rollover monitor (every 30s checks user's IANA local day)
  useEffect(() => {
    if (!data) return;
    const id = window.setInterval(() => {
      const latestDay = getLocalDateString(new Date(), data.profile.timezone);
      if (localNowDay && latestDay !== localNowDay) {
        setLocalNowDay(latestDay);
        showToast('Đã sang ngày học mới! Lịch sử cũ vẫn được giữ nguyên.', 'info');
        refreshDashboard();
      }
    }, 30_000);
    return () => window.clearInterval(id);
  }, [data, localNowDay, refreshDashboard, showToast]);

  useEffect(() => {
    saveUiState({ tab });
  }, [tab]);

  const activeLesson: PublicLesson | null = useMemo(() => {
    if (!data) return null;
    const byUrl = new URLSearchParams(window.location.search).get('lesson');
    const wanted = byUrl || data.profile.currentLessonId || initialUi.lessonId;
    if (wanted) {
      const found = data.lessons.find((l) => l.id === wanted);
      if (found) return found;
    }
    const todaySchedule = data.schedule.find((s) => s.date === data.todayLocal);
    if (todaySchedule) {
      const found = data.lessons.find((l) => l.id === todaySchedule.lessonId);
      if (found) return found;
    }
    return data.lessons[0] ?? null;
  }, [data, initialUi.lessonId]);

  const handleChangeLesson = async (lessonId: string) => {
    if (!data) return;
    saveUiState({ lessonId });
    setData((prev) =>
      prev ? { ...prev, profile: { ...prev.profile, currentLessonId: lessonId } } : prev
    );
    try {
      await updateProfileApi({ currentLessonId: lessonId });
    } catch {
      // Keep selection locally even if offline
    }
  };

  const handleStartPractice = (
    lesson: PublicLesson,
    step: StepKey,
    opts?: { reviewMode?: boolean; quickStart?: boolean }
  ) => {
    if (!data) return;
    saveUiState({ lessonId: lesson.id, step });
    setPracticeState({
      lessonId: lesson.id,
      step,
      localDayAtOpen: localNowDay ?? data.todayLocal,
      reviewMode: opts?.reviewMode,
      quickStart: opts?.quickStart,
    });
  };

  const handleStepCompleted = (payload: {
    mask: number;
    lessonProgressById: Record<string, number>;
    queued: boolean;
    message: string;
  }) => {
    showToast(payload.message, 'success');
    setData((prev) =>
      prev
        ? {
            ...prev,
            todayProgress: {
              ...prev.todayProgress,
              mask: prev.todayProgress.mask | payload.mask,
              version: prev.todayProgress.version + 1,
            },
            lessonProgressById: payload.lessonProgressById,
          }
        : prev
    );
    setSyncStatus((s) => ({ ...s, pendingCount: loadQueue().length }));
    syncChannelRef.current?.notify();
    refreshDashboard();
  };

  const handleProfileUpdated = (profile: Profile) => {
    setData((prev) => (prev ? { ...prev, profile } : prev));
    refreshDashboard();
  };

  const handleSwitchCourse = async (courseId: CourseId) => {
    setPracticeState(null);
    setFoundationRoom(null);
    setV3Overview((prev) => (prev ? { ...prev, activeCourseId: courseId } : prev));
    try {
      const next = await updateV3CourseApi({ activeCourseId: courseId });
      setV3Overview(next);
      syncChannelRef.current?.notify();
    } catch {
      // Keep optimistic state if offline
    }
  };

  const handleOpenFoundationDay = async (dayId: string, step?: StepKey) => {
    setPracticeState(null);
    setFoundationRoom({ dayId, step });
    try {
      const next = await updateV3CourseApi({ activeCourseId: 'foundation-180', currentDayId: dayId });
      setV3Overview(next);
    } catch {}
  };

  const handleChangeFoundationCurrentDay = async (dayId: string) => {
    setV3Overview((prev) => (prev ? { ...prev, currentDayId: dayId } : prev));
    try {
      const next = await updateV3CourseApi({ currentDayId: dayId });
      setV3Overview(next);
    } catch {}
  };

  const practiceLesson = useMemo(() => {
    if (!data || !practiceState) return null;
    return data.lessons.find((l) => l.id === practiceState.lessonId) ?? null;
  }, [data, practiceState]);

  return (
    <div className="min-h-dvh bg-[#F7F8FC] text-[#20233E]">
      <a href="#main-content" className="es-skip-link">
        Chuyển tới nội dung chính
      </a>

      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[#E5E7F2] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-[68px] max-w-[1120px] items-center justify-between gap-2 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => {
              setPracticeState(null);
              setFoundationRoom(null);
              setTab('today');
            }}
            className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-left"
            aria-label="EchoStep — Về trang Hôm nay"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#6445DC] text-white shadow-sm">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M5 14v-4m4.5 7V7m4.5 9V8m4.5 5v-2"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <span className="text-[19px] font-bold tracking-tight text-[#20233E]">
              Echo<span className="text-[#6445DC]">Step</span>
            </span>
          </button>

          {/* Desktop nav */}
          <nav aria-label="Điều hướng chính" className="hidden items-center gap-1 sm:flex">
            {(
              [
                ['today', 'Hôm nay', Home],
                ['roadmap', 'Lộ trình', CalendarDays],
                ['progress', 'Tiến độ', BarChart3],
              ] as const
            ).map(([key, label, Icon]) => {
              const active = !practiceState && !foundationRoom && tab === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    setPracticeState(null);
                    setFoundationRoom(null);
                    setTab(key);
                  }}
                  className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl px-4 text-[15px] font-semibold transition-colors ${
                    active
                      ? 'bg-[#EFEBFD] text-[#4B2FC2]'
                      : 'text-[#555B7A] hover:bg-[#F3F4FA] hover:text-[#20233E]'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Bell button -> Settings & Reminders */}
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Mở cài đặt nhắc học"
            className="relative inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-xl border border-[#E5E7F2] bg-white text-[#20233E] hover:bg-[#EFEBFD]"
          >
            <Bell className="h-5 w-5" aria-hidden="true" />
            {data?.inAppReminder && (
              <span
                className="absolute right-2.5 top-2.5 h-2.5 w-2.5 rounded-full bg-[#C25A00] ring-2 ring-white"
                aria-hidden="true"
              />
            )}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main id="main-content" className="mx-auto max-w-[1120px] px-4 pb-28 pt-6 sm:px-6 sm:pb-12">
        {loading && !data ? (
          <Card className="p-8 text-center">
            <p className="text-[16px] font-medium text-[#555B7A]">Đang tải dữ liệu học tập...</p>
          </Card>
        ) : loadError && !data ? (
          <Card className="space-y-4 p-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#FDECEF] text-[#B31934]">
              <WifiOff className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-[20px] font-bold text-[#20233E]">Không tải được dữ liệu</h1>
            <p className="mx-auto max-w-md text-[15px] text-[#555B7A]">{loadError}</p>
            <div>
              <Button onClick={refreshDashboard}>
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Thử tải lại</span>
              </Button>
            </div>
          </Card>
        ) : data && activeLesson && v3Overview ? (
          foundationRoom ? (
            <FoundationDayRoom
              dayId={foundationRoom.dayId}
              initialStep={foundationRoom.step}
              overview={v3Overview}
              onChangeDay={(nextId) => handleOpenFoundationDay(nextId, 'listen')}
              onOpenIpa={() => setIpaModalOpen(true)}
              onOpenDiagnostic={() => setDiagnosticModalOpen(true)}
              onOverviewUpdated={(ov) => {
                setV3Overview(ov);
                syncChannelRef.current?.notify();
                refreshDashboard();
              }}
              onClose={() => {
                setFoundationRoom(null);
                if (typeof window !== 'undefined' && window.location.search.includes('day=')) {
                  const u = new URL(window.location.href);
                  u.searchParams.delete('day');
                  window.history.replaceState(null, '', u.pathname + u.search);
                }
                refreshDashboard();
              }}
              onToast={showToast}
            />
          ) : practiceState && practiceLesson ? (
            <PracticeRoom
              lesson={practiceLesson}
              initialStep={practiceState.step}
              localDayAtOpen={practiceState.localDayAtOpen}
              currentLocalDay={localNowDay ?? data.todayLocal}
              todayMask={data.todayProgress.mask}
              reviewMode={practiceState.reviewMode}
              quickStart={practiceState.quickStart}
              onClose={() => {
                setPracticeState(null);
                refreshDashboard();
              }}
              onStepCompleted={handleStepCompleted}
              onToast={showToast}
            />
          ) : (
            <>
              <CourseSwitcherBar
                activeCourseId={v3Overview.activeCourseId}
                authoredCount={v3Overview.authoredCount}
                onSwitchCourse={handleSwitchCourse}
                onOpenIpa={() => setIpaModalOpen(true)}
              />

              {tab === 'today' ? (
                v3Overview.activeCourseId === 'foundation-180' ? (
                  <FoundationTodayView
                    dashboard={data}
                    overview={v3Overview}
                    syncStatus={syncStatus}
                    onOpenDay={handleOpenFoundationDay}
                    onChangeCurrentDay={handleChangeFoundationCurrentDay}
                    onOpenDiagnostic={() => setDiagnosticModalOpen(true)}
                    onOpenIpa={() => setIpaModalOpen(true)}
                  />
                ) : (
                  <TodayView
                    data={data}
                    activeLesson={activeLesson}
                    syncStatus={syncStatus}
                    onStartStep={(step, opts) =>
                      handleStartPractice(activeLesson, step, { quickStart: opts?.quickStart })
                    }
                    onChangeLesson={handleChangeLesson}
                    onRetrySync={retrySync}
                    onOpenSettings={() => setSettingsOpen(true)}
                  />
                )
              ) : tab === 'roadmap' ? (
                v3Overview.activeCourseId === 'foundation-180' ? (
                  <FoundationRoadmapView
                    overview={v3Overview}
                    onOpenDay={(dayId) => handleOpenFoundationDay(dayId)}
                    onOpenDiagnostic={() => setDiagnosticModalOpen(true)}
                    onOpenIpa={() => setIpaModalOpen(true)}
                  />
                ) : (
                  <RoadmapView
                    data={data}
                    activeLessonId={activeLesson.id}
                    onSelectLesson={(lesson) => {
                      handleChangeLesson(lesson.id);
                      handleStartPractice(lesson, 'listen');
                    }}
                    onStartReview={(lesson) => {
                      handleChangeLesson(lesson.id);
                      handleStartPractice(lesson, 'listen', { reviewMode: true });
                    }}
                  />
                )
              ) : (
                <ProgressView data={data} />
              )}
            </>
          )
        ) : null}
      </main>

      {/* Mobile bottom navigation bar (44px+ touch targets, no horizontal overflow) */}
      <nav
        aria-label="Điều hướng di động"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E5E7F2] bg-white/95 backdrop-blur-sm sm:hidden"
      >
        <div className="grid grid-cols-3 px-2 py-1.5">
          {(
            [
              ['today', 'Hôm nay', Home],
              ['roadmap', 'Lộ trình', CalendarDays],
              ['progress', 'Tiến độ', BarChart3],
            ] as const
          ).map(([key, label, Icon]) => {
            const active = !practiceState && !foundationRoom && tab === key;
            return (
              <button
                key={key}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setPracticeState(null);
                  setFoundationRoom(null);
                  setTab(key);
                }}
                className={`flex min-h-[50px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl text-[12px] font-semibold ${
                  active ? 'bg-[#EFEBFD] text-[#4B2FC2]' : 'text-[#555B7A]'
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Settings Drawer */}
      {data && (
        <SettingsDrawer
          open={settingsOpen}
          data={data}
          onClose={() => setSettingsOpen(false)}
          onProfileUpdated={handleProfileUpdated}
        />
      )}

      {/* V3 44-IPA Reference Chart & Optional Entry Diagnostic */}
      <IpaChartModal
        open={ipaModalOpen}
        onClose={() => setIpaModalOpen(false)}
        onSelectDay={(dayId) => handleOpenFoundationDay(dayId, 'listen')}
      />
      {v3Overview && (
        <DiagnosticModal
          open={diagnosticModalOpen}
          existingResult={v3Overview.diagnosticA}
          onClose={() => setDiagnosticModalOpen(false)}
          onFinished={(res) =>
            setV3Overview((prev) => (prev ? { ...prev, diagnosticA: res } : prev))
          }
        />
      )}

      {/* Toast notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-20 left-1/2 z-50 max-w-[92vw] -translate-x-1/2 rounded-xl border px-4 py-3 text-[14px] font-medium shadow-lg sm:bottom-6 ${
            toast.kind === 'success'
              ? 'border-[#B8EAE4] bg-[#0D9488] text-white'
              : toast.kind === 'warning'
                ? 'border-[#F9D6A4] bg-[#FFF4E5] text-[#7A3800]'
                : 'border-[#DDD4FB] bg-[#20233E] text-white'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
