import { parseScript } from './parser.js';

const STORAGE_KEY = 'ezprompt_state_v1';

export const DEFAULT_SAMPLE_SCRIPT = `사랑하는 성도 여러분, 오늘 우리는 본문 말씀을 통해 삶의 진정한 방향을 함께 고민해 보고자 합니다.

우리가 매일 마주하는 수많은 선택의 순간 속에서, 무엇이 가장 본질적인 가치인지 묻는 것은 매우 중요합니다.

세상의 기준은 빠르고 화려한 결과를 요구하지만, 말씀은 우리에게 깊고 단단한 뿌리를 내리라고 권면합니다.

오늘 이 시간, 우리의 마음을 열고 주님의 음성에 귀 기울이는 복된 자리가 되기를 소망합니다.`;

export const DEFAULT_SETTINGS = {
  mode: 'overlap', // 'overlap' | 'scroll'
  fontFamily: "'Pretendard', 'Malgun Gothic', sans-serif",
  fontSize: 95, // 50 ~ 150 pt
  letterSpacing: -2, // -5 ~ +10 %
  lineHeight: 145, // 100 ~ 200 %
  nextOpacity: 60, // 50 ~ 80 %
  textColor: '#FFFFFF', // '#FFFFFF' | '#FFF59D'
  bgColor: '#000000', // '#000000' | '#121212'
  showDivider: true,
  scrollSpeed: 45, // 10 ~ 200 px/s
  autoScrollPlaying: false,
  // 음성 추적 설정
  voiceAdvanceThreshold: 80, // 65 ~ 95 %
  voiceHighlight: true,
  voiceResyncEnabled: true,
  voiceAdlibHoldSec: 2.5, // 1.5 ~ 6.0 s
  voiceLookaheadRange: 5, // 1 ~ 15 단락 (검색/일치율 표시 거리)
};

function clamp(val, min, max, fallback) {
  const num = Number(val);
  if (Number.isNaN(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function sanitizeSettings(raw = {}) {
  return {
    mode: raw.mode === 'scroll' ? 'scroll' : 'overlap',
    fontFamily: typeof raw.fontFamily === 'string' && raw.fontFamily.trim()
      ? raw.fontFamily
      : DEFAULT_SETTINGS.fontFamily,
    fontSize: clamp(raw.fontSize, 50, 150, DEFAULT_SETTINGS.fontSize),
    letterSpacing: clamp(raw.letterSpacing, -5, 10, DEFAULT_SETTINGS.letterSpacing),
    lineHeight: clamp(raw.lineHeight, 100, 200, DEFAULT_SETTINGS.lineHeight),
    nextOpacity: clamp(raw.nextOpacity, 50, 80, DEFAULT_SETTINGS.nextOpacity),
    textColor: raw.textColor === '#FFF59D' ? '#FFF59D' : '#FFFFFF',
    bgColor: raw.bgColor === '#121212' ? '#121212' : '#000000',
    showDivider: raw.showDivider !== undefined ? Boolean(raw.showDivider) : true,
    scrollSpeed: clamp(raw.scrollSpeed, 10, 200, DEFAULT_SETTINGS.scrollSpeed),
    autoScrollPlaying: Boolean(raw.autoScrollPlaying),
    voiceAdvanceThreshold: clamp(raw.voiceAdvanceThreshold, 65, 95, DEFAULT_SETTINGS.voiceAdvanceThreshold),
    voiceHighlight: raw.voiceHighlight !== undefined ? Boolean(raw.voiceHighlight) : DEFAULT_SETTINGS.voiceHighlight,
    voiceResyncEnabled: raw.voiceResyncEnabled !== undefined ? Boolean(raw.voiceResyncEnabled) : DEFAULT_SETTINGS.voiceResyncEnabled,
    voiceAdlibHoldSec: clamp(raw.voiceAdlibHoldSec, 1.5, 6, DEFAULT_SETTINGS.voiceAdlibHoldSec),
    voiceLookaheadRange: Math.round(clamp(raw.voiceLookaheadRange, 1, 15, DEFAULT_SETTINGS.voiceLookaheadRange)),
  };
}

export function createInitialState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      const rawScript = typeof parsed.rawScript === 'string' ? parsed.rawScript : DEFAULT_SAMPLE_SCRIPT;
      const paragraphs = parseScript(rawScript);
      const currentIndex = clamp(parsed.currentIndex, 0, paragraphs.length - 1, 0);
      return {
        activeScriptId: typeof parsed.activeScriptId === 'number' ? parsed.activeScriptId : null,
        activeScriptTitle: typeof parsed.activeScriptTitle === 'string' ? parsed.activeScriptTitle : '임시 원고',
        rawScript,
        paragraphs,
        currentIndex,
        blackout: Boolean(parsed.blackout),
        settings: sanitizeSettings(parsed.settings),
      };
    }
  } catch (err) {
    console.warn('저장된 상태를 불러오는 중 오류가 발생했습니다:', err);
  }

  const paragraphs = parseScript(DEFAULT_SAMPLE_SCRIPT);
  return {
    activeScriptId: null,
    activeScriptTitle: '기본 샘플 원고',
    rawScript: DEFAULT_SAMPLE_SCRIPT,
    paragraphs,
    currentIndex: 0,
    blackout: false,
    settings: { ...DEFAULT_SETTINGS },
  };
}

export function saveStateToStorage(state) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        activeScriptId: state.activeScriptId,
        activeScriptTitle: state.activeScriptTitle,
        rawScript: state.rawScript,
        currentIndex: state.currentIndex,
        blackout: state.blackout,
        settings: state.settings,
      })
    );
  } catch (err) {
    console.warn('상태 저장 실패:', err);
  }
}
