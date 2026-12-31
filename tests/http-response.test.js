'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchWithTimeout } = require('../core/http-response');

test('收到响应头后仍然执行读取正文的超时', async () => {
  const fetchImpl = async (_url, { signal }) => ({ ok: true, status: 200,
    body: new ReadableStream({ start(controller) { signal.addEventListener('abort', () => controller.error(signal.reason), { once: true }); } }),
  });
  await assert.rejects(fetchWithTimeout('https://example.test', {}, 15, fetchImpl), /超时/);
});
test('读取正文期间响应外部取消', async () => {
  const controller = new AbortController();
  const fetchImpl = async (_url, { signal }) => ({ ok: true, status: 200,
    body: new ReadableStream({ start(stream) { signal.addEventListener('abort', () => stream.error(signal.reason), { once: true }); queueMicrotask(() => controller.abort(new Error('cancelled'))); } }),
  });
  await assert.rejects(fetchWithTimeout('https://example.test', { signal: controller.signal }, 1000, fetchImpl), /cancelled/);
});
test('响应大小受限，普通 JSON 正确解码', async () => {
  await assert.rejects(fetchWithTimeout('https://example.test', {}, 1000, async () => new Response('x'.repeat(2 * 1024 * 1024 + 1))), /限制/);
  const response = await fetchWithTimeout('https://example.test', {}, 1000, async () => new Response('{"text":"你好"}'));
  assert.deepEqual(await response.json(), { text: '你好' });
});
test('响应上限可按请求放宽，并提供原始字节；该选项不透传给 fetch', async () => {
  const big = 'x'.repeat(3 * 1024 * 1024);
  let seen;
  const fetchImpl = async (_url, options) => { seen = options; return new Response(big); };
  const response = await fetchWithTimeout('https://example.test', { maxResponseBytes: 4 * 1024 * 1024 }, 1000, fetchImpl);
  assert.equal(Object.hasOwn(seen, 'maxResponseBytes'), false);
  assert.equal((await response.bytes()).length, big.length);
  await assert.rejects(fetchWithTimeout('https://example.test', { maxResponseBytes: 1024 * 1024 }, 1000, fetchImpl), /1 MiB 限制/);
});
