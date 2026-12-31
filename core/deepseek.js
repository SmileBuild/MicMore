'use strict';

const DEEPSEEK_ORIGIN = 'https://api.deepseek.com';
// DeepSeek 语音合成的音色；第一个是服务端默认值。
const TTS_VOICES = Object.freeze([
  Object.freeze({ id: 'stella', label: '海星（女声）' }),
  Object.freeze({ id: 'tide', label: '暗潮（男声）' }),
]);

/**
 * DeepSeek 官方接口的公共约定：服务地址判断与共用 Key 的取值顺序。
 * 识别、联网问答、OCR 都只在官方地址下启用，其他 OpenAI 兼容服务不发送专用参数。
 */
function resolveDeepseekOrigin({ env = {}, isPackaged = true } = {}) {
  // 仅开发/测试环境允许把官方地址替换为回环假服务；安装包永远使用官方地址。
  const override = String(env.MICMORE_TEST_DEEPSEEK_ORIGIN || '').trim();
  if (isPackaged || !override) return DEEPSEEK_ORIGIN;
  try {
    const url = new URL(override);
    if (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)) {
      return url.origin;
    }
  } catch {}
  return DEEPSEEK_ORIGIN;
}

function isDeepseekUrl(value, origin = DEEPSEEK_ORIGIN) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol === 'https:' && url.hostname === 'api.deepseek.com') return true;
    return origin !== DEEPSEEK_ORIGIN && url.origin === origin;
  } catch {
    return false;
  }
}

function deepseekKey(cfg, origin = DEEPSEEK_ORIGIN) {
  // asrApiKey 在各识别后端之间共用，只有选中 DeepSeek 识别时它才是 DeepSeek 的 Key。
  const asrKey = cfg?.asrBackend === 'deepseek' ? String(cfg.asrApiKey || '').trim() : '';
  if (asrKey) return asrKey;
  return isDeepseekUrl(cfg?.llmURL, origin) ? String(cfg.llmApiKey || '').trim() : '';
}

function deepseekStatusMessage(status, subject) {
  if (status === 401 || status === 403) return 'DeepSeek API Key 无效或没有权限';
  if (status === 402) return 'DeepSeek 账户余额不足';
  if (status === 408) return `${subject}上传超时，请检查网络`;
  if (status === 413) return `${subject}内容过大`;
  if (status === 429) return 'DeepSeek 并发请求过多，请稍后重试';
  if (status === 503 || status === 504) return 'DeepSeek 服务繁忙，请稍后重试';
  return `${subject}请求失败（HTTP ${status}）`;
}

module.exports = {
  DEEPSEEK_ORIGIN,
  TTS_VOICES,
  resolveDeepseekOrigin,
  isDeepseekUrl,
  deepseekKey,
  deepseekStatusMessage,
};
