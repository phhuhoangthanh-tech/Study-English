import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  AudioWaveform,
  BookOpen,
  CheckCircle2,
  Eye,
  Headphones,
  HelpCircle,
  Keyboard,
  Lightbulb,
  Mic,
  Play,
  Square,
  Trash2,
  Volume2,
  AlertTriangle,
} from 'lucide-react';
import { STEP_ORDER, hasStep } from '@shared/bitmask';
import type { RecordingLifecycleState } from '@shared/pronunciation';
import type { DictationResult, StepKey } from '@shared/types';
import type {
  FoundationDayProgress,
  FoundationOverviewPayload,
  FoundationPace,
  PublicFoundationDay,
  Wave2SkillGroup,
} from '@shared/v3/types';
import { audioController } from '@/lib/audio';
import { MAX_RECORD_SECONDS, MicRecorderController, revokeTakeUrl, type RecordedTake } from '@/lib/recorder';
import { generateOpId } from '@/lib/storage';
import {
  checkV3DictationApi,
  checkV3RecognitionApi,
  checkV3TransferApi,
  completeV3StepApi,
  fetchV3Day,
  saveV3DraftApi,
} from '@/lib/v3-api';
import { Button, Card, StatusPill, formatTimeSec } from './ui';

const REC_LABELS: Record<RecordingLifecycleState, string> = {
  idle: 'Sẵn sàng ghi âm',
  requesting: 'Đang xin quyền micro…',
  recording: 'Đang ghi âm',
  stopping: 'Đang xử lý…',
  recorded: 'Đã thu xong (chỉ lưu trong RAM)',
  cancelled: 'Đã hủy lượt thu',
  micDenied: 'Từ chối micro (vẫn tự luyện được)',
  unsupported: 'Thiết bị không hỗ trợ micro',
  empty: 'Bản thu rỗng',
  failed: 'Lỗi micro',
};

const PACE_LABELS: Record<FoundationPace, { title: string; detail: string }> = {
  '20m': { title: '20 phút chuẩn', detail: '3p nghe · 5p chép · 8p shadowing · 4p nói & chuyển giao' },
  '40m': { title: '40 phút sâu', detail: '5p ôn + 5p nền + 5p cụm + 10p chép + 10p nói đuổi + 5p tự nói' },
  '3m': { title: 'Bận · 3 phút', detail: 'Nghe trước nhanh 3 phút và tự động lưu dở đúng vị trí' },
};

const SKILL_GROUP_LABELS: Record<Wave2SkillGroup, string> = {
  final_consonant: 'Âm cuối',
  morphology: 'Hình thái từ (-s / -ed)',
  stress: 'Trọng âm',
};

