import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, CircleHelp, X } from "lucide-react";
import { Button, Select, Toggle } from "../../shared/ui";
import { useSettings } from "../store";
import type {
  AppConfig,
  ConfigPatch,
  ShortcutBinding,
  SystemPermissions,
} from "../../shared/micmore";
import voiceActions from "../../../core/voice-actions.json";
import {
  FEATURES,
  hasAi,
  hasDeepseekKey,
  type FeatureDefinition,
} from "../features";
import {
  api,
  languages,
  Heading,
  TaskMessage,
  useShortcutStatus,
  useTask,
} from "./shared";
import {
  ShortcutField,
  useBindings,
  useShortcutCapture,
} from "./shortcut-fields";

// 与 core/deepseek.js 的 TTS_VOICES 保持一致。
const VOICES = [
  { value: "stella", label: "海星（女声）" },
  { value: "tide", label: "暗潮（男声）" },
];

const actionLabel = (id: string) =>
  voiceActions.find((action) => action.id === id)?.label || id;

// 功能总览：语音输入之外的快捷功能集中在这里开关和设置。
// 一个开关同时控制功能本身和它的快捷键；修改仍通过底部的保存栏生效。
export function FeaturesPage() {
  const { config, patch } = useSettings();
  const status = useShortcutStatus();
  const task = useTask();
  const { bindings, update } = useBindings();
  const { capturing, capture } = useShortcutCapture(update);
  const [open, setOpen] = useState<{
    id: string;
    view: "settings" | "help";
  } | null>(null);
  const [permissions, setPermissions] = useState<SystemPermissions | null>(
    null,
  );
  useEffect(() => {
    let alive = true;
    api()
      .getSystemPermissions()
      .then((value) => {
        if (alive) setPermissions(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const cfg = config!;
  const windows = status.backend === "win32";

  // 打开或关闭一个功能：功能开关与它的快捷键一起变化。
  function setFeature(feature: FeatureDefinition, enabled: boolean) {
    const flags: ConfigPatch = { [feature.flag]: enabled };
    const actions = new Set<string>(
      // 依赖 Windows 选区读取的快捷键在其他平台不启用，功能本身仍可打开。
      feature.windowsOnly && enabled && !windows ? [] : feature.actions,
    );
    // 非 Windows 平台只支持标准组合键：仍是右 Alt 这类按键的绑定先不启用，
    // 否则整份设置都保存不了。用户改成标准组合键后再开一次即可。
    const bindable = (binding: ShortcutBinding) =>
      !enabled || windows || !/Right|Left/.test(binding.shortcut);
    // 看屏幕建立在问一下之上：开看屏幕时带上问一下，关问一下时一并关掉看屏幕。
    if (feature.id === "look" && enabled) flags.assistantEnabled = true;
    if (feature.id === "ask" && !enabled) {
      flags.screenContextEnabled = false;
      for (const action of ["look", "look-region"]) actions.add(action);
    }
    patch({
      ...flags,
      shortcutBindings: bindings.map(
        (binding): ShortcutBinding =>
          actions.has(binding.action) && bindable(binding)
            ? { ...binding, enabled }
            : binding,
      ),
    });
  }

  // 还缺什么才能使用；有内容时卡片上显示提示。
  function missing(feature: FeatureDefinition) {
    if (feature.needsDeepseek && !hasDeepseekKey(cfg))
      return "需要 DeepSeek API Key";
    if (feature.needsAi && !hasAi(cfg)) return "需要先配置 AI";
    if (feature.id === "edit" && !windows)
      return "需要 Windows 原生输入服务";
    return "";
  }

  const current = FEATURES.find((feature) => feature.id === open?.id) || null;
  return (
    <>
      <Heading
        title="功能"
        description="语音输入之外，还能用声音翻译、编辑、提问、看屏幕、朗读和记事。打开开关即可用快捷键使用。"
      />
      <div className="feature-grid">
        {FEATURES.map((feature) => {
          const Icon = feature.icon;
          const enabled = cfg[feature.flag];
          const shortcuts = bindings.filter((binding) =>
            feature.actions.includes(binding.action),
          );
          const note = missing(feature);
          return (
            <section
              key={feature.id}
              className={`feature-card${enabled ? " enabled" : ""}`}
              aria-label={feature.name}
            >
              <header>
                <span className="feature-icon">
                  <Icon size={20} />
                </span>
                <h2>{feature.name}</h2>
                <button
                  type="button"
                  className="feature-help"
                  aria-label={`${feature.name}是做什么的`}
                  onClick={() => setOpen({ id: feature.id, view: "help" })}
                >
                  <CircleHelp size={16} />
                </button>
              </header>
              <p>{feature.summary}</p>
              <p className="feature-shortcuts">
                {shortcuts.map((binding) => (
                  <kbd key={binding.action}>{binding.shortcut}</kbd>
                ))}
              </p>
              {enabled && note && (
                <p className="feature-note" role="note">
                  {note}
                </p>
              )}
              <footer>
                <Button
                  onClick={() => setOpen({ id: feature.id, view: "settings" })}
                >
                  设置
                </Button>
                <Toggle
                  label={enabled ? "已开启" : "未开启"}
                  checked={enabled}
                  onChange={(value) => setFeature(feature, value)}
                />
              </footer>
            </section>
          );
        })}
      </div>
      <p className="task-message">
        开关和设置修改后，点击底部的“保存修改”生效。
      </p>
      <Dialog.Root
        open={!!current}
        onOpenChange={(value) => {
          if (!value) setOpen(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="dialog-overlay" />
          {current && (
            <Dialog.Content className="dialog-content feature-dialog">
              <Dialog.Title>{current.name}</Dialog.Title>
              <Dialog.Description>{current.summary}</Dialog.Description>
              <Dialog.Close className="dialog-close" aria-label="关闭">
                <X size={16} />
              </Dialog.Close>
              {open?.view === "help" ? (
                <>
                  <ul className="feature-help-text">
                    {current.help.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  <div className="actions">
                    <Button
                      onClick={() =>
                        setOpen({ id: current.id, view: "settings" })
                      }
                    >
                      去设置
                    </Button>
                  </div>
                </>
              ) : (
                <FeatureSettings
                  feature={current}
                  cfg={cfg}
                  bindings={bindings}
                  note={missing(current)}
                  windows={windows}
                  permissions={permissions}
                  capturing={capturing}
                  busy={task.busy}
                  message={task.message}
                  patch={patch}
                  onToggle={(value) => setFeature(current, value)}
                  onShortcut={(action, shortcut) =>
                    update(action, { shortcut })
                  }
                  onCapture={(action) =>
                    void task.run(() => capture(action))
                  }
                  onPreviewVoice={() =>
                    void task.run(() => api().previewTts(cfg))
                  }
                  onHelp={() => setOpen({ id: current.id, view: "help" })}
                />
              )}
            </Dialog.Content>
          )}
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

function FeatureSettings({
  feature,
  cfg,
  bindings,
  note,
  windows,
  permissions,
  capturing,
  busy,
  message,
  patch,
  onToggle,
  onShortcut,
  onCapture,
  onPreviewVoice,
  onHelp,
}: {
  feature: FeatureDefinition;
  cfg: AppConfig;
  bindings: ShortcutBinding[];
  note: string;
  windows: boolean;
  permissions: SystemPermissions | null;
  capturing: string | null;
  busy: boolean;
  message: string;
  patch: (partial: ConfigPatch) => void;
  onToggle: (enabled: boolean) => void;
  onShortcut: (action: string, shortcut: string) => void;
  onCapture: (action: string) => void;
  onPreviewVoice: () => void;
  onHelp: () => void;
}) {
  const enabled = cfg[feature.flag];
  const shortcuts = bindings.filter((binding) =>
    feature.actions.includes(binding.action),
  );
  return (
    <>
      <Toggle
        label={`开启${feature.name}`}
        description="同时启用下面的快捷键"
        checked={enabled}
        onChange={onToggle}
      />
      {note && (
        <p className="feature-note" role="note">
          {note}。
          <Link to="/settings/models">去“模型与 AI”设置</Link>
        </p>
      )}
      {shortcuts.map((binding) => (
        <ShortcutField
          key={binding.action}
          binding={binding}
          label={
            shortcuts.length > 1
              ? `快捷键 · ${actionLabel(binding.action)}`
              : "快捷键"
          }
          capturing={capturing}
          canCapture={windows}
          busy={busy}
          onChange={(shortcut) => onShortcut(binding.action, shortcut)}
          onCapture={() => onCapture(binding.action)}
        />
      ))}
      {feature.windowsOnly && !windows ? (
        <small>这个快捷键需要 Windows 原生输入服务，当前平台不会启用。</small>
      ) : (
        !windows &&
        shortcuts.some((binding) => /Right|Left/.test(binding.shortcut)) && (
          <small>
            当前平台只支持标准组合键（例如
            Control+Shift+K）。请先改掉上面的右 Alt
            快捷键，再重新打开开关以启用它。
          </small>
        )
      )}

      {feature.id === "translate" && (
        <>
          <Select
            label="当前目标语言"
            value={cfg.translationTarget}
            onChange={(translationTarget) => patch({ translationTarget })}
            options={languages.filter((lang) =>
              cfg.translationTargets.includes(lang.value),
            )}
          />
          <div className="language-options">
            {languages.map((lang) => (
              <label key={lang.value}>
                <input
                  type="checkbox"
                  checked={cfg.translationTargets.includes(lang.value)}
                  onChange={(event) => {
                    const targets = event.target.checked
                      ? [...cfg.translationTargets, lang.value]
                      : cfg.translationTargets.filter(
                          (value) => value !== lang.value,
                        );
                    if (!targets.length) return;
                    patch({
                      translationTargets: targets,
                      translationTarget: targets.includes(
                        cfg.translationTarget,
                      )
                        ? cfg.translationTarget
                        : targets[0],
                    });
                  }}
                />
                {lang.label}
              </label>
            ))}
          </div>
          <Toggle
            label="翻译后朗读译文"
            description="需要先开启“听一下”；法语、德语、西班牙语暂不支持朗读。"
            checked={cfg.speakTranslation}
            disabled={!cfg.ttsEnabled}
            onChange={(speakTranslation) => patch({ speakTranslation })}
          />
        </>
      )}

      {feature.id === "ask" && (
        <>
          <Toggle
            label="联网搜索"
            description="由 DeepSeek 在服务端搜索和阅读链接，答案附来源；按次计费。仅 DeepSeek 官方接口支持。"
            checked={cfg.assistantWebSearch}
            disabled={!enabled}
            onChange={(assistantWebSearch) => patch({ assistantWebSearch })}
          />
          <Toggle
            label="带上选中的文字"
            description="按键时如果选中了文字，就把它作为参考一起发送。当前需要 Windows 原生输入服务。"
            checked={cfg.assistantSelectionContext}
            disabled={!enabled}
            onChange={(assistantSelectionContext) =>
              patch({ assistantSelectionContext })
            }
          />
        </>
      )}

      {feature.id === "look" && (
        <>
          <small>截图会发往 DeepSeek 识别文字。请先移开敏感内容，或使用框选只发送选中区域。</small>
          <Toggle
            label="无法获取当前窗口时允许截取整屏"
            description="开启后，其他窗口和通知也可能随截图一起发送。关闭时会提示改用框选。"
            checked={cfg.allowScreenFallback}
            disabled={!enabled}
            onChange={(allowScreenFallback) => patch({ allowScreenFallback })}
          />
        </>
      )}
      {feature.id === "look" &&
        permissions?.platform === "darwin" &&
        permissions.screen !== "granted" && (
          <small>
            macOS 需要在“系统设置 → 隐私与安全性 → 屏幕录制”中允许
            MicMore，首次截图时系统会提示授权。
          </small>
        )}

      {feature.id === "speak" && (
        <>
          <Select
            label="音色"
            value={cfg.ttsVoice}
            disabled={!enabled}
            onChange={(ttsVoice) => patch({ ttsVoice })}
            options={VOICES}
          />
          <Button disabled={busy || !enabled} onClick={onPreviewVoice}>
            试听当前音色
          </Button>
        </>
      )}

      {feature.id === "memo" && (
        <Link className="text-link" to="/memos">
          查看随口记的记录
          <ArrowRight size={14} />
        </Link>
      )}

      <TaskMessage message={message} />
      <div className="actions">
        <Button onClick={onHelp}>
          <CircleHelp size={15} />
          这是做什么的
        </Button>
        <Dialog.Close asChild>
          <Button variant="primary">完成</Button>
        </Dialog.Close>
      </div>
    </>
  );
}
