"use strict";

const { windowsVirtualKey } = require("./shortcut");
const VOICE_ACTIONS = require("./voice-actions.json");
// 动作清单只在 voice-actions.json 维护；主进程、设置页与历史共用同一份。
const ACTIONS = VOICE_ACTIONS.map((action) => action.id);
const MODIFIERS = {
  CONTROL: 1,
  CTRL: 1,
  COMMANDORCONTROL: 1,
  CMDORCTRL: 1,
  ALT: 2,
  SHIFT: 4,
  SUPER: 8,
  COMMAND: 8,
  CMD: 8,
  OPTION: 2,
  META: 8,
  RIGHTALT: 16,
  RIGHTSHIFT: 32,
};
const NAMED = {
  RIGHTALT: 0xa5,
  LEFTALT: 0xa4,
  RIGHTSHIFT: 0xa1,
  LEFTSHIFT: 0xa0,
  RIGHTCONTROL: 0xa3,
  LEFTCONTROL: 0xa2,
  ESC: 0x1b,
  ESCAPE: 0x1b,
  UP: 0x26,
  DOWN: 0x28,
  LEFT: 0x25,
  RIGHT: 0x27,
};
function compileShortcut(shortcut) {
  const keys = String(shortcut || "")
    .trim()
    .split("+")
    .map((key) => key.trim().toUpperCase());
  const primary = keys.pop();
  const vk = NAMED[primary] || windowsVirtualKey(primary);
  if (!vk || keys.some((key) => !MODIFIERS[key]))
    throw new Error("不支持该快捷键，请使用功能键、字母、数字或右侧修饰键");
  if ([0x1b, 0x2e].includes(vk) && !keys.length)
    throw new Error("Esc 和 Delete 不能作为录音键");
  const modifiers = keys.reduce((mask, key) => mask | MODIFIERS[key], 0);
  return { vk, modifiers };
}
function normalizeBindings(value) {
  if (!Array.isArray(value) || value.length > ACTIONS.length)
    throw new Error("快捷键配置无效");
  const actions = new Set();
  const shortcuts = new Set();
  const result = value.map((binding) => {
    if (!ACTIONS.includes(binding?.action) || actions.has(binding.action))
      throw new Error("快捷键动作重复或无效");
    actions.add(binding.action);
    const shortcut = String(binding.shortcut || "").trim();
    const compiled = compileShortcut(shortcut);
    const enabled = binding.enabled !== false;
    const identity = `${compiled.vk}:${compiled.modifiers}`;
    if (enabled && shortcuts.has(identity))
      throw new Error("多个动作不能使用同一快捷键");
    if (enabled) shortcuts.add(identity);
    return {
      action: binding.action,
      shortcut,
      mode:
        binding.action === "dictate" && binding.mode === "hold"
          ? "hold"
          : "toggle",
      enabled,
      consume: true,
    };
  });
  if (
    !result.some((binding) => binding.action === "dictate" && binding.enabled)
  )
    throw new Error("必须保留一个录音快捷键");
  return result;
}
function bindingsFromConfig(cfg) {
  // 已保存的绑定原样保留；升级后新增的动作以“禁用”补在末尾，老用户才能看到并启用。
  const saved = cfg.shortcutBindings?.length
    ? cfg.shortcutBindings
    : [
        {
          action: "dictate",
          shortcut: cfg.shortcut || "F2",
          mode: cfg.recordingMode === "push-to-talk" ? "hold" : "toggle",
        },
      ];
  // 1.1.2 把默认快捷键挪到右 Alt 附近：仍停留在旧默认值且未启用的绑定跟着更新，
  // 已启用或用户改过的绑定不动。
  const current = saved.map((binding) => {
    const action = VOICE_ACTIONS.find((item) => item.id === binding?.action);
    return action && binding.enabled === false
      && (action.legacyShortcuts || []).includes(String(binding.shortcut || "").trim())
      ? { ...binding, shortcut: action.defaultShortcut }
      : binding;
  });
  const present = new Set(saved.map((binding) => binding?.action));
  const missing = VOICE_ACTIONS.filter(
    (action) => action.id !== "dictate" && !present.has(action.id),
  ).map((action) => ({
    action: action.id,
    shortcut: action.defaultShortcut,
    enabled: false,
  }));
  return normalizeBindings([...current, ...missing]);
}
function serializeBindings(bindings) {
  return normalizeBindings(bindings)
    .filter((binding) => binding.enabled)
    .map((binding) => {
      const { vk, modifiers } = compileShortcut(binding.shortcut);
      return [
        binding.action,
        vk,
        modifiers,
        binding.mode === "hold" ? 1 : 0,
      ].join(":");
    })
    .join(",");
}
module.exports = {
  ACTIONS,
  VOICE_ACTIONS,
  compileShortcut,
  normalizeBindings,
  bindingsFromConfig,
  serializeBindings,
};
