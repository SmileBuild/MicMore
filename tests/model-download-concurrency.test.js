'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { createInFlightProgressRegistry } = require('../core/in-flight-progress');

test('共享操作失败后会清除占位，允许同 ID 正常重试', async () => {
  const registry = createInFlightProgressRegistry();
  let attempts = 0;
  const first = registry.run('model-a', null, async () => {
    attempts += 1;
    throw new Error('temporary failure');
  });
  const joined = registry.run('model-a', null, async () => {
    attempts += 1;
    return 'should-not-run';
  });

  await assert.rejects(first, /temporary failure/);
  await assert.rejects(joined, /temporary failure/);
  assert.equal(attempts, 1);
  assert.equal(registry.isRunning('model-a'), false);

  const retried = await registry.run('model-a', () => {
    throw new Error('listener failure must be isolated');
  }, async (emitProgress) => {
    attempts += 1;
    emitProgress({ phase: 'ready' });
    return 'ready';
  });
  assert.equal(retried, 'ready');
  assert.equal(attempts, 2);
});

test('同 ID 的 ASR/LLM ensure 复用下载并向所有调用方扇出进度', async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-model-concurrency-'));
  const electronPath = require.resolve('electron');
  const asrPath = require.resolve('../asr/models');
  const llmPath = require.resolve('../llm/models');
  const previousElectron = require.cache[electronPath];
  const originalHttpsGet = https.get;
  let requestCount = 0;

  require.cache[electronPath] = {
    id: electronPath,
    filename: electronPath,
    loaded: true,
    exports: { app: { getPath: () => userData } },
  };
  delete require.cache[asrPath];
  delete require.cache[llmPath];

  https.get = (_url, _options, callback) => {
    requestCount += 1;
    const request = new EventEmitter();
    request.setTimeout = () => request;
    request.destroy = (error) => {
      if (error) queueMicrotask(() => request.emit('error', error));
    };

    setImmediate(() => {
      const payload = Buffer.from('test model bytes');
      const response = Readable.from([payload.subarray(0, 4), payload.subarray(4)]);
      response.statusCode = 200;
      response.headers = { 'content-length': String(payload.length) };
      callback(response);
    });
    return request;
  };

  t.after(() => {
    https.get = originalHttpsGet;
    delete require.cache[asrPath];
    delete require.cache[llmPath];
    if (previousElectron) require.cache[electronPath] = previousElectron;
    else delete require.cache[electronPath];
    fs.rmSync(userData, { recursive: true, force: true });
  });

  const asrModels = require('../asr/models');
  const llmModels = require('../llm/models');
  // Tiny, known fixtures exercise the real integrity/download path without large weights.
  const payload = Buffer.from('test model bytes');
  const sha256 = require('node:crypto').createHash('sha256').update(payload).digest('hex');
  for (const model of [...asrModels.MODELS, ...llmModels.LLM_MODELS]) {
    model.artifacts = Object.fromEntries((model.files || [model.file]).map(file => [file, { size: payload.length, sha256 }]));
  }
  const firstAsrProgress = [];
  const secondAsrProgress = [];
  const asrId = 'sense-voice-small';
  const asrFileCount = asrModels.getModel(asrId).files.length;
  const [firstPaths, secondPaths] = await Promise.all([
    asrModels.ensureModel(asrId, (progress) => firstAsrProgress.push(progress)),
    asrModels.ensureModel(asrId, (progress) => secondAsrProgress.push(progress)),
  ]);

  assert.deepEqual(firstPaths, secondPaths);
  assert.equal(requestCount, asrFileCount, '同一 ASR 模型的每个文件只下载一次');
  assert.deepEqual(secondAsrProgress, firstAsrProgress);
  assert.equal(firstAsrProgress.at(-1).phase, 'ready');
  assert.ok(firstAsrProgress.every((progress) => progress.id === asrId));

  const firstLlmProgress = [];
  const secondLlmProgress = [];
  const llmId = 'qwen2.5-0.5b-instruct-q4_k_m';
  const requestsBeforeLlm = requestCount;
  const [firstPath, secondPath] = await Promise.all([
    llmModels.ensureLlmModel(llmId, (progress) => firstLlmProgress.push(progress)),
    llmModels.ensureLlmModel(llmId, (progress) => secondLlmProgress.push(progress)),
  ]);

  assert.equal(firstPath, secondPath);
  assert.equal(requestCount - requestsBeforeLlm, 1, '同一 GGUF 只下载一次');
  assert.deepEqual(secondLlmProgress, firstLlmProgress);
  assert.equal(firstLlmProgress.at(-1).phase, 'ready');
  assert.ok(firstLlmProgress.every((progress) => progress.id === llmId));
});
