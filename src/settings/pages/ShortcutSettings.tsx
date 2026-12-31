import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Button, Card, Select, Toggle } from "../../shared/ui";
import voiceActions from "../../../core/voice-actions.json";
import { useTask, TaskMessage, useShortcutStatus } from "./shared";
import {
  ShortcutField,
  useBindings,
  useShortcutCapture,
} from "./shortcut-fields";

export function ShortcutSettings() {
  const status = useShortcutStatus();
  const task = useTask();
  const { bindings, update } = useBindings();
  const { capturing, capture } = useShortcutCapture(update);
  return (
    <>
      <Card title="当前运行状态" description={status.message}>
        <div className="status-tags">
          <span>
            {status.backend === "win32" ? "Windows 原生监听" : "系统组合键"}
          </span>
          <span>当前：{status.effective || "未生效"}</span>
          <span>{status.tested ? "实际按键已验证" : "等待实际按键测试"}</span>
        </div>
      </Card>
      {bindings.map((binding) => (
        <Card
          key={binding.action}
          title={
            voiceActions.find((action) => action.id === binding.action)
              ?.label || binding.action
          }
        >
          {binding.action !== "dictate" && (
            <Toggle
              label="启用此快捷键"
              checked={binding.enabled}
              onChange={(enabled) => update(binding.action, { enabled })}
            />
          )}
          <ShortcutField
            binding={binding}
            capturing={capturing}
            canCapture={status.backend === "win32"}
            busy={task.busy}
            onChange={(shortcut) => update(binding.action, { shortcut })}
            onCapture={() => void task.run(() => capture(binding.action))}
          />
          {binding.action === "dictate" && (
            <>
              <div className="actions">
                {["RightAlt", "Control+Shift+Space", "F2"].map((shortcut) => (
                  <Button
                    key={shortcut}
                    onClick={() => update(binding.action, { shortcut })}
                  >
                    {shortcut === "RightAlt" ? "右 Alt" : shortcut}
                  </Button>
                ))}
              </div>
              <Select
                label="录音方式"
                value={binding.mode}
                onChange={(value) =>
                  update(binding.action, { mode: value as "toggle" | "hold" })
                }
                options={[
                  { value: "toggle", label: "按一下开始，再按一下结束" },
                  { value: "hold", label: "按住说话，松开结束（Windows）" },
                ]}
              />
            </>
          )}
        </Card>
      ))}
      <p className="task-message">
        绑定右 Alt 后，此键会被 MicMore 独占，不能再用于 AltGr 字符输入。左 Alt
        保持可用。修改后请保存并实际按键测试。
      </p>
      <Link className="text-link" to="/features">
        在“功能”页开启功能时会同时启用它的快捷键
        <ArrowRight size={14} />
      </Link>
      <TaskMessage message={task.message} />
    </>
  );
}
