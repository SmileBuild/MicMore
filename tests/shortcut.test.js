'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isWindowsNativeShortcut,
  primaryKeyFromAccelerator,
  shortcutDisplayName,
  windowsVirtualKey,
  validatePushToTalk,
} = require('../core/shortcut');

test('从 Electron Accelerator 中提取主按键并映射 Windows VK', () => {
  assert.equal(primaryKeyFromAccelerator('CommandOrControl+Shift+Space'), 'Space');
  assert.equal(windowsVirtualKey('F2'), 0x71);
  assert.equal(windowsVirtualKey('Alt+Q'), 0x51);
  assert.equal(windowsVirtualKey('CommandOrControl+Shift+Space'), 0x20);
  assert.equal(windowsVirtualKey('RightAlt'), 0xa5);
});

test('右 Alt 使用 Windows 原生快捷键通道并显示本地化名称', () => {
  assert.equal(isWindowsNativeShortcut('RightAlt', 'win32'), true);
  assert.equal(isWindowsNativeShortcut('RightAlt', 'darwin'), false);
  assert.equal(shortcutDisplayName('RightAlt'), '右 Alt');
  assert.equal(validatePushToTalk('RightAlt', 'win32').virtualKey, 0xa5);
});

test('Push-to-Talk 明确拒绝不支持的平台和主键', () => {
  assert.equal(validatePushToTalk('F2', 'win32').supported, true);
  assert.equal(validatePushToTalk('HyperKey', 'win32').supported, false);
  assert.equal(validatePushToTalk('F2', 'linux').supported, false);
});
