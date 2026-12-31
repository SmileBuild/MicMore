'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const VOICE_ACTIONS = require('./voice-actions.json');

// 朗读与随口记不产生历史记录（随口记有自己的存储）。
const HISTORY_OPERATIONS = new Set(
  VOICE_ACTIONS.filter((action) => action.history !== false).map((action) => action.operation),
);
const DEFAULT_LIMIT = 50;
const MAX_TEXT_LENGTH = 20000;

function normalizeLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(500, Math.round(parsed)));
}

function normalizeText(value) {
  return String(value || '').trim().slice(0, MAX_TEXT_LENGTH);
}

class HistoryStore {
  constructor({ filePath, limit = DEFAULT_LIMIT, now = () => new Date(), idFactory = () => crypto.randomUUID() }) {
    if (!filePath) throw new Error('HistoryStore requires filePath');
    this.path = filePath;
    this.limit = normalizeLimit(limit);
    this.now = now;
    this.idFactory = idFactory;
    this.entries = this._read();
    this._trim();
  }

  _read() {
    try {
      if (!fs.existsSync(this.path)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.path, 'utf8'));
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((entry) => entry && typeof entry.id === 'string' && typeof entry.finalText === 'string');
    } catch (error) {
      console.warn(`[HistoryStore] 历史文件损坏，已忽略: ${error.message}`);
      return [];
    }
  }

  _write() {
    fs.mkdirSync(path.dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.entries, null, 2), 'utf8');
    fs.renameSync(tmp, this.path);
  }

  _trim() {
    if (this.entries.length <= this.limit) return false;
    this.entries = this.entries.slice(0, this.limit);
    return true;
  }

  setLimit(value) {
    this.limit = normalizeLimit(value);
    if (this._trim()) this._write();
  }

  add(input) {
    const finalText = normalizeText(input && input.finalText);
    if (!finalText) return null;
    const timestamp = this.now().toISOString();
    const entry = {
      id: this.idFactory(),
      createdAt: timestamp,
      updatedAt: timestamp,
      rawText: normalizeText(input.rawText),
      operation: HISTORY_OPERATIONS.has(input.operation) ? input.operation : 'dictate',
      language: String(input.language || '').slice(0, 20),
      finalText,
      polished: !!input.polished,
      asrBackend: String(input.asrBackend || ''),
      llmBackend: String(input.llmBackend || ''),
      autoPaste: !!input.autoPaste,
      pasteSucceeded: input.pasteSucceeded === true,
      inputMode: String(input.inputMode || 'clean'),
      appCategory: String(input.appCategory || 'unknown'),
    };
    this.entries.unshift(entry);
    this._trim();
    this._write();
    return { ...entry };
  }

  list() {
    return this.entries.map((entry) => ({ operation: 'dictate', language: '', ...entry }));
  }

  prune(days) {
    if (!days) return;
    const cutoff = this.now().getTime() - days * 86400000;
    const remaining = this.entries.filter(entry => Date.parse(entry.createdAt) >= cutoff);
    if (remaining.length !== this.entries.length) { this.entries = remaining; this._write(); }
  }

  update(id, finalText) {
    const entry = this.entries.find((item) => item.id === id);
    const nextText = normalizeText(finalText);
    if (!entry || !nextText) return null;
    entry.finalText = nextText;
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

module.exports = {
  HistoryStore,
  normalizeLimit,
  normalizeText,
};
