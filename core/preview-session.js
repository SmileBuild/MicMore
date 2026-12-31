'use strict';

const crypto = require('crypto');

/**
 * 粘贴前预览的一次性会话控制器。
 *
 * 它只管理“请求—确认/取消—超时”的生命周期，不依赖 Electron 窗口，
 * 便于主进程复用和单元测试。界面展示与窗口尺寸由回调负责。
 */
class PreviewSession {
  constructor({
    timeoutMs = 5 * 60 * 1000,
    onShow = () => {},
    onClose = () => {},
    idFactory = () => crypto.randomUUID(),
    setTimer = setTimeout,
    clearTimer = clearTimeout,
  } = {}) {
    this.timeoutMs = timeoutMs;
    this.onShow = onShow;
    this.onClose = onClose;
    this.idFactory = idFactory;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.pending = null;
  }

  get active() {
    return this.pending !== null;
  }

  get current() {
    if (!this.pending) return null;
    return {
      sessionId: this.pending.sessionId,
      previewId: this.pending.previewId,
    };
  }

  request(payload) {
    if (this.pending) {
      this.settle({
        action: 'cancel',
        reason: 'replaced',
        sessionId: this.pending.sessionId,
        previewId: this.pending.previewId,
      });
    }

    return new Promise((resolve) => {
      const sessionId = String(payload?.sessionId || '');
      const previewId = this.idFactory();
      if (!sessionId) {
        resolve({ action: 'cancel', reason: 'invalid-session', sessionId, previewId });
        return;
      }
      const timer = this.setTimer(
        () => this.settle({
          action: 'cancel',
          reason: 'timeout',
          sessionId,
          previewId,
        }),
        this.timeoutMs,
      );
      this.pending = { resolve, timer, sessionId, previewId };
      try {
        this.onShow({ ...payload, sessionId, previewId });
      } catch {
        this.settle({
          action: 'cancel',
          reason: 'display-error',
          sessionId,
          previewId,
        });
      }
    });
  }

  settle(result) {
    if (!this.pending) return false;
    const current = this.pending;
    if (String(result?.sessionId || '') !== current.sessionId
      || String(result?.previewId || '') !== current.previewId) {
      return false;
    }
    this.pending = null;
    this.clearTimer(current.timer);
    const settled = {
      ...result,
      sessionId: current.sessionId,
      previewId: current.previewId,
    };
    try { this.onClose(settled); } catch {}
    current.resolve(settled);
    return true;
  }

  dispose() {
    return this.cancel('disposed');
  }

  cancel(reason = 'cancelled', sessionId = '') {
    if (!this.pending || (sessionId && sessionId !== this.pending.sessionId)) return false;
    return this.settle({
      action: 'cancel',
      reason,
      sessionId: this.pending.sessionId,
      previewId: this.pending.previewId,
    });
  }
}

module.exports = { PreviewSession };
