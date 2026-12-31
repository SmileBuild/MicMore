'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { transcribeDeepseek, probeDeepseekAsr } = require('../asr/deepseek');
const { encodePcm16Wav } = require('../core/wav-segments');
const { buildMultipart, nodeRequest } = require('../core/http-request');
const {
  DEEPSEEK_ORIGIN,
  resolveDeepseekOrigin,
  isDeepseekUrl,
  deepseekKey,
} = require('../core/deepseek');
const { needsAsrServiceUrl, needsAsrSetup, DEFAULT_CONFIG, normalizeConfigPatch } = require('../core/config');

function wav(seconds = 0.2, sampleRate = 16000) {
  return encodePcm16Wav(Buffer.alloc(Math.round(sampleRate * seconds) * 2), {
    channels: 1, sampleRate, blockAlign: 2,
  });
}
const reply = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => JSON.parse(body),
  text: () => body,
});

test('DeepSeek 识别只上传 file 字段，带 Bearer Key，返回去空白的文字', async () => {
  let call;
  const text = await transcribeDeepseek(wav(), {
    apiKey: ' sk-test ',
    request: async (url, options) => { call = { url, options }; return reply(200, '{"text":" 上海今天天气怎么样？ ","duration_ms":200}'); },
  });
  assert.equal(text, '上海今天天气怎么样？');
  assert.equal(call.url, 'https://api.deepseek.com/v1/tools/asr');
  assert.equal(call.options.method, 'POST');
  assert.equal(call.options.headers.Authorization, 'Bearer sk-test');
  const body = call.options.body.toString('latin1');
  assert.equal((body.match(/Content-Disposition: form-data/g) || []).length, 1);
  assert.match(body, /name="file"; filename="audio\.wav"/);
  assert.doesNotMatch(body, /name="(model|language)"/);
});

test('缺少 Key、超过 8 MiB 或 120 秒的录音在发送前被拒绝', async () => {
  const request = () => assert.fail('不应发送请求');
  await assert.rejects(transcribeDeepseek(wav(), { apiKey: '', request }), /未配置 DeepSeek API Key/);
  await assert.rejects(transcribeDeepseek(wav(121, 8000), { apiKey: 'k', request }), /120 秒/);
  await assert.rejects(transcribeDeepseek(wav(100, 48000), { apiKey: 'k', request }), /8 MiB/);
});

test('繁忙类状态码重试一次，其余状态只按状态码提示且不回显正文', async () => {
  let calls = 0;
  const text = await transcribeDeepseek(wav(), {
    apiKey: 'k', retryDelayMs: 1,
    request: async () => (++calls === 1 ? reply(503, 'busy') : reply(200, '{"text":"好"}')),
  });
  assert.equal(text, '好');
  assert.equal(calls, 2);

  calls = 0;
  await assert.rejects(transcribeDeepseek(wav(), {
    apiKey: 'k', retryDelayMs: 1,
    request: async () => { calls += 1; return reply(429, 'secret-body'); },
  }), (error) => /并发请求过多/.test(error.message) && !/secret-body/.test(error.message));
  assert.equal(calls, 2);

  for (const [status, pattern] of [[400, /16 位 PCM WAV/], [401, /Key 无效/], [402, /余额不足/], [413, /过大/]]) {
    calls = 0;
    await assert.rejects(transcribeDeepseek(wav(), {
      apiKey: 'k', request: async () => { calls += 1; return reply(status, 'secret-body'); },
    }), (error) => pattern.test(error.message) && !/secret-body/.test(error.message));
    assert.equal(calls, 1);
  }
  await assert.rejects(transcribeDeepseek(wav(), { apiKey: 'k', request: async () => reply(200, 'not json') }), /不是合法 JSON/);
  await assert.rejects(transcribeDeepseek(wav(), { apiKey: 'k', request: async () => reply(200, '{}') }), /缺少 text/);
});

test('取消信号原样传给请求；探测把失败转成可读结果', async () => {
  const controller = new AbortController();
  await transcribeDeepseek(wav(), {
    apiKey: 'k', signal: controller.signal,
    request: async (_url, options) => { assert.equal(options.signal, controller.signal); return reply(200, '{"text":""}'); },
  });
  assert.deepEqual(await probeDeepseekAsr({ apiKey: '', wav: wav() }), {
    ok: false, msg: '未填写 DeepSeek API Key（可留空以复用 AI 的 DeepSeek Key）',
  });
  assert.equal((await probeDeepseekAsr({ apiKey: 'k', wav: wav(), request: async () => reply(200, '{"text":""}') })).ok, true);
  const failed = await probeDeepseekAsr({ apiKey: 'k', wav: wav(), request: async () => reply(401, 'x') });
  assert.equal(failed.ok, false);
  assert.match(failed.msg, /Key 无效/);
});

