'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('renderer 的 A 会话延迟结果不能接管或清除后来的 B 会话', async () => {
  const { createFlowOwnership } = await import('../src/recorder/lib/flow-ownership.mjs');
  const ownership = createFlowOwnership();
  const first = { sessionId: 'a', cancelled: false };
  const second = { sessionId: 'b', cancelled: false };
  const pending = deferred();
  const mutations = [];

  ownership.replace(first);
  const lateResult = pending.promise.then(() => {
    if (ownership.owns(first)) mutations.push('first-result');
    ownership.clear(first);
  });

  first.cancelled = true;
  ownership.replace(second);
  pending.resolve();
  await lateResult;

  assert.deepEqual(mutations, []);
  assert.equal(ownership.current(), second);
  assert.equal(ownership.owns(second), true);
});

test('预览身份同时绑定 sessionId 与 previewId', async () => {
  const { samePreviewIdentity } = await import('../src/recorder/lib/flow-ownership.mjs');
  const current = { sessionId: 'session-b', previewId: 'preview-2' };

  assert.equal(samePreviewIdentity(current, current), true);
  assert.equal(samePreviewIdentity(current, { sessionId: 'session-a', previewId: 'preview-2' }), false);
  assert.equal(samePreviewIdentity(current, { sessionId: 'session-b', previewId: 'preview-1' }), false);
  assert.equal(samePreviewIdentity(null, current), false);
});

test('保存回包晚于继续编辑时只推进基线，不覆盖新草稿', async () => {
  const { applySaveResponseState } = await import('../src/settings/lib/config-state.mjs');
  const current = { shortcut: 'F4', autoPaste: true };
  const baseline = { shortcut: 'F2', autoPaste: true };
  const submitted = { shortcut: 'F4' };
  const sent = { shortcut: 'F4' };
  const pending = deferred();

  const save = pending.promise.then((applied) => {
    applySaveResponseState({ submitted, sent, applied, current, baseline });
  });
  current.shortcut = 'F6';
  pending.resolve({ shortcut: 'F4' });
  await save;

  assert.equal(current.shortcut, 'F6');
  assert.equal(baseline.shortcut, 'F4');
});

test('保存规范化以原始提交快照判断所有权，并把规范值写回界面', async () => {
  const { applySaveResponseState } = await import('../src/settings/lib/config-state.mjs');
  const current = { llmApiKey: ' sk-test ', llmURL: '' };
  const baseline = { llmApiKey: '', llmURL: 'https://old.example/v1' };
  const submitted = { ...current };
  const sent = { llmApiKey: 'sk-test', llmURL: 'https://api.deepseek.com/v1' };

  applySaveResponseState({
    submitted,
    sent,
    applied: sent,
    current,
    baseline,
  });

  assert.deepEqual(current, sent);
  assert.deepEqual(baseline, sent);
});

test('外部配置合并保留本地脏字段，同时更新干净字段与远端基线', async () => {
  const { applyExternalPatchState } = await import('../src/settings/lib/config-state.mjs');
  const current = { shortcut: 'F6', autoPaste: true };
  const baseline = { shortcut: 'F4', autoPaste: true };

  const result = applyExternalPatchState({
    patch: { shortcut: 'F8', autoPaste: false, ignored: 'value' },
    current,
    baseline,
    editableKeys: ['shortcut', 'autoPaste'],
  });

  assert.equal(result.conflict, true);
  assert.deepEqual(current, { shortcut: 'F6', autoPaste: false });
  assert.deepEqual(baseline, { shortcut: 'F8', autoPaste: false });
  assert.equal(Object.hasOwn(current, 'ignored'), false);
});
