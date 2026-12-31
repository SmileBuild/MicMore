'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  runSherpaProbeWorker,
} = require('../asr/sherpa-probe');

class FakeWorker extends EventEmitter {
  constructor(onPost) {
    super();
    this.onPost = onPost;
    this.posted = null;
    this.terminateCalls = 0;
  }

  postMessage(message) {
    this.posted = message;
    this.onPost?.(this, message);
  }

  terminate() {
    this.terminateCalls += 1;
    return Promise.resolve(0);
  }
}

test('本地 ASR 探测在一次性 worker 返回后立即终止该 worker', async () => {
  const worker = new FakeWorker((instance, message) => {
    setImmediate(() => instance.emit('message', {
      id: message.id,
      ok: true,
      text: 'probe-result',
    }));
  });

  const result = await runSherpaProbeWorker(
    Buffer.from('wav'),
    { modelId: 'sense-voice-small', paths: {}, language: 'zh' },
    { workerFactory: () => worker, timeoutMs: 100 },
  );

  assert.equal(result, 'probe-result');
  assert.equal(worker.posted.type, 'transcribe');
  assert.equal(worker.terminateCalls, 1);
  assert.equal(worker.listenerCount('message'), 0);
  assert.equal(worker.listenerCount('error'), 0);
  assert.equal(worker.listenerCount('exit'), 0);
});

test('本地 ASR 一次性探测超时会终止 worker 并返回稳定错误码', async () => {
  const worker = new FakeWorker();

  await assert.rejects(
    runSherpaProbeWorker(
      Buffer.from('wav'),
      { modelId: 'sense-voice-small', paths: {}, language: 'zh' },
      { workerFactory: () => worker, timeoutMs: 10 },
    ),
    (error) => error.code === 'ASR_PROBE_TIMEOUT' && /验证超时/.test(error.message),
  );

  assert.equal(worker.terminateCalls, 1);
  assert.equal(worker.listenerCount('message'), 0);
  assert.equal(worker.listenerCount('error'), 0);
  assert.equal(worker.listenerCount('exit'), 0);
});

test('重置正式转写 worker 不会拒绝独立的一次性探测', async (t) => {
  const modelsPath = require.resolve('../asr/models');
  const probePath = require.resolve('../asr/sherpa-probe');
  const sherpaPath = require.resolve('../asr/sherpa');
  const previousModels = require.cache[modelsPath];
  const previousProbe = require.cache[probePath];
  const previousSherpa = require.cache[sherpaPath];
  let resolveProbe;
  let announceProbeStarted;
  const probeStarted = new Promise((resolve) => { announceProbeStarted = resolve; });

  require.cache[modelsPath] = {
    id: modelsPath,
    filename: modelsPath,
    loaded: true,
    exports: { ensureModel: async () => ({ model: 'model.onnx', tokens: 'tokens.txt' }) },
  };
  require.cache[probePath] = {
    id: probePath,
    filename: probePath,
    loaded: true,
    exports: {
      runSherpaProbeWorker: () => {
        announceProbeStarted();
        return new Promise((resolve) => { resolveProbe = resolve; });
      },
    },
  };
  delete require.cache[sherpaPath];

  t.after(() => {
    if (previousModels) require.cache[modelsPath] = previousModels;
    else delete require.cache[modelsPath];
    if (previousProbe) require.cache[probePath] = previousProbe;
    else delete require.cache[probePath];
    if (previousSherpa) require.cache[sherpaPath] = previousSherpa;
    else delete require.cache[sherpaPath];
  });

  const { probeSherpa, resetRecognizers } = require('../asr/sherpa');
  const pendingProbe = probeSherpa(Buffer.from('wav'), {
    asrModelId: 'sense-voice-small',
    language: 'zh',
  });
  await probeStarted;
  await resetRecognizers();
  resolveProbe('probe-survived-reset');

  assert.equal(await pendingProbe, 'probe-survived-reset');
});