export function FoundationDayRoom({
  dayId,
  initialStep,
  overview,
  onChangeDay,
  onOpenIpa,
  onOpenDiagnostic,
  onOverviewUpdated,
  onClose,
  onToast,
}: {
  dayId: string;
  initialStep?: StepKey;
  overview: FoundationOverviewPayload;
  onChangeDay: (nextDayId: string) => void;
  onOpenIpa: () => void;
  onOpenDiagnostic: () => void;
  onOverviewUpdated: (ov: FoundationOverviewPayload) => void;
  onClose: () => void;
  onToast: (msg: string, kind?: 'info' | 'warning' | 'success') => void;
}) {
  const [day, setDay] = useState<PublicFoundationDay | null>(null);
  const [progress, setProgress] = useState<FoundationDayProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const [step, setStep] = useState<StepKey>(initialStep ?? 'listen');
  const [pace, setPace] = useState<FoundationPace>('20m');
  const [speed, setSpeed] = useState<0.8 | 1>(
    overview.diagnosticA?.recommendSlowPace ? 0.8 : 1
  );

  // English voices (primary_a vs contrast_b — never fakes speaker B by changing speed!)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [listenCountByStep, setListenCountByStep] = useState<Record<StepKey, number>>({
    listen: 0,
    dictation: 0,
    shadowing: 0,
    speaking: 0,
  });

  // Step 1: Blind recognition items
  const [recIdx, setRecIdx] = useState(0);
  const [assistOpenByItem, setAssistOpenByItem] = useState<Record<string, boolean>>({});
  const [recResults, setRecResults] = useState<
    Record<
      string,
      {
        correct: boolean | null;
        technicalError: boolean;
        notHeard?: boolean;
        isFirstBlind?: boolean;
        assisted?: boolean;
        explanationVi?: string;
        distractorReasonVi?: string;
        contrastPairAudio?: [string, string] | null;
        audioWordReveal?: string;
        messageVi?: string;
      }
    >
  >({});

  // Step 2: Breakdown, Stress Board & Dictation
  const [stressSelection, setStressSelection] = useState<Record<string, number>>({});
  const [dictInput, setDictInput] = useState('');
  const [dictResult, setDictResult] = useState<{
    exact: boolean;
    expectedText: string;
    fullSentenceText: string;
    explanationVi: string;
    errorCategory: string;
    diff: DictationResult;
  } | null>(null);
  const [dictReviewed, setDictReviewed] = useState(false);

  // Step 3: Shadowing + V2 MicRecorderController
  const controllerRef = useRef<MicRecorderController | null>(null);
  if (!controllerRef.current) controllerRef.current = new MicRecorderController();
  const [recState, setRecState] = useState<RecordingLifecycleState>('idle');
  const [recordElapsedMs, setRecordElapsedMs] = useState(0);
  const [activeTake, setActiveTake] = useState<RecordedTake | null>(null);
  const activeTakeRef = useRef<RecordedTake | null>(null);
  activeTakeRef.current = activeTake;
  const [micError, setMicError] = useState<string | null>(null);
  const [shadowConfirmed, setShadowConfirmed] = useState(false);

  // Step 4: Speaking & Unseen Transfer Check
  const [speakingTried, setSpeakingTried] = useState(false);
  const [speakingHintUsed, setSpeakingHintUsed] = useState(false);
  const [transferChoice, setTransferChoice] = useState('');
  const [transferAssistOpen, setTransferAssistOpen] = useState(false);
  const [transferFeedback, setTransferFeedback] = useState<{
    technicalError: boolean;
    correct: boolean | null;
    isFirstBlind?: boolean;
    ladderStage: number;
    canRestAndQueueReview?: boolean;
    transferStatus?: FoundationDayProgress['transferStatus'];
    hint1Vi?: string;
    slowChunksAudio?: string[];
    remediationExampleVi?: string;
    evidenceExplanationVi?: string;
    distractorReasonVi?: string;
    audioTranscriptReveal?: string;
    messageVi?: string;
  } | null>(null);

  const [stepNotice, setStepNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Discover real English voices on device
  useEffect(() => {
    let mounted = true;
    audioController.loadEnglishVoices().then((list) => {
      if (mounted) setVoices(list);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const primaryVoice =
    voices.find((v) => v.lang.toLowerCase().startsWith('en-gb')) ?? voices[0] ?? null;
  const contrastVoice =
    voices.find((v) => primaryVoice && v.voiceURI !== primaryVoice.voiceURI) ?? primaryVoice;
  const hasDistinctSecondVoice = Boolean(
    primaryVoice && contrastVoice && primaryVoice.voiceURI !== contrastVoice.voiceURI
  );

  const releaseAllMedia = useCallback(() => {
    audioController.stop();
    setIsPlaying(false);
    controllerRef.current?.cancel(setRecState);
    revokeTakeUrl(activeTakeRef.current);
    activeTakeRef.current = null;
    setActiveTake(null);
    setRecordElapsedMs(0);
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    const ctrl = controllerRef.current;
    return () => {
      audioController.stop();
      ctrl?.cancel();
      revokeTakeUrl(activeTakeRef.current);
    };
  }, []);

  // Load Foundation Day + restore draft cleanly
  useEffect(() => {
    let mounted = true;
    releaseAllMedia();
    setLoading(true);
    setLoadErr(null);
    setRecIdx(0);
    setRecResults({});
    setAssistOpenByItem({});
    setStressSelection({});
    setDictInput('');
    setDictResult(null);
    setDictReviewed(false);
    setShadowConfirmed(false);
    setSpeakingTried(false);
    setSpeakingHintUsed(false);
    setTransferChoice('');
    setTransferAssistOpen(false);
    setTransferFeedback(null);
    setStepNotice(null);
    setListenCountByStep({ listen: 0, dictation: 0, shadowing: 0, speaking: 0 });

    fetchV3Day(dayId)
      .then((res) => {
        if (!mounted) return;
        setDay(res.day);
        setProgress(res.progress);
        if (res.progress) {
          if (!initialStep && res.progress.lastStep) setStep(res.progress.lastStep);
          if (res.progress.pace) setPace(res.progress.pace);
          if (res.progress.draftJson) {
            try {
              const d = JSON.parse(res.progress.draftJson) as {
                dictInput?: string;
                recIdx?: number;
              };
              if (typeof d.dictInput === 'string') setDictInput(d.dictInput);
              if (typeof d.recIdx === 'number' && d.recIdx >= 0 && d.recIdx < res.day.recognitionItems.length) {
                setRecIdx(d.recIdx);
              }
            } catch {}
          }
        }
      })
      .catch((err) => {
        if (mounted) setLoadErr(err instanceof Error ? err.message : 'Không tải được bài học.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [dayId, initialStep, releaseAllMedia]);

  const persistDraft = useCallback(
    (nextStep: StepKey, nextPace: FoundationPace, extra?: { dictInput?: string; recIdx?: number }) => {
      saveV3DraftApi(dayId, {
        lastStep: nextStep,
        pace: nextPace,
        draft: {
          dictInput: extra?.dictInput ?? dictInput,
          recIdx: extra?.recIdx ?? recIdx,
        },
      }).catch(() => {});
    },
    [dayId, dictInput, recIdx]
  );

  const playEnglish = (
    texts: string[],
    opts?: { profile?: 'primary_a' | 'contrast_b'; rateOverride?: 0.8 | 1; countStep?: StepKey }
  ) => {
    setAudioError(null);
    setIsPlaying(true);
    const chosenVoice =
      opts?.profile === 'contrast_b' ? contrastVoice?.voiceURI : primaryVoice?.voiceURI;
    audioController.playSentences({
      sentences: texts,
      rate: opts?.rateOverride ?? speed,
      voiceUri: chosenVoice,
      pauseGapMs: 550,
      callbacks: {
        onComplete: () => {
          setIsPlaying(false);
          if (opts?.countStep) {
            setListenCountByStep((prev) => ({
              ...prev,
              [opts.countStep!]: prev[opts.countStep!] + 1,
            }));
          }
        },
        onCancel: () => setIsPlaying(false),
        onError: (msg) => {
          setIsPlaying(false);
          setAudioError(msg);
        },
      },
    });
  };

  const switchStep = (next: StepKey) => {
    if (next === step) return;
    releaseAllMedia();
    setStepNotice(null);
    setStep(next);
    persistDraft(next, pace);
  };

  // Step 1: submit recognition answer
  const handleRecognitionAnswer = async (choiceId: string) => {
    if (!day) return;
    const item = day.recognitionItems[recIdx];
    if (!item) return;
    const assisted = Boolean(assistOpenByItem[item.id]);
    try {
      const res = await checkV3RecognitionApi(day.id, {
        itemId: item.id,
        choiceId,
        listenCount: listenCountByStep.listen,
        speed,
        usedTranscriptAssist: assisted,
        technicalError: choiceId === 'AUDIO_ERROR',
        clientOpId: generateOpId('v3rec'),
      });
      setRecResults((prev) => ({ ...prev, [item.id]: res }));
    } catch (err) {
      setStepNotice(err instanceof Error ? err.message : 'Lỗi kiểm tra câu nhận diện.');
    }
  };

  const handleCompleteStep1 = async () => {
    if (!day) return;
    const effectiveListens = Math.max(
      listenCountByStep.listen,
      Object.values(recResults).filter((r) => !r.technicalError).length
    );
    if (effectiveListens < 1) {
      setStepNotice('Hãy phát nghe và trả lời ít nhất 1 câu nhận diện (lỗi kỹ thuật không tự cộng hoàn thành).');
      return;
    }
    setSaving(true);
    setStepNotice(null);
    try {
      const res = await completeV3StepApi(day.id, {
        step: 'listen',
        listenCount: effectiveListens,
        selfConfirmed: true,
        pace,
      });
      setProgress(res.progress);
      onOverviewUpdated(res.overview);
      onToast(`Đã lưu Bước 1 (${day.id}).`, 'success');
      if (pace === '3m') {
        persistDraft('dictation', '3m');
        onToast('Đã lưu dở sau 3 phút nghe! Khi rảnh bạn mở lại sẽ tiếp tục ngay Bước 2.', 'info');
      }
    } catch (err) {
      setStepNotice(err instanceof Error ? err.message : 'Không lưu được bước 1.');
    } finally {
      setSaving(false);
    }
  };

  // Step 2: check dictation
  const handleCheckDictation = async (unknownWord = false) => {
    if (!day) return;
    setStepNotice(null);
    try {
      const res = await checkV3DictationApi(day.id, {
        text: dictInput,
        unknownWord,
        listenCount: listenCountByStep.dictation,
        speed,
        clientOpId: generateOpId('v3dict'),
      });
      setDictResult(res);
      persistDraft('dictation', pace);
    } catch (err) {
      setStepNotice(err instanceof Error ? err.message : 'Hãy nhập từ nghe được trước.');
    }
  };

  const handleCompleteStep2 = async () => {
    if (!day || !dictResult || !dictReviewed) {
      setStepNotice('Hãy đối chiếu bài nghe chép và tích xác nhận đã xem giải thích âm.');
      return;
    }
    setSaving(true);
    setStepNotice(null);
    try {
      const res = await completeV3StepApi(day.id, {
        step: 'dictation',
        listenCount: Math.max(1, listenCountByStep.dictation),
        selfConfirmed: true,
        pace,
      });
      setProgress(res.progress);
      onOverviewUpdated(res.overview);
      onToast(`Đã hoàn thành Bước 2 (${day.id}).`, 'success');
    } catch (err) {
      setStepNotice(err instanceof Error ? err.message : 'Không lưu được bước 2.');
    } finally {
      setSaving(false);
    }
  };

  // Step 3: Mic record + Shadowing
  const handleToggleRecord = async () => {
    if (!day) return;
    setMicError(null);
    if (recState === 'requesting' || recState === 'stopping') return;
    if (recState === 'recording') {
      controllerRef.current?.stop();
      return;
    }
    audioController.stop();
    setIsPlaying(false);
    if (activeTake) {
      revokeTakeUrl(activeTake);
      setActiveTake(null);
    }
    await controllerRef.current?.start({
      lessonId: day.id,
      step: 'shadowing',
      scope: 'full',
      sentenceIndex: null,
      referenceText: day.shadowing.sentenceAudioText,
      locale: primaryVoice?.lang ?? 'en-GB',
      mode: 'local_only',
      consent: {
        status: 'local_only',
        provider: null,
        purpose: 'local_playback',
        scope: 'full',
        decidedAtUtc: new Date().toISOString(),
      },
      onStateChange: setRecState,
      onTick: (ms) => setRecordElapsedMs(ms),
      onRecorded: (take) => setActiveTake(take),
      onError: (_s, msg) => setMicError(msg),
    });
  };

  const handleCompleteStep3 = async () => {
    if (!day) return;
    if (listenCountByStep.shadowing < 1) {
      setStepNotice('Hãy nghe câu mẫu ở bước Shadowing ít nhất 1 lượt trước khi xác nhận.');
      return;
    }
    if (!shadowConfirmed) {
      setStepNotice('Hãy tích xác nhận bạn đã nhắc lại theo cụm và nói đuổi theo gợi ý.');
      return;
    }
    setSaving(true);
    setStepNotice(null);
    try {
      const res = await completeV3StepApi(day.id, {
        step: 'shadowing',
        listenCount: listenCountByStep.shadowing,
        selfConfirmed: true,
        pace,
      });
      setProgress(res.progress);
      onOverviewUpdated(res.overview);
      onToast(`Đã hoàn thành Bước 3 (${day.id}).`, 'success');
    } catch (err) {
      setStepNotice(err instanceof Error ? err.message : 'Không lưu được bước 3.');
    } finally {
      setSaving(false);
    }
  };

  // Step 4: Speaking & Transfer Check
  const handleCheckTransfer = async (choiceOverwrite?: string) => {
    if (!day) return;
    const chosen = choiceOverwrite ?? transferChoice;
    if (!chosen) return;
    setStepNotice(null);
    try {
      const res = await checkV3TransferApi(day.id, {
        choiceId: chosen,
        listenCount: listenCountByStep.speaking,
        speed,
        usedHint: Boolean(transferFeedback && transferFeedback.ladderStage >= 1),
        usedTranscriptAssist: transferAssistOpen,
        technicalError: chosen === 'AUDIO_ERROR',
        clientOpId: generateOpId('v3tx'),
      });
      setTransferFeedback(res);
    } catch (err) {
      setStepNotice(err instanceof Error ? err.message : 'Không kiểm tra được câu chuyển giao.');
    }
  };

  const handleCompleteStep4 = async () => {
    if (!day) return;
    if (!speakingTried) {
      setStepNotice('Hãy tự nói câu mục tiêu và tích xác nhận trước khi hoàn thành.');
      return;
    }
    const txDone =
      transferFeedback &&
      (transferFeedback.correct === true || Boolean(transferFeedback.canRestAndQueueReview));
    if (!txDone) {
      setStepNotice('Hãy hoàn thành câu Kiểm tra chuyển giao (hoặc qua 3 lượt hỗ trợ để hẹn ôn).');
      return;
    }
    setSaving(true);
    setStepNotice(null);
    try {
      const res = await completeV3StepApi(day.id, {
        step: 'speaking',
        listenCount: Math.max(1, listenCountByStep.speaking),
        selfConfirmed: true,
        pace,
        transferStatus: transferFeedback?.transferStatus,
      });
      setProgress(res.progress);
      onOverviewUpdated(res.overview);
      onToast(`Chúc mừng! Bạn đã hoàn thành trọn vẹn ${day.id}.`, 'success');
    } catch (err) {
      setStepNotice(err instanceof Error ? err.message : 'Không lưu được bước 4.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <Card className="p-8 text-center text-[15px] text-[#555B7A]">
        Đang mở bài học {dayId}…
      </Card>
    );
  }
  if (loadErr || !day) {
    return (
      <Card className="space-y-3 p-6">
        <p className="font-semibold text-[#B31934]">{loadErr ?? 'Không tìm thấy bài học.'}</p>
        <Button variant="ghost" onClick={onClose}>
          Quay lại
        </Button>
      </Card>
    );
  }

  const dayMask = progress?.mask ?? 0;
  const currentRecItem = day.recognitionItems[recIdx];
  const currentRecFeedback = currentRecItem ? recResults[currentRecItem.id] : undefined;
  const blindCorrectCount = Object.values(recResults).filter((r) => r.correct && r.isFirstBlind).length;
  const assistedCorrectCount = Object.values(recResults).filter((r) => r.correct && !r.isFirstBlind).length;
  const attemptedRecCount = Object.values(recResults).filter((r) => !r.technicalError).length;
  const authoredSlots = overview.manifest.filter((m) => m.authored);
  const nextAuthoredDay = authoredSlots.find((m) => m.dayNumber === day.dayNumber + 1);
  const hasSkillGroups = day.recognitionItems.some((r) => Boolean(r.skillGroup));
  const skillGroupSummary = hasSkillGroups
    ? (['final_consonant', 'morphology', 'stress'] as const).map((grp) => {
        const items = day.recognitionItems.filter((r) => r.skillGroup === grp);
        const attempted = items.filter((r) => recResults[r.id] && !recResults[r.id].technicalError);
        const blindOk = attempted.filter((r) => recResults[r.id]?.correct && recResults[r.id]?.isFirstBlind).length;
        const assistOk = attempted.filter((r) => recResults[r.id]?.correct && !recResults[r.id]?.isFirstBlind).length;
        return { grp, label: SKILL_GROUP_LABELS[grp], total: items.length, attempted: attempted.length, blindOk, assistOk };
      })
    : [];

  return (
    <section aria-label={`Phòng học Foundation ${day.id}`} className="space-y-5">
      {/* Header & Day Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Button
            variant="ghost"
            onClick={() => {
              releaseAllMedia();
              onClose();
            }}
            className="shrink-0 whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Hôm nay</span>
          </Button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg bg-[#6445DC] px-2.5 py-0.5 text-[12px] font-bold text-white">
                {day.id} / 180
              </span>
              <span className="rounded-lg bg-[#EFEBFD] px-2.5 py-0.5 font-mono text-[12px] font-bold text-[#4B2FC2]">
                {day.skillBadge}
              </span>
              {dayMask === 15 && <StatusPill status="done" label="Đã xong ngày này" />}
            </div>
            <h1 className="mt-1 text-[20px] font-bold text-[#20233E] sm:text-[22px]">{day.titleVi}</h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {day.id === 'D001' && (
            <Button variant="secondary" onClick={onOpenDiagnostic} className="text-[13px]">
              <span>{overview.diagnosticA ? 'Xem lại Đầu vào Bộ A' : 'Đo đầu vào (Tùy chọn)'}</span>
            </Button>
          )}
          <Button variant="ghost" onClick={onOpenIpa} className="text-[13px]">
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            <span>Bảng 44 IPA</span>
          </Button>
          <select
            aria-label="Chuyển ngày học Foundation"
            value={day.id}
            onChange={(e) => onChangeDay(e.target.value)}
            className="h-[44px] max-w-full rounded-xl border border-[#D9DCEB] bg-white px-3 py-0 text-[14px] font-semibold leading-normal text-[#20233E]"
          >
            {authoredSlots.map((slot) => (
              <option key={slot.dayId} value={slot.dayId}>
                {slot.dayId} · {slot.skillTitleVi}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Measurable Goal + Pace Selector + Voice Transparency */}
      <Card className="space-y-3 p-4 sm:p-5">
        <p className="text-[14px] text-[#20233E]">
          <strong>Mục tiêu đo được:</strong> {day.measurableGoalVi}
        </p>

        <div className="flex flex-col gap-2.5 border-t border-[#EEF0F7] pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['20m', '40m', '3m'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setPace(p);
                  persistDraft(step, p);
                }}
                className={`min-h-[38px] cursor-pointer rounded-lg border px-3 text-[13px] font-semibold ${
                  pace === p
                    ? 'border-[#6445DC] bg-[#EFEBFD] text-[#4B2FC2]'
                    : 'border-[#E5E7F2] bg-white text-[#555B7A]'
                }`}
              >
                {PACE_LABELS[p].title}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="text-[#555B7A]">Tốc độ:</span>
            {([0.8, 1] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setSpeed(r)}
                className={`min-h-[36px] cursor-pointer rounded-lg border px-2.5 font-semibold ${
                  speed === r ? 'border-[#6445DC] bg-[#6445DC] text-white' : 'border-[#E5E7F2] bg-white'
                }`}
              >
                {r}×
              </button>
            ))}
          </div>
        </div>

        <p className="text-[12px] text-[#6E7491]">
          Nhịp hiện tại: {PACE_LABELS[pace].detail} · Âm thanh:{' '}
          <strong>
            {voices.length === 0
              ? 'Thiết bị chưa có giọng tiếng Anh tổng hợp'
              : hasDistinctSecondVoice
                ? `Giọng tổng hợp (${primaryVoice?.name} + giọng đối chiếu ${contrastVoice?.name})`
                : `Giọng tổng hợp (${primaryVoice?.name} — thiết bị chỉ có 1 giọng tiếng Anh)`}
          </strong>
        </p>

        {audioError && (
          <div role="alert" className="rounded-xl border border-[#F9D6A4] bg-[#FFF4E5] p-3 text-[13px] text-[#7A3800]">
            {audioError} — Bạn có thể bấm <strong>Không phát được</strong> để không bị tính sai hoặc mở <strong>Hỗ trợ xem chữ</strong>.
          </div>
        )}
      </Card>

      {/* 4-Step Tabs for THIS dayId */}
      <nav aria-label="Bốn bước bài học Foundation" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {STEP_ORDER.map((s, idx) => {
          const done = hasStep(dayMask, s);
          const active = step === s;
          const Icon =
            s === 'listen' ? Headphones : s === 'dictation' ? Keyboard : s === 'shadowing' ? AudioWaveform : Mic;
          const titleVi =
            s === 'listen'
              ? 'Nghe trước'
              : s === 'dictation'
                ? 'Gỡ khó & Chép'
                : s === 'shadowing'
                  ? 'Shadowing'
                  : 'Nói & Chuyển';
          const titleLgVi = s === 'speaking' ? 'Nói & Chuyển giao' : titleVi;
          return (
            <button
              key={s}
              type="button"
              onClick={() => switchStep(s)}
              className={`flex min-h-[50px] cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-left text-[14px] font-semibold ${
                active
                  ? 'border-[#6445DC] bg-[#6445DC] text-white shadow-sm'
                  : done
                    ? 'border-[#B8EAE4] bg-[#E6F7F5] text-[#0B6F67]'
                    : 'border-[#E5E7F2] bg-white text-[#20233E]'
              }`}
            >
              {done && !active ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <Icon className="h-4 w-4 shrink-0" />}
              <span className="truncate lg:hidden">
                {idx + 1}. {titleVi}
              </span>
              <span className="hidden truncate lg:inline">
                {idx + 1}. {titleLgVi}
              </span>
            </button>
          );
        })}
      </nav>

      {/* STEP 1: BLIND LISTEN FIRST */}
      {step === 'listen' && currentRecItem && (
        <Card className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[18px] font-bold text-[#20233E]">
                Bước 1: Nghe trước ({recIdx + 1}/{day.recognitionItems.length})
              </h2>
              <p className="text-[14px] text-[#555B7A]">
                Ẩn chữ ở lượt đo đầu để rèn tai thật. Đúng mù lần đầu: <strong>{blindCorrectCount}</strong> · Đúng có hỗ trợ:{' '}
                <strong>{assistedCorrectCount}</strong> / {attemptedRecCount} đã thử.
              </p>
            </div>

            <div className="flex flex-wrap gap-1">
              {day.recognitionItems.map((it, idx) => {
                const r = recResults[it.id];
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => {
                      setRecIdx(idx);
                      persistDraft('listen', pace, { recIdx: idx });
                    }}
                    className={`h-8 min-w-[32px] cursor-pointer rounded-lg border px-2 text-[12px] font-bold ${
                      idx === recIdx
                        ? 'border-[#6445DC] bg-[#6445DC] text-white'
                        : r?.correct
                          ? 'border-[#B8EAE4] bg-[#E6F7F5] text-[#0B6F67]'
                          : 'border-[#E5E7F2] bg-white text-[#555B7A]'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>

          {hasSkillGroups && (
            <div
              aria-label="Báo cáo điểm theo 3 nhóm kỹ năng Đợt 02"
              className="grid grid-cols-1 gap-2 rounded-xl border border-[#DDD4FB] bg-[#F4F1FE] p-3 sm:grid-cols-3"
            >
              {skillGroupSummary.map((sg) => (
                <div key={sg.grp} className="rounded-lg bg-white px-3 py-2 text-[13px]">
                  <p className="font-bold text-[#20233E]">{sg.label}</p>
                  <p className="text-[#4B2FC2]">
                    Đúng mù: <strong>{sg.blindOk}</strong> · Hỗ trợ: <strong>{sg.assistOk}</strong> / {sg.total} mục
                  </p>
                  <p className="text-[11px] text-[#6E7491]">
                    Đã thử: {sg.attempted}/{sg.total} (lỗi kỹ thuật không tính)
                  </p>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-3 rounded-2xl border border-[#E5E7F2] bg-[#F7F8FC] p-4 sm:p-5">
            <p className="text-[13px] font-medium text-[#4B2FC2]">Bối cảnh: {currentRecItem.sceneCueVi}</p>
            <p className="text-[16px] font-semibold text-[#20233E]">{currentRecItem.promptVi}</p>

            <div className="flex flex-wrap items-center gap-2.5">
              {isPlaying ? (
                <Button variant="danger" onClick={() => { audioController.stop(); setIsPlaying(false); }}>
                  <Square className="h-4 w-4" />
                  <span>Dừng</span>
                </Button>
              ) : (
                <Button
                  onClick={() =>
                    playEnglish([currentRecItem.audioText], {
                      profile: currentRecItem.voiceProfile,
                      countStep: 'listen',
                    })
                  }
                >
                  <Play className="h-4 w-4" />
                  <span>Nghe mẫu #{recIdx + 1}</span>
                </Button>
              )}

              <button
                type="button"
                onClick={() =>
                  setAssistOpenByItem((prev) => ({ ...prev, [currentRecItem.id]: !prev[currentRecItem.id] }))
                }
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#E5E7F2] bg-white px-3 text-[13px] font-medium text-[#555B7A] hover:bg-[#F3F4FA]"
              >
                <Eye className="h-4 w-4" />
                <span>Hỗ trợ xem chữ (gắn nhãn lượt hỗ trợ)</span>
              </button>
            </div>

            {assistOpenByItem[currentRecItem.id] && (
              <p className="rounded-xl border border-[#DDD4FB] bg-white px-3.5 py-2 text-[14px] text-[#352087]">
                [Lượt có hỗ trợ chữ]: <strong>“{currentRecItem.audioText}”</strong>
              </p>
            )}

            <div className="space-y-2 pt-1">
              {currentRecItem.choices.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => handleRecognitionAnswer(c.id)}
                  className="flex min-h-[48px] w-full cursor-pointer flex-col justify-center rounded-xl border border-[#E5E7F2] bg-white px-4 py-2.5 text-left hover:border-[#6445DC] hover:bg-[#F4F1FE]"
                >
                  <span className="text-[15px] font-semibold text-[#20233E]">{c.label}</span>
                  {c.subLabelVi && <span className="text-[12px] text-[#6E7491]">{c.subLabelVi}</span>}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-2 border-t border-[#E5E7F2] pt-3">
              <Button variant="ghost" onClick={() => handleRecognitionAnswer('NOT_HEARD')} className="text-[13px]">
                <HelpCircle className="h-4 w-4" />
                <span>Chưa nghe ra</span>
              </Button>
              <Button
                variant="ghost"
                onClick={() => handleRecognitionAnswer('AUDIO_ERROR')}
                className="text-[13px] text-[#9A4700]"
              >
                <AlertTriangle className="h-4 w-4" />
                <span>Không phát được (không tính sai)</span>
              </Button>
            </div>
          </div>

          {currentRecFeedback && (
            <div
              role="status"
              className={`space-y-2 rounded-xl border p-4 text-[14px] ${
                currentRecFeedback.technicalError
                  ? 'border-[#F9D6A4] bg-[#FFF4E5] text-[#7A3800]'
                  : currentRecFeedback.correct
                    ? 'border-[#B8EAE4] bg-[#E6F7F5] text-[#0B5A53]'
                    : 'border-[#F9D6A4] bg-[#FFF4E5] text-[#7A3800]'
              }`}
            >
              {currentRecFeedback.technicalError ? (
                <p>{currentRecFeedback.messageVi}</p>
              ) : (
                <>
                  <p className="font-bold">
                    {currentRecFeedback.correct
                      ? `Chính xác! (${currentRecFeedback.isFirstBlind ? 'Đúng mù ngay lần đầu' : 'Đúng sau hỗ trợ/thử lại'})`
                      : currentRecFeedback.notHeard
                        ? 'Chưa nghe ra — hãy nghe đối chiếu hai từ bên dưới:'
                        : 'Chưa khớp — hãy nghe so sánh cặp đối chiếu:'}
                  </p>
                  {currentRecFeedback.explanationVi && <p>{currentRecFeedback.explanationVi}</p>}
                  {currentRecFeedback.distractorReasonVi && (
                    <p>
                      <strong>Lý do dễ nhầm:</strong> {currentRecFeedback.distractorReasonVi}
                    </p>
                  )}
                  {currentRecFeedback.contrastPairAudio && (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        playEnglish(currentRecFeedback.contrastPairAudio!, { rateOverride: 0.8 })
                      }
                      className="mt-1 text-[13px]"
                    >
                      <Volume2 className="h-4 w-4" />
                      <span>
                        Nghe luân phiên: {currentRecFeedback.contrastPairAudio[0]} ↔{' '}
                        {currentRecFeedback.contrastPairAudio[1]}
                      </span>
                    </Button>
                  )}
                </>
              )}
            </div>
          )}

          {stepNotice && (
            <div className="rounded-xl border border-[#F6C0C9] bg-[#FDECEF] p-3 text-[14px] text-[#8E1428]">
              {stepNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex gap-2">
              {recIdx + 1 < day.recognitionItems.length && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    const n = recIdx + 1;
                    setRecIdx(n);
                    persistDraft('listen', pace, { recIdx: n });
                  }}
                >
                  <span>Câu nhận diện tiếp ({recIdx + 2}/{day.recognitionItems.length})</span>
                </Button>
              )}
              <Button variant="done" onClick={handleCompleteStep1} disabled={saving}>
                <CheckCircle2 className="h-4 w-4" />
                <span>{pace === '3m' ? 'Lưu 3 phút nghe hôm nay' : 'Hoàn thành Bước 1'}</span>
              </Button>
            </div>
            <Button variant="ghost" onClick={() => switchStep('dictation')}>
              <span>Sang Bước 2: Gỡ khó &amp; Chép</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      )}

      {/* STEP 2: BREAKDOWN & BEGINNER DICTATION */}
      {step === 'dictation' && (
        <Card className="space-y-5 p-5 sm:p-6">
          <div className="space-y-2">
            <h2 className="text-[18px] font-bold text-[#20233E]">Bước 2: Gỡ chỗ khó &amp; Nghe chép từ/cụm</h2>
            <p className="text-[14px] leading-relaxed text-[#20233E]">{day.teachingIntroVi}</p>
            <p className="text-[13px] text-[#4B2FC2]">
              <strong>Dấu hiệu âm thanh:</strong> {day.acousticTipVi}
            </p>
            <p className="text-[13px] text-[#555B7A]">
              <strong>Biến thể giọng:</strong> {day.variationNoteVi}
            </p>
          </div>

          {/* Lexical examples (tap to hear plain English words) */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {day.examples.map((ex) => (
              <button
                key={ex.word}
                type="button"
                onClick={() => playEnglish([ex.audioText], { rateOverride: 0.8 })}
                className="flex min-h-[54px] cursor-pointer items-center justify-between rounded-xl border border-[#E5E7F2] bg-[#F7F8FC] px-4 py-2.5 text-left hover:border-[#6445DC] hover:bg-[#EFEBFD]"
              >
                <div>
                  <span className="text-[16px] font-bold text-[#20233E]">{ex.word}</span>{' '}
                  <span className="font-mono text-[13px] text-[#4B2FC2]">{ex.ipa}</span>
                  <div className="text-[13px] text-[#555B7A]">{ex.meaningVi}</div>
                </div>
                <Volume2 className="h-4 w-4 shrink-0 text-[#6445DC]" />
              </button>
            ))}
          </div>

          {/* Interactive Keyboard-Accessible Stress Board (Wave 02 D024–D027) */}
          {day.stressBoard && day.stressBoard.length > 0 && (
            <section
              aria-label="Bảng chọn nhịp trọng âm tương tác"
              className="space-y-3 rounded-2xl border border-[#DDD4FB] bg-[#F4F1FE] p-4"
            >
              <div className="space-y-1">
                <h3 className="text-[15px] font-bold text-[#352087]">
                  Bảng trọng âm tương tác (chạm hoặc dùng Tab / ← → / Enter)
                </h3>
                <p className="text-[12px] text-[#555B7A]">
                  Nghe mẫu rồi chọn âm tiết/cụm mang nhịp mạnh nhất. Hệ thống <strong>không suy lỗi phát âm</strong> từ thao tác chọn sai.
                </p>
              </div>
              <div className="space-y-2.5">
                {day.stressBoard.map((sb) => {
                  const picked = stressSelection[sb.id];
                  const isRight = picked === sb.stressedIndex;
                  return (
                    <div key={sb.id} className="space-y-2 rounded-xl border border-[#E5E7F2] bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-[14px] font-bold text-[#20233E]">{sb.word}</span>
                          {sb.contextVi && (
                            <span className="ml-2 text-[12px] text-[#6E7491]">· {sb.contextVi}</span>
                          )}
                        </div>
                        <Button
                          variant="secondary"
                          onClick={() => playEnglish([sb.audioText], { rateOverride: 0.8 })}
                          className="min-h-[36px] px-3 py-1 text-[12px]"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>Nghe mẫu</span>
                        </Button>
                      </div>

                      <div
                        role="group"
                        aria-label={`Chọn nhịp mạnh trong ${sb.word}`}
                        className="flex flex-wrap gap-2"
                      >
                        {sb.syllables.map((syl, sIdx) => {
                          const selected = picked === sIdx;
                          const hitRight = selected && sIdx === sb.stressedIndex;
                          const hitWrong = selected && sIdx !== sb.stressedIndex;
                          return (
                            <button
                              key={`${sb.id}-${sIdx}`}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => {
                                setStressSelection((prev) => ({ ...prev, [sb.id]: sIdx }));
                                playEnglish([sb.audioText], { rateOverride: 0.8 });
                              }}
                              onKeyDown={(e) => {
                                const group = e.currentTarget.parentElement;
                                if (!group) return;
                                const btns = Array.from(
                                  group.querySelectorAll<HTMLButtonElement>('button')
                                );
                                if (e.key === 'ArrowRight') {
                                  e.preventDefault();
                                  btns[(sIdx + 1) % btns.length]?.focus();
                                } else if (e.key === 'ArrowLeft') {
                                  e.preventDefault();
                                  btns[(sIdx - 1 + btns.length) % btns.length]?.focus();
                                }
                              }}
                              className={`min-h-[44px] min-w-[60px] cursor-pointer rounded-xl border px-3.5 text-[15px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6445DC] ${
                                hitRight
                                  ? 'border-[#0D9488] bg-[#E6F7F5] text-[#0B5A53]'
                                  : hitWrong
                                    ? 'border-[#C25A00] bg-[#FFF4E5] text-[#7A3800]'
                                    : 'border-[#D9DCEB] bg-[#F7F8FC] text-[#20233E] hover:border-[#6445DC] hover:bg-[#EFEBFD]'
                              }`}
                            >
                              {syl}
                            </button>
                          );
                        })}
                      </div>

                      {picked !== undefined && (
                        <p
                          role="status"
                          className={`text-[13px] ${isRight ? 'text-[#0B5A53]' : 'text-[#7A3800]'}`}
                        >
                          {isRight ? 'Đúng đỉnh nhịp mạnh! ' : 'Chưa đúng đỉnh nhịp — thử nghe lại nhé. '}
                          {sb.tipVi}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Word -> Chunk -> Sentence Breakdown */}
          <div className="space-y-2.5 rounded-2xl border border-[#E5E7F2] bg-[#F7F8FC] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[14px] font-bold text-[#20233E]">
                Tách cụm câu mẫu (chạm từng cụm để nghe):
              </span>
              <Button
                variant="secondary"
                onClick={() => playEnglish([day.breakdownSentence], { countStep: 'dictation' })}
                className="min-h-[38px] px-3 py-1 text-[13px]"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Nghe cả câu</span>
              </Button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {day.breakdownChunks.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => playEnglish([ch.audioText], { rateOverride: 0.8, countStep: 'dictation' })}
                  className="cursor-pointer rounded-xl border border-[#E5E7F2] bg-white p-3 text-left hover:border-[#6445DC]"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#20233E]">{ch.displayText}</span>
                    <span className="font-mono text-[12px] text-[#6445DC]">{ch.ipaHint}</span>
                  </div>
                  <p className="mt-0.5 text-[13px] text-[#555B7A]">{ch.meaningVi} — {ch.noteVi}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Extra Remediation Drill */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DDD4FB] bg-[#F4F1FE] px-4 py-3 text-[13px] text-[#352087]">
            <div>
              <strong>{day.remediation.titleVi}:</strong> {day.remediation.tipVi}
            </div>
            <Button
              variant="secondary"
              onClick={() =>
                playEnglish([day.remediation.audioText, day.remediation.contrastAudioText], { rateOverride: 0.8 })
              }
              className="min-h-[38px] px-3 py-1 text-[13px]"
            >
              <Volume2 className="h-3.5 w-3.5" />
              <span>
                {day.remediation.audioText} ↔ {day.remediation.contrastAudioText}
              </span>
            </Button>
          </div>

          {/* Beginner Dictation */}
          <div className="space-y-3 rounded-2xl border border-[#E5E7F2] bg-white p-4">
            <p className="text-[15px] font-semibold text-[#20233E]">{day.dictation.instructionVi}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => playEnglish([day.dictation.audioText], { countStep: 'dictation' })}>
                <Play className="h-4 w-4" />
                <span>Phát câu nghe chép</span>
              </Button>
              <span className="rounded-lg bg-[#F7F8FC] px-3 py-1.5 font-mono text-[14px] text-[#20233E]">
                Khung: {day.dictation.promptTemplate}
              </span>
            </div>

            <input
              type="text"
              aria-label="Nhập từ hoặc cụm nghe được"
              value={dictInput}
              onChange={(e) => {
                setDictInput(e.target.value);
                persistDraft('dictation', pace, { dictInput: e.target.value });
              }}
              placeholder={`Gợi ý: ${day.dictation.clueVi}`}
              className="min-h-[46px] w-full rounded-xl border border-[#D9DCEB] bg-white px-3.5 text-[16px] text-[#20233E]"
            />

            <div className="flex flex-wrap gap-2">
              <Button onClick={() => handleCheckDictation(false)}>Đối chiếu từ/cụm</Button>
              <Button variant="ghost" onClick={() => handleCheckDictation(true)} className="text-[13px]">
                Chưa biết từ này
              </Button>
            </div>

            {dictResult && (
              <div className="space-y-2 rounded-xl border border-[#E5E7F2] bg-[#F7F8FC] p-3.5 text-[14px]">
                <p className="font-bold text-[#20233E]">
                  {dictResult.exact
                    ? 'Khớp chính xác theo thứ tự!'
                    : dictResult.errorCategory === 'unknown_word'
                      ? 'Đã đánh dấu từ mới cần làm quen:'
                      : dictResult.errorCategory === 'missing_word'
                        ? 'Phát hiện thiếu từ trong cụm:'
                        : 'Cần chỉnh lại chính tả hoặc âm nghe được:'}
                </p>
                <p>
                  Đáp án mục tiêu: <strong>{dictResult.expectedText}</strong> · Câu đầy đủ:{' '}
                  <em>“{dictResult.fullSentenceText}”</em>
                </p>
                <p className="text-[#555B7A]">{dictResult.explanationVi}</p>

                <label className="mt-2 flex min-h-[44px] cursor-pointer items-center gap-2.5 font-medium text-[#20233E]">
                  <input
                    type="checkbox"
                    checked={dictReviewed}
                    onChange={(e) => setDictReviewed(e.target.checked)}
                    className="h-4 w-4 accent-[#0D9488]"
                  />
                  <span>Tôi đã đối chiếu lại âm và chữ của câu này.</span>
                </label>
              </div>
            )}
          </div>

          {stepNotice && (
            <div className="rounded-xl border border-[#F6C0C9] bg-[#FDECEF] p-3 text-[14px] text-[#8E1428]">
              {stepNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="done" onClick={handleCompleteStep2} disabled={saving || !dictReviewed}>
              <CheckCircle2 className="h-4 w-4" />
              <span>Hoàn thành Bước 2</span>
            </Button>
            <Button variant="secondary" onClick={() => switchStep('shadowing')}>
              <span>Sang Bước 3: Shadowing</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      )}

      {/* STEP 3: PAUSE-REPEAT & SHADOWING */}
      {step === 'shadowing' && (
        <Card className="space-y-4 p-5 sm:p-6">
          <div>
            <h2 className="text-[18px] font-bold text-[#20233E]">Bước 3: Nhắc sau quãng dừng &amp; Nói đuổi</h2>
            <p className="text-[14px] text-[#555B7A]">
              Chạm từng cụm để nghe mẫu rồi nhắc lại sau quãng dừng trước khi nói đuổi cả câu. Mỗi lượt chỉ tập trung sửa đúng 1 điểm:
            </p>
            <p className="mt-2 rounded-xl border border-[#DDD4FB] bg-[#F4F1FE] p-3 text-[14px] font-medium text-[#352087]">
              Điểm sửa duy nhất hôm nay: {day.shadowing.focusTipVi}
            </p>
          </div>

          <div className="space-y-2">
            {day.shadowing.chunks.map((chunk, idx) => (
              <div
                key={idx}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5E7F2] bg-[#F7F8FC] px-4 py-2.5"
              >
                <span className="text-[16px] font-semibold text-[#20233E]">{chunk}</span>
                <Button
                  variant="ghost"
                  onClick={() => playEnglish([chunk], { countStep: 'shadowing' })}
                  className="min-h-[38px] px-3 py-1 text-[13px]"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Nghe cụm {idx + 1}</span>
                </Button>
              </div>
            ))}
          </div>

          {/* V2 MicRecorderController integration (honest no-API label) */}
          <div className="space-y-3 rounded-2xl border border-[#E5E7F2] bg-[#F7F8FC] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-bold text-[#20233E]">Thu âm tự nghe lại (tùy chọn · chỉ ở RAM)</h3>
                <p className="text-[12px] text-[#555B7A]">
                  Trạng thái: <strong>{REC_LABELS[recState]}</strong> · Điểm chấm máy:{' '}
                  <strong>Chưa có điểm phát âm</strong> (chưa kết nối API chấm âm thanh thật, không giả lập điểm).
                </p>
              </div>
              {recState === 'recording' ? (
                <Button variant="danger" onClick={handleToggleRecord}>
                  <Square className="h-4 w-4" />
                  <span>
                    Dừng ({formatTimeSec(Math.floor(recordElapsedMs / 1000))} / {formatTimeSec(MAX_RECORD_SECONDS)})
                  </span>
                </Button>
              ) : (
                <Button variant="secondary" onClick={handleToggleRecord} disabled={recState === 'stopping'}>
                  <Mic className="h-4 w-4" />
                  <span>{activeTake ? 'Thu lại' : 'Ghi âm thử'}</span>
                </Button>
              )}
            </div>

            {micError && <p className="rounded-lg bg-[#FFF4E5] p-2.5 text-[13px] text-[#7A3800]">{micError}</p>}

            {activeTake && (
              <div className="flex flex-col gap-2 rounded-xl border border-[#E5E7F2] bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                <audio controls src={activeTake.url} className="h-10 w-full sm:max-w-md" />
                <Button
                  variant="danger"
                  onClick={() => {
                    revokeTakeUrl(activeTake);
                    setActiveTake(null);
                  }}
                  className="min-h-[38px] px-3 py-1 text-[13px]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Xóa</span>
                </Button>
              </div>
            )}
          </div>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-[#E5E7F2] bg-white px-4 py-2.5 text-[15px] font-medium text-[#20233E]">
            <input
              type="checkbox"
              checked={shadowConfirmed}
              onChange={(e) => setShadowConfirmed(e.target.checked)}
              className="h-4 w-4 accent-[#0D9488]"
            />
            <span>Tôi đã nghe mẫu, nhắc lại sau quãng dừng và nói đuổi theo điểm sửa hôm nay (Tự luyện có nhãn).</span>
          </label>

          {stepNotice && (
            <div className="rounded-xl border border-[#F6C0C9] bg-[#FDECEF] p-3 text-[14px] text-[#8E1428]">
              {stepNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="done" onClick={handleCompleteStep3} disabled={saving}>
              <CheckCircle2 className="h-4 w-4" />
              <span>Hoàn thành Bước 3</span>
            </Button>
            <Button variant="secondary" onClick={() => switchStep('speaking')}>
              <span>Sang Bước 4: Nói &amp; Chuyển giao</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      )}

      {/* STEP 4: FREE SPEAKING + UNSEEN TRANSFER CHECK */}
      {step === 'speaking' && (
        <Card className="space-y-5 p-5 sm:p-6">
          {/* Part A: Speaking */}
          <div className="space-y-3 rounded-2xl border border-[#E5E7F2] bg-[#F7F8FC] p-4">
            <h2 className="text-[18px] font-bold text-[#20233E]">Bước 4A: Tự nói từ cụm đến câu ngắn</h2>
            <p className="text-[15px] font-medium text-[#20233E]">{day.speaking.promptVi}</p>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="ghost"
                onClick={() => setSpeakingHintUsed(true)}
                className="min-h-[38px] px-3 text-[13px]"
              >
                <Lightbulb className="h-4 w-4 text-[#C25A00]" />
                <span>Xin gợi ý mẫu (gắn nhãn lượt có hỗ trợ)</span>
              </Button>
              {speakingHintUsed && (
                <Button
                  variant="secondary"
                  onClick={() => playEnglish([day.speaking.targetExampleEn], { rateOverride: 0.8 })}
                  className="min-h-[38px] px-3 text-[13px]"
                >
                  <Volume2 className="h-4 w-4" />
                  <span>Nghe câu gợi ý</span>
                </Button>
              )}
            </div>

            {speakingHintUsed && (
              <p className="rounded-xl border border-[#DDD4FB] bg-white p-3 text-[14px] text-[#352087]">
                [Có hỗ trợ]: {day.speaking.supportHintVi}
              </p>
            )}

            <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-[#D9DCEB] bg-white px-3.5 py-2 text-[14px] font-medium text-[#20233E]">
              <input
                type="checkbox"
                checked={speakingTried}
                onChange={(e) => setSpeakingTried(e.target.checked)}
                className="h-4 w-4 accent-[#0D9488]"
              />
              <span>{day.speaking.selfCheckVi}</span>
            </label>
          </div>

          {/* Part B: Unseen Transfer Check */}
          <div className="space-y-3 rounded-2xl border border-[#DDD4FB] bg-[#F4F1FE] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-bold uppercase tracking-wider text-[#6445DC]">
                Bước 4B · Kiểm tra chuyển giao (Ngữ cảnh mới chưa học)
              </span>
              <span className="text-[12px] text-[#555B7A]">
                {hasDistinctSecondVoice ? 'Đổi sang giọng đọc đối chiếu' : 'Giọng thiết bị khả dụng'}
              </span>
            </div>

            <p className="text-[14px] text-[#4B2FC2]">{day.transfer.sceneCueVi}</p>
            <p className="text-[16px] font-bold text-[#20233E]">{day.transfer.questionVi}</p>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={() =>
                  playEnglish([day.transfer.audioText], {
                    profile: 'contrast_b',
                    countStep: 'speaking',
                  })
                }
              >
                <Play className="h-4 w-4" />
                <span>Nghe câu chuyển giao</span>
              </Button>
              <button
                type="button"
                onClick={() => setTransferAssistOpen((v) => !v)}
                className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#D9DCEB] bg-white px-3 text-[13px] font-medium text-[#555B7A]"
              >
                <Eye className="h-4 w-4" />
                <span>Hỗ trợ chữ (không tính mù)</span>
              </button>
            </div>

            {transferAssistOpen && (
              <p className="rounded-xl bg-white p-3 text-[14px] text-[#352087]">
                [Hỗ trợ chữ]: “{day.transfer.audioText}”
              </p>
            )}

            <div className="space-y-2 pt-1">
              {day.transfer.choices.map((c) => (
                <label
                  key={c.id}
                  className={`flex min-h-[46px] cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2 text-[15px] ${
                    transferChoice === c.id
                      ? 'border-[#6445DC] bg-white font-semibold text-[#352087]'
                      : 'border-[#E5E7F2] bg-white/80 text-[#20233E]'
                  }`}
                >
                  <input
                    type="radio"
                    name="transfer-choice"
                    checked={transferChoice === c.id}
                    onChange={() => setTransferChoice(c.id)}
                    className="h-4 w-4 accent-[#6445DC]"
                  />
                  <span>{c.label}</span>
                </label>
              ))}
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <Button onClick={() => handleCheckTransfer()} disabled={!transferChoice}>
                Kiểm tra chuyển giao
              </Button>
              <Button
                variant="ghost"
                onClick={() => handleCheckTransfer('NOT_HEARD')}
                className="text-[13px]"
              >
                Chưa nghe ra
              </Button>
              <Button
                variant="ghost"
                onClick={() => handleCheckTransfer('AUDIO_ERROR')}
                className="text-[13px] text-[#9A4700]"
              >
                Không phát được
              </Button>
            </div>

            {transferFeedback && (
              <div
                role="status"
                className={`space-y-2 rounded-xl border p-4 text-[14px] ${
                  transferFeedback.correct
                    ? 'border-[#B8EAE4] bg-[#E6F7F5] text-[#0B5A53]'
                    : 'border-[#F9D6A4] bg-[#FFF4E5] text-[#7A3800]'
                }`}
              >
                {transferFeedback.technicalError ? (
                  <p>{transferFeedback.messageVi}</p>
                ) : transferFeedback.correct ? (
                  <>
                    <p className="font-bold">
                      Đạt kiểm tra chuyển giao! (
                      {transferFeedback.isFirstBlind ? 'Đúng mù ngay lượt đầu' : 'Đúng sau gợi ý/hỗ trợ'})
                    </p>
                    {transferFeedback.audioTranscriptReveal && (
                      <p>Câu vừa phát: “{transferFeedback.audioTranscriptReveal}”</p>
                    )}
                    {transferFeedback.evidenceExplanationVi && <p>{transferFeedback.evidenceExplanationVi}</p>}
                  </>
                ) : (
                  <>
                    <p className="font-bold">
                      Chưa đúng (Bậc hỗ trợ {transferFeedback.ladderStage}/3) — không khóa bài:
                    </p>
                    {transferFeedback.hint1Vi && <p>• Gợi ý nhỏ: {transferFeedback.hint1Vi}</p>}
                    {transferFeedback.slowChunksAudio && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span>• Nghe chậm 0.8× theo cụm:</span>
                        <Button
                          variant="secondary"
                          onClick={() =>
                            playEnglish(transferFeedback.slowChunksAudio!, {
                              profile: 'contrast_b',
                              rateOverride: 0.8,
                            })
                          }
                          className="min-h-[36px] px-3 py-1 text-[13px]"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>Phát cụm 0.8×</span>
                        </Button>
                      </div>
                    )}
                    {transferFeedback.remediationExampleVi && (
                      <p>• Ví dụ cùng kỹ năng: {transferFeedback.remediationExampleVi}</p>
                    )}
                    {transferFeedback.canRestAndQueueReview && (
                      <p className="font-semibold">
                        • Đã qua 3 lần thử: trạng thái ghi <strong>“Cần kiểm tra thêm”</strong> và đã hẹn ôn cách quãng (+1 ngày). Bạn có thể bấm Hoàn thành bên dưới để nghỉ hoặc sang bài tiếp mà không bị khóa.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {stepNotice && (
            <div className="rounded-xl border border-[#F6C0C9] bg-[#FDECEF] p-3 text-[14px] text-[#8E1428]">
              {stepNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button variant="done" onClick={handleCompleteStep4} disabled={saving}>
              <CheckCircle2 className="h-4 w-4" />
              <span>Hoàn thành trọn ngày {day.id}</span>
            </Button>
            {dayMask === 15 && nextAuthoredDay && (
              <Button onClick={() => onChangeDay(nextAuthoredDay.dayId)}>
                <span>Sang ngày {nextAuthoredDay.dayId}</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            )}
          </div>
        </Card>
      )}
    </section>
  );
}
