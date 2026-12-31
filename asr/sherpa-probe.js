'use strict';

const path = require('path');
const { Worker } = require('worker_threads');

const DEFAULT_SHERPA_PROBE_TIMEOUT_MS = 30000;

function createProbeWorker() {
  return new Worker(path.join(__dirname, 'sherpa-worker.js'));
}

/**
 * Runs exactly one transcription in a disposable Worker. This keeps settings
 * validation independent from the persistent worker used by real recordings:
 * cancelling a recording can terminate that worker without killing this probe.
 */
function runSherpaProbeWorker(
  audioBuffer,
  options,
  {
    timeoutMs = DEFAULT_SHERPA_PROBE_TIMEOUT_MS,
    workerFactory = createProbeWorker,
  } = {},
) {
  return new Promise((resolve, reject) => {
    const requestId = 1;
    let worker;
    let timer = null;
    let settled = false;

    const removeListeners = () => {
      if (!worker) return;
      worker.removeListener('message', onMessage);
      worker.removeListener('error', onError);
      worker.removeListener('exit', onExit);
    };

    const terminate = () => {
      if (!worker) return;
      try {
        const result = worker.terminate();
        result?.catch?.(() => {});
      } catch {}
    };

    const finish = (error, text = '') => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      timer = null;
      removeListeners();
      terminate();
      if (error) reject(error);
      else resolve(text);
    };

    const onMessage = (result) => {
      if (!result || result.id !== requestId) return;
      if (result.ok) finish(null, result.text || '');
      else finish(new Error(result.error || '本地语音模型验证失败'));
    };
    const onError = (error) => finish(error);
    const onExit = (code) => {
      finish(new Error(`本地语音模型验证进程提前退出 (${code})`));
    };

    try {
      worker = workerFactory();
      worker.once('message', onMessage);
      worker.once('error', onError);
      worker.once('exit', onExit);
      timer = setTimeout(() => {
        const error = new Error('本地语音模型验证超时');
        error.code = 'ASR_PROBE_TIMEOUT';
        finish(error);
      }, Math.max(1, Number(timeoutMs) || DEFAULT_SHERPA_PROBE_TIMEOUT_MS));
      worker.postMessage({
        id: requestId,
        type: 'transcribe',
        audioBuffer: Buffer.from(audioBuffer),
        options,
      });
    } catch (error) {
      finish(error);
    }
  });
}

module.exports = {
  DEFAULT_SHERPA_PROBE_TIMEOUT_MS,
  runSherpaProbeWorker,
};
