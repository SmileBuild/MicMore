'use strict';

const fs = require('fs');
const path = require('path');

const SAFE_FIELDS = new Set([
  'appVersion', 'platform', 'arch', 'outcome', 'phase', 'durationMs',
  'asrBackend', 'llmBackend', 'postProcess', 'autoPaste', 'recordingMode',
  'modelId', 'errorCategory', 'sizeBytes',
  'inputMode', 'appCategory',
  'reason', 'crashCount', 'safeMode', 'updateChannel',
]);

function classifyError(error) {
  const text = `${error && error.name ? error.name : ''} ${error && error.message ? error.message : error || ''}`.toLowerCase();
  if (/cancel|取消|abort/.test(text)) return 'cancelled';
  if (/401|403|unauthorized|forbidden|api key/.test(text)) return 'authentication';
  if (/timeout|超时|etimedout/.test(text)) return 'timeout';
  if (/econn|enotfound|network|fetch failed|连接/.test(text)) return 'network';
  if (/wav|audio|音频|麦克风/.test(text)) return 'audio';
  if (/model|onnx|gguf|模型/.test(text)) return 'model';
  return 'unknown';
}

class DiagnosticLog {
  constructor({ filePath, enabled = () => true, maxBytes = 1024 * 1024, now = () => new Date() }) {
    this.path = filePath;
    this.enabled = enabled;
    this.maxBytes = maxBytes;
    this.now = now;
  }

  _rotateIfNeeded() {
    try {
      if (fs.statSync(this.path).size < this.maxBytes) return;
      const previous = `${this.path}.1`;
      fs.rmSync(previous, { force: true });
      fs.renameSync(this.path, previous);
    } catch {}
  }

  record(event, details = {}) {
    if (!this.enabled()) return;
    const safe = {
      timestamp: this.now().toISOString(),
      event: String(event || 'unknown').replace(/[^a-z0-9_-]/gi, '').slice(0, 64),
    };
    for (const [key, value] of Object.entries(details || {})) {
      if (!SAFE_FIELDS.has(key)) continue;
      if (typeof value === 'string') safe[key] = value.slice(0, 120);
      else if (typeof value === 'number' || typeof value === 'boolean') safe[key] = value;
    }

    try {
      this._rotateIfNeeded();
      fs.mkdirSync(path.dirname(this.path), { recursive: true });
      fs.appendFileSync(this.path, `${JSON.stringify(safe)}\n`, 'utf8');
    } catch (error) {
      console.warn(`[DiagnosticLog] 写入失败: ${error.message}`);
    }
  }

  exportTo(destination) {
    const lines = [];
    for (const source of [`${this.path}.1`, this.path]) {
      try {
        const content = fs.readFileSync(source, 'utf8').trim();
        if (content) lines.push(content);
      } catch {}
    }
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
  }
}

module.exports = { DiagnosticLog, classifyError, SAFE_FIELDS };
