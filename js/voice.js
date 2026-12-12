/**
 * 하이브리드 실시간 음성 추적 엔진.
 * 1차: Web Speech API + 로컬 한국어 퍼지 매칭 (0.1초 이내 즉각 반응)
 * 2차: 애드리브 홀드 / 매칭 실패 지속 시 onResyncRequest(Gemini Flash 프록시) 비동기 호출
 */

import { matchSpeechToScript, scoreParagraphRange } from './matcher.js';

export const VOICE_STATUS = {
  OFF: 'OFF',
  TRACKING: 'TRACKING',
  ADLIB_HOLD: 'ADLIB_HOLD',
  RESYNCING: 'RESYNCING',
  MANUAL_PAUSED: 'MANUAL_PAUSED',
  ERROR: 'ERROR',
};

export const VOICE_STATUS_LABELS = {
  OFF: '대기 중',
  TRACKING: '음성 추적 중',
  ADLIB_HOLD: '애드리브 감지 (위치 고정)',
  RESYNCING: 'Gemini 재동기화 중...',
  MANUAL_PAUSED: '수동 일시정지',
  ERROR: '인식 오류',
};

export class VoiceTracker {
  constructor(options = {}) {
    this.onStatusChange = options.onStatusChange || (() => {});
    this.onMatch = options.onMatch || (() => {});
    this.onTranscript = options.onTranscript || (() => {});
    this.onAudioLevel = options.onAudioLevel || (() => {});
    this.onMatchScores = options.onMatchScores || (() => {});
    this.onDiagnostics = options.onDiagnostics || (() => {});
    this.onResyncRequest = options.onResyncRequest || null;
    this.onError = options.onError || (() => {});

    this.paragraphs = [];
    this.currentIndex = 0;
    this.settings = {
      mode: 'overlap',
      voiceAdvanceThreshold: 80,
      voiceAdlibHoldSec: 2.5,
      voiceResyncEnabled: true,
      voiceLookaheadRange: 5,
    };

    this.status = VOICE_STATUS.OFF;
    this.running = false;
    this.recognition = null;
    this.restartTimer = null;

    this.finalBuffer = '';
    this.interimText = '';
    this.lastMatchAt = 0;
    this.lastSpokenAt = 0;
    this.lastAdvanceAt = 0;
    this.lastResyncAt = 0;
    this.lastResyncTranscript = '';
    this.adlibCheckTimer = null;
    this.resyncInFlight = false;
    this.startedAt = 0;
    this.firstResultLogged = false;
    this.meterStartTimer = null;

    // STT 진단 및 무인식 워치독 상태
    this.diagnostics = this._createEmptyDiagnostics();
    this.watchdogTimer = null;
    this.lastMicActiveAt = 0;
    this.lastAudioLevel = 0;

    // 마이크 입력 레벨 미터
    this.audioStream = null;
    this.audioContext = null;
    this.analyser = null;
    this.levelRafId = null;
    this.levelData = null;
  }

