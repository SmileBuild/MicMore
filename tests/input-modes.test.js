'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BUILTIN_MODES,
  normalizeCustomModes,
  resolveEffectiveMode,
} = require('../core/input-modes');

test('内置表达模式完整且 ID 唯一', () => {
  assert.deepEqual(BUILTIN_MODES.map((mode) => mode.id), [
    'original', 'clean', 'concise', 'formal', 'chat', 'email', 'developer', 'prompt',
  ]);
  assert.equal(new Set(BUILTIN_MODES.map((mode) => mode.id)).size, BUILTIN_MODES.length);
});

test('自定义模式过滤空项、限制长度和数量', () => {
  const input = [
    { id: 'bad', name: '会议纪要', instruction: '只整理行动项' },
    { name: '', instruction: '无名称' },
    ...Array.from({ length: 10 }, (_, index) => ({ name: `模式${index}`, instruction: '保持原意' })),
  ];
  const modes = normalizeCustomModes(input);
  assert.equal(modes.length, 8);
  assert.match(modes[0].id, /^custom-/);
  assert.equal(modes.some((mode) => !mode.name || !mode.instruction), false);
});

test('自动应用模式仅对已知分类生效', () => {
  assert.equal(resolveEffectiveMode({ selectedModeId: 'clean', appCategory: 'chat', autoModeByApp: true }).id, 'chat');
  assert.equal(resolveEffectiveMode({ selectedModeId: 'concise', appCategory: 'browser', autoModeByApp: true }).id, 'concise');
  assert.equal(resolveEffectiveMode({ selectedModeId: 'formal', appCategory: 'chat', autoModeByApp: false }).id, 'formal');
});
