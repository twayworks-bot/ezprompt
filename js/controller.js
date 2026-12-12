import { formatParagraphHtml, formatParagraphSentencesHtml, parseScript } from './parser.js';
import { DEFAULT_SAMPLE_SCRIPT, sanitizeSettings, saveStateToStorage } from './store.js';
import { SyncManager } from './sync.js';
import { bindClickerShortcuts } from './input.js';
import { VOICE_STATUS, VOICE_STATUS_LABELS, VoiceTracker } from './voice.js';
import {
  createScript,
  deleteScript,
  getAppPrefix,
  getBackupDownloadUrl,
  getDownloadScriptUrl,
  getScript,
  getVoiceStatus,
  listScripts,
  restoreBackup,
  restoreRevision,
  resyncVoicePosition,
  updateScript,
} from './api.js';

export function initController(initialState) {
  const state = initialState;
  const rootEl = document.getElementById('controller-app');
  rootEl.classList.remove('hidden');

  // DOM 참조
  const elCounter = document.getElementById('ctrl-counter');
  const elScriptTitleBadge = document.getElementById('ctrl-script-title');
  const elBlackoutBadge = document.getElementById('ctrl-blackout-badge');
  const elBtnBlackout = document.getElementById('btn-blackout');
  const elSyncStatus = document.getElementById('sync-status');

  const elModeOverlapBtn = document.getElementById('mode-overlap-btn');
  const elModeScrollBtn = document.getElementById('mode-scroll-btn');
  const elModeHint = document.getElementById('mode-hint');
  const elAutoScrollGroup = document.getElementById('auto-scroll-group');
  const elBtnAutoScrollToggle = document.getElementById('btn-autoscroll-toggle');
  const elBtnScrollTop = document.getElementById('btn-scroll-top');

  const elFontFamily = document.getElementById('input-font-family');
  const elFontSize = document.getElementById('input-font-size');
  const elLetterSpacing = document.getElementById('input-letter-spacing');
  const elLineHeight = document.getElementById('input-line-height');
  const elNextOpacity = document.getElementById('input-next-opacity');
  const elScrollSpeed = document.getElementById('input-scroll-speed');
  const elShowDivider = document.getElementById('input-show-divider');

  const elValFontSize = document.getElementById('val-font-size');
  const elValLetterSpacing = document.getElementById('val-letter-spacing');
  const elValLineHeight = document.getElementById('val-line-height');
  const elValNextOpacity = document.getElementById('val-next-opacity');
  const elValScrollSpeed = document.getElementById('val-scroll-speed');

  const elColorWhiteBtn = document.getElementById('color-white-btn');
  const elColorYellowBtn = document.getElementById('color-yellow-btn');
  const elBgBlackBtn = document.getElementById('bg-black-btn');
  const elBgDarkgrayBtn = document.getElementById('bg-darkgray-btn');

  const elPreviewScreen = document.getElementById('ctrl-preview-screen');
  const elPreviewCurrent = document.getElementById('ctrl-preview-current');
  const elPreviewDivider = document.getElementById('ctrl-preview-divider');
  const elPreviewNext = document.getElementById('ctrl-preview-next');

  const elParaList = document.getElementById('ctrl-para-list');
  const elParaTotalCount = document.getElementById('para-total-count');
  const elParaRangeBadge = document.getElementById('para-voice-range-badge');

  // 원고 편집 모달 DOM
  const elModal = document.getElementById('editor-modal');
  const elTitleInput = document.getElementById('script-title-input');
  const elTextarea = document.getElementById('script-textarea');
  const elEditorPreviewCount = document.getElementById('editor-para-preview-count');

  // 원고 관리/복원 모달 DOM
  const elLibModal = document.getElementById('library-modal');
  const elLibSearch = document.getElementById('library-search');
  const elLibList = document.getElementById('library-script-list');
  const elLibDetailEmpty = document.getElementById('library-detail-empty');
  const elLibDetailContent = document.getElementById('library-detail-content');
  const elLibDetailTitle = document.getElementById('lib-detail-title');
  const elLibDetailMeta = document.getElementById('lib-detail-meta');
  const elLibRevList = document.getElementById('lib-revision-list');
  const elLibPreviewLabel = document.getElementById('lib-preview-label');
  const elLibPreviewText = document.getElementById('lib-preview-text');
  const elBackupFileInput = document.getElementById('input-backup-file');

  // 실시간 음성 추적 UI DOM (컨트롤 창 전용)
  const elVoiceStatusBadge = document.getElementById('voice-status-badge');
  const elBtnVoiceToggle = document.getElementById('btn-voice-toggle');
  const elBtnVoiceResume = document.getElementById('btn-voice-resume');
  const elVoiceMeterFill = document.getElementById('voice-meter-fill');
  const elVoiceTranscriptText = document.getElementById('voice-transcript-text');
  const elVoiceWatchdogAlert = document.getElementById('voice-watchdog-alert');
  const elDiagFirstResult = document.getElementById('diag-first-result');
  const elDiagResultCount = document.getElementById('diag-result-count');
  const elDiagLastElapsed = document.getElementById('diag-last-elapsed');
  const elDiagRestartCount = document.getElementById('diag-restart-count');
  const elDiagNoSpeechCount = document.getElementById('diag-nospeech-count');
  const elDiagErrorCount = document.getElementById('diag-error-count');
  const elVoiceDetailHint = document.getElementById('voice-detail-hint');
  const elVoiceThreshold = document.getElementById('input-voice-threshold');
  const elValVoiceThreshold = document.getElementById('val-voice-threshold');
  const elVoiceHold = document.getElementById('input-voice-hold');
  const elValVoiceHold = document.getElementById('val-voice-hold');
  const elVoiceLookahead = document.getElementById('input-voice-lookahead');
  const elValVoiceLookahead = document.getElementById('val-voice-lookahead');
  const elVoiceHighlight = document.getElementById('input-voice-highlight');
  const elVoiceResync = document.getElementById('input-voice-resync');
  const elVoiceGeminiStatus = document.getElementById('voice-gemini-status');

  let libraryScripts = [];
  let selectedLibScript = null;
  let selectedRevId = null;
  let activeSentenceIndex = -1;
  let geminiEnabled = false;
  let paragraphMatchScores = new Map(); // paragraphIndex -> { percent, sentenceIndex, progress }

  function getScoreLevelClass(percent) {
    if (percent >= 70) return 'score-high';
    if (percent >= 40) return 'score-mid';
    return 'score-low';
  }

  function applyScoreOverlay(itemEl, scoreInfo, isWaiting = false) {
    itemEl.classList.add('in-voice-range');

    let badge = itemEl.querySelector('.para-item-score');
    if (!badge) {
      badge = document.createElement('span');
      itemEl.appendChild(badge);
    }
    let bar = itemEl.querySelector('.para-item-match-bar');
    if (!bar) {
      bar = document.createElement('div');
      itemEl.appendChild(bar);
    }

    if (isWaiting || !scoreInfo) {
      badge.textContent = '대기';
      badge.className = 'para-item-score score-wait';
      badge.title = '음성 추적 검색 범위 (발화 대기 중)';
      bar.className = 'para-item-match-bar score-wait';
      bar.style.width = '100%';
    } else {
      const levelClass = getScoreLevelClass(scoreInfo.percent);
      const sentNo = (scoreInfo.sentenceIndex ?? 0) + 1;
      const progPct = Math.round((scoreInfo.progress ?? 0) * 100);
      badge.textContent = `${scoreInfo.percent}%`;
      badge.className = `para-item-score ${levelClass}`;
      badge.title = `발화 일치율 ${scoreInfo.percent}% · 매칭 문장 #${sentNo} · 단락 진행률 ${progPct}%`;
      bar.className = `para-item-match-bar ${levelClass}`;
      bar.style.width = `${scoreInfo.percent}%`;
    }
  }

  function clearScoreOverlay(itemEl) {
    itemEl.classList.remove('in-voice-range');
    const badge = itemEl.querySelector('.para-item-score');
    if (badge) badge.remove();
    const bar = itemEl.querySelector('.para-item-match-bar');
    if (bar) bar.remove();
  }

  function updateParagraphScoreBadges() {
    const minIdx = state.currentIndex;
    const maxIdx = Math.min(state.paragraphs.length - 1, state.currentIndex + state.settings.voiceLookaheadRange);
    const showOverlay = voiceTracker.running;

    if (elParaRangeBadge) {
      elParaRangeBadge.classList.toggle('hidden', !showOverlay);
      if (showOverlay) {
        elParaRangeBadge.textContent = `음성 검색 범위: ${minIdx + 1}~${maxIdx + 1}번`;
      }
    }

    const items = elParaList.querySelectorAll('.para-item');
    items.forEach((item, i) => {
      const inRange = showOverlay && i >= minIdx && i <= maxIdx;
      if (inRange) {
        const info = paragraphMatchScores.get(i) || null;
        applyScoreOverlay(item, info, info === null);
      } else {
        clearScoreOverlay(item);
      }
    });
  }

  function renderVoiceStatus(status, detail = '') {
    const label = VOICE_STATUS_LABELS[status] || status;
    elVoiceStatusBadge.textContent = label;
    elVoiceStatusBadge.className = `voice-status-badge status-${String(status).toLowerCase()}`;

    const isActive = status !== VOICE_STATUS.OFF && status !== VOICE_STATUS.ERROR;
    elBtnVoiceToggle.textContent = isActive ? '음성 추적 중지' : '음성 추적 시작';
    elBtnVoiceToggle.classList.toggle('is-active', isActive);
    elBtnVoiceResume.classList.toggle('hidden', status !== VOICE_STATUS.MANUAL_PAUSED);

    if (detail) {
      elVoiceDetailHint.textContent = detail;
    } else if (status === VOICE_STATUS.OFF) {
      elVoiceDetailHint.textContent = '로컬 STT 우선 추적 · 송출 창에는 상태 배지가 노출되지 않습니다.';
    }
  }

  const voiceTracker = new VoiceTracker({
    onStatusChange: (status, detail) => {
      renderVoiceStatus(status, detail);
    },
    onAudioLevel: (pct) => {
      elVoiceMeterFill.style.width = `${pct}%`;
    },
    onTranscript: (snippet) => {
      elVoiceTranscriptText.textContent = snippet || '음성 대기 중...';
    },
    onDiagnostics: (diag) => {
      elDiagFirstResult.textContent = diag.firstResultSec !== null ? `${diag.firstResultSec.toFixed(1)}초` : '-';
      elDiagResultCount.textContent = String(diag.resultCount ?? 0);
      elDiagLastElapsed.textContent = diag.elapsedSinceResultSec > 0 ? `${diag.elapsedSinceResultSec.toFixed(1)}초` : '-';
      elDiagRestartCount.textContent = String(diag.restartCount ?? 0);
      elDiagNoSpeechCount.textContent = String(diag.noSpeechCount ?? 0);
      elDiagErrorCount.textContent = String(diag.errorCount ?? 0);

      if (diag.stallWarning) {
        elVoiceWatchdogAlert.classList.remove('hidden');
        const errHint = diag.lastError ? ` · 최근 오류: ${diag.lastError}` : '';
        elVoiceWatchdogAlert.textContent =
          `⚠ 마이크 입력(${diag.lastMicLevel}%) 감지 중이나 ${diag.stallSec.toFixed(1)}초간 STT 텍스트 없음 (노이즈 억제/에코 캔슬링·연속 발화 정지·네트워크 확인${errHint})`;
      } else {
        elVoiceWatchdogAlert.classList.add('hidden');
      }
    },
    onMatchScores: (scores) => {
      paragraphMatchScores = new Map();
      if (Array.isArray(scores)) {
        scores.forEach((item) => {
          paragraphMatchScores.set(item.index, {
            percent: item.percent,
            sentenceIndex: item.sentenceIndex,
            progress: item.progress,
          });
        });
      }
      updateParagraphScoreBadges();
    },
    onMatch: (match) => {
      const prevIdx = state.currentIndex;
      const nextIdx = Math.max(0, Math.min(state.paragraphs.length - 1, match.paragraphIndex));
      activeSentenceIndex = state.settings.voiceHighlight ? match.sentenceIndex : -1;

      if (nextIdx !== prevIdx) {
        state.currentIndex = nextIdx;
        persistAndRender(false);
        sync.post('NAVIGATE', {
          currentIndex: nextIdx,
          sentenceIndex: activeSentenceIndex,
          source: match.source || 'voice',
          smooth: true,
        });
      } else {
        // 같은 단락 내 문장 하이라이트만 경량 갱신 (innerHTML 재생성 최소화)
        if (state.settings.voiceHighlight) {
          const spans = elPreviewCurrent.querySelectorAll('.prompt-sentence');
          if (spans.length > 0) {
            spans.forEach((span) => {
              const sIdx = Number(span.getAttribute('data-sentence-idx'));
              span.classList.toggle('is-current', sIdx === activeSentenceIndex);
            });
          } else {
            elPreviewCurrent.innerHTML = formatParagraphSentencesHtml(
              state.paragraphs[state.currentIndex] || '',
              activeSentenceIndex
            );
          }
        }
        sync.post('VOICE_HIGHLIGHT', {
          currentIndex: state.currentIndex,
          sentenceIndex: activeSentenceIndex,
          enabled: state.settings.voiceHighlight,
        });
      }
    },
    onResyncRequest: async (payload) => {
      if (!geminiEnabled) {
        throw new Error('Gemini API 키 미설정');
      }
      return resyncVoicePosition(payload);
    },
    onError: (msg) => {
      elVoiceDetailHint.textContent = msg;
    },
  });

  function syncVoiceContext() {
    voiceTracker.updateContext({
      paragraphs: state.paragraphs,
      currentIndex: state.currentIndex,
      settings: state.settings,
    });
  }

  const sync = new SyncManager('controller', (msg) => {
    if (msg.sender === 'controller') return;

    switch (msg.type) {
      case 'STAGE_READY':
      case 'REQUEST_STATE':
        elSyncStatus.textContent = '송출 창 연결됨 (실시간 동기화 중)';
        broadcastFullState();
        break;
      case 'NAVIGATE':
        if (typeof msg.payload.currentIndex === 'number') {
          state.currentIndex = Math.max(0, Math.min(state.paragraphs.length - 1, msg.payload.currentIndex));
          if (msg.payload.source === 'manual') {
            activeSentenceIndex = -1;
            voiceTracker.pauseByManualOverride();
          }
          syncVoiceContext();
          persistAndRender(false);
        }
        break;
      case 'TOGGLE_BLACKOUT':
        state.blackout = Boolean(msg.payload.blackout);
        persistAndRender(false);
        break;
      default:
        break;
    }
  });

  function broadcastFullState() {
    sync.post('SYNC_STATE', {
      rawScript: state.rawScript,
      paragraphs: state.paragraphs,
      currentIndex: state.currentIndex,
      activeSentenceIndex,
      blackout: state.blackout,
      settings: state.settings,
    });
  }

  function persistAndRender(shouldBroadcast = true) {
    saveStateToStorage(state);
    render();
    if (shouldBroadcast) {
      broadcastFullState();
    }
  }

  function render() {
    const total = state.paragraphs.length;
    const idx = state.currentIndex;
    const s = state.settings;

    elCounter.textContent = `${idx + 1} / ${total}`;
    elScriptTitleBadge.textContent = state.activeScriptTitle || '임시 원고';
    elParaTotalCount.textContent = `총 ${total}개 단락`;

    // 블랙 스크린 상태
    elBlackoutBadge.classList.toggle('hidden', !state.blackout);
    elBtnBlackout.classList.toggle('active', state.blackout);
    elBtnBlackout.textContent = state.blackout ? '화면 가림 해제 (B)' : '화면 가림 (B)';
    elPreviewScreen.classList.toggle('blackout', state.blackout);

    // 모드 UI
    const isScroll = s.mode === 'scroll';
    elModeOverlapBtn.classList.toggle('active', !isScroll);
    elModeScrollBtn.classList.toggle('active', isScroll);
    elAutoScrollGroup.classList.toggle('hidden', !isScroll);
    elModeHint.textContent = isScroll
      ? '전체 원고를 연속 스크롤하며 클리커 이동 또는 자동 스크롤을 사용합니다.'
      : '상단(현재 단락 100%) + 하단(다음 단락 흐리게) 수동 전환';

    // 자동 스크롤 버튼 상태
    elBtnAutoScrollToggle.textContent = s.autoScrollPlaying ? '⏸ 자동 스크롤 일시정지' : '▶ 자동 스크롤 시작';

    // 입력 값 및 레이블 동기화
    elFontFamily.value = s.fontFamily;
    elFontSize.value = s.fontSize;
    elLetterSpacing.value = s.letterSpacing;
    elLineHeight.value = s.lineHeight;
    elNextOpacity.value = s.nextOpacity;
    elScrollSpeed.value = s.scrollSpeed;
    elShowDivider.checked = s.showDivider;
    elVoiceThreshold.value = s.voiceAdvanceThreshold;
    elValVoiceThreshold.textContent = `${s.voiceAdvanceThreshold}%`;
    elVoiceHold.value = s.voiceAdlibHoldSec;
    elValVoiceHold.textContent = `${Number(s.voiceAdlibHoldSec).toFixed(1)}초`;
    elVoiceLookahead.value = s.voiceLookaheadRange;
    elValVoiceLookahead.textContent = `${s.voiceLookaheadRange}단락`;
    elVoiceHighlight.checked = s.voiceHighlight;
    elVoiceResync.checked = s.voiceResyncEnabled;

    elValFontSize.textContent = `${s.fontSize} pt`;
    elValLetterSpacing.textContent = `${s.letterSpacing > 0 ? '+' : ''}${Number(s.letterSpacing).toFixed(1)}%`;
    elValLineHeight.textContent = `${s.lineHeight}%`;
    elValNextOpacity.textContent = `${s.nextOpacity}%`;
    elValScrollSpeed.textContent = `${s.scrollSpeed} px/s`;

    elColorWhiteBtn.classList.toggle('active', s.textColor === '#FFFFFF');
    elColorYellowBtn.classList.toggle('active', s.textColor === '#FFF59D');
    elBgBlackBtn.classList.toggle('active', s.bgColor === '#000000');
    elBgDarkgrayBtn.classList.toggle('active', s.bgColor === '#121212');

    // 실시간 미리보기 렌더링 (FullHD 대비 축소 비율 약 0.25 적용)
    const previewScale = 0.25;
    const previewCurrentPx = Math.round(s.fontSize * 1.333 * previewScale);
    const previewNextPx = Math.round(previewCurrentPx * 0.82);

    elPreviewScreen.style.backgroundColor = s.bgColor;
    elPreviewScreen.style.fontFamily = s.fontFamily;

    elPreviewCurrent.innerHTML = s.voiceHighlight && activeSentenceIndex >= 0
      ? formatParagraphSentencesHtml(state.paragraphs[idx] || '', activeSentenceIndex)
      : formatParagraphHtml(state.paragraphs[idx] || '');
    elPreviewCurrent.style.color = s.textColor;
    elPreviewCurrent.style.fontSize = `${previewCurrentPx}px`;
    elPreviewCurrent.style.letterSpacing = `${s.letterSpacing / 100}em`;
    elPreviewCurrent.style.lineHeight = `${s.lineHeight / 100}`;
    elPreviewCurrent.style.opacity = '1';

    elPreviewDivider.style.display = s.showDivider ? 'block' : 'none';

    if (idx + 1 < total) {
      elPreviewNext.innerHTML = formatParagraphHtml(state.paragraphs[idx + 1]);
      elPreviewNext.style.opacity = `${s.nextOpacity / 100}`;
    } else {
      elPreviewNext.innerHTML = '<span style="opacity:0.45">[원고의 마지막 단락입니다]</span>';
      elPreviewNext.style.opacity = '0.5';
    }
    elPreviewNext.style.color = s.textColor;
    elPreviewNext.style.fontSize = `${previewNextPx}px`;
    elPreviewNext.style.letterSpacing = `${s.letterSpacing / 100}em`;
    elPreviewNext.style.lineHeight = `${s.lineHeight / 100}`;

    renderParagraphList();
  }

  function renderParagraphList() {
    elParaList.innerHTML = '';
    const fragment = document.createDocumentFragment();

    state.paragraphs.forEach((text, i) => {
      const item = document.createElement('div');
      item.className = `para-item${i === state.currentIndex ? ' active' : ''}`;
      item.addEventListener('click', () => {
        state.currentIndex = i;
        activeSentenceIndex = -1;
        voiceTracker.pauseByManualOverride();
        syncVoiceContext();
        persistAndRender();
        sync.post('JUMP_TO_INDEX', { currentIndex: i, source: 'manual' });
      });

      const num = document.createElement('span');
      num.className = 'para-item-num';
      num.textContent = String(i + 1);

      const content = document.createElement('div');
      content.className = 'para-item-text';
      content.innerHTML = formatParagraphHtml(text);

      item.appendChild(num);
      item.appendChild(content);

      const minIdx = state.currentIndex;
      const maxIdx = Math.min(state.paragraphs.length - 1, state.currentIndex + state.settings.voiceLookaheadRange);
      if (voiceTracker.running && i >= minIdx && i <= maxIdx) {
        const info = paragraphMatchScores.get(i) || null;
        applyScoreOverlay(item, info, info === null);
      }

      fragment.appendChild(item);
    });

    elParaList.appendChild(fragment);

    if (elParaRangeBadge) {
      const showOverlay = voiceTracker.running;
      const minIdx = state.currentIndex;
      const maxIdx = Math.min(state.paragraphs.length - 1, state.currentIndex + state.settings.voiceLookaheadRange);
      elParaRangeBadge.classList.toggle('hidden', !showOverlay);
      if (showOverlay) {
        elParaRangeBadge.textContent = `음성 검색 범위: ${minIdx + 1}~${maxIdx + 1}번`;
      }
    }

    const activeEl = elParaList.querySelector('.para-item.active');
    if (activeEl) {
      const listRect = elParaList.getBoundingClientRect();
      const activeRect = activeEl.getBoundingClientRect();
      const listHeight = elParaList.clientHeight;
      const activeCenterInList =
        (activeRect.top - listRect.top) + elParaList.scrollTop + activeRect.height / 2;
      const maxScroll = Math.max(0, elParaList.scrollHeight - listHeight);
      const targetTop = Math.max(0, Math.min(maxScroll, activeCenterInList - listHeight * 0.45));
      elParaList.scrollTo({
        top: targetTop,
        behavior: 'smooth',
      });
    }
  }

  function nextSlide() {
    if (state.currentIndex < state.paragraphs.length - 1) {
      state.currentIndex += 1;
      activeSentenceIndex = -1;
      voiceTracker.pauseByManualOverride();
      syncVoiceContext();
      persistAndRender();
      sync.post('NAVIGATE', { currentIndex: state.currentIndex, source: 'manual' });
    }
  }

  function prevSlide() {
    if (state.currentIndex > 0) {
      state.currentIndex -= 1;
      activeSentenceIndex = -1;
      voiceTracker.pauseByManualOverride();
      syncVoiceContext();
      persistAndRender();
      sync.post('NAVIGATE', { currentIndex: state.currentIndex, source: 'manual' });
    }
  }

  function toggleBlackout() {
    state.blackout = !state.blackout;
    persistAndRender();
    sync.post('TOGGLE_BLACKOUT', { blackout: state.blackout });
  }

  function updateSettings(partial) {
    state.settings = sanitizeSettings({ ...state.settings, ...partial });
    syncVoiceContext();
    persistAndRender();
  }

  // 상단 버튼 이벤트
  document.getElementById('btn-prev').addEventListener('click', prevSlide);
  document.getElementById('btn-next').addEventListener('click', nextSlide);
  elBtnBlackout.addEventListener('click', toggleBlackout);

  document.getElementById('btn-open-stage').addEventListener('click', () => {
    saveStateToStorage(state);
    const prefix = getAppPrefix();
    const stageUrl = new URL(`${window.location.origin}${prefix}/index.html`);
    stageUrl.searchParams.set('mode', 'stage');
    stageUrl.searchParams.set('index', String(state.currentIndex));
    window.open(stageUrl.toString(), 'ezprompt_stage', 'width=1280,height=720');
  });

  // 모드 전환
  elModeOverlapBtn.addEventListener('click', () => updateSettings({ mode: 'overlap', autoScrollPlaying: false }));
  elModeScrollBtn.addEventListener('click', () => updateSettings({ mode: 'scroll' }));

  // 자동 스크롤 제어
  elBtnAutoScrollToggle.addEventListener('click', () => {
    const nextPlaying = !state.settings.autoScrollPlaying;
    if (nextPlaying && voiceTracker.running) {
      voiceTracker.stop();
    }
    updateSettings({ autoScrollPlaying: nextPlaying });
  });
  elBtnScrollTop.addEventListener('click', () => {
    state.currentIndex = 0;
    activeSentenceIndex = -1;
    voiceTracker.pauseByManualOverride();
    syncVoiceContext();
    persistAndRender();
    sync.post('SCROLL_TOP');
  });

  // 실시간 음성 추적 제어
  elBtnVoiceToggle.addEventListener('click', async () => {
    if (voiceTracker.running) {
      voiceTracker.stop();
      activeSentenceIndex = -1;
      sync.post('VOICE_HIGHLIGHT', { currentIndex: state.currentIndex, sentenceIndex: -1, enabled: false });
      render();
      return;
    }
    // 음성 추적 시작 시 발표자 시선 흐름을 유지하도록 연속 스크롤 모드로 자동 전환
    updateSettings({ mode: 'scroll', autoScrollPlaying: false });
    syncVoiceContext();
    await voiceTracker.start();
    updateParagraphScoreBadges();
  });

  elBtnVoiceResume.addEventListener('click', () => {
    syncVoiceContext();
    voiceTracker.resume();
  });

  elVoiceThreshold.addEventListener('input', (e) => {
    updateSettings({ voiceAdvanceThreshold: Number(e.target.value) });
  });
  elVoiceHold.addEventListener('input', (e) => {
    updateSettings({ voiceAdlibHoldSec: Number(e.target.value) });
  });
  elVoiceLookahead.addEventListener('input', (e) => {
    updateSettings({ voiceLookaheadRange: Number(e.target.value) });
    if (voiceTracker.running) {
      voiceTracker.emitMatchScores();
    } else {
      updateParagraphScoreBadges();
    }
  });
  elVoiceHighlight.addEventListener('change', (e) => {
    const enabled = e.target.checked;
    if (!enabled) activeSentenceIndex = -1;
    updateSettings({ voiceHighlight: enabled });
    sync.post('VOICE_HIGHLIGHT', {
      currentIndex: state.currentIndex,
      sentenceIndex: activeSentenceIndex,
      enabled,
    });
  });
  elVoiceResync.addEventListener('change', (e) => {
    updateSettings({ voiceResyncEnabled: e.target.checked });
  });

  // 타이포그래피 & 배색 이벤트
  elFontFamily.addEventListener('change', (e) => updateSettings({ fontFamily: e.target.value }));
  elFontSize.addEventListener('input', (e) => updateSettings({ fontSize: Number(e.target.value) }));
  elLetterSpacing.addEventListener('input', (e) => updateSettings({ letterSpacing: Number(e.target.value) }));
  elLineHeight.addEventListener('input', (e) => updateSettings({ lineHeight: Number(e.target.value) }));
  elNextOpacity.addEventListener('input', (e) => updateSettings({ nextOpacity: Number(e.target.value) }));
  elScrollSpeed.addEventListener('input', (e) => updateSettings({ scrollSpeed: Number(e.target.value) }));
  elShowDivider.addEventListener('change', (e) => updateSettings({ showDivider: e.target.checked }));

  elColorWhiteBtn.addEventListener('click', () => updateSettings({ textColor: '#FFFFFF' }));
  elColorYellowBtn.addEventListener('click', () => updateSettings({ textColor: '#FFF59D' }));
  elBgBlackBtn.addEventListener('click', () => updateSettings({ bgColor: '#000000' }));
  elBgDarkgrayBtn.addEventListener('click', () => updateSettings({ bgColor: '#121212' }));

  // 원고 편집 모달 이벤트
  function updateEditorCountPreview() {
    const count = parseScript(elTextarea.value).length;
    elEditorPreviewCount.textContent = `${count}개 단락 감지됨`;
  }

  function openEditorModal() {
    elTitleInput.value = state.activeScriptTitle || '';
    elTextarea.value = state.rawScript;
    updateEditorCountPreview();
    elModal.classList.remove('hidden');
    elTextarea.focus();
  }

  document.getElementById('btn-open-editor').addEventListener('click', openEditorModal);

  elTextarea.addEventListener('input', updateEditorCountPreview);

  document.getElementById('btn-editor-sample').addEventListener('click', () => {
    if (!elTitleInput.value.trim()) {
      elTitleInput.value = '샘플 설교 원고';
    }
    elTextarea.value = DEFAULT_SAMPLE_SCRIPT;
    updateEditorCountPreview();
  });

  document.getElementById('btn-editor-cancel').addEventListener('click', () => {
    elModal.classList.add('hidden');
  });

  async function saveEditorScript(asNew = false) {
    const title = elTitleInput.value.trim() || '제목 없는 원고';
    const content = elTextarea.value;

    try {
      let saved;
      if (!asNew && state.activeScriptId) {
        saved = await updateScript(state.activeScriptId, title, content, '원고 수정 저장');
      } else {
        saved = await createScript(title, content, '새 원고 저장');
      }
      state.activeScriptId = saved.id;
      state.activeScriptTitle = saved.title;
      state.rawScript = saved.content;
      state.paragraphs = parseScript(saved.content);
      state.currentIndex = 0;
      activeSentenceIndex = -1;
      syncVoiceContext();
      elModal.classList.add('hidden');
      persistAndRender();
    } catch (err) {
      alert(`원고 저장 중 오류가 발생했습니다: ${err.message}`);
    }
  }

  document.getElementById('btn-editor-save').addEventListener('click', () => saveEditorScript(false));
  document.getElementById('btn-editor-save-new').addEventListener('click', () => saveEditorScript(true));

  // ======================== 원고 관리 / 백업 / 복원 모달 ========================
  function formatDateTime(iso) {
    if (!iso) return '';
    return iso.replace('T', ' ').slice(0, 19);
  }

  function renderLibraryList() {
    const keyword = elLibSearch.value.trim().toLowerCase();
    const filtered = libraryScripts.filter(
      (s) => !keyword || s.title.toLowerCase().includes(keyword) || s.content.toLowerCase().includes(keyword)
    );

    elLibList.innerHTML = '';
    if (filtered.length === 0) {
      elLibList.innerHTML = '<div class="library-detail-empty">저장된 원고가 없습니다.</div>';
      return;
    }

    const fragment = document.createDocumentFragment();
    filtered.forEach((item) => {
      const card = document.createElement('div');
      card.className = `lib-script-card${selectedLibScript?.id === item.id ? ' active' : ''}`;
      card.addEventListener('click', () => selectLibraryScript(item.id));

      const titleEl = document.createElement('div');
      titleEl.className = 'lib-script-card-title';
      titleEl.textContent = item.title;

      const metaEl = document.createElement('div');
      metaEl.className = 'lib-script-card-meta';
      metaEl.textContent = `${item.paragraph_count}단락 · 이력 ${item.revision_count}건 · ${formatDateTime(item.updated_at)}`;

      card.appendChild(titleEl);
      card.appendChild(metaEl);
      fragment.appendChild(card);
    });
    elLibList.appendChild(fragment);
  }

  function renderLibraryDetail() {
    if (!selectedLibScript) {
      elLibDetailEmpty.classList.remove('hidden');
      elLibDetailContent.classList.add('hidden');
      return;
    }

    elLibDetailEmpty.classList.add('hidden');
    elLibDetailContent.classList.remove('hidden');

    elLibDetailTitle.textContent = selectedLibScript.title;
    elLibDetailMeta.textContent = `생성: ${formatDateTime(selectedLibScript.created_at)} | 수정: ${formatDateTime(selectedLibScript.updated_at)} | ${selectedLibScript.paragraph_count}개 단락`;

    const revisions = selectedLibScript.revisions || [];
    elLibRevList.innerHTML = '';

    revisions.forEach((rev, index) => {
      const row = document.createElement('div');
      const isSelected = selectedRevId === rev.id || (selectedRevId === null && index === 0);
      row.className = `lib-rev-item${isSelected ? ' selected' : ''}`;

      const info = document.createElement('div');
      info.className = 'lib-rev-info';
      const noteEl = document.createElement('span');
      noteEl.className = 'lib-rev-note';
      noteEl.textContent = `#${rev.id} ${rev.note || '저장'}${index === 0 ? ' (최신)' : ''}`;
      const dateEl = document.createElement('span');
      dateEl.className = 'lib-rev-date';
      dateEl.textContent = formatDateTime(rev.saved_at);
      info.appendChild(noteEl);
      info.appendChild(dateEl);

      row.addEventListener('click', () => {
        selectedRevId = rev.id;
        elLibPreviewLabel.textContent = `버전 #${rev.id} 미리보기 (${formatDateTime(rev.saved_at)})`;
        elLibPreviewText.textContent = rev.content;
        renderLibraryDetail();
      });

      row.appendChild(info);

      if (index > 0) {
        const restoreBtn = document.createElement('button');
        restoreBtn.type = 'button';
        restoreBtn.className = 'btn btn-secondary';
        restoreBtn.textContent = '이 버전으로 복원';
        restoreBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          try {
            const restored = await restoreRevision(selectedLibScript.id, rev.id);
            selectedLibScript = restored;
            selectedRevId = null;
            await refreshLibrary(restored.id);
            if (state.activeScriptId === restored.id) {
              state.activeScriptTitle = restored.title;
              state.rawScript = restored.content;
              state.paragraphs = parseScript(restored.content);
              state.currentIndex = 0;
              persistAndRender();
            }
          } catch (err) {
            alert(`복원 실패: ${err.message}`);
          }
        });
        row.appendChild(restoreBtn);
      }

      elLibRevList.appendChild(row);
    });

    if (selectedRevId === null) {
      elLibPreviewLabel.textContent = '현재 저장된 본문';
      elLibPreviewText.textContent = selectedLibScript.content;
    }
  }

  async function selectLibraryScript(scriptId) {
    try {
      selectedLibScript = await getScript(scriptId);
      selectedRevId = null;
      renderLibraryList();
      renderLibraryDetail();
    } catch (err) {
      alert(`원고 조회 실패: ${err.message}`);
    }
  }

  async function refreshLibrary(preferId = null) {
    libraryScripts = await listScripts();
    const targetId = preferId ?? selectedLibScript?.id ?? libraryScripts[0]?.id ?? null;
    if (targetId) {
      selectedLibScript = await getScript(targetId).catch(() => null);
    } else {
      selectedLibScript = null;
    }
    selectedRevId = null;
    renderLibraryList();
    renderLibraryDetail();
  }

  document.getElementById('btn-open-library').addEventListener('click', async () => {
    elLibModal.classList.remove('hidden');
    await refreshLibrary(state.activeScriptId);
  });

  document.getElementById('btn-library-close').addEventListener('click', () => {
    elLibModal.classList.add('hidden');
  });

  elLibSearch.addEventListener('input', renderLibraryList);

  document.getElementById('btn-lib-load').addEventListener('click', () => {
    if (!selectedLibScript) return;
    state.activeScriptId = selectedLibScript.id;
    state.activeScriptTitle = selectedLibScript.title;
    state.rawScript = selectedLibScript.content;
    state.paragraphs = parseScript(selectedLibScript.content);
    state.currentIndex = 0;
    activeSentenceIndex = -1;
    syncVoiceContext();
    elLibModal.classList.add('hidden');
    persistAndRender();
  });

  document.getElementById('btn-lib-edit').addEventListener('click', () => {
    if (!selectedLibScript) return;
    state.activeScriptId = selectedLibScript.id;
    state.activeScriptTitle = selectedLibScript.title;
    state.rawScript = selectedLibScript.content;
    state.paragraphs = parseScript(selectedLibScript.content);
    state.currentIndex = 0;
    persistAndRender();
    elLibModal.classList.add('hidden');
    openEditorModal();
  });

  document.getElementById('btn-lib-download').addEventListener('click', () => {
    if (!selectedLibScript) return;
    window.location.href = getDownloadScriptUrl(selectedLibScript.id);
  });

  document.getElementById('btn-lib-delete').addEventListener('click', async () => {
    if (!selectedLibScript) return;
    if (!confirm(`'${selectedLibScript.title}' 원고와 수정 이력을 모두 삭제할까요?`)) return;
    try {
      await deleteScript(selectedLibScript.id);
      if (state.activeScriptId === selectedLibScript.id) {
        state.activeScriptId = null;
      }
      selectedLibScript = null;
      await refreshLibrary();
    } catch (err) {
      alert(`삭제 실패: ${err.message}`);
    }
  });

  document.getElementById('btn-backup-download').addEventListener('click', () => {
    window.location.href = getBackupDownloadUrl();
  });

  document.getElementById('btn-backup-restore').addEventListener('click', () => {
    elBackupFileInput.value = '';
    elBackupFileInput.click();
  });

  elBackupFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await restoreBackup(parsed);
      await refreshLibrary();
      alert(`백업 복원 완료: 원고 ${res.imported_scripts}건, 수정 이력 ${res.imported_revisions}건이 복원되었습니다.`);
    } catch (err) {
      alert(`백업 복원 실패: ${err.message}`);
    }
  });

  // 클리커 단축키 바인딩
  bindClickerShortcuts({
    onNext: nextSlide,
    onPrev: prevSlide,
    onToggleBlackout: toggleBlackout,
    isBlocked: () => !elModal.classList.contains('hidden') || !elLibModal.classList.contains('hidden'),
  });

  // 초기 렌더링 및 송출 창에 상태 요청 안내
  render();
  syncVoiceContext();
  getVoiceStatus()
    .then((info) => {
      geminiEnabled = Boolean(info.gemini_enabled);
      elVoiceGeminiStatus.textContent = geminiEnabled
        ? `Gemini 연결됨 (${info.model})`
        : 'Gemini API 키 미설정 (로컬 STT 전용 모드)';
    })
    .catch(() => {
      geminiEnabled = false;
      elVoiceGeminiStatus.textContent = 'Gemini 상태 확인 실패 (로컬 STT 전용 모드)';
    });
  sync.post('CONTROLLER_READY');
}
