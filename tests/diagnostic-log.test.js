'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DiagnosticLog, classifyError } = require('../core/diagnostic-log');

test('诊断日志字段白名单会丢弃正文、Key 和任意错误消息', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-log-'));
  const filePath = path.join(dir, 'diagnostics.jsonl');
  const logger = new DiagnosticLog({ filePath, now: () => new Date('2026-07-15T00:00:00Z') });
  logger.record('audio_process', {
    outcome: 'success', durationMs: 123, text: '绝不能记录的正文', apiKey: 'sk-secret', error: '包含隐私的错误',
  });
  const output = fs.readFileSync(filePath, 'utf8');
  assert.match(output, /"durationMs":123/);
  assert.doesNotMatch(output, /绝不能记录|sk-secret|包含隐私/);
});

test('错误只归类而不保留原始消息', () => {
  assert.equal(classifyError(new Error('401 invalid api key: sk-secret')), 'authentication');
  assert.equal(classifyError(new Error('请求超时')), 'timeout');
});
