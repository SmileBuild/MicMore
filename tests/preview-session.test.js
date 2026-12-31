'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PreviewSession } = require('../core/preview-session');

test('预览允许编辑后确认，且只结算一次', async () => {
  let shown = null;
  let closed = 0;
  const session = new PreviewSession({
    idFactory: () => 'preview-1',
    onShow: (payload) => { shown = payload; },
    onClose: () => { closed += 1; },
  });
  const pending = session.request({ sessionId: 'session-1', text: '原文' });

  assert.deepEqual(shown, {
    sessionId: 'session-1',
    previewId: 'preview-1',
    text: '原文',
  });
  assert.equal(session.active, true);
  assert.equal(session.settle({
    action: 'confirm',
    text: '编辑后',
    sessionId: 'session-1',
    previewId: 'preview-1',
  }), true);
  assert.equal(session.settle({
    action: 'cancel',
    sessionId: 'session-1',
    previewId: 'preview-1',
  }), false);
  assert.deepEqual(await pending, {
    action: 'confirm',
    text: '编辑后',
    sessionId: 'session-1',
    previewId: 'preview-1',
  });
  assert.equal(session.active, false);
  assert.equal(closed, 1);
});

test('新预览会取消尚未结束的旧预览', async () => {
  const ids = ['preview-1', 'preview-2'];
  const session = new PreviewSession({ idFactory: () => ids.shift() });
  const first = session.request({ sessionId: 'session-1', text: '第一条' });
  const second = session.request({ sessionId: 'session-2', text: '第二条' });

  assert.deepEqual(await first, {
    action: 'cancel',
    reason: 'replaced',
    sessionId: 'session-1',
    previewId: 'preview-1',
  });
  session.settle({
    action: 'cancel',
    reason: 'user',
    sessionId: 'session-2',
    previewId: 'preview-2',
  });
  assert.deepEqual(await second, {
    action: 'cancel',
    reason: 'user',
    sessionId: 'session-2',
    previewId: 'preview-2',
  });
});

test('预览超时后自动取消', async () => {
  const session = new PreviewSession({
    timeoutMs: 5,
    idFactory: () => 'preview-1',
  });
  const result = await session.request({ sessionId: 'session-1', text: '等待确认' });
  assert.deepEqual(result, {
    action: 'cancel',
    reason: 'timeout',
    sessionId: 'session-1',
    previewId: 'preview-1',
  });
  assert.equal(session.active, false);
});

test('旧 sessionId 或 previewId 不能确认当前预览', async () => {
  const session = new PreviewSession({ idFactory: () => 'preview-current' });
  const pending = session.request({ sessionId: 'session-current', text: '正文' });

  assert.equal(session.settle({
    action: 'confirm',
    text: '错误确认',
    sessionId: 'session-old',
    previewId: 'preview-current',
  }), false);
  assert.equal(session.settle({
    action: 'confirm',
    text: '错误确认',
    sessionId: 'session-current',
    previewId: 'preview-old',
  }), false);
  assert.equal(session.active, true);

  session.settle({
    action: 'cancel',
    reason: 'user',
    sessionId: 'session-current',
    previewId: 'preview-current',
  });
  assert.equal((await pending).action, 'cancel');
});
