'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const {
  MacOSTextInjector,
  normalizeBundleId,
  normalizePid,
} = require('../platform/macos/text-injector');

test('macOS Bundle ID 与 PID 只接受安全格式', () => {
  assert.equal(normalizeBundleId(' com.apple.TextEdit\n'), 'com.apple.TextEdit');
  assert.equal(normalizeBundleId('com.apple.TextEdit; quit'), '');
  assert.equal(normalizePid('123'), '123');
  assert.equal(normalizePid('1; quit'), '0');
});

test('macOS 捕获返回不可变 Bundle ID+PID 快照', async () => {
  const spawnProcess = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.kill = () => {};
    process.nextTick(() => {
      child.stdout.end('com.apple.TextEdit|456|TextEdit\n');
      child.emit('close', 0);
    });
    return child;
  };
  const injector = new MacOSTextInjector({ spawnProcess, now: () => 321 });
  const target = await injector.captureTarget({ includeProcessName: true });
  assert.deepEqual(target, {
    platform: 'darwin',
    bundleId: 'com.apple.TextEdit',
    pid: '456',
    processName: 'TextEdit',
    capturedAt: 321,
  });
  assert.equal(Object.isFrozen(target), true);
});

test('macOS 粘贴把 Bundle ID 与 PID 作为参数传入并验证同一进程', async () => {
  let argumentsUsed = [];
  const spawnProcess = (_command, args) => {
    argumentsUsed = args;
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.kill = () => {};
    process.nextTick(() => {
      child.stdout.end('ok\n');
      child.emit('close', 0);
    });
    return child;
  };
  const injector = new MacOSTextInjector({ spawnProcess });
  assert.equal(await injector.paste({
    bundleId: 'com.apple.TextEdit',
    pid: '456',
  }), true);
  assert.deepEqual(argumentsUsed.slice(-3), ['com.apple.TextEdit', '456', 'v']);
  assert.match(argumentsUsed[1], /unix id of targetProcess/);
});

test('macOS 没有完整目标快照时不发送粘贴或撤销', async () => {
  let spawned = false;
  const injector = new MacOSTextInjector({ spawnProcess: () => { spawned = true; } });
  assert.equal(await injector.paste({ bundleId: 'com.apple.TextEdit' }), false);
  assert.equal(await injector.undo(null), false);
  assert.equal(spawned, false);
});
