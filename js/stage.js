import { formatParagraphHtml, formatParagraphSentencesHtml } from './parser.js';
import { sanitizeSettings, saveStateToStorage } from './store.js';
import { SyncManager } from './sync.js';
import { bindClickerShortcuts } from './input.js';

export function initStage(initialState) {
  let state = initialState;
  const params = new URLSearchParams(window.location.search);
  const urlIndex = params.get('index');
  if (urlIndex !== null && urlIndex !== '') {
    const parsedIdx = Number(urlIndex);
    if (Number.isInteger(parsedIdx) && state.paragraphs.length > 0) {
      state.currentIndex = Math.max(0, Math.min(state.paragraphs.length - 1, parsedIdx));
    }
  }

  const rootEl = document.getElementById('stage-app');
  rootEl.classList.remove('hidden');

  const elCounter = document.getElementById('stage-counter');
  const elBtnFullscreen = document.getElementById('btn-stage-fullscreen');
  const elOverlap = document.getElementById('stage-overlap');
  const elCurrentPara = document.getElementById('stage-current-para');
  const elDivider = document.getElementById('stage-divider');
  const elNextPara = document.getElementById('stage-next-para');

  const elScroll = document.getElementById('stage-scroll');
  const elScrollInner = document.getElementById('stage-scroll-inner');

  let hideControlsTimer = null;
  let rafId = null;
  let lastFrameTime = null;
  let scrollAccumulator = 0;

  // 실시간 문장 하이라이트 및 스크롤 DOM 캐시
  let activeSentenceIndex = -1;
  let lastScrollSignature = '';
  let lastOverlapCurrentKey = '';

  // 부드러운 중앙 고정 스크롤 엔진 (음성 추적 시 점프/깜빡임 방지)
  let smoothScrollRafId = null;
  let smoothScrollTargetTop = null;
  let smoothScrollLastTime = null;
  let smoothScrollFloatTop = 0;

  // 송출 창 최초 로드 및 모드/단락 초기 동기화 시 즉시 위치 정렬
  let hasInitialSyncAlign = false;
  let lastRenderedMode = null;

  const sync = new SyncManager('stage', (msg) => {
    if (msg.sender === 'stage') return;

    switch (msg.type) {
      case 'SYNC_STATE': {
        const prevIndex = state.currentIndex;
        const prevMode = state.settings.mode;
        state = {
          rawScript: msg.payload.rawScript,
          paragraphs: msg.payload.paragraphs,
          currentIndex: msg.payload.currentIndex,
          blackout: Boolean(msg.payload.blackout),
          settings: sanitizeSettings(msg.payload.settings),
        };
        if (typeof msg.payload.activeSentenceIndex === 'number') {
          activeSentenceIndex = msg.payload.activeSentenceIndex;
        }
        saveStateToStorage(state);
        render();
        // 최초 SYNC_STATE 수신, scroll 모드 전환, 또는 단락이 바뀐 경우 즉시 해당 단락을 상단(2~3줄)에 맞춤
        if (
          state.settings.mode === 'scroll' &&
          (!hasInitialSyncAlign || prevMode !== 'scroll' || prevIndex !== state.currentIndex)
        ) {
          hasInitialSyncAlign = true;
          requestAnimationFrame(() => {
            scrollToActiveParagraph(false);
          });
        }
        break;
      }
      case 'NAVIGATE':
      case 'JUMP_TO_INDEX':
        if (typeof msg.payload.currentIndex === 'number') {
          const prevIdx = state.currentIndex;
          state.currentIndex = Math.max(0, Math.min(state.paragraphs.length - 1, msg.payload.currentIndex));
          if (typeof msg.payload.sentenceIndex === 'number') {
            activeSentenceIndex = msg.payload.sentenceIndex;
          } else if (prevIdx !== state.currentIndex) {
            activeSentenceIndex = -1;
          }
          render();
          if (state.settings.mode === 'scroll') {
            scrollToActiveParagraph(msg.payload.smooth !== false);
          }
        }
        break;
      case 'VOICE_HIGHLIGHT':
        if (typeof msg.payload.currentIndex === 'number') {
          const prevIdx = state.currentIndex;
          state.currentIndex = Math.max(0, Math.min(state.paragraphs.length - 1, msg.payload.currentIndex));
          activeSentenceIndex = msg.payload.enabled ? (msg.payload.sentenceIndex ?? -1) : -1;
          if (state.settings.mode === 'overlap') {
            renderOverlap();
          } else {
            updateScrollHighlightAndFocus(prevIdx !== state.currentIndex);
          }
        }
        break;
      case 'TOGGLE_BLACKOUT':
        state.blackout = Boolean(msg.payload.blackout);
        renderBlackout();
        break;
      case 'SCROLL_TOP':
        state.currentIndex = 0;
        activeSentenceIndex = -1;
        stopSmoothCenterScroll();
        elScroll.scrollTo({ top: 0, behavior: 'smooth' });
        render();
        break;
      case 'CONTROLLER_READY':
        sync.post('STAGE_READY');
        break;
      default:
        break;
    }
  });

  function renderBlackout() {
    document.body.classList.toggle('stage-blackout', state.blackout);
  }

  function applyTypography(el, sizePt, opacity) {
    const s = state.settings;
    el.style.fontFamily = s.fontFamily;
    el.style.fontSize = `${sizePt}pt`;
    el.style.letterSpacing = `${s.letterSpacing / 100}em`;
    el.style.lineHeight = `${s.lineHeight / 100}`;
    el.style.color = s.textColor;
    el.style.opacity = String(opacity);
  }

  function stopSmoothCenterScroll() {
    if (smoothScrollRafId !== null) {
      cancelAnimationFrame(smoothScrollRafId);
      smoothScrollRafId = null;
    }
    smoothScrollTargetTop = null;
    smoothScrollLastTime = null;
  }

  function computeCenterScrollTarget() {
    const target =
      elScrollInner.querySelector('.stage-scroll-item.active .prompt-sentence.is-current') ||
      elScrollInner.querySelector('.stage-scroll-item.active');
    if (!target) return null;

    const containerRect = elScroll.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const targetTopInScroll = (targetRect.top - containerRect.top) + elScroll.scrollTop;
    // 발표자가 아래(다음 문장/단락)를 여유 있게 미리 볼 수 있도록 화면 상단 약 20~24%(2~3번째 줄)에 배치
    const desiredTopOffset = elScroll.clientHeight * 0.22;
    const maxScroll = Math.max(0, elScroll.scrollHeight - elScroll.clientHeight);
    return Math.max(0, Math.min(maxScroll, targetTopInScroll - desiredTopOffset));
  }

  function scrollToActiveParagraph(smooth = true) {
    if (state.settings.mode !== 'scroll') return;
    if (state.settings.autoScrollPlaying) return;

    const targetTop = computeCenterScrollTarget();
    if (targetTop === null) return;

    if (!smooth) {
      stopSmoothCenterScroll();
      elScroll.scrollTop = targetTop;
      return;
    }

    // 작은 위치 변화(±32px)는 불감대로 무시해 시선 떨림 방지
    if (Math.abs(targetTop - elScroll.scrollTop) < 32 && smoothScrollRafId === null) {
      return;
    }

    smoothScrollTargetTop = targetTop;
    if (smoothScrollRafId !== null) return;

    smoothScrollFloatTop = elScroll.scrollTop;
    smoothScrollLastTime = performance.now();

    const tick = (now) => {
      if (smoothScrollTargetTop === null || state.settings.mode !== 'scroll' || state.settings.autoScrollPlaying) {
        stopSmoothCenterScroll();
        return;
      }

      const deltaSec = Math.min(0.05, Math.max(0.001, (now - smoothScrollLastTime) / 1000));
      smoothScrollLastTime = now;

      const diff = smoothScrollTargetTop - smoothScrollFloatTop;
      if (Math.abs(diff) <= 1.0) {
        elScroll.scrollTop = smoothScrollTargetTop;
        stopSmoothCenterScroll();
        return;
      }

      // 부드러운 지수 감쇠 + 완만한 최대 속도 제한으로 화자 호흡에 맞춘 스크롤
      const easedStep = diff * Math.min(1, deltaSec * 3.0);
      const maxStep = 280 * deltaSec;
      const step = Math.abs(easedStep) > maxStep ? Math.sign(easedStep) * maxStep : easedStep;
      smoothScrollFloatTop += step;
      elScroll.scrollTop = smoothScrollFloatTop;

      smoothScrollRafId = requestAnimationFrame(tick);
    };

    smoothScrollRafId = requestAnimationFrame(tick);
  }

  function renderOverlap() {
    const s = state.settings;
    const total = state.paragraphs.length;
    const idx = Math.max(0, Math.min(total - 1, state.currentIndex));
    state.currentIndex = idx;

    elCounter.textContent = `${idx + 1} / ${total}`;

    const currentText = state.paragraphs[idx] || '';
    const highlightIdx = s.voiceHighlight ? activeSentenceIndex : -1;
    const currentKey = `${idx}::${currentText}`;

    if (lastOverlapCurrentKey !== currentKey) {
      elCurrentPara.innerHTML = formatParagraphSentencesHtml(currentText, highlightIdx);
      lastOverlapCurrentKey = currentKey;
    } else {
      updateSentenceClasses(elCurrentPara, highlightIdx);
    }
    applyTypography(elCurrentPara, s.fontSize, 1);

    elDivider.style.display = s.showDivider ? 'block' : 'none';

    const nextSizePt = Math.max(36, Math.round(s.fontSize * 0.82));
    if (idx + 1 < total) {
      elNextPara.innerHTML = formatParagraphHtml(state.paragraphs[idx + 1]);
      applyTypography(elNextPara, nextSizePt, s.nextOpacity / 100);
    } else {
      elNextPara.innerHTML = '<span class="stage-end-notice">[원고의 마지막 단락입니다]</span>';
      applyTypography(elNextPara, nextSizePt, 0.5);
    }
  }

  function updateSentenceClasses(container, targetSentenceIdx) {
    if (!container) return;
    const spans = container.querySelectorAll('.prompt-sentence');
    if (spans.length === 0) return;
    spans.forEach((span) => {
      const idx = Number(span.getAttribute('data-sentence-idx'));
      span.classList.toggle('is-current', targetSentenceIdx >= 0 && idx === targetSentenceIdx);
    });
  }

  function ensureScrollDom() {
    const s = state.settings;
    const signature = JSON.stringify({
      p: state.paragraphs,
      f: s.fontFamily,
      fs: s.fontSize,
      ls: s.letterSpacing,
      lh: s.lineHeight,
      tc: s.textColor,
      no: s.nextOpacity,
    });

    if (signature === lastScrollSignature && elScrollInner.children.length === state.paragraphs.length) {
      return;
    }

    lastScrollSignature = signature;
    elScrollInner.innerHTML = '';
    const fragment = document.createDocumentFragment();
    state.paragraphs.forEach((text, i) => {
      const item = document.createElement('div');
      const isActive = i === state.currentIndex;
      item.className = `stage-scroll-item${isActive ? ' active' : ''}`;
      item.dataset.paraIdx = String(i);
      item.innerHTML = formatParagraphSentencesHtml(text, isActive && s.voiceHighlight ? activeSentenceIndex : -1);
      applyTypography(item, s.fontSize, isActive ? 1 : s.nextOpacity / 100);
      item.addEventListener('click', () => {
        state.currentIndex = i;
        activeSentenceIndex = -1;
        updateScrollHighlightAndFocus(true);
        sync.post('NAVIGATE', { currentIndex: i, source: 'manual' });
      });
      fragment.appendChild(item);
    });
    elScrollInner.appendChild(fragment);
  }

  function updateScrollHighlightAndFocus(shouldScroll = false) {
    const s = state.settings;
    const total = state.paragraphs.length;
    const idx = Math.max(0, Math.min(total - 1, state.currentIndex));
    state.currentIndex = idx;
    elCounter.textContent = `${idx + 1} / ${total}`;

    ensureScrollDom();

    const items = elScrollInner.querySelectorAll('.stage-scroll-item');
    items.forEach((item, i) => {
      const isActive = i === idx;
      item.classList.toggle('active', isActive);
      item.style.opacity = String(isActive ? 1 : s.nextOpacity / 100);
      updateSentenceClasses(item, isActive && s.voiceHighlight ? activeSentenceIndex : -1);
    });

    if (shouldScroll || (s.voiceHighlight && activeSentenceIndex >= 0)) {
      scrollToActiveParagraph(true);
    }
  }

  function render() {
    const s = state.settings;
    const total = state.paragraphs.length;
    const idx = Math.max(0, Math.min(total - 1, state.currentIndex));
    state.currentIndex = idx;

    rootEl.style.backgroundColor = s.bgColor;
    document.body.style.backgroundColor = s.bgColor;
    elCounter.textContent = `${idx + 1} / ${total}`;
    renderBlackout();

    if (s.mode === 'overlap') {
      elOverlap.classList.remove('hidden');
      elScroll.classList.add('hidden');
      stopAutoScrollLoop();
      stopSmoothCenterScroll();
      renderOverlap();
    } else {
      elOverlap.classList.add('hidden');
      elScroll.classList.remove('hidden');
      updateScrollHighlightAndFocus(false);

      if (s.autoScrollPlaying) {
        stopSmoothCenterScroll();
        startAutoScrollLoop();
      } else {
        stopAutoScrollLoop();
        // 모드 전환 직후(overlap -> scroll)에는 현재 활성 단락으로 즉시 정렬(애니메이션 없이)
        if (lastRenderedMode !== 'scroll') {
          requestAnimationFrame(() => {
            scrollToActiveParagraph(false);
          });
        }
      }
    }
    lastRenderedMode = s.mode;
  }

  function startAutoScrollLoop() {
    if (rafId !== null) return;
    lastFrameTime = performance.now();
    scrollAccumulator = 0;

    const tick = (now) => {
      if (!state.settings.autoScrollPlaying || state.settings.mode !== 'scroll') {
        rafId = null;
        return;
      }

      const deltaSec = Math.min(0.1, (now - lastFrameTime) / 1000);
      lastFrameTime = now;

      // 소수점 픽셀 누적을 통해 저속에서도 부드럽게 스크롤
      scrollAccumulator += state.settings.scrollSpeed * deltaSec;
      if (scrollAccumulator >= 1) {
        const step = Math.floor(scrollAccumulator);
        elScroll.scrollTop += step;
        scrollAccumulator -= step;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  }

  function stopAutoScrollLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameTime = null;
  }

  function nextSlide() {
    if (state.currentIndex < state.paragraphs.length - 1) {
      state.currentIndex += 1;
      activeSentenceIndex = -1;
      saveStateToStorage(state);
      render();
      if (state.settings.mode === 'scroll') {
        scrollToActiveParagraph(true);
      }
      sync.post('NAVIGATE', { currentIndex: state.currentIndex, source: 'manual' });
    }
  }

  function prevSlide() {
    if (state.currentIndex > 0) {
      state.currentIndex -= 1;
      activeSentenceIndex = -1;
      saveStateToStorage(state);
      render();
      if (state.settings.mode === 'scroll') {
        scrollToActiveParagraph(true);
      }
      sync.post('NAVIGATE', { currentIndex: state.currentIndex, source: 'manual' });
    }
  }

  function toggleBlackout() {
    state.blackout = !state.blackout;
    saveStateToStorage(state);
    renderBlackout();
    sync.post('TOGGLE_BLACKOUT', { blackout: state.blackout });
  }

  // 마우스 움직일 때만 전체화면 플로팅 버튼 표시
  rootEl.addEventListener('mousemove', () => {
    rootEl.classList.add('show-controls');
    clearTimeout(hideControlsTimer);
    hideControlsTimer = setTimeout(() => {
      rootEl.classList.remove('show-controls');
    }, 2000);
  });

  elBtnFullscreen.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  });

  document.addEventListener('fullscreenchange', () => {
    elBtnFullscreen.textContent = document.fullscreenElement ? '전체화면 종료 (ESC)' : '전체화면 (F11)';
  });

  bindClickerShortcuts({
    onNext: nextSlide,
    onPrev: prevSlide,
    onToggleBlackout: toggleBlackout,
  });

  render();
  if (state.settings.mode === 'scroll') {
    requestAnimationFrame(() => {
      scrollToActiveParagraph(false);
    });
  }
  sync.post('STAGE_READY');
  sync.post('REQUEST_STATE');
}
