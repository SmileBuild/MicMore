import { Button } from "../shared/Button";
import type { PreviewPayload } from "../shared/micmore";

type AnswerAction = "confirm" | "copy" | "copy-context" | "cancel";

const WEB_LABELS: Record<string, string> = {
  used: "已联网",
  unavailable: "当前服务不支持联网",
  offline: "本地模型",
};

const CONTEXT_LABELS: Record<string, string> = {
  selection: "已带选中文字",
  window: "已看当前窗口",
  screen: "已看整个屏幕",
  region: "已看框选区域",
};

// “问一下”的答案卡片。它不获取键盘焦点，所有动作都由鼠标点击触发；
// 答案从不自动粘贴，插入的正文以主进程保存的为准。
export function AnswerCard({
  preview,
  busy,
  error,
  speaking = false,
  onAction,
  onSpeak,
}: {
  preview: PreviewPayload;
  busy: boolean;
  error: string;
  speaking?: boolean;
  onAction: (action: AnswerAction) => void;
  onSpeak?: () => void;
}) {
  const context = preview.context || null;
  const sources = preview.sources || [];
  const webLabel = WEB_LABELS[preview.web || ""] || "";
  // 带上下文时默认“复制”：直接插入可能覆盖用户选中的原文。
  const insertIsPrimary = !!preview.canInsert && !context;
  return (
    <section className="recorder-preview answer-card" aria-label="问一下的回答">
      <header>
        <span className="eyebrow">
          {preview.modeName}
          {webLabel ? ` · ${webLabel}` : ""}
        </span>
        <p className="answer-question">{preview.rawText}</p>
      </header>
      {context && (
        <div className="answer-context">
          {context.thumbnail && (
            <img src={context.thumbnail} alt="本次发送识别的截图" />
          )}
          <span>
            {CONTEXT_LABELS[context.source] || "已带上下文"} · {context.chars}{" "}
            字{context.truncated ? "（内容较长，识别结果不完整）" : ""}
          </span>
        </div>
      )}
      <div className="answer-text">{preview.text}</div>
      {sources.length > 0 && (
        <ul className="answer-sources" aria-label="来源">
          {sources.map((source, index) => (
            <li key={index}>
              <span>{source.title}</span>
              <small>{source.site}</small>
            </li>
          ))}
        </ul>
      )}
      <p role="status">{error}</p>
      <footer>
        <Button disabled={busy} onClick={() => onAction("cancel")}>
          关闭
        </Button>
        {preview.canSpeak && onSpeak && (
          <Button disabled={busy} onClick={onSpeak}>
            {speaking ? "停止朗读" : "朗读"}
          </Button>
        )}
        <span className="answer-spacer" />
        {context && context.source !== "selection" && (
          <Button disabled={busy} onClick={() => onAction("copy-context")}>
            复制识别原文
          </Button>
        )}
        {preview.canInsert && (
          <Button
            variant={insertIsPrimary ? "primary" : "secondary"}
            disabled={busy}
            title="粘贴到原窗口当前的光标处"
            onClick={() => onAction("confirm")}
          >
            插入
          </Button>
        )}
        <Button
          variant={insertIsPrimary ? "secondary" : "primary"}
          disabled={busy}
          onClick={() => onAction("copy")}
        >
          复制
        </Button>
      </footer>
    </section>
  );
}
