'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ProcessJob, ProcessCancelledError } = require('../core/process-job');

test('任务取消后在下一个阶段边界停止', () => {
  const job = new ProcessJob('test-job');
  job.ensureActive();
  job.cancel();
  assert.equal(job.signal.aborted, true);
  assert.throws(() => job.ensureActive(), ProcessCancelledError);
});

test('进入粘贴阶段后不再报告可取消，避免结果已写入却显示取消', () => {
  const job = new ProcessJob('paste-job');
  job.setPhase('pasting');
  assert.equal(job.cancel(), false);
  assert.equal(job.cancelled, false);
});
