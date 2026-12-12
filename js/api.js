/**
 * ezprompt SQLite 원고 관리 REST API 클라이언트.
 */

export function getAppPrefix() {
  if (typeof window !== 'undefined' && typeof window.__APP_PREFIX__ === 'string') {
    return window.__APP_PREFIX__.replace(/\/+$/, '');
  }
  return '';
}

function withPrefix(path) {
  return `${getAppPrefix()}${path}`;
}

async function requestJson(url, options = {}) {
  const res = await fetch(withPrefix(url), {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || data.error || `요청 실패 (${res.status})`);
  }
  return data;
}

export async function listScripts() {
  const data = await requestJson('/api/scripts');
  return data.scripts || [];
}

export async function getScript(scriptId) {
  const data = await requestJson(`/api/scripts/${scriptId}`);
  return data.script;
}

export async function createScript(title, content, note = '최초 저장') {
  const data = await requestJson('/api/scripts', {
    method: 'POST',
    body: JSON.stringify({ title, content, note }),
  });
  return data.script;
}

export async function updateScript(scriptId, title, content, note = '원고 수정') {
  const data = await requestJson(`/api/scripts/${scriptId}`, {
    method: 'PUT',
    body: JSON.stringify({ title, content, note }),
  });
  return data.script;
}

export async function deleteScript(scriptId) {
  return requestJson(`/api/scripts/${scriptId}`, { method: 'DELETE' });
}

export async function restoreRevision(scriptId, revId) {
  const data = await requestJson(`/api/scripts/${scriptId}/restore/${revId}`, {
    method: 'POST',
  });
  return data.script;
}

export function getDownloadScriptUrl(scriptId) {
  return withPrefix(`/api/scripts/${scriptId}/download`);
}

export function getBackupDownloadUrl() {
  return withPrefix('/api/backup');
}

export async function restoreBackup(backupObject) {
  return requestJson('/api/restore-backup', {
    method: 'POST',
    body: JSON.stringify(backupObject),
  });
}

export async function getVoiceStatus() {
  return requestJson('/api/voice/status');
}

export async function resyncVoicePosition({ transcript, paragraphs, currentIndex }) {
  return requestJson('/api/voice/resync', {
    method: 'POST',
    body: JSON.stringify({ transcript, paragraphs, currentIndex }),
  });
}
