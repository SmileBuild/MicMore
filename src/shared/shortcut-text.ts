// 把配置里的快捷键写法换成界面上更好读的中文写法，例如 RightAlt+/ → 右Alt+/。
const KEY_NAMES: Record<string, string> = {
  rightalt: "右Alt",
  leftalt: "左Alt",
  rightshift: "右Shift",
  leftshift: "左Shift",
  rightcontrol: "右Ctrl",
  leftcontrol: "左Ctrl",
  control: "Ctrl",
  commandorcontrol: "Ctrl",
  space: "空格",
  escape: "Esc",
};

export function shortcutText(shortcut: string) {
  return String(shortcut || "")
    .split("+")
    .map((key) => key.trim())
    .filter(Boolean)
    .map((key) => KEY_NAMES[key.toLowerCase()] || key)
    .join("+");
}
