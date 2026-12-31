"use strict";
const { operationPrompt, requireAi } = require("./voice-operations");
const { ProcessCancelledError } = require("./process-job");

async function runAdvancedOperation({
  operation,
  text,
  rawText,
  selection,
  cfg,
  generate,
  ensureActive,
  recover,
}) {
  requireAi(cfg);
  if (operation === "edit" && !selection?.text)
    throw new Error("没有取得可编辑选区，请选中文字后重试");
  const prompt = operationPrompt(operation, {
    targetLanguage: cfg.translationTarget,
    vocabulary: (cfg.dictionary || []).map((row) => row.word).join("\n"),
  });
  const input =
    operation === "edit"
      ? JSON.stringify({ source: selection.text, instruction: text })
      : text;
  for (;;) {
    ensureActive();
    try {
      const output = await generate(input, prompt);
      ensureActive();
      if (typeof output !== "string" || !output.trim())
        throw new Error("AI 返回为空");
      return output;
    } catch (error) {
      ensureActive();
      const result = await recover({
        text: "",
        rawText: operation === "edit" ? selection.text : rawText,
        modeName: operation === "edit" ? "语音编辑" : "语音翻译",
        autoPaste: false,
        error: error.message || "AI 处理未完成",
        canRetry: true,
      });
      if (result.action !== "retry") throw new ProcessCancelledError("已取消");
    }
  }
}
module.exports = { runAdvancedOperation };
