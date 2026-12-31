import { useEffect, useRef, useState } from "react";
import { Button, Field } from "../../shared/ui";
import { useSettings } from "../store";
import type {
  AppConfig,
  ShortcutBinding,
  VoiceAction,
} from "../../shared/micmore";
import voiceActions from "../../../core/voice-actions.json";
import { api } from "./shared";

// 标点键的虚拟键码，与 core/shortcut.js 的映射一致。
const PUNCTUATION: Record<number, string> = {
  0xbf: "/",
  0xbe: ".",
  0xbc: ",",
  0xba: ";",
  0xde: "'",
  0xdb: "[",
  0xdd: "]",
  0xbd: "-",
  0xbb: "=",
};

export function shortcutLabel(event: { vk: number; modifiers: number }) {
  const named: Record<number, string> = {
    0xa5: "RightAlt",
    0xa4: "LeftAlt",
    0xa1: "RightShift",
    0xa0: "LeftShift",
    0xa2: "LeftControl",
    0xa3: "RightControl",
    0x20: "Space",
    0x0d: "Enter",
    0x09: "Tab",
    0x1b: "Escape",
    ...PUNCTUATION,
  };
  const key =
    named[event.vk] ||
    (event.vk >= 0x70 && event.vk <= 0x87
      ? `F${event.vk - 0x6f}`
      : event.vk >= 0x30 && event.vk <= 0x5a
        ? String.fromCharCode(event.vk)
        : "");
  if (!key) return "";
  const mods = event.modifiers;
  return [
    ...(mods & 1 ? ["Control"] : []),
    ...(mods & 16 ? ["RightAlt"] : mods & 2 ? ["Alt"] : []),
    ...(mods & 32 ? ["RightShift"] : mods & 4 ? ["Shift"] : []),
    ...(mods & 8 ? ["Super"] : []),
    key,
  ].join("+");
}

// 全部动作的绑定：已保存的优先，缺少的动作以禁用状态补齐。
// 与 core/shortcut-bindings.js 的 bindingsFromConfig 保持一致：仍停留在旧默认值
// 且未启用的绑定换成新的默认值。
export function resolveBindings(config: AppConfig): ShortcutBinding[] {
  return voiceActions.map((action): ShortcutBinding => {
    const saved = config.shortcutBindings.find(
      (binding) => binding.action === action.id,
    );
    if (saved) {
      const legacy = (action as { legacyShortcuts?: string[] })
        .legacyShortcuts;
      return !saved.enabled && legacy?.includes(saved.shortcut.trim())
        ? { ...saved, shortcut: action.defaultShortcut }
        : saved;
    }
    return action.id === "dictate"
      ? {
          action: "dictate",
          shortcut: config.shortcut,
          mode: config.recordingMode === "push-to-talk" ? "hold" : "toggle",
          enabled: true,
        }
      : {
          action: action.id as VoiceAction,
          shortcut: action.defaultShortcut,
          mode: "toggle",
          enabled: false,
        };
  });
}

// 修改某个动作的绑定并写回草稿。
export function useBindings() {
  const { config, patch } = useSettings();
  const bindings = resolveBindings(config!);
  const latest = useRef(bindings);
  latest.current = bindings;
  function update(action: string, partial: Partial<ShortcutBinding>) {
    patch({
      shortcutBindings: latest.current.map((binding) =>
        binding.action === action ? { ...binding, ...partial } : binding,
      ),
    });
  }
  return { bindings, update };
}

// 按键录制：同一时间只录制一个动作；Esc、失焦、离开页面或 30 秒后结束。
export function useShortcutCapture(
  update: (action: string, partial: Partial<ShortcutBinding>) => void,
) {
  const [capturing, setCapturing] = useState<string | null>(null);
  const captureRef = useRef<string | null>(null);
  const captureTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const updateRef = useRef(update);
  updateRef.current = update;
  useEffect(() => {
    const stop = () => {
      clearTimeout(captureTimer.current);
      captureRef.current = null;
      setCapturing(null);
      void api()
        .captureShortcut(false)
        .catch(() => {});
    };
    window.addEventListener("blur", stop);
    const off = api().onShortcutCaptured((event) => {
      const action = captureRef.current;
      if (!action) return;
      const label = shortcutLabel(event);
      if (event.vk !== 0x1b && label)
        updateRef.current(action, { shortcut: label });
      stop();
    });
    return () => {
      off();
      window.removeEventListener("blur", stop);
      stop();
    };
  }, []);
  async function capture(action: string) {
    if (capturing) {
      await api().captureShortcut(false);
      captureRef.current = null;
      setCapturing(null);
      return;
    }
    await api().captureShortcut(true);
    captureRef.current = action;
    setCapturing(action);
    captureTimer.current = setTimeout(() => {
      if (captureRef.current === action) {
        captureRef.current = null;
        setCapturing(null);
      }
    }, 30000);
  }
  return { capturing, capture };
}

export function ShortcutField({
  binding,
  label = "快捷键",
  capturing,
  canCapture,
  busy,
  onChange,
  onCapture,
}: {
  binding: ShortcutBinding;
  label?: string;
  capturing: string | null;
  canCapture: boolean;
  busy: boolean;
  onChange: (shortcut: string) => void;
  onCapture: () => void;
}) {
  return (
    <div className="shortcut-input">
      <Field
        label={label}
        value={binding.shortcut}
        disabled={!!capturing}
        onChange={(event) => onChange(event.target.value)}
      />
      <Button disabled={busy || !canCapture} onClick={onCapture}>
        {capturing === binding.action ? "按键中… Esc 取消" : "录制"}
      </Button>
    </div>
  );
}
