'use strict';

const fs = require('fs');
const path = require('path');

/**
 * 小型 JSON store：原子写入、批量更新、显式 flush。
 * 不依赖 Electron，便于单测和后续迁移到其他桌面运行时。
 */
class SimpleStore {
  constructor({ filePath, defaults = {} }) {
    if (!filePath) throw new Error('SimpleStore requires filePath');
    this.path = filePath;
    this.defaults = { ...defaults };
    this._data = { ...defaults, ...this._read() };
    this._writeDebounceTimer = null;
  }

  _read() {
    try {
      if (!fs.existsSync(this.path)) return {};
      return JSON.parse(fs.readFileSync(this.path, 'utf8'));
    } catch (error) {
      console.warn(`[SimpleStore] 读取失败，使用默认值: ${error.message}`);
      return {};
    }
  }

  _writeNow(throwOnError = false) {
    if (this._writeDebounceTimer) {
      clearTimeout(this._writeDebounceTimer);
      this._writeDebounceTimer = null;
    }

    try {
      fs.mkdirSync(path.dirname(this.path), { recursive: true });
      const tmp = `${this.path}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this._data, null, 2), 'utf8');
      fs.renameSync(tmp, this.path);
    } catch (error) {
      console.error(`[SimpleStore] 写入失败: ${error.message}`);
      if (throwOnError) throw error;
    }
  }

  _writeDebounced() {
    if (this._writeDebounceTimer) clearTimeout(this._writeDebounceTimer);
    this._writeDebounceTimer = setTimeout(() => this._writeNow(), 80);
  }

  get(key) {
    return this._data[key];
  }

  set(key, value) {
    this._data[key] = value;
    this._writeDebounced();
  }

  setMany(values) {
    Object.assign(this._data, values || {});
    this._writeDebounced();
  }

  delete(key) {
    if (!Object.prototype.hasOwnProperty.call(this._data, key)) return;
    delete this._data[key];
    this._writeDebounced();
  }

  flush() {
    this._writeNow(true);
  }

  get store() {
    return { ...this._data };
  }
}

module.exports = { SimpleStore };
