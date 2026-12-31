'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { WindowsNativeClient } = require('../platform/windows/native-client');
const { NativeTextInjector } = require('../platform/windows/native-text-injector');
const { ShortcutService } = require('../core/shortcut-service');
const { compileShortcut, normalizeBindings } = require('../core/shortcut-bindings');
const dictate = key => [{ action: 'dictate', shortcut: key, enabled: true, mode: 'toggle' }];
function child() { const value = new EventEmitter(); value.stdout = new PassThrough(); value.stdin = new PassThrough(); value.kill = () => { value.killed = true; queueMicrotask(() => value.emit('close', 0)); }; return value; }
test('原生客户端只有握手后就绪，分片 UTF-8 和响应 ID 正确配对', async t => {
  const proc = child(); const client = new WindowsNativeClient({ executable: 'helper', spawnImpl: () => proc });
  t.after(() => client.stop()); const starting = client.start(); assert.equal(client.ready, false);
  proc.stdout.write('{"event":"ready","version":2}\n'); await starting;
  const request = client.request('selection', '1', '2');
  const bytes = Buffer.from('{"id":"1","ok":true,"result":{"text":"中文"}}\n');
  const split = bytes.indexOf(Buffer.from('中文')) + 1;
  proc.stdout.write(bytes.subarray(0, split)); proc.stdout.write(bytes.subarray(split));
  assert.deepEqual(await request, { text: '中文' });
  await assert.rejects(client.request('paste', '1\nstop'), /参数/);
});
test('停止启动中的 helper 会结束握手等待，允许重新启动', async () => {
  const client = new WindowsNativeClient({ spawnImpl: child });
  const starting = client.start(); client.stop(); await assert.rejects(starting, /停止/);
  assert.equal(client.ready, false); assert.equal(client.starting, null);
});
test('helper 异常退出会拒绝未完成请求，不伪报粘贴成功', async t => {
  const proc = child(); const client = new WindowsNativeClient({ spawnImpl: () => proc }); t.after(() => client.stop());
  const start = client.start(); proc.stdout.write('{"event":"ready","version":2}\n'); await start;
  const injector = new NativeTextInjector(client); const paste = injector.paste({ hwnd: '1', pid: '2', selectionToken: '3' });
  proc.emit('close', 1); assert.equal(await paste, false); assert.equal(client.ready, false);
});
test('快捷键注册失败回滚新增组合，保留原绑定', async t => {
  const registered = new Map();
  const service = new ShortcutService({ platform: 'darwin', onAction() {}, shortcuts: { register(key, callback) { if (key === 'F4') return false; registered.set(key, callback); return true; }, unregister: key => registered.delete(key) } });
  t.after(() => service.stop()); await service.apply(dictate('F2'));
  await assert.rejects(service.apply([...dictate('F3'), { action: 'translate', shortcut: 'F4', enabled: true }]));
  assert.deepEqual([...registered.keys()], ['F2']); assert.equal(service.bindings[0].shortcut, 'F2');
});
test('Windows helper 未就绪时明确降级 F2，不改写用户绑定', async t => {
  const native = new EventEmitter(); native.start = async () => { throw new Error('missing'); }; native.stop = () => {};
  const service = new ShortcutService({ native, platform: 'win32', onAction() {}, shortcuts: { register: () => true, unregister() {} } });
  t.after(() => service.stop()); const status = await service.apply(dictate('RightAlt'), { allowFallback: true });
  assert.equal(status.phase, 'degraded'); assert.equal(status.effective, 'F2'); assert.equal(status.tested, false); assert.equal(service.bindings[0].shortcut, 'RightAlt');
});
test('左右修饰键与冲突按物理 VK 规范化', () => {
  assert.deepEqual(compileShortcut('RightAlt+RightShift'), { vk: 0xa1, modifiers: 16 });
  assert.deepEqual(compileShortcut('Control+Alt+Space'), { vk: 0x20, modifiers: 3 });
  assert.throws(() => normalizeBindings([...dictate('Ctrl+F2'), { action: 'edit', shortcut: 'Control+F2' }]), /同一/);
});
test('选区仅按令牌清理，旧 helper 的目标不能操作重启后的选区', async () => {
  const calls = [];
  const client = { instance: 2, request: async (...args) => calls.push(args) };
  const injector = new NativeTextInjector(client);
  await injector.releaseTarget({ nativeInstance: 1, selectionToken: '1' });
  assert.equal(await injector.paste({ nativeInstance: 1, hwnd: '1', pid: '2' }), false);
  assert.deepEqual(calls, []);
  await injector.releaseTarget({ nativeInstance: 2, selectionToken: '3' });
  assert.deepEqual(calls, [['selection-clear', '3']]);
});
test('旧版 helper（协议 1）握手被明确拒绝，不带着缺失的命令继续运行', async () => {
  const proc = child(); const client = new WindowsNativeClient({ spawnImpl: () => proc });
  client.on('fault', () => {});
  const start = client.start(); proc.stdout.write('{"event":"ready","version":1}\n');
  await assert.rejects(start, /版本不兼容/); assert.equal(client.ready, false);
});
test('问一下读取选区不产生令牌，也不触碰替换路径；窗口矩形只接受有效数值', async () => {
  const calls = [];
  const replies = { 'selection-read': { text: '只读网页文字', readOnly: true }, 'window-rect': { x: -8, y: 0, width: 1936, height: 1048 } };
  const client = { instance: 2, request: async (command, ...args) => { calls.push([command, ...args]); return replies[command]; } };
  const injector = new NativeTextInjector(client);
  const target = { nativeInstance: 2, hwnd: '100', pid: '200' };
  const selection = await injector.readSelection(target);
  assert.deepEqual(selection, { text: '只读网页文字', readOnly: true });
  assert.equal(Object.hasOwn(selection, 'token'), false);
  assert.deepEqual(await injector.windowRect(target), { x: -8, y: 0, width: 1936, height: 1048 });
  assert.deepEqual(calls, [['selection-read', '100', '200'], ['window-rect', '100', '200']]);
  await assert.rejects(injector.readSelection({ ...target, nativeInstance: 1 }), /已重启/);
  assert.equal(await injector.windowRect({ ...target, nativeInstance: 1 }), null);
  replies['window-rect'] = { x: 0, y: 0, width: 0, height: 10 };
  assert.equal(await injector.windowRect(target), null);
});
