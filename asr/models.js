/** 本地 ASR：目录见 catalog.json；下载源、文件校验由 core/model-download 统一管理。 */

const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { createInFlightProgressRegistry } = require('../core/in-flight-progress');

const modelEnsures = createInFlightProgressRegistry();

const { downloadModelFile, isFileReady, normalizeDownloadRegion } = require('../core/model-download');
const MODELS = require('./catalog.json');

function getModel(id) {
  return MODELS.find((m) => m.id === id);
}

function modelsRoot() {
  return path.join(app.getPath('userData'), 'models');
}

function modelDir(id) {
  return path.join(modelsRoot(), id);
}

// 就绪检查验证所有文件的大小；下载时另做 SHA-256 校验。
function isModelReady(id) {
  const m = getModel(id);
  if (!m) return false;
  const dir = modelDir(id);
  return m.files.every(f => isFileReady(path.join(dir, f), m.artifacts?.[f]));
}

function modelDiskBytes(id) {
  const model = getModel(id);
  if (!model) return 0;
  return model.files.reduce((total, file) => {
    try {
      return total + fs.statSync(path.join(modelDir(id), file)).size;
    } catch {
      return total;
    }
  }, 0);
}

function deleteModel(id) {
  if (!getModel(id)) throw new Error(`未知模型: ${id}`);
  fs.rmSync(modelDir(id), { recursive: true, force: true });
  return !isModelReady(id);
}

// 把已下载的文件映射成 sherpa-onnx OfflineRecognizer 需要的路径结构
function modelPaths(id) {
  const m = getModel(id);
  if (!m) throw new Error(`未知模型: ${id}`);
  const dir = modelDir(id);
  const p = (f) => path.join(dir, f);

  if (m.type === 'zipformerCtc' || m.type === 'omnilingual') {
    return { type: m.type, tokens: p('tokens.txt'), model: p('model.int8.onnx') };
  }
  if (m.type === 'fireRedAsr') {
    return { type: m.type, tokens: p('tokens.txt'), encoder: p('encoder.int8.onnx'), decoder: p('decoder.int8.onnx') };
  }
  if (m.type === 'whisper') {
    return { type: m.type, tokens: p('turbo-tokens.txt'), encoder: p('turbo-encoder.int8.onnx'), decoder: p('turbo-decoder.int8.onnx') };
  }
  if (m.type === 'senseVoice') {
    return { type: 'senseVoice', tokens: p('tokens.txt'), model: p('model.int8.onnx') };
  }
  if (m.type === 'paraformer') {
    return { type: 'paraformer', tokens: p('tokens.txt'), model: p('model.int8.onnx') };
  }
  if (m.type === 'moonshine') {
    return {
      type: 'moonshine',
      tokens: p('tokens.txt'),
      preprocessor: p('preprocess.onnx'),
      encoder: p('encode.int8.onnx'),
      uncachedDecoder: p('uncached_decode.int8.onnx'),
      cachedDecoder: p('cached_decode.int8.onnx'),
    };
  }
  throw new Error(`不支持的模型类型: ${m.type}`);
}

// ----------------------------------------------------------------------------
// ensureModel：确保模型在本地就绪，缺文件则下载。返回 modelPaths。
// onProgress({ id, phase, file, fileIndex, fileCount, received, total, percent })
// ----------------------------------------------------------------------------
async function ensureModel(id, onProgress, region = 'china') {
  normalizeDownloadRegion(region);
  const m = getModel(id);
  if (!m) throw new Error(`未知模型: ${id}`);

  if (isModelReady(id)) return modelPaths(id);

  return modelEnsures.run(id, onProgress, async (emitProgress) => {
    // The first readiness check happens before joining the registry; recheck in
    // the owner in case another completed operation won the race.
    if (isModelReady(id)) return modelPaths(id);

    const dir = modelDir(id);
    fs.mkdirSync(dir, { recursive: true });

    const fileCount = m.files.length;
    for (let i = 0; i < fileCount; i++) {
      const file = m.files[i];
      const dest = path.join(dir, file);

      // 完整文件跳过，损坏或截断文件重新下载（文件粒度续传）。
      if (isFileReady(dest, m.artifacts?.[file])) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      let sourceLabel;

      await downloadModelFile(m, file, dest, (received, total) => {
        const percent = total > 0 ? Math.round((received / total) * 100) : 0;
        emitProgress({
          id, phase: 'downloading', file, sourceLabel,
          fileIndex: i + 1, fileCount, received, total, percent,
        });
      }, region, source => {
        sourceLabel = source.label;
        emitProgress({ id, phase: 'downloading', file, fileIndex: i + 1, fileCount, percent: 0, sourceLabel });
      });
    }

    if (!isModelReady(id)) throw new Error('模型下载后校验失败，请重试');
    emitProgress({ id, phase: 'ready', fileCount, fileIndex: fileCount, percent: 100 });
    return modelPaths(id);
  });
}

module.exports = {
  MODELS,
  getModel,
  modelDir,
  isModelReady,
  modelDiskBytes,
  deleteModel,
  modelPaths,
  ensureModel,
  modelsRoot,
};
