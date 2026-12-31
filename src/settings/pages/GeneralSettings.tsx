import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Card, Toggle } from "../../shared/ui";
import { useSettings } from "../store";

export function GeneralSettings() {
  const { config, patch } = useSettings();
  return (
    <>
      <Card title="文字交付">
        <Toggle
          label="自动粘贴到原输入位置"
          description="目标失效或没有权限时，仍会保留文本供手动粘贴。"
          checked={config!.autoPaste}
          onChange={(autoPaste) => patch({ autoPaste })}
        />
        <Toggle
          label="粘贴后恢复剪贴板文字"
          description="粘贴成功后等待 5 秒。期间若复制了其他内容，就保留新内容。仅恢复纯文本。"
          checked={config!.restoreClipboard}
          disabled={!config!.autoPaste}
          onChange={(restoreClipboard) => patch({ restoreClipboard })}
        />
        <Toggle
          label="普通输入也先预览"
          description="语音编辑始终先预览，确认后才尝试替换选区。"
          checked={config!.previewBeforePaste}
          onChange={(previewBeforePaste) => patch({ previewBeforePaste })}
        />
      </Card>
      <Card title="处理方式">
        <Toggle
          label="启用 AI 润色"
          description="去口水词、处理自我纠正，并整理段落和列表。"
          checked={config!.enablePostProcess}
          onChange={(enablePostProcess) => patch({ enablePostProcess })}
        />
        <Link className="text-link" to="/settings/models">
          配置本地或云端 AI
          <ArrowRight size={14} />
        </Link>
      </Card>
    </>
  );
}
