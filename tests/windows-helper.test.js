'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { WindowsNativeClient } = require('../platform/windows/native-client');

test('Windows 编译产物握手、配置、无效目标拒绝与退出', { skip: process.platform !== 'win32' }, async t => {
  const client = new WindowsNativeClient({ executable: path.resolve(__dirname, '../resources/native/micmore-native.exe') });
  t.after(() => client.stop());
  await client.start(); assert.equal(client.ready, true);
  await client.request('configure', 'dictate:135:0:0'); // F24 avoids ordinary CI input.
  await client.request('capture', 0);
  await assert.rejects(client.request('paste', '0', '0', '0'), /系统无法/);
  await client.request('selection-clear', '0');
  // 协议 2：六个动作可同时配置（F19–F24），超过 12 个仍被拒绝；新命令对无效目标一律拒绝。
  const keys = [130, 131, 132, 133, 134, 135];
  await client.request('configure', ['dictate', 'translate', 'edit', 'ask', 'look', 'look-region'].map((action, index) => `${action}:${keys[index]}:0:0`).join(','));
  await assert.rejects(client.request('selection-read', '0', '0'), /系统无法/);
  await assert.rejects(client.request('window-rect', '0', '0'), /系统无法/);
  client.stop(); assert.equal(client.ready, false);
});
