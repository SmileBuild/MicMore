'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  RecordingSessionCoordinator,
  RecordingSessionError,
} = require('../core/recording-session');

test('录音会话以 UUID 身份拥有状态，旧会话 finally 不会清除新会话', () => {
  const ids = ['session-a', 'session-b'];
  const sessions = new RecordingSessionCoordinator({ idFactory: () => ids.shift() });
  const first = sessions.start();
  sessions.cancel(first.id);
  const second = sessions.start();

  assert.equal(sessions.finish(first), false);
  assert.equal(sessions.active, second);
  assert.equal(sessions.finish(second), true);
  assert.equal(sessions.active, null);
});

test('同一会话只允许绑定一个处理任务', () => {
  const sessions = new RecordingSessionCoordinator({ idFactory: () => 'session-a' });
  const session = sessions.start();
  sessions.stop(session.id);
  sessions.beginProcessing(session.id, { cancel() {} });

  assert.throws(
    () => sessions.beginProcessing(session.id, { cancel() {} }),
    (error) => error instanceof RecordingSessionError && error.code === 'BUSY',
  );
});

test('renderer 限制自动停止时允许从 recording 原子进入 processing', () => {
  const sessions = new RecordingSessionCoordinator({ idFactory: () => 'session-a' });
  const session = sessions.start();
  sessions.beginProcessing(session.id, { cancel() {} });
  assert.equal(session.phase, 'processing');
});

test('过期 session 不能提交音频或改变当前会话', () => {
  const sessions = new RecordingSessionCoordinator({ idFactory: () => 'session-b' });
  sessions.start();
  assert.throws(
    () => sessions.beginProcessing('session-a', { cancel() {} }),
    (error) => error instanceof RecordingSessionError && error.code === 'STALE_SESSION',
  );
  assert.equal(sessions.active.id, 'session-b');
});

test('取消或完成会话会中止该会话仍在执行的目标捕获', () => {
  const ids = ['session-a', 'session-b'];
  const sessions = new RecordingSessionCoordinator({ idFactory: () => ids.shift() });
  let firstSignal;
  let secondSignal;
  const first = sessions.start({
    targetFactory(signal) {
      firstSignal = signal;
      return new Promise(() => {});
    },
  });
  assert.equal(firstSignal.aborted, false);
  sessions.cancel(first.id);
  assert.equal(firstSignal.aborted, true);

  const second = sessions.start({
    targetFactory(signal) {
      secondSignal = signal;
      return null;
    },
  });
  sessions.finish(second);
  assert.equal(secondSignal.aborted, true);
});
