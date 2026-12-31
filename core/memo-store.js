'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MEMO_TYPES = Object.freeze(['todo', 'event', 'note']);
const DEFAULT_LIMIT = 2000;
const MAX_TITLE_LENGTH = 120;
const MAX_CONTENT_LENGTH = 20000;
// 本地时间，不带时区：YYYY-MM-DD 或 YYYY-MM-DDTHH:mm
const DUE_PATTERN = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

function normalizeDue(value) {
  const due = String(value || '').trim().slice(0, 16);
  if (!DUE_PATTERN.test(due)) return '';
  const date = new Date(due.length === 10 ? `${due}T00:00` : due);
  return Number.isNaN(date.getTime()) ? '' : due;
}

function normalizeTags(value) {
  const seen = new Set();
  const tags = [];
  for (const item of Array.isArray(value) ? value : []) {
    const tag = String(item || '').trim().replace(/^#/, '').slice(0, 24);
    const key = tag.toLocaleLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= 8) break;
  }
  return tags;
}

function normalizeMemo(input) {
  const content = String(input?.content || '').trim().slice(0, MAX_CONTENT_LENGTH);
  const title = String(input?.title || '').trim().replace(/\s+/g, ' ').slice(0, MAX_TITLE_LENGTH)
    || content.split(/\r?\n/)[0].slice(0, 40);
  return {
    type: MEMO_TYPES.includes(input?.type) ? input.type : 'note',
    title,
    content,
    due: normalizeDue(input?.due),
    tags: normalizeTags(input?.tags),
  };
}

/**
 * “随口记”的本机存储。与历史记录分开保存；结构、原子写入与数量上限仿照 HistoryStore。
 * 损坏的文件会被改名保留而不是被覆盖，避免一次解析失败丢掉全部记录。
 */
class MemoStore {
  constructor({ filePath, limit = DEFAULT_LIMIT, now = () => new Date(), idFactory = () => crypto.randomUUID() }) {
    if (!filePath) throw new Error('MemoStore requires filePath');
    this.path = filePath;
    this.limit = Math.max(1, Math.round(Number(limit) || DEFAULT_LIMIT));
    this.now = now;
    this.idFactory = idFactory;
    this.entries = this._read();
  }

  _read() {
    if (!fs.existsSync(this.path)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.path, 'utf8'));
      if (!Array.isArray(parsed)) throw new Error('not an array');
      return parsed
        .filter((entry) => entry && typeof entry.id === 'string' && typeof entry.title === 'string')
        .slice(0, this.limit);
    } catch (error) {
      const quarantine = `${this.path}.corrupt-${this.now().getTime()}`;
      try { fs.renameSync(this.path, quarantine); } catch {}
      console.warn(`[MemoStore] 随口记文件损坏，已另存为 ${path.basename(quarantine)}: ${error.message}`);
      return [];
    }
  }

  _write() {
    fs.mkdirSync(path.dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.entries, null, 2), 'utf8');
    fs.renameSync(tmp, this.path);
  }

  list() {
    return this.entries.map((entry) => ({ ...entry, tags: [...(entry.tags || [])] }));
  }

  add(input) {
    const memo = normalizeMemo(input);
    if (!memo.content && !memo.title) return null;
    const timestamp = this.now().toISOString();
    const entry = {
      id: this.idFactory(),
      createdAt: timestamp,
      updatedAt: timestamp,
      ...memo,
      done: false,
      rawText: String(input?.rawText || '').trim().slice(0, MAX_CONTENT_LENGTH),
    };
    this.entries.unshift(entry);
    if (this.entries.length > this.limit) this.entries = this.entries.slice(0, this.limit);
    this._write();
    return { ...entry };
  }

  // 只接受白名单字段；没有任何有效改动时不写盘。
  update(id, patch) {
    const entry = this.entries.find((item) => item.id === id);
    if (!entry || !patch || typeof patch !== 'object') return null;
    const next = normalizeMemo({ ...entry, ...patch });
    if (!next.title && !next.content) return null;
    Object.assign(entry, next);
    if (typeof patch.done === 'boolean') entry.done = patch.done;
    entry.updatedAt = this.now().toISOString();
    this._write();
    return { ...entry };
  }

  delete(id) {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.id !== id);
    if (this.entries.length === before) return false;
    this._write();
    return true;
  }

  clear() {
    if (!this.entries.length && !fs.existsSync(this.path)) return;
    this.entries = [];
    this._write();
  }
}

module.exports = { MemoStore, MEMO_TYPES, normalizeMemo, normalizeDue };
