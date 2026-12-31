'use strict';

const { fetchWithTimeout } = require('../core/http-response');
const { DEEPSEEK_ORIGIN, TTS_VOICES, deepseekStatusMessage } = require('../core/deepseek');

// 输出固定为原始 PCM：24 kHz、16 位、单声道。不依赖 WAV 头，分批播放时可以直接拼接。
const SAMPLE_RATE = 24000;
// 单批文本很短（见 splitTextForSpeech），16 MiB 约合 5 分钟音频，足够且能挡住异常响应。
const MAX_AUDIO_BYTES = 16 * 1024 * 1024;
const SPEAKABLE = new Set(['zh', 'yue', 'en', 'ja', 'ko', 'ms', 'ar', 'id', 'th', 'vi']);

function canSpeakLanguage(code) {
  return SPEAKABLE.has(String(code || '').toLowerCase());
}

/**
 * 合成一小段文字。整段返回：响应提前中断会在读取正文时抛错，调用方只会拿到完整音频。
 */
async function synthesizeSpeech({
  text,
  voice,
  apiKey,
  signal,
  request = fetchWithTimeout,
  origin = DEEPSEEK_ORIGIN,
  timeoutMs = 60000,
} = {}) {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('朗读需要 DeepSeek API Key');
  const content = String(text || '').trim();
  if (!content) throw new Error('没有可朗读的文字');
  const voiceId = TTS_VOICES.some((item) => item.id === voice) ? voice : TTS_VOICES[0].id;

  const response = await request(`${origin}/v1/tools/tts`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: content, voice_id: voiceId, format: 'pcm', filter_markdown: true }),
    signal,
    maxResponseBytes: MAX_AUDIO_BYTES,
  }, timeoutMs);
  if (!response.ok) {
    throw new Error(response.status === 400
      ? '这段文字无法朗读（内容为空或未通过审核）'
      : deepseekStatusMessage(response.status, '朗读'));
  }
  const pcm = await response.bytes();
  // 16 位采样必须是偶数字节；空响应或奇数字节说明音频不完整。
  if (!pcm.length || pcm.length % 2 !== 0) throw new Error('朗读音频不完整，请重试');
  return { pcm, sampleRate: SAMPLE_RATE };
}

module.exports = { synthesizeSpeech, canSpeakLanguage, SAMPLE_RATE };
