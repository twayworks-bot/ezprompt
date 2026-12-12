/**
 * 원고 텍스트를 빈 줄(한 줄 공백) 기준으로 단락 배열로 파싱합니다.
 * @param {string} rawText
 * @returns {string[]}
 */
export function parseScript(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return ['원고를 입력해 주세요.'];
  }

  const normalized = rawText.replace(/\r\n/g, '\n');
  const paragraphs = normalized
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  return paragraphs.length > 0 ? paragraphs : ['원고를 입력해 주세요.'];
}

/**
 * HTML 특수문자를 이스케이프합니다.
 * @param {string} text
 * @returns {string}
 */
export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * HTML 특수문자를 이스케이프하고, 단락 내 단일 줄바꿈을 <br>로 변환합니다.
 * @param {string} text
 * @returns {string}
 */
export function formatParagraphHtml(text) {
  return escapeHtml(text).replace(/\n/g, '<br>');
}

/**
 * 단락 텍스트를 추적/하이라이트용 문장(또는 호흡 구) 단위로 분할합니다.
 * 각 항목은 { text: string, endsWithBreak: boolean } 형태입니다.
 * @param {string} paragraph
 * @returns {Array<{ text: string, endsWithBreak: boolean }>}
 */
export function splitParagraphSegments(paragraph) {
  const raw = String(paragraph ?? '').replace(/\r\n/g, '\n');
  if (!raw.trim()) {
    return [{ text: '', endsWithBreak: false }];
  }

  const lines = raw.split('\n');
  const segments = [];

  lines.forEach((line, lineIdx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      if (segments.length > 0) {
        segments[segments.length - 1].endsWithBreak = true;
      }
      return;
    }

    // 문장 종결부호(. ! ? …) 뒤 공백 기준으로 1차 분할
    const roughParts = trimmed
      .split(/(?<=[.!?…])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    // 한 문장이 너무 긴 경우(65자 이상) 쉼표 기준으로 호흡 구 분할
    const finalParts = [];
    roughParts.forEach((part) => {
      if (part.length > 65 && part.includes(',')) {
        const subParts = part
          .split(/(?<=,)\s+/)
          .map((s) => s.trim())
          .filter(Boolean);
        let buffer = '';
        subParts.forEach((sub) => {
          if (!buffer) {
            buffer = sub;
          } else if ((buffer + ' ' + sub).length <= 45) {
            buffer += ' ' + sub;
          } else {
            finalParts.push(buffer);
            buffer = sub;
          }
        });
        if (buffer) finalParts.push(buffer);
      } else {
        finalParts.push(part);
      }
    });

    finalParts.forEach((text, partIdx) => {
      segments.push({
        text,
        endsWithBreak: partIdx === finalParts.length - 1 && lineIdx < lines.length - 1,
      });
    });
  });

  return segments.length > 0 ? segments : [{ text: raw.trim(), endsWithBreak: false }];
}

/**
 * 단락 내 문장(구) 텍스트 배열만 반환합니다.
 * @param {string} paragraph
 * @returns {string[]}
 */
export function splitSentences(paragraph) {
  return splitParagraphSegments(paragraph).map((seg) => seg.text);
}

/**
 * 단락을 문장(구) 단위 <span>으로 감싼 HTML로 변환합니다.
 * @param {string} text
 * @param {number} activeSentenceIndex - 강조할 문장 인덱스 (-1이면 강조 없음)
 * @returns {string}
 */
export function formatParagraphSentencesHtml(text, activeSentenceIndex = -1) {
  const segments = splitParagraphSegments(text);
  let html = '';

  segments.forEach((seg, idx) => {
    const isCurrent = idx === activeSentenceIndex;
    html += `<span class="prompt-sentence${isCurrent ? ' is-current' : ''}" data-sentence-idx="${idx}">${escapeHtml(seg.text)}</span>`;
    if (seg.endsWithBreak) {
      html += '<br>';
    } else if (idx < segments.length - 1) {
      html += ' ';
    }
  });

  return html;
}
