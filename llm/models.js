/** 本地 GGUF：目录见 catalog.json，与 ASR 共用下载和校验流程。 */

const fs = require('fs');
const path = require('path');
const { modelsRoot } = require('../asr/models');
const { createInFlightProgressRegistry } = require('../core/in-flight-progress');

const modelEnsures = createInFlightProgressRegistry();

const LLM_MODELS = require('./catalog.json');
const { downloadModelFile, isFileReady, normalizeDownloadRegion } = require('../core/model-download');

function getLlmModel(id) {
  return LLM_MODELS.find((m) => m.id === id);
}

function llmModelDir(id) {
  return path.join(modelsRoot(), 'llm', id);
}

function llmModelPath(id) {
  const m = getLlmModel(id);
  if (!m) throw new Error(`未知 LLM 模型: ${id}`);
  return path.join(llmModelDir(id), m.file);
}

// 就绪检查验证 GGUF 的大小；下载时另做 SHA-256 校验。
function isLlmModelReady(id) {
  try {
    const model = getLlmModel(id);
    return isFileReady(llmModelPath(id), model.artifacts?.[model.file]);
  } catch {
    return false;
  }
}

function llmModelDiskBytes(id) {
  try {
    return fs.statSync(llmModelPath(id)).size;
  } catch {
    return 0;
  }
}

function deleteLlmModel(id) {
  if (!getLlmModel(id)) throw new Error(`未知 LLM 模型: ${id}`);
  fs.rmSync(llmModelDir(id), { recursive: true, force: true });
  return !isLlmModelReady(id);
}

// ----------------------------------------------------------------------------
// ensureLlmModel：确保 GGUF 在本地就绪，缺则下载。返回模型文件绝对路径。
// onProgress 与 asr/models.js 的回调同形，便于设置页复用进度展示。
// ----------------------------------------------------------------------------
async function ensureLlmModel(id, onProgress, region = 'china') {
  normalizeDownloadRegion(region);
  const m = getLlmModel(id);
  if (!m) throw new Error(`未知 LLM 模型: ${id}`);

  if (isLlmModelReady(id)) return llmModelPath(id);

  return modelEnsures.run(id, onProgress, async (emitProgress) => {
    if (isLlmModelReady(id)) return llmModelPath(id);

    const dir = llmModelDir(id);
    fs.mkdirSync(dir, { recursive: true });

    const dest = llmModelPath(id);
    let sourceLabel;
    await downloadModelFile(m, m.file, dest, (received, total) => {
      const percent = total > 0 ? Math.round((received / total) * 100) : 0;
      emitProgress({
        id, phase: 'downloading', file: m.file, sourceLabel,
        fileIndex: 1, fileCount: 1, received, total, percent,
      });
    }, region, source => {
      sourceLabel = source.label;
      emitProgress({ id, phase: 'downloading', file: m.file, fileIndex: 1, fileCount: 1, percent: 0, sourceLabel });
    });

    if (!isLlmModelReady(id)) throw new Error('LLM 模型下载后校验失败，请重试');
    emitProgress({ id, phase: 'ready', fileCount: 1, fileIndex: 1, percent: 100 });
    return llmModelPath(id);
  });
}

module.exports = {
  LLM_MODELS,
  getLlmModel,
  llmModelDir,
  llmModelPath,
  isLlmModelReady,
  llmModelDiskBytes,
  deleteLlmModel,
  ensureLlmModel,
};
