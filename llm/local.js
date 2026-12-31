/**
 * node-llama-cpp 进程内本地 LLM 后处理后端
 *
 * - 完全离线，在 Electron 主进程内跑 GGUF 模型，无独立 server（不依赖 Ollama）
 * - 惰性加载 + 单例缓存（仿 asr/sherpa.js 的 loadSherpa/getRecognizer）
 * - node-llama-cpp v3 是 ESM-only，CommonJS 主进程用动态 import() 加载
 * - 后处理逐次独立：每次 prompt 前 resetChatHistory，避免上下文累积串味
 */

const { ensureLlmModel, getLlmModel } = require("./models");
const { DEFAULT_CONFIG } = require("../core/config");
const { getBundledLlamaGpuMode } = require("../core/native-runtime");

let llamaMod = null; // 缓存动态 import 的 ESM 模块
let cached = null; // { modelId, llama, model, context, session }
let loadingPromise = null; // 防止并发重复加载
let operationQueue = Promise.resolve();
function enqueue(operation) {
  const next = operationQueue.then(operation, operation);
  operationQueue = next.catch(() => {});
  return next;
}

async function loadLlamaModule() {
  if (!llamaMod) llamaMod = await import("node-llama-cpp");
  return llamaMod;
}

async function disposeCached() {
  if (!cached) return;
  try {
    cached.session?.dispose?.({ disposeSequence: false });
  } catch {}
  try {
    await cached.context?.dispose?.();
  } catch {}
  try {
    await cached.model?.dispose?.();
  } catch {}
  cached = null;
}

// 按 modelId 缓存已加载的会话；切模型时释放旧实例重建
async function getSession(modelId, systemPrompt, onProgress, region) {
  const modelPath = await ensureLlmModel(modelId, onProgress, region);

  if (cached && cached.modelId === modelId) {
    return ensureSystemPrompt(systemPrompt);
  }

  // 并发保护：同一时间只加载一次
  if (loadingPromise) {
    await loadingPromise;
    if (cached && cached.modelId === modelId)
      return ensureSystemPrompt(systemPrompt);
  }

  loadingPromise = (async () => {
    await disposeCached();
    const { getLlama, LlamaChatSession, QwenChatWrapper } = await loadLlamaModule();
    // 发行包只携带跨机器最可靠的运行时：Windows / Intel Mac 使用 CPU，
    // Apple Silicon 使用系统自带的 Metal。不要在终端机器下载或编译原生后端。
    const llama = await getLlama({
      build: "never",
      gpu: getBundledLlamaGpuMode(),
      skipDownload: true,
    });
    const model = await llama.loadModel({ modelPath });
    const context = await model.createContext({ contextSize: 8192 });
    const sequence = context.getSequence();
    const chatWrapper = getLlmModel(modelId)?.chatTemplate === 'qwen3.5'
      ? new QwenChatWrapper({ variation: '3.5', thoughts: 'discourage' })
      : undefined;
    const session = new LlamaChatSession({
      contextSequence: sequence,
      systemPrompt,
      chatWrapper,
    });
    cached = {
      modelId,
      llama,
      model,
      context,
      sequence,
      session,
      systemPrompt,
      chatWrapper,
    };
  })();

  try {
    await loadingPromise;
  } finally {
    loadingPromise = null;
  }

  return cached.session;
}

async function ensureSystemPrompt(systemPrompt) {
  if (!cached || cached.systemPrompt === systemPrompt) return cached?.session;
  const { LlamaChatSession } = await loadLlamaModule();
  try {
    cached.session?.dispose?.({ disposeSequence: false });
  } catch {}
  cached.session = new LlamaChatSession({
    contextSequence: cached.sequence,
    systemPrompt,
    chatWrapper: cached.chatWrapper,
  });
  cached.systemPrompt = systemPrompt;
  return cached.session;
}

// 与云端 postProcess 同形：传入原始转写 + system prompt，返回润色后文本
function postProcessLocal(rawText, systemPrompt, cfg, onProgress, signal) {
  return enqueue(async () => {
    signal?.throwIfAborted();
    const modelId =
      (cfg && cfg.llmLocalModelId) || DEFAULT_CONFIG.llmLocalModelId;

    // Qwen3 默认开思考模式：追加 /no_think 软开关关闭（模型内置识别，与 chat 模板无关）
    const noThink = /^qwen3-/i.test(modelId) && !modelId.includes('instruct-2507');
    const sysPrompt = noThink ? `${systemPrompt}\n\n/no_think` : systemPrompt;

    const session = await getSession(modelId, sysPrompt, onProgress, cfg?.modelDownloadRegion);
    signal?.throwIfAborted();
    const inputTokens =
      cached.model.tokenize(rawText).length +
      cached.model.tokenize(sysPrompt).length +
      256;
    const outputBudget = Math.min(4096, 8192 - inputTokens);
    if (outputBudget < Math.max(512, cached.model.tokenize(rawText).length))
      throw new Error("内容超过本地模型上下文预算，请缩短选区或语音");

    // 每段润色相互独立，重置到仅含 system prompt 的初始状态
    session.resetChatHistory();

    const result = await session.promptWithMeta(rawText, {
      temperature: 0.2,
      maxTokens: outputBudget,
      signal,
    });
    signal?.throwIfAborted();
    if (result.stopReason === "maxTokens")
      throw new Error("本地模型输出达到长度上限，请缩短内容后重试");
    let out = result.responseText;

    // 兜底剥离思考块（防 Qwen3 仍吐出 <think>…</think>）
    out = (out || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

    if (!out) throw new Error("本地 LLM 返回为空");
    return out;
  });
}

function prewarmLocalLlm(systemPrompt, cfg, onProgress) {
  return enqueue(async () => {
    const modelId =
      (cfg && cfg.llmLocalModelId) || DEFAULT_CONFIG.llmLocalModelId;
    await getSession(modelId, systemPrompt, onProgress, cfg?.modelDownloadRegion);
    return true;
  });
}

// 切换模型/后端后释放已加载实例（设置保存时调用）
function resetLocalLlm() {
  return enqueue(async () => {
    try {
      await loadingPromise;
    } catch {}
    await disposeCached().catch(() => {});
  });
}

module.exports = {
  postProcessLocal,
  prewarmLocalLlm,
  resetLocalLlm,
};
