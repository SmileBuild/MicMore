'use strict';

const { buildMultipart, nodeRequest } = require('../core/http-request');
const { DEEPSEEK_ORIGIN, deepseekStatusMessage } = require('../core/deepseek');
const { parsePcm16Wav } = require('../core/wav-segments');

// 官方限制：单次请求最大 8 MiB、最长 120 秒；只接受一个 file 字段，语种自动识别。
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_SECONDS = 120;
const RETRYABLE = new Set([408, 429, 503, 504]);

function asrUrl(origin) {
  return `${origin}/v1/tools/asr`;
}

function statusMessage(status) {
  if (status === 400) return 'DeepSeek 不接受这段音频（需要 16 位 PCM WAV）';
  return deepseekStatusMessage(status, '语音识别');
}

async function transcribeDeepseek(wav, {
  apiKey,
  signal,
  request = nodeRequest,
  origin = DEEPSEEK_ORIGIN,
  timeoutMs = 60000,
  retryDelayMs = 800,
} = {}) {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('未配置 DeepSeek API Key');
  const audio = Buffer.isBuffer(wav) ? wav : Buffer.from(wav);
  if (audio.length > MAX_BYTES) throw new Error('录音超过 DeepSeek 单次 8 MiB 限制');
  if (parsePcm16Wav(audio).durationSeconds > MAX_SECONDS) {
    throw new Error('录音超过 DeepSeek 单次 120 秒限制');
  }

  const { body, contentType } = buildMultipart({}, {
    file: { data: audio, filename: 'audio.wav', contentType: 'audio/wav' },
  });
  for (let attempt = 0; ; attempt += 1) {
    const response = await request(asrUrl(origin), {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': contentType },
      body,
      timeoutMs,
      signal,
    });
    if (response.ok) {
      let data;
      try {
        data = await response.json();
      } catch {
        throw new Error('DeepSeek 语音识别返回成功，但响应不是合法 JSON');
      }
      if (typeof data?.text !== 'string') {
        throw new Error('DeepSeek 语音识别返回成功，但响应缺少 text 字段');
      }
      return data.text.trim();
    }
    // 服务端错误正文可能回显请求内容，只按状态码给出提示。
    if (attempt === 0 && RETRYABLE.has(response.status)) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      signal?.throwIfAborted();
      continue;
    }
    throw new Error(statusMessage(response.status));
  }
}

async function probeDeepseekAsr({ apiKey, wav, request = nodeRequest, origin = DEEPSEEK_ORIGIN } = {}) {
  if (!String(apiKey || '').trim()) {
    return { ok: false, msg: '未填写 DeepSeek API Key（可留空以复用 AI 的 DeepSeek Key）' };
  }
  try {
    await transcribeDeepseek(wav, { apiKey, request, origin, timeoutMs: 15000, retryDelayMs: 300 });
    return { ok: true, msg: 'DeepSeek 语音识别可用（云端，自动识别语种）' };
  } catch (error) {
    return { ok: false, msg: error.message || 'DeepSeek 语音识别不可用' };
  }
}

module.exports = { transcribeDeepseek, probeDeepseekAsr, MAX_BYTES, MAX_SECONDS };
