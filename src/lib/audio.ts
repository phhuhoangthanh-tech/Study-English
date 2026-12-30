/**
 * Safe Web Speech API + Custom Audio File manager.
 * - Never auto-plays on load.
 * - Plays each sentence individually by content (no duration estimation).
 * - Waits for `voiceschanged` to discover English voices.
 * - Tracks generation token so cancelling/switching lessons never overlaps audio
 *   and never credits an interrupted play as completed.
 */

export interface AudioPlayCallbacks {
  onSentenceStart?: (index: number) => void;
  onComplete?: () => void;
  onCancel?: () => void;
  onError?: (messageVi: string) => void;
}

class AudioController {
  private playGen = 0;
  private pauseTimer: number | null = null;
  private customAudioEl: HTMLAudioElement | null = null;

  isSpeechSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  }

  async loadEnglishVoices(timeoutMs = 1200): Promise<SpeechSynthesisVoice[]> {
    if (!this.isSpeechSupported()) return [];
    const filterEn = (voices: SpeechSynthesisVoice[]) =>
      voices.filter((v) => v.lang.toLowerCase().startsWith('en'));

    const immediate = filterEn(window.speechSynthesis.getVoices());
    if (immediate.length > 0) return immediate;

    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.speechSynthesis.removeEventListener('voiceschanged', finish);
        resolve(filterEn(window.speechSynthesis.getVoices()));
      };
      window.speechSynthesis.addEventListener('voiceschanged', finish);
      window.setTimeout(finish, timeoutMs);
    });
  }

  stop(): void {
    this.playGen += 1;
    if (this.pauseTimer !== null) {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
    if (this.customAudioEl) {
      this.customAudioEl.pause();
      this.customAudioEl.currentTime = 0;
      this.customAudioEl.onended = null;
      this.customAudioEl.onerror = null;
      this.customAudioEl = null;
    }
    if (this.isSpeechSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel quirks in some browsers
      }
    }
  }

  /** Play a sequence of sentences cleanly. Only calls onComplete if EVERY sentence finished uncancelled. */
  playSentences(params: {
    sentences: string[];
    rate: 0.8 | 1 | 1.15;
    voiceUri?: string;
    pauseGapMs?: number;
    repeat?: boolean;
    callbacks?: AudioPlayCallbacks;
  }): void {
    this.stop();
    const gen = this.playGen;
    const { sentences, rate, voiceUri, pauseGapMs = 600, repeat = false, callbacks } = params;

    if (!this.isSpeechSupported()) {
      callbacks?.onError?.(
        'Trình duyệt này chưa hỗ trợ giọng đọc tổng hợp. Bạn có thể chọn tệp âm thanh riêng hoặc đổi trình duyệt (Chrome/Edge/Safari).'
      );
      return;
    }
    if (sentences.length === 0) {
      callbacks?.onError?.('Bài học chưa có câu âm thanh.');
      return;
    }

    const voices = window.speechSynthesis.getVoices();
    const selectedVoice =
      (voiceUri ? voices.find((v) => v.voiceURI === voiceUri) : undefined) ??
      voices.find((v) => v.lang.toLowerCase().startsWith('en-gb')) ??
      voices.find((v) => v.lang.toLowerCase().startsWith('en-us')) ??
      voices.find((v) => v.lang.toLowerCase().startsWith('en'));

    if (!selectedVoice && voices.length > 0) {
      callbacks?.onError?.(
        'Thiết bị chưa có giọng đọc tiếng Anh (en-*). Hãy cài thêm gói giọng tiếng Anh hoặc tải tệp âm thanh cá nhân.'
      );
      return;
    }

    let idx = 0;
    const speakNext = () => {
      if (gen !== this.playGen) {
        callbacks?.onCancel?.();
        return;
      }
      if (idx >= sentences.length) {
        if (repeat) {
          idx = 0;
          this.pauseTimer = window.setTimeout(speakNext, Math.max(400, pauseGapMs));
          return;
        }
        callbacks?.onComplete?.();
        return;
      }

      const currentIdx = idx;
      const utt = new SpeechSynthesisUtterance(sentences[currentIdx]);
      utt.lang = selectedVoice?.lang ?? 'en-GB';
      if (selectedVoice) utt.voice = selectedVoice;
      utt.rate = rate;

      utt.onstart = () => {
        if (gen !== this.playGen) return;
        callbacks?.onSentenceStart?.(currentIdx);
      };

      utt.onend = () => {
        if (gen !== this.playGen) return;
        idx += 1;
        if (idx >= sentences.length && !repeat) {
          callbacks?.onComplete?.();
          return;
        }
        this.pauseTimer = window.setTimeout(speakNext, Math.max(150, pauseGapMs));
      };

      utt.onerror = (ev) => {
        if (gen !== this.playGen) return;
        if (ev.error === 'canceled' || ev.error === 'interrupted') {
          callbacks?.onCancel?.();
          return;
        }
        callbacks?.onError?.(
          'Không phát được giọng tổng hợp trên thiết bị. Hãy kiểm tra âm lượng, chọn giọng khác hoặc dùng tệp âm thanh.'
        );
      };

      try {
        window.speechSynthesis.speak(utt);
      } catch {
        callbacks?.onError?.('Trình duyệt từ chối phát âm thanh. Hãy bấm lại nút Phát.');
      }
    };

    speakNext();
  }

  /** Play a user-supplied local audio file (Blob URL stays strictly in browser memory). */
  playCustomAudio(params: {
    url: string;
    rate: 0.8 | 1 | 1.15;
    repeat?: boolean;
    callbacks?: AudioPlayCallbacks;
  }): void {
    this.stop();
    const gen = this.playGen;
    const audio = new Audio(params.url);
    audio.playbackRate = params.rate;
    audio.loop = Boolean(params.repeat);
    this.customAudioEl = audio;

    audio.onended = () => {
      if (gen !== this.playGen) return;
      if (!params.repeat) params.callbacks?.onComplete?.();
    };
    audio.onerror = () => {
      if (gen !== this.playGen) return;
      params.callbacks?.onError?.('Không đọc được tệp âm thanh này. Hãy thử MP3, WAV hoặc M4A.');
    };
    audio.play().catch(() => {
      if (gen !== this.playGen) return;
      params.callbacks?.onError?.('Không tự phát được tệp âm thanh. Hãy bấm lại nút Phát.');
    });
  }
}

export const audioController = new AudioController();
