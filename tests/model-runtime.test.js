'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { recommendLocalLlm, shouldPrewarmLocalLlm, GIB } = require('../core/model-runtime');

test('本地模型按内存档位推荐并报告 CPU 情况', () => {
  assert.equal(recommendLocalLlm({ totalMemoryBytes: 8 * GIB, logicalCpuCount: 4 }).modelId,
    'qwen3.5-0.8b-q4_k_m');
  assert.equal(recommendLocalLlm({ totalMemoryBytes: 12 * GIB, logicalCpuCount: 8 }).modelId,
    'qwen3.5-2b-q4_k_m');
  const high = recommendLocalLlm({ totalMemoryBytes: 16 * GIB, logicalCpuCount: 12 });
  assert.equal(high.modelId, 'qwen3.5-4b-q4_k_m');
  assert.match(high.reason, /16GB 内存、12 个逻辑处理器/);
});

test('预热必须同时满足用户开启、本地后端、模型就绪、空闲且无输入任务', () => {
  const ready = {
    enabled: true,
    backend: 'local',
    modelReady: true,
    isBusy: false,
    idleSeconds: 12,
  };
  assert.equal(shouldPrewarmLocalLlm(ready), true);
  for (const patch of [
    { enabled: false },
    { backend: 'cloud' },
    { modelReady: false },
    { isBusy: true },
    { idleSeconds: 9 },
  ]) {
    assert.equal(shouldPrewarmLocalLlm({ ...ready, ...patch }), false);
  }
});
