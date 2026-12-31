'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { postProcess, testConnection } = require('../llm/cloud');

const cfg = { llmURL: 'https://api.deepseek.com/v1', llmApiKey: 'test-key', llmModel: 'deepseek-v4-flash' };
const completion = (message, finish_reason = 'stop') => ({
  ok: true, json: async () => ({ choices: [{ finish_reason, message }] }),
});

test('DeepSeek 连接测试关闭默认思考，给最终正文留出输出额度和响应时间', async () => {
  let calls = 0;
  await testConnection(cfg, async (url, options, timeout) => {
    calls++;
    assert.equal(url, 'https://api.deepseek.com/v1/chat/completions');
    const body = JSON.parse(options.body);
    assert.equal(body.model, cfg.llmModel);
    assert.equal(body.thinking.type, 'disabled');
    assert.equal(body.stream, false);
    assert.ok(body.max_tokens >= 128 && body.max_tokens <= 512);
    assert.ok(timeout >= 30000);
    return completion({ content: 'OK' });
  });
  assert.equal(calls, 1);
});

test('实际润色同样使用非思考模式，只交付最终正文', async () => {
  const result = await postProcess('测试原文', cfg, null, '保持原意', async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.thinking.type, 'disabled');
    assert.deepEqual(body.messages, [
      { role: 'system', content: '保持原意' }, { role: 'user', content: '测试原文' },
    ]);
    return completion({ content: '  测试正文。  ', reasoning_content: '不应交付的内部过程' });
  });
  assert.equal(result, '测试正文。');
});

test('其他兼容服务不接收 DeepSeek 专用参数，域名相似也不能误判', async () => {
  for (const llmURL of ['https://example.test/v1', 'https://api.deepseek.com.example.test/v1', 'https://example.test/api.deepseek.com']) {
    await testConnection({ ...cfg, llmURL }, async (_url, options) => {
      assert.equal(Object.hasOwn(JSON.parse(options.body), 'thinking'), false);
      return completion({ content: 'OK' });
    });
  }
});

test('HTTP 200 但仅返回思考过程、截断或拦截时，测试和润色都不能误报成功', async () => {
  const cases = [
    [completion({ content: '', reasoning_content: 'private-reasoning' }, 'length'), /长度上限.*未生成正文/],
    [completion({ content: null, reasoning_content: 'private-reasoning' }), /只返回了思考过程/],
    [completion({ content: 'partial-answer' }, 'length'), /长度上限/],
    [completion({ content: '' }, 'content_filter'), /拦截/],
    [completion({ content: 'partial-answer' }, 'tool_calls'), /未返回完整正文/],
  ];
  for (const [response, expected] of cases) {
    for (const run of [
      () => testConnection(cfg, async () => response),
      () => postProcess('原文', cfg, null, 'prompt', async () => response),
    ]) {
      await assert.rejects(run, error => {
        assert.match(error.message, expected);
        assert.doesNotMatch(error.message, /private-reasoning|partial-answer/);
        return true;
      });
    }
  }
});

test('空正文、非 JSON 与 HTTP 错误都有明确提示，错误正文不会泄露到界面', async () => {
  for (const content of [null, undefined, '', '   ', [], {}]) {
    await assert.rejects(testConnection(cfg, async () => completion({ content })), /缺少有效正文/);
  }
  await assert.rejects(testConnection(cfg, async () => ({ ok: true, json: async () => ({}) })), /缺少有效正文/);
  await assert.rejects(testConnection(cfg, async () => ({ ok: true, json: async () => { throw new SyntaxError('private-response'); } })), /不是合法 JSON/);
  await assert.rejects(testConnection(cfg, async () => ({
    ok: false, status: 401,
    text: () => assert.fail('Do not read provider error bodies'),
    json: () => assert.fail('Do not parse provider error bodies'),
  })), /HTTP 401/);
});

test('润色取消后不会返回迟到的有效正文', async () => {
  const controller = new AbortController();
  await assert.rejects(postProcess('原文', cfg, controller.signal, 'prompt', async (_url, options) => {
    assert.equal(options.signal, controller.signal);
    controller.abort(new Error('已取消'));
    return completion({ content: '迟到的正文' });
  }), /已取消/);
});
