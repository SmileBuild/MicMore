'use strict';

const crypto = require('crypto');

/**
 * “框选区域”的一次性会话：请求 → 确认矩形 / 取消 / 超时。
 * 与 PreviewSession 同构，不依赖 Electron 窗口；展示由回调负责。
 */
class RegionSession {
  constructor({
    timeoutMs = 60 * 1000,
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

  request(payload = {}) {
    if (this.pending) this.cancel('replaced');
    return new Promise((resolve) => {
      const regionId = this.idFactory();
      const timer = this.setTimer(() => this.cancel('timeout'), this.timeoutMs);
      this.pending = { resolve, timer, regionId };
      try {
        this.onShow({ ...payload, regionId });
      } catch {
        this.cancel('display-error');
      }
    });
  }

  // rect 使用框选层的 CSS 像素；小于 8×8 视为误触并拒绝。
  confirm(regionId, rect) {
    if (!this.pending || String(regionId || '') !== this.pending.regionId) return false;
    const normalized = {
      x: Math.round(Number(rect?.x)),
      y: Math.round(Number(rect?.y)),
      width: Math.round(Number(rect?.width)),
      height: Math.round(Number(rect?.height)),
    };
    if (!Object.values(normalized).every(Number.isFinite)
      || normalized.x < 0 || normalized.y < 0
      || normalized.width < 8 || normalized.height < 8) {
      return false;
    }
    return this._settle({ action: 'confirm', rect: normalized });
  }

  cancel(reason = 'cancelled', regionId = '') {
    if (!this.pending || (regionId && regionId !== this.pending.regionId)) return false;
    return this._settle({ action: 'cancel', reason });
  }

  _settle(result) {
    const current = this.pending;
    this.pending = null;
    this.clearTimer(current.timer);
    const settled = { ...result, regionId: current.regionId };
    try { this.onClose(settled); } catch {}
    current.resolve(settled);
    return true;
  }
}

module.exports = { RegionSession };
