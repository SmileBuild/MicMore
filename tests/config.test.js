'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_CONFIG,
  shouldShowOnboarding,
  needsAsrServiceUrl,
  normalizeConfigPatch,
  normalizeOnboardingPatch,
} = require('../core/config');

test('新安装默认只识别，已有用户显式润色配置不被重写', () => {
  assert.equal(DEFAULT_CONFIG.enablePostProcess, false);
  assert.deepEqual(normalizeConfigPatch({ enablePostProcess: true }), {
    enablePostProcess: true,
  });
});

test('首次启动仅由 onboardingCompleted 决定，不依赖云端 Key', () => {
  assert.equal(shouldShowOnboarding({ onboardingCompleted: false, llmApiKey: 'sk-test' }), true);
  assert.equal(shouldShowOnboarding({ onboardingCompleted: true, llmApiKey: '' }), false);
});

test('跳过或完成引导都会强制持久化完成状态', () => {
  assert.equal(normalizeOnboardingPatch({ onboardingCompleted: false }).onboardingCompleted, true);
  assert.deepEqual(normalizeOnboardingPatch({ unexpected: 'ignored' }), {
    onboardingCompleted: true,
  });
});

test('右 Alt 快捷键标识会规范为主进程原生监听格式', () => {
  assert.equal(normalizeConfigPatch({ shortcut: ' rightalt ' }).shortcut, 'RightAlt');
});

test('本地 sherpa 不要求服务地址，远端后端需要', () => {
  assert.equal(needsAsrServiceUrl({ asrBackend: 'sherpa', asrURL: '' }), false);
  assert.equal(needsAsrServiceUrl({ asrBackend: 'openai', asrURL: '' }), true);
});

test('配置补丁过滤未知字段并规范 whisper.cpp 地址', () => {
  assert.deepEqual(normalizeConfigPatch({
    asrBackend: 'whispercpp',
    asrURL: 'http://127.0.0.1:8081/',
    unexpected: 'ignored',
  }), {
    asrBackend: 'whispercpp',
    asrURL: 'http://127.0.0.1:8081/inference',
  });
});

test('连接测试与持久化共用字符串去空格规范', () => {
  assert.deepEqual(normalizeConfigPatch({
    llmApiKey: '  sk-test  ',
    llmURL: '  https://api.example.test/v1  ',
    asrModel: '  whisper-1  ',
  }), {
    llmApiKey: 'sk-test',
    llmURL: 'https://api.example.test/v1',
    asrModel: 'whisper-1',
  });
});

test('历史上限和录音模式只接受产品支持的值', () => {
  assert.deepEqual(normalizeConfigPatch({ recordingMode: 'invalid', historyLimit: 999 }), {
    recordingMode: 'toggle',
    historyLimit: 50,
  });
  assert.deepEqual(normalizeConfigPatch({ recordingMode: 'push-to-talk', historyLimit: 100 }), {
    recordingMode: 'push-to-talk',
    historyLimit: 100,
  });
});

test('配置保存时规范化用户词汇表', () => {
  assert.equal(normalizeConfigPatch({ customVocabulary: 'micmore\n\nMICMORE\n DeepSeek ' }).customVocabulary, 'micmore\nDeepSeek');
});

test('配置保存时限制自定义模式并校验当前模式 ID', () => {
  const result = normalizeConfigPatch({
    inputMode: '../unsafe',
    customModes: [{ name: '纪要', instruction: '只保留行动项' }],
  });
  assert.equal(result.inputMode, 'clean');
  assert.equal(result.customModes.length, 1);
  assert.match(result.customModes[0].id, /^custom-/);
});

test('发布通道只允许 stable、beta 与 alpha', () => {
  assert.equal(normalizeConfigPatch({ updateChannel: 'alpha' }).updateChannel, 'alpha');
  assert.equal(normalizeConfigPatch({ updateChannel: 'beta' }).updateChannel, 'beta');
  assert.equal(normalizeConfigPatch({ updateChannel: 'nightly' }).updateChannel, 'stable');
});
