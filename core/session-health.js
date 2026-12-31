'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class SessionHealth {
  constructor({ filePath, now = () => new Date(), safeModeThreshold = 2 }) {
    this.path = filePath;
    this.now = now;
    this.safeModeThreshold = safeModeThreshold;
    this.data = this._read();
    this.status = null;
  }

  _read() {
    try {
      return JSON.parse(fs.readFileSync(this.path, 'utf8'));
    } catch {
      return { consecutiveUncleanStarts: 0, current: null, pendingUpdate: null };
    }
  }

  _write() {
    try {
      fs.mkdirSync(path.dirname(this.path), { recursive: true });
      const temporary = `${this.path}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(temporary, this.path);
    } catch (error) {
      console.warn(`[SessionHealth] 写入失败: ${error.message}`);
    }
  }

  start(version) {
    const previous = this.data.current;
    const recoveredFromUncleanExit = !!previous && previous.cleanExit !== true;
    this.data.consecutiveUncleanStarts = recoveredFromUncleanExit
      ? Number(this.data.consecutiveUncleanStarts || 0) + 1
      : 0;
    const updateApplied = !!this.data.pendingUpdate
      && this.data.pendingUpdate.targetVersion === String(version);
    const safeMode = this.data.consecutiveUncleanStarts >= this.safeModeThreshold;
    this.data.current = {
      id: crypto.randomUUID(),
      version: String(version || ''),
      startedAt: this.now().toISOString(),
      healthyAt: null,
      cleanExit: false,
    };
    this.status = {
      recoveredFromUncleanExit,
      consecutiveUncleanStarts: this.data.consecutiveUncleanStarts,
      safeMode,
      updateApplied,
      pendingUpdate: this.data.pendingUpdate,
    };
    this._write();
    return { ...this.status };
  }

  markHealthy() {
    if (!this.data.current) return;
    this.data.current.healthyAt = this.now().toISOString();
    if (this.status?.updateApplied) this.data.pendingUpdate = null;
    this._write();
  }

  markCleanExit() {
    if (!this.data.current) return;
    this.data.current.cleanExit = true;
    this.data.current.endedAt = this.now().toISOString();
    this.data.consecutiveUncleanStarts = 0;
    this._write();
  }

  notePendingUpdate({ fromVersion, targetVersion }) {
    this.data.pendingUpdate = {
      fromVersion: String(fromVersion || ''),
      targetVersion: String(targetVersion || ''),
      requestedAt: this.now().toISOString(),
    };
    this._write();
  }

  clearRecoveryState() {
    this.data.consecutiveUncleanStarts = 0;
    if (this.status) {
      this.status.consecutiveUncleanStarts = 0;
      this.status.safeMode = false;
    }
    this._write();
  }
}

module.exports = { SessionHealth };
