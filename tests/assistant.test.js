'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { askAssistant, parseAssistantMessage, LOCAL_CONTEXT_LIMIT, CLOUD_CONTEXT_LIMIT } = require('../llm/assistant');
const { runAskFlow } = require('../core/ask-flow');
const { ProcessJob, ProcessCancelledError } = require('../core/process-job');

const official = { llmBackend: 'cloud', llmURL: 'https://api.deepseek.com/v1', llmApiKey: 'sk-test', llmModel: 'deepseek-flash' };
const completion = (message, finish_reason = 'stop') => ({
  ok: true, status: 200, json: async () => ({ choices: [{ finish_reason, message }] }),
});
const searched = {
  content: '明天多云，18 到 24 度。',
  annotations: [
    { type: 'url_citation', url_citation: { url: 'https://weather.example/sh', title: '上海天气', start_index: 0, end_index: 4 } },
    { type: 'url_citation', url_citation: { url: 'https://weather.example/sh', title: '上海天气', start_index: 5, end_index: 9 } },
    { type: 'url_citation', url_citation: { url: 'javascript:alert(1)', title: 'bad' } },
  ],
  server_tool_calls: [{
    index: 0,
    calls: [{
      type: 'deepseek_web_search', kind: 'search', status: 'completed',
      sources: [
        { url: 'https://weather.example/sh', title: '上海天气预报', site_name: '天气网' },
        { url: 'https://other.example/a', title: '未被引用', site_name: '其他' },
      ],
    }],
  }],
};

test('官方接口开启联网时声明服务端工具，走文档给定路径，不传采样参数', async () => {
  let call;
  const answer = await askAssistant({
    cfg: official, question: '上海明天天气', webSearch: true, now: new Date(2026, 10, 14),
    request: async (url, options, timeout) => { call = { url, body: JSON.parse(options.body), options, timeout }; return completion(searched); },
  });
  assert.equal(call.url, 'https://api.deepseek.com/chat/completions');
  assert.deepEqual(call.body.tools, [{ type: 'deepseek_web_search' }, { type: 'deepseek_read_url' }]);
  assert.deepEqual(call.body.thinking, { type: 'disabled' });
  assert.equal(call.body.stream, false);
  assert.equal(Object.hasOwn(call.body, 'temperature'), false);
  assert.equal(call.options.headers.Authorization, 'Bearer sk-test');
  assert.ok(call.timeout >= 90000);
  assert.ok(call.options.maxResponseBytes > 2 * 1024 * 1024);
  assert.deepEqual(JSON.parse(call.body.messages[1].content), { instruction: '上海明天天气', context: '' });
  assert.match(call.body.messages[0].content, /当前日期：2026-11-14/);
  assert.deepEqual(answer, {
    text: '明天多云，18 到 24 度。',
    sources: [{ url: 'https://weather.example/sh', title: '上海天气', site: '天气网' }],
    web: 'used',
  });
});

