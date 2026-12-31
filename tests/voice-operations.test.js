'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeDictionary, applyDictionary, normalizeAppRules } = require('../core/voice-operations');
const { runAdvancedOperation } = require('../core/voice-operation-runner');
const { ProcessJob, ProcessCancelledError } = require('../core/process-job');
const { postProcess } = require('../llm/cloud');

test('词典迁移、显式别名、拉丁词边界和单次替换', () => {
  assert.deepEqual(normalizeDictionary(' micmore\n\nmicmore\n术语 '), [{ word: 'micmore', aliases: [] }, { word: '术语', aliases: [] }]);
  const rows = [{ word: 'MicMore', aliases: ['mic more', 'MM'] }, { word: 'Another', aliases: ['MicMore'] }];
  assert.equal(applyDictionary('mic more / MM / AMMA / MicMore', rows), 'MicMore / MicMore / AMMA / Another');
  assert.equal(applyDictionary('项目名称', [{ word: '项目明称' }]), '项目名称');
  assert.deepEqual(normalizeAppRules([{ app: 'Code.exe', mode: 'clean' }, { app: 'code', mode: 'original' }]), [{ app: 'code', mode: 'clean' }]);
});
test('翻译失败仅允许显式重试，不交付识别原文', async () => {
  let calls = 0;
  const result = await runAdvancedOperation({ operation: 'translate', text: '你好', rawText: '你好', cfg: { llmBackend: 'local', translationTarget: 'en' }, ensureActive() {},
    generate: async () => { if (++calls === 1) throw new Error('offline'); return 'Hello'; },
    recover: async payload => { assert.equal(payload.text, ''); assert.equal(payload.rawText, '你好'); assert.equal(payload.autoPaste, false); return { action: 'retry' }; },
  });
  assert.equal(result, 'Hello'); assert.equal(calls, 2);
});
test('取消中的 AI 回包不会触发恢复预览或返回可交付正文', async () => {
  const job = new ProcessJob();
  await assert.rejects(runAdvancedOperation({ operation: 'translate', text: '你好', cfg: { llmBackend: 'local', translationTarget: 'en' }, ensureActive: () => job.ensureActive(),
    generate: async () => { job.cancel(); return 'Hello'; }, recover: () => assert.fail('取消后不应显示重试'),
  }), ProcessCancelledError);
});
test('语音编辑必须取得选区，并把编辑要求与原文分开传递', async () => {
  const args = { operation: 'edit', text: '变得简洁', rawText: '变得简洁', cfg: { llmBackend: 'local' }, ensureActive() {}, recover: async () => ({ action: 'cancel' }) };
  await assert.rejects(runAdvancedOperation({ ...args, generate: () => assert.fail() }), /选区/);
  const result = await runAdvancedOperation({ ...args, selection: { text: '原始文字' }, generate: async input => { assert.deepEqual(JSON.parse(input), { source: '原始文字', instruction: '变得简洁' }); return '简洁文字'; } });
  assert.equal(result, '简洁文字');
});
test('云端输出截断和服务失败不返回原文或泄漏服务错误正文', async () => {
  const cfg = { llmURL: 'https://example.test/v1', llmApiKey: 'secret', llmModel: 'test' };
  await assert.rejects(postProcess('原文', cfg, null, 'prompt', async () => ({ ok: true, json: async () => ({ choices: [{ finish_reason: 'length', message: { content: 'half' } }] }) })), /长度上限/);
  await assert.rejects(postProcess('原文', cfg, null, 'prompt', async () => ({ ok: false, status: 401, text: () => assert.fail('禁止读取可能包含敏感信息的服务错误正文') })), error => !error.message.includes('secret') && /401/.test(error.message));
});
