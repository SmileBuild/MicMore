'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { synthesizeSpeech, canSpeakLanguage, SAMPLE_RATE } = require('../llm/deepseek-tts');
const { SpeechSession } = require('../core/speech-session');
const { splitTextForSpeech } = require('../core/text-chunks');
const { assertActionAvailable } = require('../core/voice-operations');

const audio = (bytes) => ({ ok: true, status: 200, bytes: async () => Buffer.alloc(bytes, 1) });
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('语音合成请求：官方路径、Bearer Key、PCM 格式与音色回退', async () => {
  let call;
  const result = await synthesizeSpeech({
    text: '  你好，世界。 ', voice: 'tide', apiKey: ' sk-test ',
    request: async (url, options, timeout) => { call = { url, options, timeout }; return audio(48000); },
  });
  assert.equal(call.url, 'https://api.deepseek.com/v1/tools/tts');
  assert.equal(call.options.headers.Authorization, 'Bearer sk-test');
  assert.deepEqual(JSON.parse(call.options.body), { text: '你好，世界。', voice_id: 'tide', format: 'pcm', filter_markdown: true });
  assert.ok(call.options.maxResponseBytes > 2 * 1024 * 1024);
  assert.equal(result.sampleRate, SAMPLE_RATE);
  assert.equal(result.pcm.length, 48000);

  await synthesizeSpeech({
    text: 'hi', voice: 'not-a-voice', apiKey: 'k',
    request: async (_url, options) => { assert.equal(JSON.parse(options.body).voice_id, 'stella'); return audio(2); },
  });
});

test('语音合成：缺 Key、空文字、不完整音频与错误状态都有明确提示，不回显正文', async () => {
  const fail = () => assert.fail('不应发送请求');
  await assert.rejects(synthesizeSpeech({ text: 'hi', apiKey: '', request: fail }), /DeepSeek API Key/);
  await assert.rejects(synthesizeSpeech({ text: '   ', apiKey: 'k', request: fail }), /没有可朗读的文字/);
  await assert.rejects(synthesizeSpeech({ text: 'hi', apiKey: 'k', request: async () => audio(0) }), /不完整/);
  await assert.rejects(synthesizeSpeech({ text: 'hi', apiKey: 'k', request: async () => audio(3) }), /不完整/);
  for (const [status, pattern] of [[400, /无法朗读/], [401, /Key 无效/], [429, /并发请求过多/], [503, /服务繁忙/]]) {
    await assert.rejects(
      synthesizeSpeech({ text: 'hi', apiKey: 'k', request: async () => ({ ok: false, status, bytes: async () => Buffer.from('secret-body') }) }),
      (error) => pattern.test(error.message) && !/secret-body/.test(error.message),
    );
  }
  // 响应中途断开时读取正文会抛错，调用方拿不到半截音频。
  await assert.rejects(synthesizeSpeech({ text: 'hi', apiKey: 'k', request: async () => { throw new Error('terminated'); } }), /terminated/);
});

test('可朗读的语种与翻译目标语言的交集', () => {
  for (const code of ['zh', 'en', 'ja', 'ko', 'YUE']) assert.equal(canSpeakLanguage(code), true);
  for (const code of ['fr', 'de', 'es', '', undefined]) assert.equal(canSpeakLanguage(code), false);
});

test('朗读分批：第一批更短以便尽快出声，在句读处断开，超长部分截断', () => {
  const sentence = '今天天气不错，我们去公园走走吧。';
  const { chunks, truncated } = splitTextForSpeech(sentence.repeat(20));
  assert.equal(truncated, false);
  assert.ok(chunks[0].length <= 80);
  for (const chunk of chunks.slice(1)) assert.ok(chunk.length <= 220);
  for (const chunk of chunks) assert.match(chunk, /[。，]$/);
  assert.equal(chunks.join(''), sentence.repeat(20));
  assert.deepEqual(splitTextForSpeech('短句'), { chunks: ['短句'], truncated: false });
  assert.deepEqual(splitTextForSpeech('   '), { chunks: [], truncated: false });
  const long = splitTextForSpeech('字'.repeat(2600));
  assert.equal(long.truncated, true);
  assert.equal(long.chunks.join('').length, 2000);
});

function createSession() {
  const events = [];
  const timers = [];
  let id = 0;
  const session = new SpeechSession({
    idFactory: () => `p${++id}`,
    setTimer: (callback, ms) => { timers.push({ callback, ms }); return timers.length; },
    clearTimer: (handle) => { timers[handle - 1].cleared = true; },
    onStart: (payload) => events.push(['start', payload.playbackId, payload.truncated]),
    onChunk: (payload) => events.push(['chunk', payload.playbackId, payload.seq, payload.final]),
    onStop: (payload) => events.push(['stop', payload.playbackId, payload.reason, payload.error || '']),
  });
  return { session, events, timers };
}