test('未开启联网、其他兼容服务或本地模型都不发送服务端工具', async () => {
  const bodies = [];
  const request = async (url, options) => { bodies.push({ url, body: JSON.parse(options.body) }); return completion({ content: '答案' }); };
  assert.equal((await askAssistant({ cfg: official, question: 'q', webSearch: false, request })).web, 'off');
  const other = { ...official, llmURL: 'https://example.test/v1' };
  assert.equal((await askAssistant({ cfg: other, question: 'q', webSearch: true, request })).web, 'unavailable');
  assert.equal(bodies[0].url, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(bodies[1].url, 'https://example.test/v1/chat/completions');
  for (const { body } of bodies) assert.equal(Object.hasOwn(body, 'tools'), false);
  assert.deepEqual(bodies[0].body.thinking, { type: 'disabled' });
  assert.equal(Object.hasOwn(bodies[1].body, 'thinking'), false);

  let localInput;
  const local = await askAssistant({
    cfg: { llmBackend: 'local' }, question: 'q', context: 'x'.repeat(LOCAL_CONTEXT_LIMIT + 50), webSearch: true,
    request: () => assert.fail('本地模型不应联网'),
    generateLocal: async (input, prompt) => { localInput = { input, prompt }; return ' 本地答案 '; },
  });
  assert.deepEqual(local, { text: '本地答案', sources: [], web: 'offline' });
  assert.equal(JSON.parse(localInput.input).context.length, LOCAL_CONTEXT_LIMIT);
  assert.match(localInput.prompt, /桌面语音助手/);
});

test('带工具的请求被 400 拒绝时退回不联网回答，其他错误不吞掉', async () => {
  const calls = [];
  const answer = await askAssistant({
    cfg: official, question: 'q', webSearch: true,
    request: async (url, options) => {
      const body = JSON.parse(options.body);
      calls.push({ url, tools: !!body.tools });
      return body.tools ? { ok: false, status: 400, json: async () => ({ error: 'secret-body' }) } : completion({ content: '离线答案' });
    },
  });
  assert.deepEqual(calls, [
    { url: 'https://api.deepseek.com/chat/completions', tools: true },
    { url: 'https://api.deepseek.com/v1/chat/completions', tools: false },
  ]);
  assert.deepEqual(answer, { text: '离线答案', sources: [], web: 'unavailable' });

  await assert.rejects(askAssistant({
    cfg: official, question: 'q', webSearch: true,
    request: async () => ({ ok: false, status: 500, json: async () => ({ error: 'secret-body' }) }),
  }), (error) => /HTTP 500/.test(error.message) && !/secret-body/.test(error.message));
});

test('截断、拦截与空正文不会被当作答案；上下文按上限截断', async () => {
  for (const [response, pattern] of [
    [completion({ content: '半句' }, 'length'), /长度上限/],
    [completion({ content: '' }, 'content_filter'), /拦截/],
    [completion({ content: '' }), /缺少有效正文/],
  ]) {
    await assert.rejects(askAssistant({ cfg: official, question: 'q', webSearch: true, request: async () => response }), pattern);
  }
  let sent;
  await askAssistant({
    cfg: official, question: 'q', context: '字'.repeat(CLOUD_CONTEXT_LIMIT + 10),
    request: async (_url, options) => { sent = JSON.parse(JSON.parse(options.body).messages[1].content); return completion({ content: 'ok' }); },
  });
  assert.equal(sent.context.length, CLOUD_CONTEXT_LIMIT);
});

test('来源解析：没有引用时退回搜索结果，只保留 http(s)，最多 6 条；未完成的调用不算已联网', () => {
  const sources = Array.from({ length: 9 }, (_, index) => ({ url: `https://site${index}.example/p`, title: '', site_name: '' }));
  const parsed = parseAssistantMessage({
    content: ' 答案 ',
    server_tool_calls: [{ calls: [
      { status: 'completed', sources: [{ url: 'file:///etc/passwd', title: 'x' }, ...sources] },
      { status: 'completed', page: { url: 'https://read.example/post', title: '读到的网页' } },
    ] }],
  });
  assert.equal(parsed.text, '答案');
  assert.equal(parsed.searched, true);
  assert.equal(parsed.sources.length, 6);
  assert.deepEqual(parsed.sources[0], { url: 'https://site0.example/p', title: 'site0.example', site: 'site0.example' });
  assert.deepEqual(parseAssistantMessage({ content: 'a', server_tool_calls: [{ calls: [{ status: 'failed' }] }] }), { text: 'a', sources: [], searched: false });
  assert.deepEqual(parseAssistantMessage({ content: 'a' }), { text: 'a', sources: [], searched: false });
});

test('问一下流程：先写历史再出卡片，卡片动作原样返回', async () => {
  const order = [];
  const result = await runAskFlow({
    question: '问题', context: { text: '上下文' }, ensureActive() {},
    ask: async (input) => { order.push(['ask', input]); return { text: '答案', sources: [], web: 'off' }; },
    recover: () => assert.fail('成功时不应进入恢复'),
    addHistory: (answer) => order.push(['history', answer.text]),
    showCard: async (answer) => { order.push(['card', answer.text]); return { action: 'insert' }; },
  });
  assert.deepEqual(order, [['ask', { question: '问题', context: '上下文' }], ['history', '答案'], ['card', '答案']]);
  assert.equal(result.action, 'insert');
  assert.equal(result.answer.text, '答案');

  for (const [card, expected] of [[{ action: 'copy' }, 'copy'], [{ action: 'copy-context' }, 'copy-context'], [{ action: 'cancel' }, 'close'], [undefined, 'close']]) {
    const next = await runAskFlow({
      question: 'q', ensureActive() {}, ask: async () => ({ text: 'a' }), recover() {},
      addHistory() { throw new Error('disk full'); }, showCard: async () => card,
    });
    assert.equal(next.action, expected);
  }
});

test('问一下流程：失败只能显式重试，取消后不再出卡片', async () => {
  let calls = 0;
  const retried = await runAskFlow({
    question: '问题', ensureActive() {},
    ask: async () => { if (++calls === 1) throw new Error('offline'); return { text: '第二次成功' }; },
    recover: async (payload) => {
      assert.equal(payload.rawText, '问题');
      assert.equal(payload.canRetry, true);
      assert.equal(payload.autoPaste, false);
      assert.equal(payload.error, 'offline');
      return { action: 'retry' };
    },
    showCard: async () => ({ action: 'copy' }),
  });
  assert.equal(calls, 2);
  assert.equal(retried.answer.text, '第二次成功');

  await assert.rejects(runAskFlow({
    question: 'q', ensureActive() {}, ask: async () => ({ text: '  ' }),
    recover: async (payload) => { assert.match(payload.error, /为空/); return { action: 'cancel' }; },
    showCard: () => assert.fail('取消后不应出卡片'),
  }), ProcessCancelledError);

  const job = new ProcessJob();
  await assert.rejects(runAskFlow({
    question: 'q', ensureActive: () => job.ensureActive(),
    ask: async () => { job.cancel(); return { text: '迟到的答案' }; },
    recover: () => assert.fail('取消后不应显示重试'),
    addHistory: () => assert.fail('取消后不应写历史'),
    showCard: () => assert.fail('取消后不应出卡片'),
  }), ProcessCancelledError);
});
