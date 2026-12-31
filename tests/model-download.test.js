'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { createHash } = require('node:crypto');
const { downloadModelFile, downloadFile, downloadSources, isFileReady } = require('../core/model-download');
const { normalizeConfigPatch } = require('../core/config');

const payload = Buffer.from('valid GGUF fixture');
const artifact = { size: payload.length, sha256: createHash('sha256').update(payload).digest('hex') };
const model = { repo: 'owner/model', revision: 'fixed-revision', file: 'test model.gguf', modelscopeRepo: 'owner/model', artifacts: { 'test model.gguf': artifact } };

function transport(t, replies) {
  const requests = [];
  const previous = https.get;
  https.get = (url, _options, callback) => {
    requests.push(url);
    const request = new EventEmitter();
    request.setTimeout = () => request;
    request.destroy = error => request.emit('error', error);
    setImmediate(() => {
      const reply = replies.shift();
      if (!reply) return request.emit('error', new Error('Unexpected request'));
      const response = reply.stream || Readable.from([reply.body ?? payload]);
      response.statusCode = reply.status || 200;
      response.headers = reply.headers || { 'content-length': String((reply.body ?? payload).length) };
      callback(response);
    });
    return request;
  };
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-download-'));
  t.after(() => { https.get = previous; fs.rmSync(directory, { recursive: true, force: true }); });
  return { requests, destination: path.join(directory, 'model.gguf') };
}

test('国内依次尝试魔搭、镜像与海外；完整文件经哈希校验后安装', async t => {
  const { requests, destination } = transport(t, [{ status: 503 }, { body: Buffer.alloc(payload.length) }, {}]);
  const sources = [];
  await downloadModelFile(model, model.file, destination, null, 'china', source => sources.push(source.id));
  assert.deepEqual(sources, ['modelscope', 'hf-mirror', 'huggingface']);
  assert.match(requests[0], /modelscope.cn/);
  assert.match(requests[2], /resolve\/fixed-revision\/test%20model.gguf$/);
  assert.deepEqual(fs.readFileSync(destination), payload);
  assert.equal(fs.existsSync(destination + '.tmp'), false);
});

test('海外只请求官方源；不接受非法下载环境', async t => {
  const { requests, destination } = transport(t, [{}]);
  await downloadModelFile(model, model.file, destination, null, 'global');
  assert.equal(requests.length, 1);
  assert.equal(new URL(requests[0]).hostname, 'huggingface.co');
  await assert.rejects(downloadModelFile(model, model.file, destination, null, 'https://evil.test'), /下载环境/);
  assert.throws(() => normalizeConfigPatch({ modelDownloadRegion: null }), /下载环境/);
  assert.deepEqual(normalizeConfigPatch({ modelDownloadRegion: 'global' }), { modelDownloadRegion: 'global' });
});

test('相对 HTTPS 重定向可下载；拒绝 HTTP 降级', async t => {
  const { destination } = transport(t, [
    { status: 302, headers: { location: '/cdn/model' } }, {},
    { status: 307, headers: { location: 'http://unsafe.test/model' } },
  ]);
  await downloadFile('https://example.test/start', destination, null, artifact);
  await assert.rejects(downloadFile('https://example.test/start', destination, null, artifact), /HTTPS/);
  assert.deepEqual(fs.readFileSync(destination), payload, '失败不覆盖已安装文件');
});

test('截断文件、HTML 错误页面与断流都不会标成就绪，并能重试', async t => {
  const broken = new Readable({ read() { this.push('partial'); this.destroy(new Error('connection lost')); } });
  const { destination } = transport(t, [
    { body: payload.subarray(0, 5) },
    { headers: { 'content-type': 'text/html' } },
    { stream: broken }, {},
  ]);
  for (const message of [/不完整/, /网页/, /connection lost/]) {
    await assert.rejects(downloadFile('https://example.test/model', destination, null, artifact), message);
    assert.equal(isFileReady(destination, artifact), false);
    assert.equal(fs.existsSync(destination + '.tmp'), false);
  }
  await downloadFile('https://example.test/model', destination, null, artifact);
  assert.equal(isFileReady(destination, artifact), true);
  fs.writeFileSync(destination, 'truncated');
  assert.equal(isFileReady(destination, artifact), false);
});

test('目录中每个文件都有固定版本、大小和对应的国内海外直链', () => {
  const asr = require('../asr/catalog.json');
  const llm = require('../llm/catalog.json');
  const ids = new Set();
  for (const model of [...asr, ...llm]) {
    assert.ok(!ids.has(model.id)); ids.add(model.id);
    assert.match(model.revision, /^[a-f0-9]{40}$/);
    assert.equal(model.verifiedAt, '2026-09-23');
    for (const file of model.files || [model.file]) {
      assert.ok(model.artifacts[file].size > 0);
      if (file.endsWith('.gguf') || file.endsWith('.onnx')) assert.match(model.artifacts[file].sha256, /^[a-f0-9]{64}$/);
    }
    const sources = downloadSources(model);
    assert.ok(sources.some(source => source.region === 'china'));
    assert.ok(sources.some(source => source.region === 'global'));
  }
  for (const size of ['0.8', '2', '4', '9']) assert.ok(ids.has(`qwen3.5-${size}b-q4_k_m`));
  for (const id of ['fire-red-asr2-zh-en', 'omnilingual-1b-v2', 'zipformer-ctc-small-zh', 'whisper-turbo']) assert.ok(ids.has(id));
});
