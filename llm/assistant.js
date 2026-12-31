'use strict';

const { fetchWithTimeout } = require('../core/http-response');
const { DEEPSEEK_ORIGIN, isDeepseekUrl } = require('../core/deepseek');
const { operationPrompt } = require('../core/voice-operations');
const { requestChat, readChoice, chatCompletionsUrl } = require('./cloud');

// DeepSeek 服务端工具：搜索与读链接都在服务端执行，客户端只负责展示来源。
const WEB_TOOLS = Object.freeze([
  { type: 'deepseek_web_search' },
  { type: 'deepseek_read_url' },
]);
const CLOUD_CONTEXT_LIMIT = 12000;
// 本地 GGUF 的上下文预算有限（见 llm/local.js），更长的上下文会直接报错。
const LOCAL_CONTEXT_LIMIT = 3000;
const MAX_SOURCES = 6;
// 读链接的响应会带回加密的网页正文，默认 2 MiB 上限不够。
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

function httpUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return ['http:', 'https:'].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

// 从 chat/completions 的扩展字段里取出正文、是否实际联网，以及去重后的来源列表。
function parseAssistantMessage(message) {
  const calls = (Array.isArray(message?.server_tool_calls) ? message.server_tool_calls : [])
    .flatMap((step) => (Array.isArray(step?.calls) ? step.calls : []));
  const known = new Map();
  for (const call of calls) {
    const entries = [...(Array.isArray(call?.sources) ? call.sources : []), call?.page];
    for (const entry of entries) {
      const url = httpUrl(entry?.url);
      if (url && !known.has(url.href)) known.set(url.href, entry);
    }
  }

  const cited = (Array.isArray(message?.annotations) ? message.annotations : [])
    .filter((item) => item?.type === 'url_citation')
    .map((item) => item.url_citation);
  // 有引用时只展示被引用的来源；模型搜索了但没有标注引用时退回搜索结果。
  const candidates = cited.length ? cited : [...known.values()];
  const sources = [];
  const seen = new Set();
  for (const candidate of candidates) {
    const url = httpUrl(candidate?.url);
    if (!url || seen.has(url.href)) continue;
    seen.add(url.href);
    const detail = known.get(url.href) || {};
    const title = String(candidate.title || detail.title || '').trim();
    sources.push({
      url: url.href,
      title: (title && title !== url.href ? title : url.hostname).slice(0, 120),
      site: String(detail.site_name || url.hostname).slice(0, 60),
    });
    if (sources.length >= MAX_SOURCES) break;
  }
  return {
    text: String(message?.content || '').trim(),
    sources,
    searched: calls.some((call) => call?.status === 'completed'),
  };
}

function userContent(question, context, limit) {
  const clipped = String(context || '').slice(0, limit);
  // 与语音编辑相同的约定：上下文与指令分字段传入，上下文只作为数据。
  return JSON.stringify({ instruction: String(question || ''), context: clipped });
}

/**
 * 回答一次“问一下”。
 * web: 'used' 实际联网 | 'idle' 已开启但本次未搜索 | 'off' 未开启 |
 *      'unavailable' 已开启但当前服务不支持 | 'offline' 本地模型
 */
async function askAssistant({
  cfg,
  question,
  context = '',
  webSearch = false,
  vocabulary = '',
  signal,
  request = fetchWithTimeout,
  generateLocal,
  origin = DEEPSEEK_ORIGIN,
  now = new Date(),
}) {
  const prompt = operationPrompt('ask', { vocabulary, now });

  if (cfg.llmBackend === 'local') {
    const text = await generateLocal(userContent(question, context, LOCAL_CONTEXT_LIMIT), prompt);
    return { text: String(text || '').trim(), sources: [], web: 'offline' };
  }

  const messages = [
    { role: 'system', content: prompt },
    { role: 'user', content: userContent(question, context, CLOUD_CONTEXT_LIMIT) },
  ];
  const official = isDeepseekUrl(cfg.llmURL, origin);
  const plain = async (web) => {
    const data = await requestChat({
      url: chatCompletionsUrl(cfg),
      apiKey: cfg.llmApiKey,
      body: {
        model: cfg.llmModel,
        messages,
        temperature: 0.3,
        max_tokens: 2048,
        stream: false,
        ...(official ? { thinking: { type: 'disabled' } } : {}),
      },
      signal,
      request,
      timeoutMs: 60000,
    });
    return { text: readChoice(data, signal).content, sources: [], web };
  };

  if (!webSearch) return plain('off');
  if (!official) return plain('unavailable');

  let data;
  try {
    data = await requestChat({
      // 服务端工具只在文档给定的官方路径上提供。
      url: `${origin}/chat/completions`,
      apiKey: cfg.llmApiKey,
      // 声明服务端工具后 temperature 等采样参数由服务端决定，不再传入。
      body: {
        model: cfg.llmModel,
        messages,
        tools: WEB_TOOLS,
        thinking: { type: 'disabled' },
        max_tokens: 2048,
        stream: false,
      },
      signal,
      request,
      timeoutMs: 90000,
      maxResponseBytes: MAX_RESPONSE_BYTES,
    });
  } catch (error) {
    // 模型或账号不支持服务端工具时返回 400：退回不联网的回答，而不是整体失败。
    if (error?.status === 400) return plain('unavailable');
    throw error;
  }
  const { message } = readChoice(data, signal);
  const parsed = parseAssistantMessage(message);
  return { text: parsed.text, sources: parsed.sources, web: parsed.searched ? 'used' : 'idle' };
}

module.exports = {
  askAssistant,
  parseAssistantMessage,
  WEB_TOOLS,
  CLOUD_CONTEXT_LIMIT,
  LOCAL_CONTEXT_LIMIT,
};