  static isSupported() {
    if (typeof window === 'undefined') return false;
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  updateContext({ paragraphs, currentIndex, settings }) {
    if (Array.isArray(paragraphs)) {
      this.paragraphs = paragraphs;
    }
    if (typeof currentIndex === 'number') {
      this.currentIndex = currentIndex;
    }
    if (settings && typeof settings === 'object') {
      this.settings = {
        ...this.settings,
        mode: settings.mode === 'scroll' ? 'scroll' : 'overlap',
        voiceAdvanceThreshold: settings.voiceAdvanceThreshold ?? this.settings.voiceAdvanceThreshold,
        voiceAdlibHoldSec: settings.voiceAdlibHoldSec ?? this.settings.voiceAdlibHoldSec,
        voiceResyncEnabled: settings.voiceResyncEnabled ?? this.settings.voiceResyncEnabled,
        voiceLookaheadRange: settings.voiceLookaheadRange ?? this.settings.voiceLookaheadRange,
      };
    }
  }

  setStatus(nextStatus, detail = '') {
    this.status = nextStatus;
    this.onStatusChange(nextStatus, detail);
  }

  _createEmptyDiagnostics() {
    return {
      firstResultSec: null,
      resultCount: 0,
      restartCount: 0,
      noSpeechCount: 0,
      errorCount: 0,
      lastError: '',
      lastResultAt: 0,
      stallWarning: false,
      stallSec: 0,
      lastMicLevel: 0,
    };
  }

  _emitDiagnostics() {
    const now = Date.now();
    const refTime = this.diagnostics.lastResultAt || this.startedAt;
    const elapsedSinceResultSec =
      this.running && refTime > 0 ? Number(((now - refTime) / 1000).toFixed(1)) : 0;
    this.onDiagnostics({
      ...this.diagnostics,
      elapsedSinceResultSec,
      lastMicLevel: this.lastAudioLevel,
    });
  }

  start() {
    if (!VoiceTracker.isSupported()) {
      const msg = '이 브라우저는 Web Speech API를 지원하지 않습니다. Chrome 또는 Edge를 사용해 주세요.';
      this.setStatus(VOICE_STATUS.ERROR, msg);
      this.onError(msg);
      return false;
    }

    if (this.running) {
      if (this.status === VOICE_STATUS.MANUAL_PAUSED) {
        this.resume();
      }
      return true;
    }

    this.running = true;
    this.finalBuffer = '';
    this.interimText = '';
    this.startedAt = Date.now();
    this.firstResultLogged = false;
    this.lastMatchAt = this.startedAt;
    this.lastSpokenAt = this.startedAt;
    this.lastResyncTranscript = '';
    this.lastMicActiveAt = 0;
    this.lastAudioLevel = 0;
    this.diagnostics = this._createEmptyDiagnostics();
    this._emitDiagnostics();

    this.setStatus(VOICE_STATUS.TRACKING, '음성 엔진 연결 중...');
    this._startRecognition();
    this._startAdlibMonitor();
    this._startWatchdog();
    // SpeechRecognition과 getUserMedia가 동시에 오디오 장치를 열어 초기 연결이 늦어지는 현상 완화
    clearTimeout(this.meterStartTimer);
    this.meterStartTimer = setTimeout(() => {
      if (this.running) this._startAudioLevelMeter();
    }, 400);
    return true;
  }

  stop() {
    this.running = false;
    clearTimeout(this.restartTimer);
    this.restartTimer = null;
    clearTimeout(this.meterStartTimer);
    this.meterStartTimer = null;
    clearInterval(this.adlibCheckTimer);
    this.adlibCheckTimer = null;
    clearInterval(this.watchdogTimer);
    this.watchdogTimer = null;

    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.stop();
      } catch {
        // 이미 중지된 경우 무시
      }
      this.recognition = null;
    }

