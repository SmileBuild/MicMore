'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('语音黄金集清单字段完整，ready 条目必须有真实非空文件', () => {
  const root = path.resolve(__dirname, '..');
  const cases = JSON.parse(fs.readFileSync(path.join(root, 'quality/audio-cases.json'), 'utf8'));
  assert.ok(cases.length >= 5);
  for (const item of cases) {
    assert.ok(item.id && item.language && item.scenario && item.prompt && item.fixture && item.status);
    if (item.status === 'ready') {
      assert.ok(fs.statSync(path.join(root, item.fixture)).size > 44, `${item.id} 缺少有效 WAV`);
    }
  }
});
