'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyApp, normalizeProcessName } = require('../core/app-context');

test('应用分类只处理进程名并覆盖常见场景', () => {
  assert.equal(classifyApp('WeChat.exe').category, 'chat');
  assert.equal(classifyApp('OUTLOOK.EXE').category, 'email');
  assert.equal(classifyApp('Code.exe').category, 'code');
  assert.equal(classifyApp('WINWORD').category, 'document');
  assert.equal(classifyApp('msedge').category, 'browser');
  assert.equal(classifyApp('unknown-product').category, 'other');
});

test('进程名规范化丢弃可疑分隔符和多余内容', () => {
  assert.equal(normalizeProcessName(' Code.exe | secret title '), 'code.exesecrettitle');
  assert.equal(classifyApp('').category, 'unknown');
});

test('macOS 常见应用名称映射到相同抽象分类', () => {
  assert.equal(classifyApp('Messages').category, 'chat');
  assert.equal(classifyApp('Mail').category, 'email');
  assert.equal(classifyApp('Xcode').category, 'code');
  assert.equal(classifyApp('Microsoft Word').category, 'document');
  assert.equal(classifyApp('Safari').category, 'browser');
});
