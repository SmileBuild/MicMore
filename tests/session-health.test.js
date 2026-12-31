'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SessionHealth } = require('../core/session-health');

test('连续两次非正常退出会进入安全模式，正常退出后清零', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-health-'));
  const filePath = path.join(dir, 'health.json');
  const first = new SessionHealth({ filePath });
  assert.equal(first.start('1.0.0').safeMode, false);
  const second = new SessionHealth({ filePath });
  assert.equal(second.start('1.0.0').consecutiveUncleanStarts, 1);
  const third = new SessionHealth({ filePath });
  assert.equal(third.start('1.0.0').safeMode, true);
  third.markCleanExit();
  const fourth = new SessionHealth({ filePath });
  assert.equal(fourth.start('1.0.0').consecutiveUncleanStarts, 0);
});

test('更新成功启动并健康后清除待确认更新', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'micmore-update-health-'));
  const filePath = path.join(dir, 'health.json');
  const health = new SessionHealth({ filePath });
  health.start('1.0.0');
  health.notePendingUpdate({ fromVersion: '1.0.0', targetVersion: '1.1.0' });
  health.markCleanExit();
  const updated = new SessionHealth({ filePath });
  assert.equal(updated.start('1.1.0').updateApplied, true);
  updated.markHealthy();
  assert.equal(JSON.parse(fs.readFileSync(filePath, 'utf8')).pendingUpdate, null);
});