test('DeepSeek Key 的取值顺序与官方地址判断', () => {
  assert.equal(deepseekKey({ asrBackend: 'deepseek', asrApiKey: ' a ', llmURL: 'https://api.deepseek.com/v1', llmApiKey: 'b' }), 'a');
  assert.equal(deepseekKey({ asrBackend: 'deepseek', asrApiKey: '', llmURL: 'https://api.deepseek.com/v1', llmApiKey: 'b' }), 'b');
  // 其他识别服务的 Key 不能当作 DeepSeek Key 使用。
  assert.equal(deepseekKey({ asrBackend: 'openai', asrApiKey: 'openai-key', llmURL: 'https://example.test/v1', llmApiKey: 'c' }), '');
  assert.equal(isDeepseekUrl('https://api.deepseek.com/v1'), true);
  for (const url of ['http://api.deepseek.com/v1', 'https://api.deepseek.com.example.test/v1', 'https://example.test/api.deepseek.com', '']) {
    assert.equal(isDeepseekUrl(url), false);
  }
});

test('测试用 origin 只在未打包且为回环地址时生效', () => {
  const env = { MICMORE_TEST_DEEPSEEK_ORIGIN: 'http://127.0.0.1:4010/' };
  assert.equal(resolveDeepseekOrigin({ env, isPackaged: false }), 'http://127.0.0.1:4010');
  assert.equal(resolveDeepseekOrigin({ env, isPackaged: true }), DEEPSEEK_ORIGIN);
  assert.equal(resolveDeepseekOrigin({ env: { MICMORE_TEST_DEEPSEEK_ORIGIN: 'https://evil.example' }, isPackaged: false }), DEEPSEEK_ORIGIN);
  assert.equal(resolveDeepseekOrigin({ env: {}, isPackaged: false }), DEEPSEEK_ORIGIN);
  assert.equal(isDeepseekUrl('http://127.0.0.1:4010/v1', 'http://127.0.0.1:4010'), true);
  assert.equal(isDeepseekUrl('http://127.0.0.1:4011/v1', 'http://127.0.0.1:4010'), false);
});

test('DeepSeek 识别不需要服务地址，但缺 Key 时仍视为未完成配置', () => {
  assert.equal(needsAsrServiceUrl({ asrBackend: 'deepseek', asrURL: '' }), false);
  assert.equal(needsAsrSetup({ asrBackend: 'deepseek' }, ''), true);
  assert.equal(needsAsrSetup({ asrBackend: 'deepseek' }, 'sk'), false);
  assert.equal(needsAsrSetup({ asrBackend: 'openai', asrURL: '' }), true);
  assert.equal(needsAsrSetup({ asrBackend: 'sherpa', asrURL: '' }), false);
});

test('语音助手相关开关默认关闭且只接受布尔值', () => {
  for (const key of ['assistantEnabled', 'assistantWebSearch', 'assistantSelectionContext', 'screenContextEnabled']) {
    assert.equal(DEFAULT_CONFIG[key], false);
    assert.deepEqual(normalizeConfigPatch({ [key]: true }), { [key]: true });
    assert.throws(() => normalizeConfigPatch({ [key]: 'yes' }), /布尔值/);
  }
});

test('nodeRequest：响应正文中途断开会拒绝，而不是永远等待', async (t) => {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url === '/drop') {
        res.writeHead(200, { 'Content-Length': 100 });
        res.write('partial');
        setTimeout(() => res.destroy(), 10);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"text":"ok"}');
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const { body, contentType } = buildMultipart({ purpose: 'x' }, { file: { data: Buffer.from('abc'), filename: 'a.bin', contentType: 'application/octet-stream' } });
  const ok = await nodeRequest(`${base}/ok`, { method: 'POST', headers: { 'Content-Type': contentType }, body });
  assert.deepEqual(ok.json(), { text: 'ok' });
  await assert.rejects(nodeRequest(`${base}/drop`, { method: 'POST', body: Buffer.from('x'), timeoutMs: 2000 }), /中途断开|aborted|socket hang up/i);
});
