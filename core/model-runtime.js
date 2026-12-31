'use strict';

const GIB = 1024 ** 3;

function recommendLocalLlm({ totalMemoryBytes, logicalCpuCount }) {
  const memoryGB = Math.max(0, Number(totalMemoryBytes) || 0) / GIB;
  const cpuCount = Math.max(1, Math.floor(Number(logicalCpuCount) || 1));
  let modelId;
  let tier;
  if (memoryGB <= 8) {
    modelId = 'qwen3.5-0.8b-q4_k_m';
    tier = '轻量';
  } else if (memoryGB < 16) {
    modelId = 'qwen3.5-2b-q4_k_m';
    tier = '均衡';
  } else {
    modelId = 'qwen3.5-4b-q4_k_m';
    tier = '质量优先';
  }

  const roundedMemoryGB = Math.round(memoryGB * 10) / 10;
  const cpuNote = cpuCount < 4 ? 'CPU 核心较少，首次润色可能偏慢。' : '适合纯 CPU 本地润色。';
  return {
    modelId,
    tier,
    memoryGB: roundedMemoryGB,
    logicalCpuCount: cpuCount,
    reason: `${roundedMemoryGB}GB 内存、${cpuCount} 个逻辑处理器；${cpuNote}`,
  };
}

function shouldPrewarmLocalLlm({
  enabled,
  backend,
  modelReady,
  isBusy,
  idleSeconds,
  minimumIdleSeconds = 10,
}) {
  return enabled === true
    && backend === 'local'
    && modelReady === true
    && isBusy !== true
    && Number(idleSeconds) >= minimumIdleSeconds;
}

module.exports = { recommendLocalLlm, shouldPrewarmLocalLlm, GIB };
