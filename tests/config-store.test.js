'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ConfigStore } = require('../core/config-store');

const fakeSafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(`encrypted:${value}`, 'utf8'),
  decryptString: (value) => value.toString('utf8').replace(/^encrypted:/, ''),
};

test('API Key 从普通配置迁移并以密文单独保存', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-config-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ llmApiKey: 'sk-secret' }));

  const store = new ConfigStore({ userDataPath: dir, safeStorage: fakeSafeStorage });
  assert.equal(store.get('llmApiKey'), 'sk-secret');
  assert.equal(store.store.securityMode, 'encrypted');
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), /sk-secret/);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'secrets.json'), 'utf8'), /sk-secret/);
});

test('旧用户升级保留快捷键、模式、密钥、引导和历史，备份只写一次', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-migrate-'));
  const old = { shortcut: 'F4', recordingMode: 'push-to-talk', customVocabulary: 'micmore\n术语', llmApiKey: 'legacy-key', onboardingCompleted: true, historyEnabled: true };
  const file = path.join(dir, 'config.json'); fs.writeFileSync(file, JSON.stringify(old));
  const store = new ConfigStore({ userDataPath: dir, safeStorage: fakeSafeStorage });
  assert.equal(store.get('shortcut'), 'F4'); assert.equal(store.get('llmApiKey'), 'legacy-key');
  assert.equal(store.get('onboardingCompleted'), true); assert.equal(store.get('historyEnabled'), true);
  assert.deepEqual(store.get('shortcutBindings')[0], { action: 'dictate', shortcut: 'F4', mode: 'hold', enabled: true, consume: true });
  assert.equal(store.get('dictionary').length, 2); assert.equal(store.get('configSchemaVersion'), 2);
  const backup = fs.readFileSync(`${file}.pre-v2.bak`, 'utf8');
  const { llmApiKey, ...nonSecret } = old;
  assert.deepEqual(JSON.parse(backup), nonSecret); assert.ok(!backup.includes(llmApiKey));
  new ConfigStore({ userDataPath: dir, safeStorage: fakeSafeStorage });
  assert.equal(fs.readFileSync(`${file}.pre-v2.bak`, 'utf8'), backup);
});
test('不兼容旧快捷键不阻断启动，也不覆盖原快捷键', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-legacy-key-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ shortcut: 'LegacyUnknownKey' }));
  const store = new ConfigStore({ userDataPath: dir, safeStorage: fakeSafeStorage });
  assert.equal(store.get('shortcut'), 'LegacyUnknownKey'); assert.deepEqual(store.get('shortcutBindings'), []);
});
test('落盘失败必须回报错误并回滚内存配置', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-write-fail-'));
  const store = new ConfigStore({ userDataPath: dir, safeStorage: fakeSafeStorage });
  const before = store.get('language'); const original = store.config.flush.bind(store.config);
  store.config.flush = () => { throw new Error('disk full'); };
  assert.throws(() => store.commit({ language: 'ja' }), /disk full/);
  assert.equal(store.get('language'), before);
  store.config.flush = original; store.flush();
});

for (const storage of [
  undefined,
  { isEncryptionAvailable: () => false },
  { ...fakeSafeStorage, getSelectedStorageBackend: () => 'basic_text' },
  { isEncryptionAvailable: () => { throw new Error('locked'); } },
]) {
  test('安全存储不可用时只在当前进程保留密钥', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-session-'));
    const store = new ConfigStore({ userDataPath: dir, safeStorage: storage });
    assert.equal(store.securityMode, 'unavailable');
    store.commit({ asrApiKey: 'audio-example', llmApiKey: 'language-example' });
    assert.equal(store.store.llmApiKey, 'language-example');
    assert.equal(store.get('asrApiKey'), 'audio-example');
    for (const name of ['config.json', 'secrets.json']) {
      const contents = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      assert.ok(!contents.llmApiKey && !contents.asrApiKey);
    }
    const next = new ConfigStore({ userDataPath: dir, safeStorage: storage });
    assert.equal(next.store.llmApiKey, '');
    assert.equal(next.store.asrApiKey, '');
  });
}

test('迁移旧的独立密钥文件时移除非加密记录', () => {
  for (const safeStorage of [undefined, fakeSafeStorage]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-secrets-'));
    const file = path.join(dir, 'secrets.json');
    const legacy = 'plain:' + Buffer.from('demo-key').toString('base64');
    fs.writeFileSync(file, JSON.stringify({ llmApiKey: legacy }));
    const store = new ConfigStore({ userDataPath: dir, safeStorage });
    assert.equal(store.get('llmApiKey'), 'demo-key');
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /plain:/);
    const reopened = new ConfigStore({ userDataPath: dir, safeStorage });
    assert.equal(reopened.get('llmApiKey'), safeStorage ? 'demo-key' : '');
  }
});

test('写入失败后保留之前的密文，即使目前无法解密', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-rollback-'));
  const store = new ConfigStore({ userDataPath: dir, safeStorage: fakeSafeStorage });
  store.commit({ llmApiKey: 'original' });
  store.safeStorage = undefined;
  store.config.flush = () => { throw new Error('disk full'); };
  assert.throws(() => store.commit({ llmApiKey: 'replacement' }), /disk full/);
  assert.equal(store.get('llmApiKey'), '');
  const next = new ConfigStore({ userDataPath: dir, safeStorage: fakeSafeStorage });
  assert.equal(next.get('llmApiKey'), 'original');
});
