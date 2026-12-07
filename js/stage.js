import { formatParagraphHtml } from './parser.js';
import { sanitizeSettings, saveStateToStorage } from './store.js';
import { SyncManager } from './sync.js';
import { bindClickerShortcuts } from './input.js';

export function initStage(initialState) {
  let state = initialState;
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

  const sync = new SyncManager('stage', (msg) => {
    if (msg.sender === 'stage') return;

    switch (msg.type) {
      case 'SYNC_STATE':
        state = {
          rawScript: msg.payload.rawScript,
          paragraphs: msg.payload.paragraphs,
          currentIndex: msg.payload.currentIndex,
          blackout: Boolean(msg.payload.blackout),
          settings: sanitizeSettings(msg.payload.settings),
        };
        saveStateToStorage(state);
        render(msg.payload.modeChanged);
        break;
      case 'NAVIGATE':
      case 'JUMP_TO_INDEX':
        if (typeof msg.payload.currentIndex === 'number') {
          state.currentIndex = Math.max(0, Math.min(state.paragraphs.length - 1, msg.payload.currentIndex));
          render();
          if (state.settings.mode === 'scroll') {
            scrollToActiveParagraph();
          }
        }
        break;
      case 'TOGGLE_BLACKOUT':
        state.blackout = Boolean(msg.payload.blackout);
        renderBlackout();
        break;
      case 'SCROLL_TOP':
        state.currentIndex = 0;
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

  function scrollToActiveParagraph() {
    const activeEl = elScrollInner.querySelector('.stage-scroll-item.active');
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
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

      elCurrentPara.innerHTML = formatParagraphHtml(state.paragraphs[idx] || '');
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
    } else {
      elOverlap.classList.add('hidden');
      elScroll.classList.remove('hidden');

      elScrollInner.innerHTML = '';
      const fragment = document.createDocumentFragment();
      state.paragraphs.forEach((text, i) => {
        const item = document.createElement('div');
        const isActive = i === idx;
        item.className = `stage-scroll-item${isActive ? ' active' : ''}`;
        item.innerHTML = formatParagraphHtml(text);
        applyTypography(item, s.fontSize, isActive ? 1 : s.nextOpacity / 100);
        item.addEventListener('click', () => {
          state.currentIndex = i;
          render();
          scrollToActiveParagraph();
          sync.post('NAVIGATE', { currentIndex: i });
        });
        fragment.appendChild(item);
      });
      elScrollInner.appendChild(fragment);

      if (s.autoScrollPlaying) {
        startAutoScrollLoop();
      } else {
        stopAutoScrollLoop();
      }
    }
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
      saveStateToStorage(state);
      render();
      if (state.settings.mode === 'scroll') {
        scrollToActiveParagraph();
      }
      sync.post('NAVIGATE', { currentIndex: state.currentIndex });
    }
  }

  function prevSlide() {
    if (state.currentIndex > 0) {
      state.currentIndex -= 1;
      saveStateToStorage(state);
      render();
      if (state.settings.mode === 'scroll') {
        scrollToActiveParagraph();
      }
      sync.post('NAVIGATE', { currentIndex: state.currentIndex });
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
  sync.post('STAGE_READY');
  sync.post('REQUEST_STATE');
}
