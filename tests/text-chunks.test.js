'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { splitTextForPostProcess } = require('../core/text-chunks');

test('短文本不分段', () => {
  assert.deepEqual(splitTextForPostProcess(' 一段短文本。 ', 100), ['一段短文本。']);
});

test('长文本优先在句子边界分段并保持顺序', () => {
  const source = `${'甲'.repeat(70)}。${'乙'.repeat(70)}。${'丙'.repeat(70)}。`;
  const chunks = splitTextForPostProcess(source, 100);
  assert.equal(chunks.length, 3);
  assert.ok(chunks.every((chunk) => chunk.length <= 100));
  assert.equal(chunks.join(''), source);
});

test('没有自然边界时按上限硬切分', () => {
  const source = 'x'.repeat(205);
  assert.deepEqual(splitTextForPostProcess(source, 100).map((chunk) => chunk.length), [100, 100, 5]);
});
