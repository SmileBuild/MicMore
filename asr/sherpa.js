/**
 * sherpa-onnx 本地 ASR 客户端。
 *
 * 模型下载由主进程负责；CPU 密集的识别放在持久 Worker 中，避免冻结托盘、
 * 浮窗和 Esc 取消。Worker 内缓存识别器，切换模型/语言或取消时重建。
 */

'use strict';

const path = require('path');
const { Worker } = require('worker_threads');
const { ensureModel } = require('./models');
const { runSherpaProbeWorker } = require('./sherpa-probe');

let worker = null;
let sequence = 0;
const pending = new Map();

function cancelledError() {
  const error = new Error('处理已取消');
  error.name = 'ProcessCancelledError';
  return error;
}

function rejectAll(error) {
  for (const task of pending.values()) {
    task.signal?.removeEventListener('abort', task.onAbort);
    task.reject(error);
  }
  pending.clear();
}

function createWorker() {
  const next = new Worker(path.join(__dirname, 'sherpa-worker.js'));
  next.on('message', (result) => {
    const task = pending.get(result.id);
    if (!task) return;
    pending.delete(result.id);
    task.signal?.removeEventListener('abort', task.onAbort);
    if (result.ok) task.resolve(result.text || '');
    else task.reject(new Error(result.error || '本地语音识别失败'));
  });
  next.on('error', (error) => {
    if (worker === next) worker = null;
    rejectAll(error);
  });
  next.on('exit', (code) => {
    if (worker === next) worker = null;
    if (code !== 0 && pending.size) rejectAll(new Error(`本地语音识别进程异常退出 (${code})`));
  });
  return next;
}

function getWorker() {
  if (!worker) worker = createWorker();
  return worker;
}

function terminateWorker(reason = cancelledError()) {
  const current = worker;
  worker = null;
  rejectAll(reason);
  return current ? current.terminate().catch(() => {}) : Promise.resolve();
}

function runInWorker(audioBuffer, options, signal) {
  if (signal?.aborted) return Promise.reject(cancelledError());

  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const onAbort = () => terminateWorker(cancelledError());
    pending.set(id, { resolve, reject, signal, onAbort });
    signal?.addEventListener('abort', onAbort, { once: true });
    getWorker().postMessage({
      id,
      type: 'transcribe',
      audioBuffer: Buffer.from(audioBuffer),
      options,
    });
  });
}

async function transcribeSherpa(audioBuffer, cfg, onProgress, signal) {
  const modelId = cfg.asrModelId || 'sense-voice-small';
  const paths = await ensureModel(modelId, onProgress, cfg.modelDownloadRegion);
  if (signal?.aborted) throw cancelledError();
  return runInWorker(audioBuffer, {
    modelId,
    paths,
    language: cfg.language,
  }, signal);
}

async function probeSherpa(audioBuffer, cfg, onProgress, timeoutMs) {
  const modelId = cfg.asrModelId || 'sense-voice-small';
  const paths = await ensureModel(modelId, onProgress, cfg.modelDownloadRegion);
  return runSherpaProbeWorker(audioBuffer, {
    modelId,
    paths,
    language: cfg.language,
  }, { timeoutMs });
}

function resetRecognizers() {
  return terminateWorker(new Error('识别配置已变化'));
}

module.exports = {
  transcribeSherpa,
  probeSherpa,
  resetRecognizers,
};