    this._stopAudioLevelMeter();
    this.interimText = '';
    this.resyncInFlight = false;
    this.diagnostics.stallWarning = false;
    this.diagnostics.stallSec = 0;
    this._emitDiagnostics();
    this.onMatchScores([]);
    this.setStatus(VOICE_STATUS.OFF);
  }

  pauseByManualOverride() {
    if (!this.running) return;
    if (this.status === VOICE_STATUS.MANUAL_PAUSED) return;
    this.setStatus(VOICE_STATUS.MANUAL_PAUSED, '클리커/수동 조작 감지');
  }

  resume() {
    if (!this.running) {
      this.start();
      return;
    }
    this.interimText = '';
    this.finalBuffer = '';
    this.lastMatchAt = Date.now();
    this.lastSpokenAt = Date.now();
    this.lastResyncTranscript = '';
    this.setStatus(VOICE_STATUS.TRACKING, '음성 추적 재개됨');
  }

  /**
   * 테스트 및 외부 스트림 주입용으로 발화 텍스트를 처리합니다.
   */
  handleTranscript(text, isFinal = false) {
    const cleaned = String(text ?? '').trim();
    if (!cleaned) return;

    const now = Date.now();
    this.lastSpokenAt = now;

    if (isFinal) {
      this.finalBuffer = `${this.finalBuffer} ${cleaned}`.trim().slice(-240);
      this.interimText = '';
    } else {
      this.interimText = cleaned;
    }

    const combined = `${this.finalBuffer} ${this.interimText}`.trim();
    this.onTranscript(combined.slice(-140), this.interimText);

    if (!this.running && this.status === VOICE_STATUS.OFF) return;
    if (this.status === VOICE_STATUS.MANUAL_PAUSED) return;

    if (!this.firstResultLogged && this.startedAt > 0) {
      this.firstResultLogged = true;
      const elapsedSec = Number(((now - this.startedAt) / 1000).toFixed(1));
      this.diagnostics.firstResultSec = elapsedSec;
      this.setStatus(this.status, `첫 음성 인식 완료 (${elapsedSec.toFixed(1)}초) · 추적 중`);
    }
    this.diagnostics.resultCount += 1;
    this.diagnostics.lastResultAt = now;
    if (this.diagnostics.stallWarning) {
      this.diagnostics.stallWarning = false;
      this.diagnostics.stallSec = 0;
    }
    this._emitDiagnostics();

    // 이전 문장 잔여 버퍼가 다음 문장 매칭을 지연시키지 않도록
    // interim 단독 매칭과 combined 매칭 중 더 신뢰도 높은 결과를 우선 채택
    const matchQuery = this.interimText.length >= 4 ? this.interimText : combined;
    this.emitMatchScores(matchQuery);

    const lookAheadOpt = Math.max(2, Math.min(8, Number(this.settings.voiceLookaheadRange) || 5));
    let result = matchSpeechToScript(combined, this.paragraphs, this.currentIndex, {
      advanceThreshold: this.settings.voiceAdvanceThreshold,
      lookAhead: lookAheadOpt,
    });
    if (this.interimText.length >= 4) {
      const interimResult = matchSpeechToScript(this.interimText, this.paragraphs, this.currentIndex, {
        advanceThreshold: this.settings.voiceAdvanceThreshold,
        lookAhead: lookAheadOpt,
      });
      if (interimResult.matched && (!result.matched || interimResult.score >= result.score - 0.03)) {
        result = interimResult;
      }
    }

    if (result.matched) {
      this.lastMatchAt = now;
      if (this.status === VOICE_STATUS.ADLIB_HOLD || this.status === VOICE_STATUS.RESYNCING) {
        this.setStatus(VOICE_STATUS.TRACKING, '원고 위치 복귀됨');
      }

      // 연속 스크롤 모드에서는 단락 끝에서 다음 단락 첫 문장으로 강제 점프하지 않고,
      // 현재 찾은 문장을 중앙에 유지하며 자연스럽게 스크롤 흐름을 이어감
      if (this.settings.mode !== 'scroll' && result.shouldAdvance && now - this.lastAdvanceAt > 1000) {
        this.lastAdvanceAt = now;
        const nextIndex = Math.min(this.paragraphs.length - 1, this.currentIndex + 1);
        this.currentIndex = nextIndex;
        // 다음 단락과 이전 단락 발화가 겹치지 않도록 버퍼 축소
        this.finalBuffer = this.interimText ? '' : cleaned.slice(-20);
        this.onMatch({
          ...result,
          paragraphIndex: nextIndex,
          sentenceIndex: 0,
          advanced: true,
          source: 'local',
        });
        return;
      }

      if (result.paragraphIndex !== this.currentIndex) {
        this.currentIndex = result.paragraphIndex;
        this.lastAdvanceAt = now;
        // 새 단락으로 이동하면 이전 단락 버퍼를 비워 후속 문장 매칭 지연 방지
        if (isFinal) {
          this.finalBuffer = cleaned.slice(-40);
        } else {
          this.finalBuffer = '';
        }
      }
      this.onMatch({
        ...result,
        advanced: false,
        source: 'local',
      });
    } else {
      const holdMs = (Number(this.settings.voiceAdlibHoldSec) || 2.5) * 1000;
      if (now - this.lastMatchAt >= holdMs && this.status === VOICE_STATUS.TRACKING) {
        this.setStatus(VOICE_STATUS.ADLIB_HOLD, '원고 외 발화 감지 — 현재 위치 고정');
      }
      this._maybeRequestResync(combined, now);
    }
  }

  /**
   * 현재 설정된 거리(voiceLookaheadRange) 내 단락별 일치율을 계산해 콜백으로 전달합니다.
   * @param {string} [transcriptOverride]
   */
  emitMatchScores(transcriptOverride) {
    const sourceText =
      transcriptOverride !== undefined
        ? String(transcriptOverride)
        : `${this.finalBuffer} ${this.interimText}`.trim();
    if (!sourceText) {
      this.onMatchScores([]);
      return;
    }
    const scores = scoreParagraphRange(
      sourceText,
      this.paragraphs,
      this.currentIndex,
      this.settings.voiceLookaheadRange
    );
    this.onMatchScores(scores);
  }

  _startRecognition() {
    if (!this.running) return;
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new SpeechRecognition();
    recognition.lang = 'ko-KR';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      if (this.status === VOICE_STATUS.TRACKING) {
        this.setStatus(VOICE_STATUS.TRACKING, '마이크 입력 수신 중');
      }
    };

    recognition.onresult = (event) => {
      let interim = '';
      let finalChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const transcript = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          finalChunk += ` ${transcript}`;
        } else {
          interim += ` ${transcript}`;
        }
      }
      if (finalChunk.trim()) {
        this.handleTranscript(finalChunk.trim(), true);
      }
      if (interim.trim()) {
        this.handleTranscript(interim.trim(), false);
      }
    };

    recognition.onerror = (event) => {
      const errCode = event?.error || 'unknown';
      if (errCode === 'no-speech') {
        this.diagnostics.noSpeechCount += 1;
        this.diagnostics.lastError = errCode;
        this._emitDiagnostics();
        return;
      }
      if (errCode === 'aborted') {
        this.diagnostics.lastError = errCode;
        this._emitDiagnostics();
        return;
      }
      this.diagnostics.errorCount += 1;
      this.diagnostics.lastError = errCode;
      this._emitDiagnostics();
      if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
        const msg = '마이크 권한이 차단되었습니다. 브라우저 설정 또는 localhost/HTTPS 접속을 확인하세요.';
        this.running = false;
        this.setStatus(VOICE_STATUS.ERROR, msg);
        this.onError(msg);
        return;
      }
      if (errCode === 'network') {
        this.setStatus(VOICE_STATUS.ADLIB_HOLD, '음성 인식 네트워크 지연 (재연결 대기)');
      }
      if (errCode === 'audio-capture') {
        this.setStatus(VOICE_STATUS.ERROR, '마이크 입력 장치를 찾을 수 없습니다.');
      }
    };

    recognition.onend = () => {
      if (!this.running) return;
      this.diagnostics.restartCount += 1;
      this._emitDiagnostics();
      clearTimeout(this.restartTimer);
      this.restartTimer = setTimeout(() => {
        if (this.running) {
          this._startRecognition();
        }
      }, 250);
    };

    this.recognition = recognition;
    try {
      recognition.start();
    } catch {
      // 이미 시작 중이거나 일시 오류 시 재시도
      clearTimeout(this.restartTimer);
      this.restartTimer = setTimeout(() => {
        if (this.running) this._startRecognition();
      }, 500);
    }
  }

  /**
   * 마이크 입력 레벨은 감지되는데 STT 텍스트 수신이 5초 이상 없는 경우
   * 무인식 워치독 경고를 발생시킵니다.
   */
  _startWatchdog() {
    clearInterval(this.watchdogTimer);
    this.watchdogTimer = setInterval(() => {
      if (!this.running) return;
      const now = Date.now();
      const refTime = this.diagnostics.lastResultAt || this.startedAt;
      const silentSec = refTime > 0 ? (now - refTime) / 1000 : 0;
      const micRecentlyActive = this.lastMicActiveAt > 0 && now - this.lastMicActiveAt < 2500;
      const isStalled =
        this.status !== VOICE_STATUS.MANUAL_PAUSED &&
        this.status !== VOICE_STATUS.ERROR &&
        micRecentlyActive &&
        silentSec >= 5.0;

      this.diagnostics.stallWarning = isStalled;
      this.diagnostics.stallSec = isStalled ? Number(silentSec.toFixed(1)) : 0;
      this._emitDiagnostics();
    }, 500);
  }

  _recordAudioLevel(pct) {
    this.lastAudioLevel = pct;
    if (pct >= 12) {
      this.lastMicActiveAt = Date.now();
    }
    this.onAudioLevel(pct);
  }

  _startAdlibMonitor() {
    clearInterval(this.adlibCheckTimer);
    this.adlibCheckTimer = setInterval(() => {
      if (!this.running || this.status === VOICE_STATUS.MANUAL_PAUSED || this.status === VOICE_STATUS.RESYNCING) {
        return;
      }
      const now = Date.now();
      const holdMs = (Number(this.settings.voiceAdlibHoldSec) || 2.5) * 1000;
      const recentlySpoke = now - this.lastSpokenAt < 5000;
      if (recentlySpoke && now - this.lastMatchAt >= holdMs && this.status === VOICE_STATUS.TRACKING) {
        this.setStatus(VOICE_STATUS.ADLIB_HOLD, '원고 외 발화 감지 — 현재 위치 고정');
      }
    }, 500);
  }

  async _maybeRequestResync(combinedTranscript, now) {
    if (!this.settings.voiceResyncEnabled || typeof this.onResyncRequest !== 'function') return;
    if (this.resyncInFlight || this.status === VOICE_STATUS.MANUAL_PAUSED) return;

    const holdMs = (Number(this.settings.voiceAdlibHoldSec) || 2.5) * 1000;
    if (now - this.lastMatchAt < holdMs) return;

    // 쿨다운 최소 4초
    if (now - this.lastResyncAt < 4000) return;

    const snippet = combinedTranscript.slice(-360).trim();
    if (snippet.length < 10) return;
    if (snippet === this.lastResyncTranscript) return;

    this.resyncInFlight = true;
    this.lastResyncAt = now;
    this.lastResyncTranscript = snippet;
    this.setStatus(VOICE_STATUS.RESYNCING, 'Gemini Flash로 현재 위치 탐색 중...');

    try {
      const res = await this.onResyncRequest({
        transcript: snippet,
        paragraphs: this.paragraphs,
        currentIndex: this.currentIndex,
      });

      if (!this.running || this.status === VOICE_STATUS.MANUAL_PAUSED) return;

      const idx = typeof res?.paragraphIndex === 'number' ? res.paragraphIndex : null;
      const confidence = Number(res?.confidence ?? 0);
      if (idx !== null && idx >= 0 && idx < this.paragraphs.length && confidence >= 0.55) {
        this.currentIndex = idx;
        this.lastMatchAt = Date.now();
        this.lastAdvanceAt = Date.now();
        this.setStatus(VOICE_STATUS.TRACKING, `Gemini 재동기화 완료 (${idx + 1}번 단락)`);
        this.onMatch({
          matched: true,
          paragraphIndex: idx,
          sentenceIndex: 0,
          progress: 0,
          score: confidence,
          shouldAdvance: false,
          advanced: true,
          source: 'gemini',
          reason: res?.reason || 'gemini_resync',
        });
      } else {
        this.setStatus(VOICE_STATUS.ADLIB_HOLD, '애드리브 지속 중 (위치 고정)');
      }
    } catch (err) {
      if (this.running && this.status !== VOICE_STATUS.MANUAL_PAUSED) {
        this.setStatus(VOICE_STATUS.ADLIB_HOLD, `재동기화 대기 (${err.message || '연결 오류'})`);
      }
    } finally {
      this.resyncInFlight = false;
    }
  }

  async _startAudioLevelMeter() {
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      this.audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      this.audioContext = new AudioCtx();
      const source = this.audioContext.createMediaStreamSource(this.audioStream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 256;
      source.connect(this.analyser);
      this.levelData = new Uint8Array(this.analyser.frequencyBinCount);

      const tick = () => {
        if (!this.running || !this.analyser) return;
        this.analyser.getByteTimeDomainData(this.levelData);
        let sum = 0;
        for (let i = 0; i < this.levelData.length; i += 1) {
          const v = (this.levelData[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / this.levelData.length);
        const pct = Math.min(100, Math.round(rms * 280));
        this._recordAudioLevel(pct);
        this.levelRafId = requestAnimationFrame(tick);
      };
      this.levelRafId = requestAnimationFrame(tick);
    } catch {
      // 레벨 미터 실패는 STT 동작 자체를 막지 않음
      this._recordAudioLevel(0);
    }
  }

  _stopAudioLevelMeter() {
    if (this.levelRafId !== null) {
      cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }
    if (this.audioStream) {
      this.audioStream.getTracks().forEach((t) => t.stop());
      this.audioStream = null;
    }
    if (this.audioContext) {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    this.analyser = null;
    this._recordAudioLevel(0);
  }
}
