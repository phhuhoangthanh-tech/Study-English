import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Headphones,
  Keyboard,
  AudioWaveform,
  Mic,
  Play,
  Square,
  RotateCcw,
  Repeat,
  Volume2,
  Trash2,
  Upload,
  AlertTriangle,
  Eye,
  EyeOff,
  Lightbulb,
  Clock,
  Info,
} from 'lucide-react';
import { STEP_META, STEP_ORDER, hasStep } from '@shared/bitmask';
import type {
  DictationResult,
  GistCheckResult,
  PublicLesson,
  StepKey,
} from '@shared/types';
import { checkDictationText, checkGistAnswer, submitAttemptWithQueue } from '@/lib/api';
import { audioController } from '@/lib/audio';
import {
  type PronunciationServiceStatus,
  type RecordingLifecycleState,
  type RecordingScope,
} from '@shared/pronunciation';
import {
  MAX_RECORD_SECONDS,
  MicRecorderController,
  revokeTakeUrl,
  type RecordedTake,
} from '@/lib/recorder';
import {
  clearDictationDraft,
  generateOpId,
  loadDictationDraft,
  loadPlaybackPrefs,
  loadPreferredVoice,
  loadSpeakingDraft,
  saveDictationDraft,
  savePlaybackPrefs,
  savePreferredVoice,
  saveSpeakingDraft,
} from '@/lib/storage';
import { Button, Card, StatusPill, TopicBadge, formatTimeSec } from './ui';

const REC_STATE_LABELS: Record<RecordingLifecycleState, string> = {
  idle: 'Sẵn sàng ghi âm',
  requesting: 'Đang xin quyền micro…',
  recording: 'Đang ghi âm',
  stopping: 'Đang dừng và xử lý…',
  recorded: 'Đã ghi xong (chỉ lưu trong RAM)',
  cancelled: 'Đã hủy lượt ghi',
  micDenied: 'Đã từ chối quyền micro',
  unsupported: 'Thiết bị không hỗ trợ ghi âm',
  empty: 'Bản ghi rỗng',
  failed: 'Lỗi ghi âm',
};

/** Wave 01: pronunciation scoring service is not yet integrated (scheduled for Wave 02). */
const WAVE1_PRONUNCIATION_STATUS: PronunciationServiceStatus = {
  configured: false,
  provider: null,
  unavailableReasonVi: 'Chưa kết nối dịch vụ chấm phát âm (sẽ tích hợp ở đợt 02). Hiện chỉ bật tự luyện trên máy.',
  supportedLocales: ['en-GB', 'en-US'],
  maxDurationSeconds: MAX_RECORD_SECONDS,
  autoAssessAllowed: false,
};

const SPEAKING_FOCUS_OPTIONS = [
  { id: 'rhythm' as const, label: 'Nhịp và ngắt cụm' },
  { id: 'stress' as const, label: 'Trọng âm từ' },
  { id: 'final_sounds' as const, label: 'Độ rõ của âm cuối' },
  { id: 'own_idea' as const, label: 'Diễn đạt ý riêng' },
];

