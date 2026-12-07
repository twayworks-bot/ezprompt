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
 * HTML 특수문자를 이스케이프하고, 단락 내 단일 줄바꿈을 <br>로 변환합니다.
 * @param {string} text
 * @returns {string}
 */
export function formatParagraphHtml(text) {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  return escaped.replace(/\n/g, '<br>');
}
