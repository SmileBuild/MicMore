'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { QualityMetrics } = require('../core/quality-metrics');

test('匿名质量汇总只保存计数与耗时，不接受正文或标识符', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-metrics-'));
  const filePath = path.join(dir, 'metrics.json');
  const metrics = new QualityMetrics({
    filePath,
    enabled: () => true,
    now: () => new Date('2026-07-15T00:00:00Z'),
  });
  metrics.recordAudio({
    outcome: 'success', durationMs: 1200, pasteAttempted: true, pasteSucceeded: true,
    text: '绝不能保存', installId: '也不能保存',
  });
  const content = fs.readFileSync(filePath, 'utf8');
  assert.doesNotMatch(content, /绝不能保存|也不能保存/);
  assert.deepEqual(metrics.summary(), {
    sessions: 1, successes: 1, cancellations: 0, errors: 0,
    totalDurationMs: 1200, pasteAttempts: 1, pasteSuccesses: 1, rendererCrashes: 0,
  });
});

test('未主动开启时不创建质量汇总文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-metrics-off-'));
  const filePath = path.join(dir, 'metrics.json');
  new QualityMetrics({ filePath, enabled: () => false }).recordAudio({ outcome: 'error' });
  assert.equal(fs.existsSync(filePath), false);
});
