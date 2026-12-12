/**
 * 한국어 발표 발화 텍스트와 원고 단락/문장 간 퍼지 매칭 엔진.
 * 공백·특수문자 정규화 + 음절 2-gram 포함률(Containment) + 전진 가중치 기반.
 */

import { splitSentences } from './parser.js';

/**
 * 특수문자/문장부호를 제거하고 소문자 및 단일 공백으로 정규화합니다.
 * @param {string} text
 * @returns {string}
 */
export function normalizeText(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 비교용 공백 제거 문자열을 생성합니다.
 * @param {string} text
 * @returns {string}
 */
export function compactText(text) {
  return normalizeText(text).replace(/\s+/g, '');
}

/**
 * 문자열에서 문자 N-gram(기본 2-gram) 집합을 생성합니다.
 * @param {string} str
 * @param {number} n
 * @returns {Set<string>}
 */
export function buildNgrams(str, n = 2) {
  const set = new Set();
  if (!str) return set;
  if (str.length <= n) {
    set.add(str);
    return set;
  }
  for (let i = 0; i <= str.length - n; i += 1) {
    set.add(str.slice(i, i + n));
  }
  return set;
}

/**
 * 발화 조각(query)이 대상 텍스트(target)에 얼마나 포함되는지 0~1 점수로 계산합니다.
 * 포함률(Containment)과 길이 보정(Dice)을 결합해 짧은 오탐과 어미 변화를 모두 완화합니다.
 * @param {string} queryCompact
 * @param {string} targetCompact
 * @returns {number}
 */
export function computeFuzzyScore(queryCompact, targetCompact) {
  if (!queryCompact || !targetCompact) return 0;
  if (targetCompact.includes(queryCompact) && queryCompact.length >= 4) {
    return 1;
  }

  const qGrams = buildNgrams(queryCompact, 2);
  const tGrams = buildNgrams(targetCompact, 2);
  if (qGrams.size === 0 || tGrams.size === 0) return 0;

  let overlap = 0;
  qGrams.forEach((g) => {
    if (tGrams.has(g)) overlap += 1;
  });
  if (overlap === 0) return 0;

  const containment = overlap / qGrams.size;
  const dice = (2 * overlap) / (qGrams.size + tGrams.size);
  // 짧은 중간(interim) 발화는 긴 문장 대비 Dice가 크게 낮아지므로 containment 비중을 높여 즉시 반응
  if (queryCompact.length <= 16) {
    return containment * 0.9 + dice * 0.1;
  }
  return containment * 0.8 + dice * 0.2;
}

/**
 * 발화 텍스트 내에서 특정 단락과 가장 잘 맞는 문장 및 진행률을 찾습니다.
 * @param {string} tailCompact - 최근 발화(공백 제거)
 * @param {string} paragraphText - 원고 단락 원문
 * @returns {{ score: number, sentenceIndex: number, sentenceCount: number, progress: number }}
 */
export function matchWithinParagraph(tailCompact, paragraphText) {
  const sentences = splitSentences(paragraphText);
  const paraCompact = compactText(paragraphText);
  if (!tailCompact || !paraCompact || sentences.length === 0) {
    return { score: 0, sentenceIndex: 0, sentenceCount: sentences.length, progress: 0 };
  }

  let bestScore = 0;
  let bestSentenceIdx = 0;

  // 문장별 매칭 (발화가 문장 경계를 걸칠 수 있으므로 연속 2문장 창도 함께 검사)
  sentences.forEach((sent, idx) => {
    const sCompact = compactText(sent);
    if (!sCompact) return;

    const queryLen = Math.min(tailCompact.length, Math.max(12, Math.min(sCompact.length + 6, 36)));
    const qSlice = tailCompact.slice(-queryLen);
    const singleScore = computeFuzzyScore(qSlice, sCompact);
    if (singleScore > bestScore) {
      bestScore = singleScore;
      bestSentenceIdx = idx;
    }

    if (idx + 1 < sentences.length) {
      const pairCompact = sCompact + compactText(sentences[idx + 1]);
      const pairQuery = tailCompact.slice(-Math.min(tailCompact.length, 40));
      const pairScore = computeFuzzyScore(pairQuery, pairCompact);
      if (pairScore > bestScore + 0.04) {
        bestScore = pairScore;
        // 다음 문장의 시작 단어들이 충분히 포함되었는지 확인해 인덱스 선택
        const nextCompact = compactText(sentences[idx + 1]);
        const tailShort = tailCompact.slice(-14);
        const nextScore = computeFuzzyScore(tailShort, nextCompact);
        bestSentenceIdx = nextScore >= 0.45 ? idx + 1 : idx;
      }
    }
  });

  // 단락 전체 진행률(문장 위치 + 단일 문장 내 문자 위치 보정)
  let progress = (bestSentenceIdx + 1) / sentences.length;
  if (sentences.length === 1 && paraCompact.length > 0) {
    const tailKey = tailCompact.slice(-Math.min(12, tailCompact.length));
    const directPos = paraCompact.lastIndexOf(tailKey);
    if (directPos >= 0) {
      progress = Math.min(1, (directPos + tailKey.length) / paraCompact.length);
    } else {
      // 슬라이딩 윈도우로 단락 내 최선 위치 추정
      const winSize = Math.min(paraCompact.length, Math.max(8, tailKey.length));
      let bestPos = 0;
      let bestWinScore = 0;
      for (let i = 0; i <= paraCompact.length - winSize; i += 2) {
        const score = computeFuzzyScore(tailKey, paraCompact.slice(i, i + winSize));
        if (score >= bestWinScore) {
          bestWinScore = score;
          bestPos = i;
        }
      }
      progress = Math.min(1, (bestPos + winSize) / paraCompact.length);
    }
  } else {
    // 다문장 단락에서도 현재 문장 후반부를 읽고 있으면 진행률을 소폭 보정
    const sentCompact = compactText(sentences[bestSentenceIdx]);
    const tailShort = tailCompact.slice(-Math.min(10, tailCompact.length));
    if (sentCompact.length > 10 && tailShort.length >= 4) {
      const pos = sentCompact.lastIndexOf(tailShort);
      if (pos >= 0) {
        const inSentRatio = (pos + tailShort.length) / sentCompact.length;
        progress = (bestSentenceIdx + inSentRatio) / sentences.length;
      }
    }
  }

  return {
    score: Number(bestScore.toFixed(4)),
    sentenceIndex: bestSentenceIdx,
    sentenceCount: sentences.length,
    progress: Number(Math.min(1, Math.max(0, progress)).toFixed(4)),
  };
}

/**
 * 최근 발화 텍스트로 현재 위치 및 인접 단락을 탐색합니다.
 *
 * @param {string} transcript - 최근 발화 텍스트 (중간 결과 포함)
 * @param {string[]} paragraphs - 전체 원고 단락 배열
 * @param {number} currentIndex - 현재 단락 인덱스
 * @param {{
 *   advanceThreshold?: number, // 0~100 (기본 80)
 *   minScore?: number,         // 최소 일치 임계치 (기본 0.45)
 *   lookAhead?: number         // 로컬 선탐색 단락 수 (기본 2)
 * }} [options]
 * @returns {{
 *   matched: boolean,
 *   paragraphIndex: number,
 *   sentenceIndex: number,
 *   progress: number,
 *   score: number,
 *   shouldAdvance: boolean,
 *   reason: string
 * }}
 */
export function matchSpeechToScript(transcript, paragraphs, currentIndex, options = {}) {
  const safeParagraphs = Array.isArray(paragraphs) && paragraphs.length > 0 ? paragraphs : [];
  const safeIndex = Math.max(0, Math.min(safeParagraphs.length - 1, Number(currentIndex) || 0));
  const advanceThreshold = Math.min(0.95, Math.max(0.65, (Number(options.advanceThreshold ?? 80) || 80) / 100));
  const minScore = Number(options.minScore ?? 0.36);
  const lookAhead = Math.max(1, Number(options.lookAhead ?? 4));

  const tailCompact = compactText(transcript).slice(-48);
  if (tailCompact.length < 4 || safeParagraphs.length === 0) {
    return {
      matched: false,
      paragraphIndex: safeIndex,
      sentenceIndex: 0,
      progress: 0,
      score: 0,
      shouldAdvance: false,
      reason: 'too_short',
    };
  }

  // 탐색 대상: 현재 단락, 다음 1~lookAhead 단락 (이전 단락은 약한 페널티로 오탐 방지)
  const candidates = [];
  for (let offset = 0; offset <= lookAhead; offset += 1) {
    const idx = safeIndex + offset;
    if (idx >= 0 && idx < safeParagraphs.length) {
      candidates.push({ idx, offset, bias: offset === 0 ? 0.04 : offset === 1 ? 0.02 : -0.02 });
    }
  }

  let best = null;
  candidates.forEach(({ idx, offset, bias }) => {
    const result = matchWithinParagraph(tailCompact, safeParagraphs[idx]);
    const weightedScore = result.score + bias;
    if (!best || weightedScore > best.weightedScore) {
      best = {
        idx,
        offset,
        weightedScore,
        ...result,
      };
    }
  });

  if (!best || best.score < minScore) {
    return {
      matched: false,
      paragraphIndex: safeIndex,
      sentenceIndex: 0,
      progress: 0,
      score: best ? best.score : 0,
      shouldAdvance: false,
      reason: 'below_threshold',
    };
  }

  const canAdvance = safeIndex < safeParagraphs.length - 1;
  const shouldAdvance =
    canAdvance &&
    best.idx === safeIndex &&
    best.progress >= advanceThreshold &&
    best.score >= Math.max(minScore, 0.5);

  return {
    matched: true,
    paragraphIndex: best.idx,
    sentenceIndex: best.sentenceIndex,
    progress: best.progress,
    score: best.score,
    shouldAdvance,
    reason: best.offset > 0 ? `lookahead_${best.offset}` : shouldAdvance ? 'advance_threshold' : 'current_match',
  };
}

/**
 * 현재 단락부터 지정한 거리(lookaheadRange)까지의 단락별 일치율(%)을 계산합니다.
 * @param {string} transcript - 최근 발화 텍스트
 * @param {string[]} paragraphs - 전체 원고 단락 배열
 * @param {number} currentIndex - 현재 단락 인덱스
 * @param {number} [lookaheadRange=5] - 현재 단락에서 뒤로 검토할 단락 수
 * @returns {Array<{ index: number, score: number, percent: number, sentenceIndex: number, progress: number }>}
 */
export function scoreParagraphRange(transcript, paragraphs, currentIndex, lookaheadRange = 5) {
  const safeParagraphs = Array.isArray(paragraphs) ? paragraphs : [];
  if (safeParagraphs.length === 0) return [];

  const safeIndex = Math.max(0, Math.min(safeParagraphs.length - 1, Number(currentIndex) || 0));
  const range = Math.max(1, Math.min(15, Math.round(Number(lookaheadRange) || 5)));
  const tailCompact = compactText(transcript).slice(-48);
  if (tailCompact.length < 2) return [];

  const endIdx = Math.min(safeParagraphs.length - 1, safeIndex + range);
  const scores = [];
  for (let idx = safeIndex; idx <= endIdx; idx += 1) {
    const res = matchWithinParagraph(tailCompact, safeParagraphs[idx]);
    scores.push({
      index: idx,
      score: res.score,
      percent: Math.round(Math.max(0, Math.min(1, res.score)) * 100),
      sentenceIndex: res.sentenceIndex,
      progress: res.progress,
    });
  }
  return scores;
}
