'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

test('renderer 录音流按 session 隔离并在异步边界检查所有权', () => {
  const source = read('src/recorder/recorder-controller.ts');

  assert.match(source, /interface CaptureFlow[\s\S]*sessionId: string/);
  assert.match(source, /function isCurrent\(flow: CaptureFlow\)/);
  assert.match(source, /if \(!isCurrent\(flow\)\) \{\s*stopStream\(stream\)/);
  assert.match(source, /processAudio\(\{\s*sessionId: flow\.sessionId/);
  assert.match(source, /next\.sessionId !== flow\.sessionId/);
  assert.match(source, /hideWindow\(sessionId\)/);
  assert.match(source, /scheduleHide\(2000, flow\.sessionId\)/);
});

test('renderer 在所有终态释放麦克风、recorder handlers 与正文状态', () => {
  const source = read('src/recorder/recorder-controller.ts');

  assert.match(source, /recorder\.ondataavailable = null/);
  assert.match(source, /recorder\.onstop = null/);
  assert.match(source, /recorder\.onerror = null/);
  assert.match(source, /stopStream\(flow\.stream\)/);
  assert.match(source, /flow\.chunks\.length = 0/);
  assert.match(source, /function clearPreview\(\)[\s\S]*previewText\.value = ""/);
  assert.doesNotMatch(source, /result\.text \|\| ""\)\.slice/);
});

test('renderer 固定执行 5 分钟和 10 MiB 保护并处理外部预览关闭', () => {
  const source = read('src/recorder/recorder-controller.ts');

  assert.match(source, /const MAX_DURATION_MS = 5 \* 60 \* 1000/);
  assert.match(source, /const AUTO_STOP_SAFETY_MS = 1000/);
  assert.match(source, /const autoStopMs = Math\.max\(\s*1000,\s*maxDurationMs - AUTO_STOP_SAFETY_MS,?\s*\)/);
  assert.match(source, /setTimeout\(\(\) => stopFlow\(flow, "duration"\), autoStopMs\)/);
  assert.match(source, /const MAX_WAV_BYTES = 10 \* 1024 \* 1024/);
  assert.match(source, /剩余 \$\{Math\.ceil\(remaining \/ 1000\)\} 秒/);
  assert.match(source, /api\.onPreviewClosed\(closePreview\)/);
});

test('音频解码失败时仍关闭临时 AudioContext', () => {
  const source = read('src/recorder/lib/wav.ts');

  assert.match(source, /try \{\s*decoded = await tempCtx\.decodeAudioData/);
  assert.match(source, /finally \{[\s\S]*tempCtx\.close\(\)/);
});