export function PracticeRoom({
  lesson,
  initialStep,
  localDayAtOpen,
  currentLocalDay,
  todayMask,
  reviewMode,
  quickStart,
  onClose,
  onStepCompleted,
  onToast,
}: {
  lesson: PublicLesson;
  initialStep: StepKey;
  localDayAtOpen: string;
  currentLocalDay: string;
  todayMask: number;
  reviewMode?: boolean;
  quickStart?: boolean;
  onClose: () => void;
  onStepCompleted: (payload: {
    mask: number;
    lessonProgressById: Record<string, number>;
    queued: boolean;
    message: string;
  }) => void;
  onToast: (message: string, kind?: 'info' | 'warning' | 'success') => void;
}) {
  const [step, setStep] = useState<StepKey>(initialStep);
  const [questionMode, setQuestionMode] = useState<'main' | 'variant'>(reviewMode ? 'variant' : 'main');

  // Audio settings & state
  const initPrefs = useMemo(() => loadPlaybackPrefs(), []);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>(() => loadPreferredVoice());
  const [speed, setSpeed] = useState<0.8 | 1 | 1.15>(initPrefs.speed);
  const [pauseMs, setPauseMs] = useState<number>(initPrefs.pauseMs);
  const [repeatOn, setRepeatOn] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playingSentenceIdx, setPlayingSentenceIdx] = useState<number | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [customAudioUrl, setCustomAudioUrl] = useState<string | null>(null);
  const [customAudioName, setCustomAudioName] = useState<string | null>(null);

  // Per-step listen counts (only incremented on UNINTERRUPTED playback end)
  const [listenCountByStep, setListenCountByStep] = useState<Record<StepKey, number>>({
    listen: 0,
    dictation: 0,
    shadowing: 0,
    speaking: 0,
  });

  // Step 1: Gist
  const [selectedChoiceId, setSelectedChoiceId] = useState<string>('');
  const [gistFeedback, setGistFeedback] = useState<GistCheckResult | null>(null);
  const [gistSubmitting, setGistSubmitting] = useState(false);
  const [gistSolved, setGistSolved] = useState(false);

  // Step 2: Dictation
  const [dictationText, setDictationText] = useState<string>(() => loadDictationDraft(lesson.id));
  const [dictationDiff, setDictationDiff] = useState<DictationResult | null>(null);
  const [dictationExpected, setDictationExpected] = useState<string | null>(null);
  const [dictationReviewed, setDictationReviewed] = useState(false);
  const [dictationChecking, setDictationChecking] = useState(false);
  const [dictationError, setDictationError] = useState<string | null>(null);

  // Step 3: Shadowing self-confirmation
  const [shadowChecks, setShadowChecks] = useState({ rhythm: false, stress: false, finalSounds: false });
  const [showShadowTranscript, setShowShadowTranscript] = useState(true);

  // Step 4: Speaking
  const [speakingNote, setSpeakingNote] = useState<string>(() => loadSpeakingDraft(lesson.id));
  const [showSpeakingHints, setShowSpeakingHints] = useState(false);
  const [showSpeakingTranscript, setShowSpeakingTranscript] = useState(false);
  const [speakingConfirmed, setSpeakingConfirmed] = useState(false);
  const [speakingFocus, setSpeakingFocus] = useState<'rhythm' | 'stress' | 'final_sounds' | 'own_idea' | ''>('');
  const [speakTimerSec, setSpeakTimerSec] = useState(0);
  const [speakTimerRunning, setSpeakTimerRunning] = useState(false);

  // Mic recording controller (strictly in-memory Blob URL; NEVER written to localStorage or sync queue)
  const controllerRef = useRef<MicRecorderController | null>(null);
  if (!controllerRef.current) controllerRef.current = new MicRecorderController();
  const [recState, setRecState] = useState<RecordingLifecycleState>('idle');
  const [recordElapsedMs, setRecordElapsedMs] = useState(0);
  const [activeTake, setActiveTake] = useState<RecordedTake | null>(null);
  const [recordScope, setRecordScope] = useState<RecordingScope>('full');
  const [recordSentenceIdx, setRecordSentenceIdx] = useState<number | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState<{ nextAction: () => void } | null>(null);
  const [savingStep, setSavingStep] = useState(false);
  const [stepNotice, setStepNotice] = useState<string | null>(null);

  const isRecording = recState === 'recording';
  const isRecBusy = recState === 'requesting' || recState === 'recording' || recState === 'stopping';
  const recordElapsed = Math.floor(recordElapsedMs / 1000);

  const activeTakeRef = useRef<RecordedTake | null>(null);
  activeTakeRef.current = activeTake;
  const customUrlRef = useRef<string | null>(null);
  customUrlRef.current = customAudioUrl;

  const crossedMidnight = localDayAtOpen !== currentLocalDay;
  const effectiveLocalDay = currentLocalDay;

  // Load English voices asynchronously (handles voiceschanged)
  useEffect(() => {
    let mounted = true;
    audioController.loadEnglishVoices().then((list) => {
      if (!mounted) return;
      setVoices(list);
      if (list.length > 0 && !loadPreferredVoice()) {
        const gb = list.find((v) => v.lang.toLowerCase().startsWith('en-gb')) ?? list[0];
        setSelectedVoiceUri(gb.voiceURI);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Reset per-lesson drafts cleanly when lesson changes
  useEffect(() => {
    setDictationText(loadDictationDraft(lesson.id));
    setSpeakingNote(loadSpeakingDraft(lesson.id));
    setDictationDiff(null);
    setDictationExpected(null);
    setDictationReviewed(false);
    setGistFeedback(null);
    setSelectedChoiceId('');
    setGistSolved(false);
    setShowSpeakingHints(false);
    setShowSpeakingTranscript(false);
    setSpeakingConfirmed(false);
    setSpeakingFocus('');
    setShadowChecks({ rhythm: false, stress: false, finalSounds: false });
    setStepNotice(null);
    setAudioError(null);
    setListenCountByStep({ listen: 0, dictation: 0, shadowing: 0, speaking: 0 });
    stopAllMedia();
    revokeTakeUrl(activeTakeRef.current);
    activeTakeRef.current = null;
    setActiveTake(null);
    setRecordScope('full');
    setRecordSentenceIdx(null);
    setRecordElapsedMs(0);
  }, [lesson.id]);

  // Free speaking guide timer (never awards completion automatically!)
  useEffect(() => {
    if (!speakTimerRunning) return;
    const id = window.setInterval(() => {
      setSpeakTimerSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [speakTimerRunning]);

  const releaseRecording = useCallback(() => {
    controllerRef.current?.cancel(setRecState);
    revokeTakeUrl(activeTakeRef.current);
    activeTakeRef.current = null;
    setActiveTake(null);
    setRecordElapsedMs(0);
  }, []);

  const stopAllMedia = useCallback(() => {
    audioController.stop();
    setIsPlaying(false);
    setPlayingSentenceIdx(null);
    setSpeakTimerRunning(false);
    controllerRef.current?.cancel(setRecState);
  }, []);

  // Cleanup everything on unmount (including late-resolving permission prompts!)
  useEffect(() => {
    const controller = controllerRef.current;
    return () => {
      audioController.stop();
      controller?.cancel();
      revokeTakeUrl(activeTakeRef.current);
      if (customUrlRef.current) URL.revokeObjectURL(customUrlRef.current);
    };
  }, []);

  // Persist drafts automatically
  useEffect(() => {
    saveDictationDraft(lesson.id, dictationText);
  }, [lesson.id, dictationText]);

  useEffect(() => {
    saveSpeakingDraft(lesson.id, speakingNote);
  }, [lesson.id, speakingNote]);

  useEffect(() => {
    savePlaybackPrefs(speed, pauseMs);
  }, [speed, pauseMs]);

  const guardUnsavedRecording = (action: () => void) => {
    if (activeTake || isRecBusy) {
      setConfirmDiscardOpen({ nextAction: action });
      return;
    }
    action();
  };

  const navigateStep = (next: StepKey) => {
    if (next === step) return;
    guardUnsavedRecording(() => {
      stopAllMedia();
      releaseRecording();
      setRecordScope('full');
      setRecordSentenceIdx(null);
      setStepNotice(null);
      setAudioError(null);
      setMicError(null);
      setStep(next);
    });
  };

  const handleClose = () => {
    guardUnsavedRecording(() => {
      stopAllMedia();
      releaseRecording();
      onClose();
    });
  };

  const handlePlay = (targetSentences: string[], opts?: { singleIndex?: number }) => {
    setAudioError(null);
    setIsPlaying(true);

    const onComplete = () => {
      setIsPlaying(false);
      setPlayingSentenceIdx(null);
      // Only increment full-passage listens when the whole lesson finishes uninterrupted
      if (opts?.singleIndex === undefined) {
        setListenCountByStep((prev) => ({ ...prev, [step]: prev[step] + 1 }));
      }
    };

    const onCancel = () => {
      setIsPlaying(false);
      setPlayingSentenceIdx(null);
    };

    const onError = (msg: string) => {
      setIsPlaying(false);
      setPlayingSentenceIdx(null);
      setAudioError(msg);
    };

    if (customAudioUrl && opts?.singleIndex === undefined) {
      audioController.playCustomAudio({
        url: customAudioUrl,
        rate: speed,
        repeat: repeatOn,
        callbacks: { onComplete, onCancel, onError },
      });
      return;
    }

    audioController.playSentences({
      sentences: targetSentences,
      rate: speed,
      voiceUri: selectedVoiceUri || undefined,
      pauseGapMs: pauseMs,
      repeat: repeatOn,
      callbacks: {
        onSentenceStart: (i) => setPlayingSentenceIdx(opts?.singleIndex ?? i),
        onComplete,
        onCancel,
        onError,
      },
    });
  };

  const handleStopAudio = () => {
    audioController.stop();
    setIsPlaying(false);
    setPlayingSentenceIdx(null);
  };

  const handleCustomAudioUpload = (file: File | null) => {
    if (!file) return;
    if (customAudioUrl) URL.revokeObjectURL(customAudioUrl);
    const url = URL.createObjectURL(file);
    setCustomAudioUrl(url);
    setCustomAudioName(file.name);
    setAudioError(null);
    onToast('Đã tải tệp âm thanh vào bộ nhớ thiết bị (không gửi lên máy chủ).', 'info');
  };

  const handleChangeRecordScope = (scope: RecordingScope, sentenceIndex: number | null) => {
    if (scope === recordScope && sentenceIndex === recordSentenceIdx) return;
    const apply = () => {
      stopAllMedia();
      releaseRecording();
      setRecordScope(scope);
      setRecordSentenceIdx(scope === 'sentence' ? sentenceIndex : null);
      setMicError(null);
    };
    guardUnsavedRecording(apply);
  };

  const handleToggleRecord = async () => {
    setMicError(null);
    if (recState === 'requesting' || recState === 'stopping') {
      // Prevent double clicks; allow explicit cancel during permission prompt
      return;
    }
    if (recState === 'recording') {
      controllerRef.current?.stop();
      return;
    }
    // Always stop sample audio before starting an independent recording take
    handleStopAudio();
    if (activeTake) {
      revokeTakeUrl(activeTake);
      setActiveTake(null);
    }

    const activeVoice = voices.find((v) => v.voiceURI === selectedVoiceUri);
    const locale = activeVoice?.lang ?? 'en-GB';
    const targetStep: 'shadowing' | 'speaking' = step === 'shadowing' ? 'shadowing' : 'speaking';
    const effectiveScope: RecordingScope = targetStep === 'speaking' ? 'full' : recordScope;
    const effectiveIdx = effectiveScope === 'sentence' ? recordSentenceIdx : null;
    const referenceText =
      targetStep === 'speaking'
        ? lesson.speakingPrompt
        : effectiveScope === 'sentence' && effectiveIdx !== null
          ? lesson.sentences[effectiveIdx] ?? lesson.sentences.join(' ')
          : lesson.sentences.join(' ');

    await controllerRef.current?.start({
      lessonId: lesson.id,
      step: targetStep,
      scope: effectiveScope,
      sentenceIndex: effectiveIdx,
      referenceText,
      locale,
      mode: 'local_only',
      consent: {
        status: 'local_only',
        provider: null,
        purpose: 'local_playback',
        scope: effectiveScope,
        decidedAtUtc: new Date().toISOString(),
      },
      onStateChange: setRecState,
      onTick: (ms) => setRecordElapsedMs(ms),
      onRecorded: (take) => {
        setActiveTake(take);
      },
      onError: (_state, msg) => {
        setMicError(msg);
      },
    });
  };

  const markTakePlayedBack = () => {
    setActiveTake((prev) => (prev && !prev.hasPlayedBack ? { ...prev, hasPlayedBack: true } : prev));
  };

  // Step 1: Check gist answer
  const handleCheckGist = async () => {
    if (!selectedChoiceId) return;
    const listens = listenCountByStep.listen;
    setGistSubmitting(true);
    setStepNotice(null);
    try {
      const res = await checkGistAnswer({
        lessonId: lesson.id,
        choiceId: selectedChoiceId,
        mode: questionMode,
        listenCount: listens,
        localDay: effectiveLocalDay,
        clientOpId: generateOpId('gist'),
      });
      setGistFeedback(res);
      if (res.correct) {
        setGistSolved(true);
        if (listens >= 1) {
          onStepCompleted({
            mask: res.progress.mask,
            lessonProgressById: res.lessonProgressById,
            queued: false,
            message: 'Đã hoàn thành Bước 1: Nghe lấy ý chính.',
          });
        } else {
          setStepNotice('Bạn chọn đúng, nhưng hãy phát hết đoạn âm thanh ít nhất 1 lượt rồi kiểm tra lại để được ghi nhận bước 1.');
        }
      }
    } catch (err) {
      setStepNotice(err instanceof Error ? err.message : 'Chưa gửi được câu trả lời. Vui lòng thử lại.');
    } finally {
      setGistSubmitting(false);
    }
  };

  // Step 2: Check dictation
  const handleCheckDictation = async () => {
    if (!dictationText.trim()) {
      setDictationError('Hãy gõ những gì bạn nghe được trước khi bấm đối chiếu.');
      return;
    }
    setDictationError(null);
    setDictationChecking(true);
    try {
      const res = await checkDictationText(lesson.id, dictationText);
      setDictationDiff(res.result);
      setDictationExpected(res.expectedText);
    } catch (err) {
      setDictationError(err instanceof Error ? err.message : 'Không đối chiếu được lúc này.');
    } finally {
      setDictationChecking(false);
    }
  };

  const handleCompleteDictation = async () => {
    if (listenCountByStep.dictation < 1 && listenCountByStep.listen < 1) {
      setStepNotice('Hãy nghe hết đoạn âm thanh ít nhất 1 lượt ở bước này hoặc bước 1 trước khi hoàn thành.');
      return;
    }
    if (!dictationDiff || !dictationReviewed) {
      setStepNotice('Hãy đối chiếu bản gõ và đánh dấu xác nhận đã soát lỗi.');
      return;
    }
    setSavingStep(true);
    setStepNotice(null);
    try {
      const res = await submitAttemptWithQueue({
        clientOpId: generateOpId('dict'),
        lessonId: lesson.id,
        localDay: effectiveLocalDay,
        step: 'dictation',
        attemptType: reviewMode ? 'review' : 'first',
        wer: dictationDiff.wer,
        missingWords: dictationDiff.missingWords,
        listenCount: Math.max(listenCountByStep.dictation, listenCountByStep.listen),
        selfConfirmed: true,
        completeStep: true,
      });
      if (res.queued) {
        onToast(res.error, 'warning');
        setStepNotice(res.error);
      } else {
        clearDictationDraft(lesson.id);
        onStepCompleted({
          mask: res.progress.mask,
          lessonProgressById: res.lessonProgressById,
          queued: false,
          message: 'Đã hoàn thành Bước 2: Nghe chép.',
        });
      }
    } catch (err) {
      setStepNotice(err instanceof Error ? err.message : 'Lỗi khi lưu bước 2.');
    } finally {
      setSavingStep(false);
    }
  };

  // Step 3: Complete Shadowing
  const handleCompleteShadowing = async () => {
    const anyListen = listenCountByStep.shadowing >= 1;
    if (!anyListen) {
      setStepNotice('Hãy nghe hết câu mẫu ở bước Shadowing ít nhất 1 lượt trước khi xác nhận.');
      return;
    }
    if (!shadowChecks.rhythm || !shadowChecks.stress || !shadowChecks.finalSounds) {
      setStepNotice('Hãy tự xác nhận cả 3 mục: nhịp/ngắt cụm, trọng âm và âm cuối.');
      return;
    }
    setSavingStep(true);
    setStepNotice(null);
    try {
      const recordingNote = activeTake
        ? activeTake.hasPlayedBack
          ? `Có tự ghi âm cục bộ (${activeTake.context.recordingId}) và đã nghe lại; không gửi máy chủ.`
          : `Có tự ghi âm cục bộ (${activeTake.context.recordingId}) nhưng chưa nghe lại; không gửi máy chủ.`
        : 'Tự luyện không dùng micro (chưa có điểm chấm máy).';
      const res = await submitAttemptWithQueue({
        clientOpId: generateOpId('shad'),
        lessonId: lesson.id,
        localDay: effectiveLocalDay,
        step: 'shadowing',
        attemptType: reviewMode ? 'review' : 'first',
        listenCount: listenCountByStep.shadowing,
        selfConfirmed: true,
        // Wave 01 fix: keep stress strictly separate from ownIdea (never map stress -> ownIdea)
        speakingCriteria: {
          rhythm: shadowChecks.rhythm,
          stress: shadowChecks.stress,
          finalSounds: shadowChecks.finalSounds,
        },
        note: recordingNote,
        completeStep: true,
      });
      if (res.queued) {
        onToast(res.error, 'warning');
        setStepNotice(res.error);
      } else {
        onStepCompleted({
          mask: res.progress.mask,
          lessonProgressById: res.lessonProgressById,
          queued: false,
          message: 'Đã hoàn thành Bước 3: Shadowing (tự xác nhận).',
        });
      }
    } catch (err) {
      setStepNotice(err instanceof Error ? err.message : 'Lỗi khi lưu bước 3.');
    } finally {
      setSavingStep(false);
    }
  };

  // Step 4: Complete Free Speaking
  const handleCompleteSpeaking = async () => {
    if (!speakingConfirmed) {
      setStepNotice('Hãy tự xác nhận bạn đã trả lời bằng ý riêng của mình.');
      return;
    }
    if (!speakingFocus) {
      setStepNotice('Hãy chọn 1 điểm ưu tiên cần cải thiện cho lần luyện sau.');
      return;
    }
    setSavingStep(true);
    setStepNotice(null);
    try {
      const speakingRecordingSuffix = activeTake
        ? activeTake.hasPlayedBack
          ? ` [Ghi âm cục bộ ${activeTake.context.recordingId}, đã nghe lại]`
          : ` [Ghi âm cục bộ ${activeTake.context.recordingId}, chưa nghe lại]`
        : '';
      const res = await submitAttemptWithQueue({
        clientOpId: generateOpId('spk'),
        lessonId: lesson.id,
        localDay: effectiveLocalDay,
        step: 'speaking',
        attemptType: reviewMode ? 'review' : 'first',
        listenCount: listenCountByStep.speaking,
        selfConfirmed: true,
        // Wave 01 fix: only record ownIdea + explicit focus; do not fabricate rhythm/finalSounds booleans
        speakingCriteria: {
          ownIdea: true,
          focusToImprove: speakingFocus,
        },
        note: (speakingNote.trim() + speakingRecordingSuffix).trim() || null,
        completeStep: true,
      });
      if (res.queued) {
        onToast(res.error, 'warning');
        setStepNotice(res.error);
      } else {
        onStepCompleted({
          mask: res.progress.mask,
          lessonProgressById: res.lessonProgressById,
          queued: false,
          message: 'Đã hoàn thành Bước 4: Nói tự do (tự xác nhận).',
        });
      }
    } catch (err) {
      setStepNotice(err instanceof Error ? err.message : 'Lỗi khi lưu bước 4.');
    } finally {
      setSavingStep(false);
    }
  };

  const stepIndex = STEP_ORDER.indexOf(step);
  const nextStep = stepIndex < 3 ? STEP_ORDER[stepIndex + 1] : null;
  const activeQuestion = questionMode === 'variant' ? lesson.variantQuestion : lesson;
  const noVoiceAvailable = voices.length === 0 && !customAudioUrl;

  return (
    <section aria-label={`Phòng luyện: ${lesson.title}`} className="space-y-5">
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="ghost" onClick={handleClose} aria-label="Quay lại trang chính">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Thoát</span>
          </Button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[20px] font-bold text-[#20233E] sm:text-[22px]">{lesson.title}</h1>
              <TopicBadge topic={lesson.topic} />
              {reviewMode && <StatusPill status="due" label="Ôn tập biến thể" />}
              {quickStart && <StatusPill status="todo" label="Khởi động nhanh 3 phút" />}
            </div>
            <p className="text-[13px] text-[#555B7A]">
              Bước {stepIndex + 1}/4 · {STEP_META[step].labelVi} ({STEP_META[step].minutes} phút gợi ý)
            </p>
          </div>
        </div>
      </div>

      {/* Midnight rollover notice */}
      {crossedMidnight && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#F9D6A4] bg-[#FFF4E5] p-3.5 text-[14px] text-[#7A3800]"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p>
            Đã qua nửa đêm! Bản nháp của bạn vẫn được giữ nguyên. Khi bấm hoàn thành, kết quả sẽ được ghi nhận vào ngày mới{' '}
            <strong>{currentLocalDay}</strong> (ngày mở bài trước đó: {localDayAtOpen}).
          </p>
        </div>
      )}

      {/* Stepper tabs */}
      <nav aria-label="Các bước luyện tập" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {STEP_ORDER.map((s, idx) => {
          const done = hasStep(todayMask, s);
          const active = s === step;
          const Icon =
            s === 'listen'
              ? Headphones
              : s === 'dictation'
                ? Keyboard
                : s === 'shadowing'
                  ? AudioWaveform
                  : Mic;
          return (
            <button
              key={s}
              type="button"
              onClick={() => navigateStep(s)}
              className={`flex min-h-[52px] cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-left text-[14px] font-semibold transition-colors ${
                active
                  ? 'border-[#6445DC] bg-[#6445DC] text-white shadow-sm'
                  : done
                    ? 'border-[#B8EAE4] bg-[#E6F7F5] text-[#0B6F67] hover:bg-[#D5F2EE]'
                    : 'border-[#E5E7F2] bg-white text-[#20233E] hover:bg-[#F3F4FA]'
              }`}
            >
              {done && !active ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">
                {idx + 1}. {STEP_META[s].shortVi}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Shared Audio Control Card (never auto-plays on load) */}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {isPlaying ? (
              <Button variant="danger" onClick={handleStopAudio}>
                <Square className="h-4 w-4" aria-hidden="true" />
                <span>Dừng</span>
              </Button>
            ) : (
              <Button onClick={() => handlePlay(lesson.sentences)}>
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>Nghe cả đoạn</span>
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => handlePlay(lesson.sentences)}
              aria-label="Phát lại toàn bộ đoạn"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Phát lại</span>
            </Button>
            <button
              type="button"
              onClick={() => setRepeatOn((r) => !r)}
              aria-pressed={repeatOn}
              className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-[14px] font-medium ${
                repeatOn
                  ? 'border-[#6445DC] bg-[#EFEBFD] text-[#4B2FC2]'
                  : 'border-[#E5E7F2] bg-white text-[#555B7A] hover:bg-[#F3F4FA]'
              }`}
            >
              <Repeat className="h-4 w-4" aria-hidden="true" />
              <span>Lặp: {repeatOn ? 'Bật' : 'Tắt'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="text-[#555B7A]">Tốc độ:</span>
            {([0.8, 1, 1.15] as const).map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => {
                  setSpeed(rate);
                  if (isPlaying) handleStopAudio();
                }}
                className={`min-h-[38px] cursor-pointer rounded-lg border px-2.5 font-semibold ${
                  speed === rate
                    ? 'border-[#6445DC] bg-[#EFEBFD] text-[#4B2FC2]'
                    : 'border-[#E5E7F2] bg-white text-[#20233E]'
                }`}
              >
                {rate}×
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-2.5 border-t border-[#EEF0F7] pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3 text-[13px] text-[#555B7A]">
            <span className="inline-flex items-center gap-1">
              <Volume2 className="h-4 w-4 text-[#6445DC]" aria-hidden="true" />
              <span>
                {customAudioUrl
                  ? `Tệp riêng: ${customAudioName}`
                  : 'Giọng đọc tổng hợp của thiết bị'}
              </span>
            </span>
            <span className="font-medium text-[#20233E]">
              Đã nghe trọn lượt: {listenCountByStep[step]}
            </span>
            <label className="inline-flex items-center gap-1.5">
              <span>Nghỉ:</span>
              <select
                aria-label="Khoảng nghỉ giữa các câu"
                value={pauseMs}
                onChange={(e) => setPauseMs(Number(e.target.value))}
                className="rounded-lg border border-[#E5E7F2] bg-white px-2 py-1 text-[#20233E]"
              >
                <option value={300}>0.3s</option>
                <option value={600}>0.6s</option>
                <option value={1200}>1.2s</option>
                <option value={2000}>2.0s</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {voices.length > 0 && !customAudioUrl && (
              <select
                aria-label="Chọn giọng tiếng Anh"
                value={selectedVoiceUri}
                onChange={(e) => {
                  setSelectedVoiceUri(e.target.value);
                  savePreferredVoice(e.target.value);
                }}
                className="max-w-[200px] rounded-lg border border-[#E5E7F2] bg-white px-2 py-1.5 text-[13px] text-[#20233E]"
              >
                {voices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            )}
            <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E5E7F2] bg-[#F7F8FC] px-3 text-[13px] font-medium text-[#20233E] hover:bg-[#EFEBFD]">
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Tải âm thanh riêng</span>
              <input
                type="file"
                accept="audio/*"
                className="sr-only"
                onChange={(e) => handleCustomAudioUpload(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>
        </div>

        {/* Individual sentence buttons (always available by sentence content, NOT text-length guessing) */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-[#555B7A]">Nghe từng câu:</span>
          {lesson.sentences.map((s, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => handlePlay([s], { singleIndex: idx })}
              className={`min-h-[38px] cursor-pointer rounded-lg border px-3 text-[13px] font-medium ${
                playingSentenceIdx === idx && isPlaying
                  ? 'border-[#6445DC] bg-[#6445DC] text-white'
                  : 'border-[#E5E7F2] bg-white text-[#20233E] hover:bg-[#EFEBFD]'
              }`}
            >
              Câu {idx + 1}
            </button>
          ))}
        </div>

        {/* Voice missing / playback error recovery */}
        {(audioError || noVoiceAvailable) && (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-[#F9D6A4] bg-[#FFF4E5] p-3 text-[14px] text-[#7A3800]"
          >
            <p className="font-semibold">
              {audioError ?? 'Thiết bị chưa tìm thấy giọng đọc tiếng Anh (en-*).'}
            </p>
            <p className="mt-1 text-[13px]">
              Cách khắc phục: cài gói giọng nói tiếng Anh trong cài đặt hệ điều hành/trình duyệt, dùng Chrome/Edge, hoặc bấm{' '}
              <strong>Tải âm thanh riêng</strong> phía trên. Nếu chưa có âm thanh, bạn vẫn có thể chuyển sang bước Nói tự do (hệ thống không tự đánh dấu đã nghe).
            </p>
          </div>
        )}
      </Card>

      {/* STEP 1: LISTEN FOR GIST (transcript strictly hidden before answering correctly) */}
      {step === 'listen' && (
        <Card className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[18px] font-bold text-[#20233E]">Bước 1: Nghe lấy ý chính</h2>
              <p className="text-[14px] text-[#555B7A]">
                Lời thoại đang được ẩn để luyện nghe hiểu trước khi nhìn chữ. {STEP_META.listen.requirementVi}
              </p>
            </div>
            <div className="flex items-center gap-1.5 rounded-xl border border-[#E5E7F2] bg-[#F7F8FC] p-1">
              <button
                type="button"
                onClick={() => {
                  setQuestionMode('main');
                  setSelectedChoiceId('');
                  setGistFeedback(null);
                  setGistSolved(false);
                }}
                className={`min-h-[34px] cursor-pointer rounded-lg px-2.5 text-[13px] font-medium ${
                  questionMode === 'main' ? 'bg-white text-[#6445DC] shadow-sm' : 'text-[#555B7A]'
                }`}
              >
                Câu chính
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuestionMode('variant');
                  setSelectedChoiceId('');
                  setGistFeedback(null);
                  setGistSolved(false);
                }}
                className={`min-h-[34px] cursor-pointer rounded-lg px-2.5 text-[13px] font-medium ${
                  questionMode === 'variant' ? 'bg-white text-[#6445DC] shadow-sm' : 'text-[#555B7A]'
                }`}
              >
                Câu biến thể (Ôn)
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-[#E5E7F2] bg-[#F7F8FC] p-4 sm:p-5">
            <p className="text-[17px] font-semibold text-[#20233E]">{activeQuestion.question}</p>
            <fieldset className="mt-3 space-y-2.5">
              <legend className="sr-only">Chọn đáp án đúng</legend>
              {activeQuestion.choices.map((choice) => {
                const selected = selectedChoiceId === choice.id;
                return (
                  <label
                    key={choice.id}
                    className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border px-4 py-2.5 text-[16px] transition-colors ${
                      selected
                        ? 'border-[#6445DC] bg-[#EFEBFD] font-semibold text-[#352087]'
                        : 'border-[#E5E7F2] bg-white text-[#20233E] hover:bg-[#F3F4FA]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="gist-choice"
                      value={choice.id}
                      checked={selected}
                      onChange={() => setSelectedChoiceId(choice.id)}
                      className="h-4 w-4 accent-[#6445DC]"
                    />
                    <span>{choice.text}</span>
                  </label>
                );
              })}
            </fieldset>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                onClick={handleCheckGist}
                disabled={!selectedChoiceId || gistSubmitting}
              >
                {gistSubmitting ? 'Đang kiểm tra...' : 'Kiểm tra đáp án'}
              </Button>
              {listenCountByStep.listen === 0 && (
                <span className="text-[13px] text-[#9A4700]">
                  Cần phát hết đoạn âm thanh ít nhất 1 lần trước khi được cộng bước 1.
                </span>
              )}
            </div>
          </div>

          {gistFeedback && !gistFeedback.correct && (
            <div role="status" className="rounded-xl border border-[#F9D6A4] bg-[#FFF4E5] p-4 text-[#7A3800]">
              <p className="font-semibold">Chưa đúng ở lượt này — hãy nghe lại chi tiết nhé!</p>
              {gistFeedback.hintVi && <p className="mt-1 text-[14px]">Gợi ý: {gistFeedback.hintVi}</p>}
              <p className="mt-1 text-[13px] opacity-85">
                {gistFeedback.isFirstAttempt
                  ? 'Kết quả lượt đầu đã được ghi riêng để theo dõi tiến bộ thật.'
                  : 'Bạn vẫn có thể nghe lại và chọn lại mà không bị trừ điểm.'}
              </p>
            </div>
          )}

          {gistFeedback && gistFeedback.correct && (
            <div role="status" className="space-y-2 rounded-xl border border-[#B8EAE4] bg-[#E6F7F5] p-4 text-[#0B5A53]">
              <p className="flex items-center gap-2 font-bold">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                <span>
                  Chính xác! ({gistFeedback.isFirstAttempt ? 'Đúng ngay lần đầu' : 'Đúng sau khi nghe gợi ý'})
                </span>
              </p>
              <p className="text-[14px]">
                <strong>Câu bằng chứng (Câu {gistFeedback.evidenceSentence}):</strong>{' '}
                “{gistFeedback.evidenceText}”
              </p>
              <p className="text-[14px]">{gistFeedback.explanationVi}</p>
              {gistFeedback.distractorReasonVi && (
                <p className="text-[13px] text-[#116961]">
                  <strong>Vì sao phương án kia sai:</strong> {gistFeedback.distractorReasonVi}
                </p>
              )}
            </div>
          )}

          {stepNotice && (
            <div className="rounded-xl border border-[#F6C0C9] bg-[#FDECEF] p-3 text-[14px] text-[#8E1428]">
              {stepNotice}
            </div>
          )}

          <div className="flex justify-end pt-2">
            {nextStep && (
              <Button
                variant={gistSolved || hasStep(todayMask, 'listen') ? 'primary' : 'secondary'}
                onClick={() => navigateStep(nextStep)}
              >
                <span>Sang bước 2: Nghe chép</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        </Card>
      )}

      {/* STEP 2: DICTATION (sequence-preserving word alignment) */}
      {step === 'dictation' && (
        <Card className="space-y-4 p-5 sm:p-6">
          <div>
            <h2 className="text-[18px] font-bold text-[#20233E]">Bước 2: Nghe chép chính tả</h2>
            <p className="text-[14px] text-[#555B7A]">
              Nghe từng câu ở 0.8× hoặc 1×, tự gõ lại toàn bộ đoạn trước khi xem đáp án mẫu. Bản nháp tự động lưu khi đóng nhầm.
            </p>
          </div>

          <div>
            <label htmlFor="dictation-input" className="mb-1.5 block text-[14px] font-semibold text-[#20233E]">
              Bản gõ của bạn (chỉ tính lỗi khi bấm Đối chiếu)
            </label>
            <textarea
              id="dictation-input"
              rows={4}
              value={dictationText}
              onChange={(e) => setDictationText(e.target.value)}
              placeholder="Nghe từng câu rồi gõ những gì bạn nghe được..."
              className="w-full rounded-xl border border-[#D9DCEB] bg-white p-3.5 text-[16px] leading-relaxed text-[#20233E] placeholder:text-[#8E93AC]"
            />
          </div>

          {dictationError && (
            <p role="alert" className="text-[14px] font-medium text-[#B31934]">
              {dictationError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={handleCheckDictation} disabled={dictationChecking}>
              {dictationChecking ? 'Đang đối chiếu...' : 'Đối chiếu bản chép'}
            </Button>
            <span className="text-[13px] text-[#555B7A]">
              Chuẩn hóa hoa thường, dấu câu, khoảng trắng và dấu nháy cong; giữ nguyên từ lặp và thứ tự từ.
            </span>
          </div>

          {dictationDiff && (
            <div className="space-y-4 rounded-2xl border border-[#E5E7F2] bg-[#F7F8FC] p-4 sm:p-5">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl bg-white p-3">
                  <div className="text-[12px] text-[#555B7A]">Tỷ lệ lỗi từ (WER)</div>
                  <div className="text-[20px] font-bold text-[#20233E]">{dictationDiff.werPercent}%</div>
                </div>
                <div className="rounded-xl bg-white p-3">
                  <div className="text-[12px] text-[#555B7A]">Từ thiếu</div>
                  <div className="text-[20px] font-bold text-[#B31934]">{dictationDiff.missing}</div>
                </div>
                <div className="rounded-xl bg-white p-3">
                  <div className="text-[12px] text-[#555B7A]">Từ thừa</div>
                  <div className="text-[20px] font-bold text-[#9A4700]">{dictationDiff.extra}</div>
                </div>
                <div className="rounded-xl bg-white p-3">
                  <div className="text-[12px] text-[#555B7A]">Thay thế</div>
                  <div className="text-[20px] font-bold text-[#6445DC]">{dictationDiff.substitutions}</div>
                </div>
              </div>

              {(dictationDiff.hasDuplicateIssue || dictationDiff.hasOrderIssue) && (
                <div className="rounded-xl border border-[#F9D6A4] bg-[#FFF4E5] px-3.5 py-2.5 text-[14px] text-[#7A3800]">
                  {dictationDiff.hasDuplicateIssue && <p>• Phát hiện thiếu/thừa <strong>từ lặp</strong> trong câu.</p>}
                  {dictationDiff.hasOrderIssue && <p>• Phát hiện dấu hiệu <strong>sai thứ tự từ</strong>.</p>}
                </div>
              )}

              <div>
                <p className="mb-2 text-[14px] font-semibold text-[#20233E]">
                  So sánh theo thứ tự (có cả ký hiệu và nhãn chữ):
                </p>
                <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#E5E7F2] bg-white p-3 text-[15px] leading-relaxed">
                  {dictationDiff.tokens.map((t, idx) => {
                    if (t.op === 'equal') {
                      return (
                        <span key={idx} className="rounded px-1.5 py-0.5 text-[#20233E]">
                          {t.expected}
                        </span>
                      );
                    }
                    if (t.op === 'missing') {
                      return (
                        <span
                          key={idx}
                          className="rounded border border-[#F6C0C9] bg-[#FDECEF] px-1.5 py-0.5 text-[#9E142C]"
                          title="Thiếu từ"
                        >
                          [Thiếu: {t.expected}]
                        </span>
                      );
                    }
                    if (t.op === 'extra') {
                      return (
                        <span
                          key={idx}
                          className="rounded border border-[#F9D6A4] bg-[#FFF4E5] px-1.5 py-0.5 text-[#9A4700] line-through"
                          title="Thừa từ"
                        >
                          [Thừa: {t.actual}]
                        </span>
                      );
                    }
                    return (
                      <span
                        key={idx}
                        className="rounded border border-[#DDD4FB] bg-[#EFEBFD] px-1.5 py-0.5 text-[#4B2FC2]"
                        title="Thay thế"
                      >
                        {t.actual} → <strong>{t.expected}</strong>
                      </span>
                    );
                  })}
                </div>
              </div>

              {dictationExpected && (
                <p className="text-[14px] text-[#555B7A]">
                  <strong>Bản gốc đầy đủ:</strong> {dictationExpected}
                </p>
              )}

              {/* Triggered listening/grammar notes (e.g. 'used to' in es-03) */}
              {dictationDiff.triggeredNotes.map((note, idx) => (
                <div
                  key={idx}
                  className="flex flex-col gap-2 rounded-xl border border-[#DDD4FB] bg-[#F3F0FD] p-3.5 text-[14px] text-[#352087] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="font-semibold">
                      Lưu ý cụm “{note.phrase}” (Câu {note.sentenceIndex}):
                    </p>
                    <p className="mt-0.5">{note.noteVi}</p>
                  </div>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      handlePlay([lesson.sentences[note.sentenceIndex - 1]], {
                        singleIndex: note.sentenceIndex - 1,
                      })
                    }
                    className="shrink-0"
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    <span>Nghe lại câu {note.sentenceIndex}</span>
                  </Button>
                </div>
              ))}

              <p className="flex items-start gap-2 text-[13px] text-[#555B7A]">
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Hệ thống tách lỗi nghe khỏi lỗi chính tả khi chưa có bằng chứng âm thanh — không gán lỗi phát âm từ bản gõ.
                </span>
              </p>

              <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-[#D9DCEB] bg-white px-3.5 py-2 text-[15px] font-medium text-[#20233E]">
                <input
                  type="checkbox"
                  checked={dictationReviewed}
                  onChange={(e) => setDictationReviewed(e.target.checked)}
                  className="h-4 w-4 accent-[#0D9488]"
                />
                <span>Tôi đã đối chiếu bản gốc và soát lại các từ thiếu / thừa / thay thế.</span>
              </label>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="done"
                  onClick={handleCompleteDictation}
                  disabled={savingStep || !dictationReviewed}
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>{savingStep ? 'Đang lưu...' : 'Hoàn thành bước 2'}</span>
                </Button>
              </div>
            </div>
          )}

          {stepNotice && (
            <div className="rounded-xl border border-[#F6C0C9] bg-[#FDECEF] p-3 text-[14px] text-[#8E1428]">
              {stepNotice}
            </div>
          )}

          <div className="flex justify-end pt-2">
            {nextStep && (
              <Button variant="secondary" onClick={() => navigateStep(nextStep)}>
                <span>Sang bước 3: Shadowing</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        </Card>
      )}

      {/* STEP 3: SHADOWING */}
      {step === 'shadowing' && (
        <Card className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[18px] font-bold text-[#20233E]">Bước 3: Shadowing (Nói đuổi)</h2>
              <p className="text-[14px] text-[#555B7A]">
                Bắt đầu ở 0.8× chậm nửa nhịp theo dấu ngắt cụm (/), sau đó tăng lên 1×. Khuyến khích đeo tai nghe khi ghi âm.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowShadowTranscript((v) => !v)}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#E5E7F2] bg-white px-3 text-[14px] font-medium text-[#20233E]"
            >
              {showShadowTranscript ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              <span>{showShadowTranscript ? 'Ẩn lời' : 'Hiện cụm nghĩa'}</span>
            </button>
          </div>

          {showShadowTranscript && (
            <div className="space-y-2 rounded-2xl border border-[#E5E7F2] bg-[#F7F8FC] p-4">
              {lesson.shadowChunks.map((chunk, idx) => (
                <div
                  key={idx}
                  className={`flex flex-col gap-2 rounded-xl border px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between ${
                    playingSentenceIdx === idx && isPlaying
                      ? 'border-[#6445DC] bg-[#EFEBFD]'
                      : 'border-[#E5E7F2] bg-white'
                  }`}
                >
                  <p className="text-[16px] font-medium leading-relaxed text-[#20233E]">
                    <span className="mr-2 text-[13px] font-bold text-[#6E7491]">{idx + 1}.</span>
                    {chunk}
                  </p>
                  <button
                    type="button"
                    onClick={() => handlePlay([lesson.sentences[idx]], { singleIndex: idx })}
                    className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[#E5E7F2] bg-[#F7F8FC] px-3 text-[13px] font-medium text-[#20233E] hover:bg-[#EFEBFD]"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Nghe câu {idx + 1}</span>
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Optional in-memory Mic Recorder (Wave 01 V2 lifecycle) */}
          <div className="space-y-3 rounded-2xl border border-[#E5E7F2] bg-[#F7F8FC] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-[15px] font-bold text-[#20233E]">Ghi âm để nghe lại và so sánh (tùy chọn)</h3>
                <p className="text-[13px] text-[#555B7A]">
                  Chỉ xin quyền micro khi bạn bấm Ghi âm. Tối đa {MAX_RECORD_SECONDS} giây. Bản thu chỉ lưu trong RAM thiết bị, không lưu <code>localStorage</code> và tự xóa khi đổi câu/bước hoặc đóng phòng luyện.
                </p>
                <p className="text-[12px] font-medium text-[#4B2FC2]">
                  Mẹo: nếu nói đuổi gần loa, hãy đeo tai nghe để micro không thu nhầm giọng mẫu.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {recState === 'requesting' ? (
                  <Button variant="danger" onClick={() => controllerRef.current?.cancel(setRecState)}>
                    <span>Hủy xin quyền</span>
                  </Button>
                ) : isRecording ? (
                  <Button variant="danger" onClick={handleToggleRecord}>
                    <Square className="h-4 w-4" aria-hidden="true" />
                    <span>Dừng ({formatTimeSec(recordElapsed)} / {formatTimeSec(MAX_RECORD_SECONDS)})</span>
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={handleToggleRecord} disabled={recState === 'stopping'}>
                    <Mic className="h-4 w-4" aria-hidden="true" />
                    <span>{recState === 'stopping' ? 'Đang xử lý…' : activeTake ? 'Ghi lại' : 'Ghi âm'}</span>
                  </Button>
                )}
              </div>
            </div>

            {/* Session mode & scope selector */}
            <div className="flex flex-col gap-2 border-t border-[#E5E7F2] pt-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <span className="font-medium text-[#555B7A]">Phạm vi thu:</span>
                <button
                  type="button"
                  onClick={() => handleChangeRecordScope('full', null)}
                  className={`min-h-[34px] cursor-pointer rounded-lg border px-2.5 font-medium ${
                    recordScope === 'full'
                      ? 'border-[#6445DC] bg-[#EFEBFD] text-[#4B2FC2]'
                      : 'border-[#E5E7F2] bg-white text-[#20233E]'
                  }`}
                >
                  Toàn bài
                </button>
                {lesson.sentences.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleChangeRecordScope('sentence', idx)}
                    className={`min-h-[34px] cursor-pointer rounded-lg border px-2.5 font-medium ${
                      recordScope === 'sentence' && recordSentenceIdx === idx
                        ? 'border-[#6445DC] bg-[#EFEBFD] text-[#4B2FC2]'
                        : 'border-[#E5E7F2] bg-white text-[#20233E]'
                    }`}
                  >
                    Câu {idx + 1}
                  </button>
                ))}
              </div>
              <span className="text-[12px] font-medium text-[#555B7A]" aria-live="polite">
                Trạng thái: <strong>{REC_STATE_LABELS[recState]}</strong>
              </span>
            </div>

            {/* Explicit session grading mode (Wave 01: only local practice enabled; no fake scores) */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E5E7F2] bg-white px-3 py-2 text-[13px]">
              <label className="inline-flex items-center gap-1.5 font-semibold text-[#20233E]">
                <input type="radio" name="shadow-mode" checked readOnly className="accent-[#6445DC]" />
                <span>Chỉ luyện trên máy</span>
              </label>
              <label
                className="inline-flex items-center gap-1.5 text-[#8E93AC]"
                title={WAVE1_PRONUNCIATION_STATUS.unavailableReasonVi ?? ''}
              >
                <input type="radio" name="shadow-mode" disabled checked={false} readOnly />
                <span>Chấm tự động khi dừng (Chưa kết nối)</span>
              </label>
              <span className="text-[12px] text-[#6E7491]">
                {WAVE1_PRONUNCIATION_STATUS.unavailableReasonVi}
              </span>
            </div>

            {micError && (
              <p role="alert" className="rounded-lg bg-[#FFF4E5] px-3 py-2 text-[13px] text-[#7A3800]">
                {micError}
              </p>
            )}

            {activeTake && (
              <div className="space-y-2 rounded-xl border border-[#E5E7F2] bg-white p-3">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <audio controls src={activeTake.url} onPlay={markTakePlayedBack} className="h-10 w-full sm:max-w-md" />
                  <div className="flex items-center gap-2 text-[13px] text-[#555B7A]">
                    <span>{(activeTake.durationMs / 1000).toFixed(1)}s</span>
                    <Button
                      variant="danger"
                      onClick={releaseRecording}
                      aria-label="Xóa bản ghi âm tạm thời"
                      className="min-h-[38px] px-3 py-1 text-[13px]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Xóa</span>
                    </Button>
                  </div>
                </div>
                <p className="text-[12px] text-[#6E7491]">
                  Lượt: <code>{activeTake.context.recordingId.slice(0, 14)}…</code> ·{' '}
                  {activeTake.context.scope === 'sentence' && activeTake.context.sentenceIndex !== null
                    ? `Câu ${activeTake.context.sentenceIndex + 1}`
                    : 'Toàn bài'}{' '}
                  · {activeTake.hasPlayedBack ? 'Đã nghe lại' : 'Chưa nghe lại'} ·{' '}
                  <strong>Chưa có điểm</strong>
                </p>
              </div>
            )}
          </div>

          {/* Honest self-confirmation criteria */}
          <fieldset className="space-y-2 rounded-2xl border border-[#E5E7F2] bg-white p-4">
            <legend className="px-1 text-[14px] font-bold text-[#20233E]">
              Tự xác nhận Shadowing (ghi nhận rõ là do bạn tự đánh giá):
            </legend>
            {[
              { key: 'rhythm' as const, label: 'Đã nói đuổi theo nhịp và ngắt đúng cụm nghĩa' },
              { key: 'stress' as const, label: 'Đã nhấn trọng âm ở các từ mang nội dung chính' },
              { key: 'finalSounds' as const, label: 'Đã để ý độ rõ của âm cuối (/s/, /t/, /d/, /k/...)' },
            ].map((item) => (
              <label
                key={item.key}
                className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg px-2 text-[15px] text-[#20233E] hover:bg-[#F7F8FC]"
              >
                <input
                  type="checkbox"
                  checked={shadowChecks[item.key]}
                  onChange={(e) => setShadowChecks((prev) => ({ ...prev, [item.key]: e.target.checked }))}
                  className="h-4 w-4 accent-[#0D9488]"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </fieldset>

          {stepNotice && (
            <div className="rounded-xl border border-[#F6C0C9] bg-[#FDECEF] p-3 text-[14px] text-[#8E1428]">
              {stepNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <Button
              variant="done"
              onClick={handleCompleteShadowing}
              disabled={savingStep}
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>{savingStep ? 'Đang lưu...' : 'Hoàn thành bước 3 (Tự xác nhận)'}</span>
            </Button>
            {nextStep && (
              <Button variant="secondary" onClick={() => navigateStep(nextStep)}>
                <span>Sang bước 4: Nói tự do</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        </Card>
      )}

      {/* STEP 4: FREE SPEAKING */}
      {step === 'speaking' && (
        <Card className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[18px] font-bold text-[#20233E]">Bước 4: Nói tự do (45–60 giây)</h2>
              <p className="text-[14px] text-[#555B7A]">
                Lời thoại đang được ẩn để bạn tự diễn đạt bằng ý của riêng mình. Đồng hồ chỉ để canh giờ, không tự cộng điểm.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowSpeakingTranscript((v) => !v)}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#E5E7F2] bg-white px-3 text-[14px] font-medium text-[#20233E]"
            >
              {showSpeakingTranscript ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              <span>{showSpeakingTranscript ? 'Ẩn lời mẫu' : 'Xem lại lời'}</span>
            </button>
          </div>

          <div className="rounded-2xl border border-[#DDD4FB] bg-[#F4F1FE] p-5">
            <span className="text-[12px] font-bold uppercase tracking-wider text-[#6445DC]">
              Câu hỏi nói tự do
            </span>
            <p className="mt-1 text-[21px] font-bold text-[#20233E]">{lesson.speakingPrompt}</p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                variant={speakTimerRunning ? 'danger' : 'primary'}
                onClick={() => setSpeakTimerRunning((v) => !v)}
              >
                <Clock className="h-4 w-4" aria-hidden="true" />
                <span>
                  {speakTimerRunning
                    ? `Dừng đồng hồ (${formatTimeSec(speakTimerSec)})`
                    : `Bắt đầu đếm 45–60s (${formatTimeSec(speakTimerSec)})`}
                </span>
              </Button>
              {speakTimerSec > 0 && (
                <Button variant="ghost" onClick={() => { setSpeakTimerRunning(false); setSpeakTimerSec(0); }}>
                  Đặt lại
                </Button>
              )}
              {recState === 'requesting' ? (
                <Button variant="danger" onClick={() => controllerRef.current?.cancel(setRecState)}>
                  <span>Hủy xin quyền</span>
                </Button>
              ) : isRecording ? (
                <Button variant="danger" onClick={handleToggleRecord}>
                  <Square className="h-4 w-4" aria-hidden="true" />
                  <span>Dừng ghi ({formatTimeSec(recordElapsed)} / {formatTimeSec(MAX_RECORD_SECONDS)})</span>
                </Button>
              ) : (
                <Button variant="secondary" onClick={handleToggleRecord} disabled={recState === 'stopping'}>
                  <Mic className="h-4 w-4" aria-hidden="true" />
                  <span>{recState === 'stopping' ? 'Đang xử lý…' : activeTake ? 'Ghi lại' : 'Ghi âm thử (tùy chọn)'}</span>
                </Button>
              )}
            </div>
            <p className="mt-2 text-[12px] text-[#555B7A]" aria-live="polite">
              Trạng thái mic: <strong>{REC_STATE_LABELS[recState]}</strong> · Chế độ: <strong>Chỉ luyện trên máy</strong> (chưa kết nối chấm máy).
            </p>
            {micError && (
              <p role="alert" className="mt-2.5 rounded-lg bg-[#FFF4E5] px-3 py-2 text-[13px] text-[#7A3800]">
                {micError}
              </p>
            )}
            {activeTake && (
              <div className="mt-3 space-y-2 rounded-xl border border-[#E5E7F2] bg-white p-3">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <audio controls src={activeTake.url} onPlay={markTakePlayedBack} className="h-10 w-full sm:max-w-md" />
                  <Button
                    variant="danger"
                    onClick={releaseRecording}
                    className="min-h-[38px] px-3 py-1 text-[13px]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Xóa bản ghi</span>
                  </Button>
                </div>
                <p className="text-[12px] text-[#6E7491]">
                  Lượt: <code>{activeTake.context.recordingId.slice(0, 14)}…</code> · {(activeTake.durationMs / 1000).toFixed(1)}s ·{' '}
                  {activeTake.hasPlayedBack ? 'Đã nghe lại' : 'Chưa nghe lại'} · <strong>Chưa có điểm</strong>
                </p>
              </div>
            )}
          </div>

          {showSpeakingTranscript && (
            <div className="rounded-xl border border-[#E5E7F2] bg-[#F7F8FC] p-3.5 text-[15px] text-[#20233E]">
              {lesson.sentences.join(' ')}
            </div>
          )}

          {/* Progressive hints: only revealed on explicit request AFTER user tries */}
          <div className="rounded-xl border border-[#E5E7F2] bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-[14px] font-semibold text-[#20233E]">
                <Lightbulb className="h-4 w-4 text-[#C25A00]" aria-hidden="true" />
                <span>Gợi ý mở rộng ý (chỉ mở sau khi bạn đã tự thử trả lời)</span>
              </span>
              <Button variant="ghost" onClick={() => setShowSpeakingHints((v) => !v)} className="min-h-[38px] px-3 text-[13px]">
                {showSpeakingHints ? 'Ẩn gợi ý' : 'Mở gợi ý'}
              </Button>
            </div>
            {showSpeakingHints && (
              <ul className="mt-2.5 list-disc space-y-1 pl-5 text-[14px] text-[#555B7A]">
                {lesson.speakingHintsVi.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <label htmlFor="speaking-note" className="mb-1.5 block text-[14px] font-semibold text-[#20233E]">
              Ghi chú ngắn ý chính / từ muốn nhớ (tùy chọn)
            </label>
            <textarea
              id="speaking-note"
              rows={2}
              value={speakingNote}
              onChange={(e) => setSpeakingNote(e.target.value)}
              placeholder="Ví dụ: overfitting = học thuộc dữ liệu cũ, không tổng quát hóa được..."
              className="w-full rounded-xl border border-[#D9DCEB] bg-white p-3 text-[15px] text-[#20233E]"
            />
          </div>

          <fieldset className="space-y-3 rounded-2xl border border-[#E5E7F2] bg-[#F7F8FC] p-4">
            <legend className="px-1 text-[14px] font-bold text-[#20233E]">
              Tự đánh giá nói tự do
            </legend>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-[15px] font-medium text-[#20233E]">
              <input
                type="checkbox"
                checked={speakingConfirmed}
                onChange={(e) => setSpeakingConfirmed(e.target.checked)}
                className="h-4 w-4 accent-[#0D9488]"
              />
              <span>Tôi đã tự trả lời thành tiếng bằng ý riêng của mình.</span>
            </label>
            <div>
              <p className="mb-2 text-[14px] font-medium text-[#555B7A]">
                Chọn 1 điểm ưu tiên muốn cải thiện lần sau:
              </p>
              <div className="flex flex-wrap gap-2">
                {SPEAKING_FOCUS_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSpeakingFocus(opt.id)}
                    aria-pressed={speakingFocus === opt.id}
                    className={`min-h-[42px] cursor-pointer rounded-xl border px-3.5 text-[14px] font-medium ${
                      speakingFocus === opt.id
                        ? 'border-[#6445DC] bg-[#6445DC] text-white'
                        : 'border-[#D9DCEB] bg-white text-[#20233E] hover:bg-[#EFEBFD]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </fieldset>

          {stepNotice && (
            <div className="rounded-xl border border-[#F6C0C9] bg-[#FDECEF] p-3 text-[14px] text-[#8E1428]">
              {stepNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <Button
              variant="done"
              onClick={handleCompleteSpeaking}
              disabled={savingStep || !speakingConfirmed || !speakingFocus}
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>{savingStep ? 'Đang lưu...' : 'Hoàn thành bước 4 (Tự xác nhận)'}</span>
            </Button>
            <Button variant="ghost" onClick={handleClose}>
              Về trang Hôm nay
            </Button>
          </div>
        </Card>
      )}

      {/* Unsaved recording confirmation dialog */}
      {confirmDiscardOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#20233E]/40 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="discard-title"
        >
          <Card className="w-full max-w-md space-y-4 p-6">
            <h3 id="discard-title" className="text-[18px] font-bold text-[#20233E]">
              Bỏ bản ghi âm chưa lưu?
            </h3>
            <p className="text-[14px] text-[#555B7A]">
              Bản ghi âm hiện tại chỉ lưu tạm trên trình duyệt. Khi đổi bước hoặc đóng phòng luyện, bản ghi sẽ bị xóa để bảo vệ quyền riêng tư.
            </p>
            <div className="flex justify-end gap-2.5">
              <Button variant="ghost" onClick={() => setConfirmDiscardOpen(null)}>
                Ở lại nghe lại
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  const act = confirmDiscardOpen.nextAction;
                  setConfirmDiscardOpen(null);
                  act();
                }}
              >
                Xóa &amp; tiếp tục
              </Button>
            </div>
          </Card>
        </div>
      )}
    </section>
  );
}
