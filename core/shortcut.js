'use strict';

const RIGHT_ALT_SHORTCUT = 'RightAlt';

function primaryKeyFromAccelerator(accelerator) {
  const parts = String(accelerator || '').split('+').map((part) => part.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

function windowsVirtualKey(accelerator) {
  const key = primaryKeyFromAccelerator(accelerator).toUpperCase();
  const functionKey = /^F(\d{1,2})$/.exec(key);
  if (functionKey) {
    const number = Number(functionKey[1]);
    if (number >= 1 && number <= 24) return 0x70 + number - 1;
  }
  if (/^[A-Z]$/.test(key)) return key.charCodeAt(0);
  if (/^[0-9]$/.test(key)) return key.charCodeAt(0);

  const named = {
    SPACE: 0x20,
    TAB: 0x09,
    ENTER: 0x0d,
    BACKSPACE: 0x08,
    INSERT: 0x2d,
    DELETE: 0x2e,
    HOME: 0x24,
    END: 0x23,
    PAGEUP: 0x21,
    PAGEDOWN: 0x22,
    RIGHTALT: 0xa5,
    LEFTALT: 0xa4, RIGHTSHIFT: 0xa1, LEFTSHIFT: 0xa0,
    RIGHTCONTROL: 0xa3, LEFTCONTROL: 0xa2,
    UP: 0x26, DOWN: 0x28, LEFT: 0x25, RIGHT: 0x27,
    CAPSLOCK: 0x14, NUMLOCK: 0x90, SCROLLLOCK: 0x91,
    PRINTSCREEN: 0x2c, PAUSE: 0x13, RETURN: 0x0d,
    VOLUMEMUTE: 0xad, VOLUMEDOWN: 0xae, VOLUMEUP: 0xaf,
    MEDIANEXTTRACK: 0xb0, MEDIAPREVIOUSTRACK: 0xb1, MEDIASTOP: 0xb2, MEDIAPLAYPAUSE: 0xb3,
    PLUS: 0xbb, '=': 0xbb, '-': 0xbd, ',': 0xbc, '.': 0xbe,
    '/': 0xbf, ';': 0xba, "'": 0xde, '[': 0xdb, ']': 0xdd, '\\': 0xdc, '`': 0xc0,
  };
  return named[key] || null;
}

function isWindowsNativeShortcut(shortcut, platform = process.platform) {
  return platform === 'win32'
    && String(shortcut || '').trim().toUpperCase() === RIGHT_ALT_SHORTCUT.toUpperCase();
}

function shortcutDisplayName(shortcut) {
  return String(shortcut || '').trim().toUpperCase() === RIGHT_ALT_SHORTCUT.toUpperCase()
    ? '右 Alt'
    : String(shortcut || '').trim();
}

function validatePushToTalk(shortcut, platform = process.platform) {
  if (platform !== 'win32') {
    return { supported: false, reason: 'Push-to-Talk 当前仅支持 Windows' };
  }
  const virtualKey = windowsVirtualKey(shortcut);
  if (!virtualKey) {
    return { supported: false, reason: '这个快捷键无法检测松开，请改用 F2、F4、字母或数字主键' };
  }
  return { supported: true, virtualKey };
}

module.exports = {
  RIGHT_ALT_SHORTCUT,
  primaryKeyFromAccelerator,
  windowsVirtualKey,
  isWindowsNativeShortcut,
  shortcutDisplayName,
  validatePushToTalk,
};
