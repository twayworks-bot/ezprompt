/**
 * 무선 클리커(HID 키보드 신호) 및 키보드 단축키를 바인딩합니다.
 * @param {{
 *   onNext: () => void,
 *   onPrev: () => void,
 *   onToggleBlackout: () => void,
 *   isBlocked?: () => boolean
 * }} handlers
 */
export function bindClickerShortcuts(handlers) {
  document.addEventListener('keydown', (e) => {
    if (typeof handlers.isBlocked === 'function' && handlers.isBlocked()) {
      return;
    }

    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'TEXTAREA' || activeTag === 'INPUT' || activeTag === 'SELECT') {
      // 슬라이더(range) 포커스 중 좌우 화살표는 슬라이더 값 조절을 위해 유지하고,
      // PageUp/PageDown/b/. 등만 예외 없이 동작하도록 하거나 입력 중에는 차단
      if (activeTag !== 'INPUT' || document.activeElement.type !== 'range') {
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        return;
      }
    }

    switch (e.key) {
      case 'PageDown':
      case 'ArrowRight':
      case 'ArrowDown':
      case ' ':
        e.preventDefault();
        handlers.onNext();
        break;
      case 'PageUp':
      case 'ArrowLeft':
      case 'ArrowUp':
        e.preventDefault();
        handlers.onPrev();
        break;
      case 'b':
      case 'B':
      case '.':
        e.preventDefault();
        handlers.onToggleBlackout();
        break;
      default:
        break;
    }
  });
}
