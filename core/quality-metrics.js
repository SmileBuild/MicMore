'use strict';

const fs = require('fs');
const path = require('path');

class QualityMetrics {
  constructor({ filePath, enabled = () => false, now = () => new Date() }) {
    this.path = filePath;
    this.enabled = enabled;
    this.now = now;
  }

  _read() {
    try { return JSON.parse(fs.readFileSync(this.path, 'utf8')); } catch { return { days: {} }; }
  }

  _write(data) {
    try {
      fs.mkdirSync(path.dirname(this.path), { recursive: true });
      const temporary = `${this.path}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(temporary, this.path);
    } catch (error) {
      console.warn(`[QualityMetrics] 写入失败: ${error.message}`);
    }
  }

  recordAudio({ outcome, durationMs, pasteAttempted, pasteSucceeded }) {
    if (!this.enabled()) return;
    const data = this._read();
    const day = this.now().toISOString().slice(0, 10);
    const bucket = data.days[day] || {
      sessions: 0,
      successes: 0,
      cancellations: 0,
      errors: 0,
      totalDurationMs: 0,
      pasteAttempts: 0,
      pasteSuccesses: 0,
      rendererCrashes: 0,
    };
    bucket.sessions += 1;
    if (outcome === 'success') bucket.successes += 1;
    else if (outcome === 'cancelled') bucket.cancellations += 1;
    else bucket.errors += 1;
    bucket.totalDurationMs += Math.max(0, Math.round(Number(durationMs) || 0));
    if (pasteAttempted) bucket.pasteAttempts += 1;
    if (pasteSucceeded) bucket.pasteSuccesses += 1;
    data.days[day] = bucket;
    this._write(data);
  }

  recordRendererCrash() {
    if (!this.enabled()) return;
    const data = this._read();
    const day = this.now().toISOString().slice(0, 10);
    const bucket = data.days[day] || {
      sessions: 0, successes: 0, cancellations: 0, errors: 0,
      totalDurationMs: 0, pasteAttempts: 0, pasteSuccesses: 0, rendererCrashes: 0,
    };
    bucket.rendererCrashes += 1;
    data.days[day] = bucket;
    this._write(data);
  }

  summary() {
    const days = Object.values(this._read().days || {});
    return days.reduce((sum, day) => {
      for (const key of Object.keys(sum)) sum[key] += Number(day[key] || 0);
      return sum;
    }, {
      sessions: 0, successes: 0, cancellations: 0, errors: 0,
      totalDurationMs: 0, pasteAttempts: 0, pasteSuccesses: 0, rendererCrashes: 0,
    });
  }

  buildAnonymousPayload({ appVersion, platform, arch }) {
    return {
      schemaVersion: 1,
      appVersion: String(appVersion || ''),
      platform: String(platform || ''),
      arch: String(arch || ''),
      days: this._read().days || {},
    };
  }

  clear() {
    try { fs.rmSync(this.path, { force: true }); } catch {}
  }
}

module.exports = { QualityMetrics };
