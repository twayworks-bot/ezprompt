const CHANNEL_NAME = 'ezprompt_channel';

/**
 * BroadcastChannel 기반 조작 창 <-> 송출 창 실시간 동기화 관리자.
 */
export class SyncManager {
  constructor(role, onMessage) {
    this.role = role; // 'controller' | 'stage'
    this.onMessage = onMessage;
    this.channel = typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel(CHANNEL_NAME)
      : null;

    if (this.channel) {
      this.channel.addEventListener('message', (event) => {
        if (event.data && typeof this.onMessage === 'function') {
          this.onMessage(event.data);
        }
      });
    }
  }

  post(type, payload = {}) {
    if (!this.channel) return;
    this.channel.postMessage({
      type,
      payload,
      sender: this.role,
      timestamp: Date.now(),
    });
  }

  close() {
    if (this.channel) {
      this.channel.close();
    }
  }
}
