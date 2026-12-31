'use strict';

const path = require('path');
const fs = require('fs');
const { normalizeDictionary } = require('./voice-operations');
const { bindingsFromConfig } = require('./shortcut-bindings');
const { SimpleStore } = require('./simple-store');
const { DEFAULT_CONFIG, SECRET_KEYS } = require('./config');

/**
 * 把普通配置与密钥分开持久化。
 * 只有系统安全存储可用时才将密钥写入磁盘，其他情况只在当前进程中保存。
 */
class ConfigStore {
  constructor({ userDataPath, safeStorage }) {
    this.safeStorage = safeStorage;
    this.sessionSecrets = new Map();
    const configPath = path.join(userDataPath, 'config.json');
    let previous = null;
    try { previous = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch {}
    this.config = new SimpleStore({
      filePath: path.join(userDataPath, 'config.json'),
      defaults: DEFAULT_CONFIG,
    });
    this.secrets = new SimpleStore({
      filePath: path.join(userDataPath, 'secrets.json'),
      defaults: {},
    });
    if (previous && previous.configSchemaVersion !== 2) {
      const backup = { ...previous };
      for (const key of SECRET_KEYS) delete backup[key];
      try { fs.writeFileSync(`${configPath}.pre-v2.bak`, JSON.stringify(backup, null, 2), { encoding: 'utf8', flag: 'wx', mode: 0o600 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      this.config.set('dictionary', normalizeDictionary(previous.customVocabulary || ''));
      // Preserve unusual legacy accelerators even when the new native mapper
      // cannot compile them. Startup can expose a temporary F2 fallback.
      try { this.config.set('shortcutBindings', bindingsFromConfig(previous)); }
      catch { this.config.set('shortcutBindings', []); }
      this.config.set('configSchemaVersion', 2);
    }
    this._migratePlaintextSecrets();
  }

  get securityMode() {
    try {
      if (!this.safeStorage?.isEncryptionAvailable()) return 'unavailable';
      if (this.safeStorage.getSelectedStorageBackend?.() === 'basic_text') return 'unavailable';
      return 'encrypted';
    } catch {
      return 'unavailable';
    }
  }

  _encrypt(value) {
    const text = String(value || '');
    if (!text) return '';
    return `safe:${this.safeStorage.encryptString(text).toString('base64')}`;
  }

  _decrypt(value) {
    const stored = String(value || '');
    if (!stored) return '';
    try {
      if (stored.startsWith('safe:') && this.securityMode === 'encrypted') {
        return this.safeStorage.decryptString(Buffer.from(stored.slice(5), 'base64'));
      }
      if (stored.startsWith('plain:')) {
        return Buffer.from(stored.slice(6), 'base64').toString('utf8');
      }
    } catch {
      console.warn('[ConfigStore] 密钥解密失败');
      return '';
    }
    return '';
  }

  _migratePlaintextSecrets() {
    for (const key of SECRET_KEYS) {
      const legacy = this.config.get(key);
      const stored = this.secrets.get(key);
      if (typeof stored === 'string' && stored.startsWith('plain:')) {
        this.set(key, this._decrypt(stored));
      } else if (legacy && !stored) {
        this.set(key, legacy);
      }
      this.config.delete(key);
    }
    this.flush();
  }

  get(key) {
    if (SECRET_KEYS.includes(key)) return this.sessionSecrets.get(key) ?? this._decrypt(this.secrets.get(key));
    return this.config.get(key);
  }

  set(key, value) {
    if (!SECRET_KEYS.includes(key)) return this.config.set(key, value);
    if (value && this.securityMode === 'encrypted') {
      this.secrets.set(key, this._encrypt(value));
      this.sessionSecrets.delete(key);
    } else {
      this.secrets.delete(key);
      if (value) this.sessionSecrets.set(key, String(value));
      else this.sessionSecrets.delete(key);
    }
  }

  setMany(values) {
    for (const [key, value] of Object.entries(values || {})) this.set(key, value);
  }

  commit(values) {
    const config = this.config.store;
    const secrets = this.secrets.store;
    const session = new Map(this.sessionSecrets);
    try { this.setMany(values); this.flush(); }
    catch (error) {
      for (const key of Object.keys(values)) {
        const secret = SECRET_KEYS.includes(key);
        const store = secret ? this.secrets : this.config;
        const snapshot = secret ? secrets : config;
        if (Object.hasOwn(snapshot, key)) store.set(key, snapshot[key]);
        else store.delete(key);
      }
      this.sessionSecrets = session;
      try { this.flush(); } catch {}
      throw error;
    }
  }

  flush() {
    // Persist encryption before removing a legacy plaintext key from config.
    this.secrets.flush();
    this.config.flush();
  }

  get store() {
    const values = this.config.store;
    for (const key of SECRET_KEYS) values[key] = this.get(key);
    values.securityMode = this.securityMode;
    return values;
  }
}

module.exports = { ConfigStore };
