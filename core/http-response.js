"use strict";

// Keep the deadline and cancellation active until the response body is consumed.
async function fetchWithTimeout(
  url,
  options = {},
  timeoutMs = 60000,
  fetchImpl = fetch,
) {
  // maxResponseBytes 是本函数的选项，不能透传给 fetch。
  const { maxResponseBytes = 2 * 1024 * 1024, ...fetchOptions } = options;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error("服务响应超时")),
    timeoutMs,
  );
  const signal = fetchOptions.signal;
  const abort = () => controller.abort(signal.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  try {
    const response = await fetchImpl(url, {
      ...fetchOptions,
      signal: controller.signal,
    });
    const reader = response.body?.getReader();
    const chunks = [];
    let size = 0;
    if (reader) {
      try {
        for (;;) {
          controller.signal.throwIfAborted();
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > maxResponseBytes)
            throw new Error(
              `服务响应超出 ${Math.round(maxResponseBytes / 1024 / 1024)} MiB 限制`,
            );
          chunks.push(Buffer.from(value));
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
    }
    controller.signal.throwIfAborted();
    const body = Buffer.concat(chunks);
    const text = body.toString("utf8");
    return {
      ok: response.ok,
      status: response.status,
      headers: response.headers,
      text: async () => text,
      json: async () => JSON.parse(text),
      bytes: async () => body,
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
module.exports = { fetchWithTimeout };
