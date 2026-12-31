'use strict';

const { buildMultipart, nodeRequest } = require('../core/http-request');
const { DEEPSEEK_ORIGIN, deepseekStatusMessage } = require('../core/deepseek');

const MAX_TEXT_LENGTH = 60000;

// 逐页识别的文本带定位标记，例如
// <｜ref｜>标题<｜/ref｜><｜box｜>[[52, 40, 948, 96]]<｜/box｜>；问答只需要文字本身。
function cleanOcrText(value) {
  return String(value || '')
    .replace(/<[｜|]box[｜|]>[\s\S]*?<[｜|]\/box[｜|]>/g, '')
    .replace(/<[｜|]\/?ref[｜|]>/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT_LENGTH);
}

function failureMessage(detail) {
  const text = String(detail || '');
  if (/did not finish/i.test(text)) return '屏幕文字识别超时，请缩小截图范围后重试';
  if (/could not be decoded|not supported|could not be parsed/i.test(text)) {
    return '截图无法被识别服务解析';
  }
  if (/temporarily unavailable/i.test(text)) return 'DeepSeek 识别服务繁忙，请稍后重试';
  return '屏幕文字识别失败，请稍后重试';
}

/**
 * 把一张截图交给 DeepSeek OCR，返回清理后的文字。
 * 注意：客户端断开不会取消已提交的识别，取消后仍会按页计费。
 */
async function recognizeImage({
  image,
  filename = 'screen.png',
  contentType = 'image/png',
  apiKey,
  signal,
  request = nodeRequest,
  origin = DEEPSEEK_ORIGIN,
  timeoutMs = 90000,
} = {}) {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('看屏幕需要 DeepSeek API Key');
  if (!image || !image.length) throw new Error('没有可识别的截图');

  // 接口只接受这两个字段，多传会返回 400。
  const { body, contentType: multipartType } = buildMultipart(
    { purpose: 'text_recognition' },
    { file: { data: image, filename, contentType } },
  );
  const response = await request(`${origin}/v1/tools/ocr`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': multipartType },
    body,
    timeoutMs,
    signal,
  });

  let data = null;
  try {
    // 识别期间服务端用换行保活，属于 JSON 的前导空白。
    data = JSON.parse(String(await response.text()).trim());
  } catch {}
  if (!response.ok) {
    throw new Error(response.status === 400
      ? failureMessage(data?.error?.message)
      : deepseekStatusMessage(response.status, '屏幕文字识别'));
  }
  if (!data) throw new Error('屏幕文字识别返回成功，但响应不是合法 JSON');
  // 识别开始后状态码已是 200，失败以 error 对象返回。
  if (data.error) throw new Error(failureMessage(data.error.message));

  const pages = Array.isArray(data.pages) ? data.pages : [];
  const text = cleanOcrText(pages.map((page) => String(page?.text || '')).join('\n\n'));
  return {
    text,
    truncated: pages.some((page) => page?.finish_reason === 'length'),
  };
}

module.exports = { recognizeImage, cleanOcrText };
