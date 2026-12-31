import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  X,
  Check,
  AlertCircle,
  Languages,
  MessageCircleQuestion,
  NotebookPen,
  PenLine,
  ScanText,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import { BrandMark } from "../shared/BrandMark";
import { createRecorderController } from "./recorder-controller";
import { Button } from "../shared/Button";
import { AnswerCard } from "./AnswerCard";
import { RegionSelect } from "./RegionSelect";

// 与功能页相同的图标；语音输入使用品牌标。
const FEATURE_ICONS: Record<string, LucideIcon> = {
  translate: Languages,
  edit: PenLine,
  ask: MessageCircleQuestion,
  look: ScanText,
  "look-region": ScanText,
  speak: Volume2,
  memo: NotebookPen,
};

export default function RecorderApp() {
  const [controller] = useState(createRecorderController);
  useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const editor = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    controller.mount();
    return () => controller.dispose();
  }, [controller]);
  const preview = controller.preview.value;
  useEffect(() => {
    if (preview) editor.current?.focus();
  }, [preview?.previewId]);
  const region = controller.region.value;
  if (region)
    return (
      <RegionSelect
        image={region.image}
        onConfirm={(rect) => void controller.resolveRegion("confirm", rect)}
        onCancel={() => void controller.resolveRegion("cancel")}
      />
    );
  if (preview?.kind === "answer")
    return (
      <AnswerCard
        preview={preview}
        busy={controller.previewBusy.value}
        error={controller.previewError.value}
        speaking={!!controller.speech.value}
        onAction={(action) => void controller.resolveAnswer(action)}
        onSpeak={() => void controller.toggleAnswerSpeech()}
      />
    );
  if (preview)
    return (
      <section className="recorder-preview" aria-label="粘贴前预览">
        <header>
          <span className="eyebrow">{preview.modeName}</span>
          <h1>{preview.canRetry ? "AI 处理未完成" : "确认输入内容"}</h1>
          <p>
            {preview.canRetry
              ? "原文已保留，可重试或取消本次操作"
              : preview.autoPaste
                ? "确认后尝试写回原输入位置；目标改变时保留在剪贴板"
                : "确认后复制到剪贴板"}
          </p>
        </header>
        {preview.error && <p role="alert">{preview.error}</p>}
        <textarea
          disabled={preview.canRetry}
          ref={editor}
          aria-label="可编辑的识别结果"
          maxLength={20000}
          value={controller.previewText.value}
          onChange={(event) => {
            controller.previewText.value = event.target.value;
          }}
        />
        <details>
          <summary>查看原文</summary>
          <p>{preview.rawText}</p>
        </details>
        <p role="status">{controller.previewError.value}</p>
        <footer>
          <small>
            Esc 取消 · Ctrl+Enter {preview.canRetry ? "重试" : "确认"}
          </small>
          <Button
            disabled={controller.previewBusy.value}
            onClick={() => void controller.cancelPreview()}
          >
            取消
          </Button>
          <Button
            variant="primary"
            disabled={
              controller.previewBusy.value ||
              (!preview.canRetry && !controller.previewText.value.trim())
            }
            onClick={() =>
              void controller.confirmPreview(
                preview.canRetry ? "retry" : "confirm",
              )
            }
          >
            {preview.canRetry ? "重试 AI 处理" : "确认"}
          </Button>
        </footer>
      </section>
    );
  if (!controller.visible.value) return null;
  const state = controller.state.value;
  const feature = controller.feature.value;
  const FeatureIcon = feature ? FEATURE_ICONS[feature.action] : undefined;
  return (
    <div className={`voice-pill ${state}`} role="status">
      <span className="voice-icon">
        {state === "recording" ? (
          <span className="meter">
            {[0.5, 0.85, 1, 0.7, 0.4].map((scale, index) => (
              <i
                key={index}
                style={{ height: 4 + controller.level.value * 23 * scale }}
              />
            ))}
          </span>
        ) : state === "done" ? (
          <Check size={18} />
        ) : state === "error" ? (
          <AlertCircle size={18} />
        ) : FeatureIcon ? (
          <FeatureIcon size={20} />
        ) : (
          <BrandMark />
        )}
      </span>
      <span className="voice-text">
        {feature && (
          <strong className="voice-feature">
            {feature.name}
            {feature.detail && <small> · {feature.detail}</small>}
          </strong>
        )}
        <span className="voice-status">{controller.label.value}</span>
      </span>
      {["recording", "processing"].includes(state) && (
        <button aria-label="取消录音" onClick={controller.cancel}>
          <X size={15} />
        </button>
      )}
    </div>
  );
}
