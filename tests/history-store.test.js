'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { HistoryStore } = require('../core/history-store');

function createStore(limit = 2) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-history-'));
  let tick = 0;
  return new HistoryStore({
    filePath: path.join(dir, 'history.json'),
    limit,
    now: () => new Date(`2026-07-15T00:00:0${tick++}.000Z`),
    idFactory: () => `id-${tick}`,
  });
}

test('历史按最新在前保存并裁剪最旧记录', () => {
  const store = createStore(2);
  store.add({ rawText: '一', finalText: '第一条' });
  store.add({ rawText: '二', finalText: '第二条' });
  store.add({ rawText: '三', finalText: '第三条' });
  assert.deepEqual(store.list().map((entry) => entry.finalText), ['第三条', '第二条']);
});

test('历史支持编辑、删除和清空且不接受空正文', () => {
  const store = createStore();
  assert.equal(store.add({ finalText: '   ' }), null);
  const entry = store.add({ rawText: '原文', finalText: '结果', polished: true });
  assert.equal(store.update(entry.id, '修订结果').finalText, '修订结果');
  assert.equal(store.delete(entry.id), true);
  assert.equal(store.delete(entry.id), false);
  store.add({ finalText: '再次添加' });
  store.clear();
  assert.deepEqual(store.list(), []);
});

test('损坏的历史文件不会阻止初始化', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-history-corrupt-'));
  const filePath = path.join(dir, 'history.json');
  fs.writeFileSync(filePath, '{broken');
  const store = new HistoryStore({ filePath });
  assert.deepEqual(store.list(), []);
});

test('历史保留问一下的操作类型，未知类型仍归为语音输入', () => {
  const store = createStore();
  assert.equal(store.add({ rawText: '上海明天天气', finalText: '多云', operation: 'ask' }).operation, 'ask');
  assert.equal(store.add({ finalText: 'x', operation: 'look' }).operation, 'dictate');
  // 随口记与朗读有自己的去向，不作为历史的操作类型。
  assert.equal(store.add({ finalText: 'y', operation: 'memo' }).operation, 'dictate');
  assert.equal(store.add({ finalText: 'z', operation: 'speak' }).operation, 'dictate');
});
