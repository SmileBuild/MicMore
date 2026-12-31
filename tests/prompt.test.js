'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeVocabulary, buildSystemPrompt } = require('../core/prompt');

test('词汇表去空行、去重并保留标准写法', () => {
  assert.deepEqual(normalizeVocabulary('micmore\n\n DeepSeek \nMICMORE\n语音键盘'), [
    'micmore', 'DeepSeek', '语音键盘',
  ]);
});

test('词汇表作为拼写约束加入提示词但不改变基础任务', () => {
  const prompt = buildSystemPrompt('MicMore');
  assert.match(prompt, /严格保持原意/);
  assert.match(prompt, /- MicMore/);
  assert.match(prompt, /不要为了使用词汇而改变原意/);
});

test('表达模式与抽象应用类型加入提示词且系统不变量最后重申', () => {
  const prompt = buildSystemPrompt({
    vocabulary: 'micmore',
    mode: { id: 'formal', name: '正式表达', instruction: '使用专业书面语' },
    appCategory: 'email',
  });
  assert.match(prompt, /当前表达模式：正式表达/);
  assert.match(prompt, /目标应用类型：邮件/);
  assert.match(prompt, /最高优先级约束：严格保持用户事实与意图/);
  assert.doesNotMatch(prompt, /窗口标题|进程名/);
});
