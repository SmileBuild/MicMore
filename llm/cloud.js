"use strict";
const { fetchWithTimeout } = require("../core/http-response");
const { isDeepseekUrl } = require("../core/deepseek");

// 发送一次非流式 chat/completions 请求并返回解析后的 JSON。
// Provider errors can echo user text or credentials; don't relay their bodies.
async function requestChat({
  url,
  apiKey,
  body,
  signal,
  request = fetchWithTimeout,
  timeoutMs = 30000,
  maxResponseBytes,
}) {
  const options = {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal,
  };
  if (maxResponseBytes) options.maxResponseBytes = maxResponseBytes;
  const response = await request(url, options, timeoutMs);
  if (!response.ok) {
    const error = new Error(
      `AI 服务请求失败（HTTP ${response.status}），请检查连接与模型配置`,
    );
    error.status = response.status;
    throw error;
  }
  try {
    return await response.json();
  } catch {
    throw new Error("AI 服务返回成功，但响应不是合法 JSON，请检查服务地址");
  }
}

// 校验第一条 choice 并返回 { content, message }；只接受完整的最终正文。
function readChoice(data, signal) {
  const choice = data?.choices?.[0];
  const content = choice?.message?.content;
  const hasContent = typeof content === "string" && Boolean(content.trim());
  const reasoning = choice?.message?.reasoning_content;
  const reasoningOnly = !hasContent && typeof reasoning === "string" && Boolean(reasoning.trim());
  if (choice?.finish_reason === "length") {
    throw new Error(reasoningOnly
      ? "AI 输出达到长度上限，仍在思考且未生成正文；请使用非思考模型后重试"
      : "AI 输出达到长度上限，请缩短内容后重试");
  }
  if (choice?.finish_reason === "content_filter")
    throw new Error("AI 服务拦截了本次内容，请调整内容后重试");
  if (choice?.finish_reason && choice.finish_reason !== "stop")
    throw new Error("AI 未返回完整正文，请调整要求后重试");
  if (reasoningOnly)
    throw new Error("AI 只返回了思考过程，未生成正文；请使用非思考模型后重试");
  if (!hasContent)
    throw new Error("AI 服务返回成功，但响应缺少有效正文，请检查服务地址与模型名称");
  signal?.throwIfAborted();
  return { content: content.trim(), message: choice.message };
}

function chatCompletionsUrl(cfg) {
  return `${String(cfg.llmURL || "").replace(/\/$/, "")}/chat/completions`;
}

async function requestCompletion(cfg, messages, maxTokens, signal, request) {
  const url = chatCompletionsUrl(cfg);
  // DeepSeek enables thinking by default. Text cleanup needs the final answer
  // directly; keep provider-specific parameters away from other services.
  const providerOptions = isDeepseekUrl(url)
    ? { thinking: { type: "disabled" } }
    : {};
  const data = await requestChat({
    url: new URL(url).href,
    apiKey: cfg.llmApiKey,
    body: {
      model: cfg.llmModel,
      messages,
      temperature: 0.2,
      max_tokens: maxTokens,
      stream: false,
      ...providerOptions,
    },
    signal,
    request,
  });
  return readChoice(data, signal).content;
}

async function postProcess(rawText, cfg, signal, systemPrompt, request = fetchWithTimeout) {
  return requestCompletion(cfg, [
    { role: "system", content: systemPrompt },
    { role: "user", content: rawText },
  ], 4096, signal, request);
}

// 要求模型只输出一个 JSON 对象（随口记的结构化）。不支持 JSON 模式的兼容服务会
// 返回 400：去掉该参数重试一次，由调用方做宽容解析。
async function completeJson(cfg, systemPrompt, userText, signal, request = fetchWithTimeout) {
  const url = chatCompletionsUrl(cfg);
  const body = {
    model: cfg.llmModel,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userText },
    ],
    temperature: 0.2,
    max_tokens: 2048,
    stream: false,
    ...(isDeepseekUrl(url) ? { thinking: { type: "disabled" } } : {}),
  };
  const send = (extra) => requestChat({
    url: new URL(url).href,
    apiKey: cfg.llmApiKey,
    body: { ...body, ...extra },
    signal,
    request,
  });
  let data;
  try {
    data = await send({ response_format: { type: "json_object" } });
  } catch (error) {
    if (error?.status !== 400) throw error;
    data = await send({});
  }
  return readChoice(data, signal).content;
}

async function testConnection(cfg, request = fetchWithTimeout) {
  await requestCompletion(cfg, [
    { role: "user", content: "Reply with only OK." },
  ], 128, undefined, request);
}

module.exports = {
  postProcess,
  completeJson,
  testConnection,
  requestChat,
  readChoice,
  chatCompletionsUrl,
};