test('朗读会话：逐批下发，播放端报告结束后收尾', async () => {
  const { session, events, timers } = createSession();
  const spoken = [];
  const { playbackId, done } = session.start({
    text: '第一句话。' + '第二句话比较长，'.repeat(12) + '结束。',
    synthesize: async (text) => { spoken.push(text); return { pcm: Buffer.alloc(48000), sampleRate: 24000 }; },
  });
  assert.equal(playbackId, 'p1');
  assert.equal(session.active, true);
  await tick();
  assert.ok(spoken.length >= 2);
  assert.deepEqual(events[0], ['start', 'p1', false]);
  assert.deepEqual(events.filter(([type]) => type === 'chunk').map(([, , seq, final]) => [seq, final]), spoken.map((_, index) => [index, index === spoken.length - 1]));
  // 全部下发后按音频时长（每批 1 秒）加 5 秒设置兜底计时。
  assert.equal(timers.at(-1).ms, spoken.length * 1000 + 5000);
  assert.equal(session.finish('other'), false);
  assert.equal(session.finish('p1'), true);
  assert.deepEqual(await done, { reason: 'ended', playbackId: 'p1' });
  assert.equal(timers.at(-1).cleared, true);
  assert.equal(session.active, false);
  assert.deepEqual(events.at(-1), ['stop', 'p1', 'ended', '']);
});

test('朗读会话：停止会中止合成，之后到达的音频不再下发', async () => {
  const { session, events } = createSession();
  let release;
  let seenSignal;
  const { done } = session.start({
    text: '一句话。',
    synthesize: (_text, signal) => new Promise((resolve) => { seenSignal = signal; release = resolve; }),
  });
  assert.equal(session.stop('user'), true);
  assert.equal(seenSignal.aborted, true);
  release({ pcm: Buffer.alloc(2), sampleRate: 24000 });
  await tick();
  assert.deepEqual(await done, { reason: 'user', playbackId: 'p1' });
  assert.deepEqual(events, [['start', 'p1', false], ['stop', 'p1', 'user', '']]);
  assert.equal(session.stop('user'), false);
});

test('朗读会话：合成失败、超时兜底、被新的朗读替换、空文字', async () => {
  const failed = createSession();
  const result = await failed.session.start({ text: '一句话。', synthesize: async () => { throw new Error('DeepSeek 服务繁忙'); } }).done;
  assert.deepEqual(result, { reason: 'error', error: 'DeepSeek 服务繁忙', playbackId: 'p1' });
  assert.deepEqual(failed.events.at(-1), ['stop', 'p1', 'error', 'DeepSeek 服务繁忙']);

  const stuck = createSession();
  const pending = stuck.session.start({ text: '一句话。', synthesize: async () => ({ pcm: Buffer.alloc(2), sampleRate: 24000 }) }).done;
  await tick();
  stuck.timers.at(-1).callback();
  assert.equal((await pending).reason, 'timeout');

  const replaced = createSession();
  const first = replaced.session.start({ text: '第一段。', synthesize: () => new Promise(() => {}) });
  const second = replaced.session.start({ text: '第二段。', synthesize: () => new Promise(() => {}) });
  assert.equal((await first.done).reason, 'replaced');
  assert.equal(replaced.session.playbackId, second.playbackId);

  const empty = createSession();
  assert.deepEqual(await empty.session.start({ text: '  ', synthesize: () => assert.fail('不应合成') }).done, { reason: 'empty' });
  assert.equal(empty.session.active, false);
  assert.deepEqual(empty.events, []);
});

test('朗读与随口记的可用性：不要求配置 AI，但各有自己的前提', () => {
  const noAi = { llmBackend: 'cloud', llmApiKey: '' };
  assert.throws(() => assertActionAvailable('memo', noAi), /启用随口记/);
  assert.doesNotThrow(() => assertActionAvailable('memo', { ...noAi, memoEnabled: true }));
  assert.throws(() => assertActionAvailable('speak', noAi, { deepseekKey: 'sk' }), /启用朗读/);
  assert.throws(() => assertActionAvailable('speak', { ...noAi, ttsEnabled: true }), /DeepSeek API Key/);
  assert.throws(() => assertActionAvailable('speak', { ...noAi, ttsEnabled: true }, { deepseekKey: 'sk', nativeReady: false }), /原生输入服务/);
  assert.throws(() => assertActionAvailable('speak', { ...noAi, ttsEnabled: true }, { deepseekKey: 'sk', selectionSupported: false }), /原生输入服务/);
  assert.doesNotThrow(() => assertActionAvailable('speak', { ...noAi, ttsEnabled: true }, { deepseekKey: 'sk' }));
});
