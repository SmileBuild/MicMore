'use strict';

const crypto = require('crypto');

const TERMINAL_PHASES = new Set(['cancelled', 'completed']);
const PROCESS_PHASES = new Set(['processing', 'preview', 'delivering']);

class RecordingSessionError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RecordingSessionError';
    this.code = code;
  }
}

/**
 * Owns the single user-visible recording flow.
 *
 * Session identity is intentionally separate from ProcessJob identity: cancelling
 * an old async job may take a moment, while a newly-created recording must never
 * be cleared by that old job's finally block.
 */
class RecordingSessionCoordinator {
  constructor({ idFactory = () => crypto.randomUUID(), now = () => Date.now() } = {}) {
    this.idFactory = idFactory;
    this.now = now;
    this.active = null;
  }

  start({ targetPromise = null, targetFactory = null } = {}) {
    if (this.active && !TERMINAL_PHASES.has(this.active.phase)) {
      throw new RecordingSessionError('BUSY', '已有录音或处理任务正在进行');
    }
    const captureController = new AbortController();
    const session = {
      id: this.idFactory(),
      phase: 'recording',
      createdAt: this.now(),
      captureController,
      targetPromise: Promise.resolve(null),
      job: null,
    };
    try {
      const capture = typeof targetFactory === 'function'
        ? targetFactory(captureController.signal)
        : targetPromise;
      session.targetPromise = Promise.resolve(capture).catch(() => null);
    } catch {
      session.targetPromise = Promise.resolve(null);
    }
    this.active = session;
    return session;
  }

  get(id) {
    return this.active?.id === id ? this.active : null;
  }

  owns(session) {
    return !!session && this.active === session && this.active.id === session.id;
  }

  stop(id) {
    const session = this._require(id);
    if (session.phase !== 'recording') {
      throw new RecordingSessionError('STALE_SESSION', '录音会话已不再录音');
    }
    session.phase = 'awaiting-audio';
    return session;
  }

  beginProcessing(id, job) {
    const session = this._require(id);
    // Renderer-side duration/size limits may stop MediaRecorder without first
    // receiving a global-shortcut "stop", so a valid audio submission may
    // atomically close a still-recording session.
    if (!['recording', 'awaiting-audio'].includes(session.phase)) {
      throw new RecordingSessionError(
        PROCESS_PHASES.has(session.phase) ? 'BUSY' : 'STALE_SESSION',
        PROCESS_PHASES.has(session.phase) ? '音频正在处理中' : '录音会话已结束',
      );
    }
    if (session.job) {
      throw new RecordingSessionError('BUSY', '音频正在处理中');
    }
    session.phase = 'processing';
    session.job = job;
    return session;
  }

  setPhase(id, phase) {
    const session = this._require(id);
    if (!PROCESS_PHASES.has(session.phase) || !PROCESS_PHASES.has(phase)) {
      throw new RecordingSessionError('STALE_SESSION', '录音会话状态无效');
    }
    session.phase = phase;
    return session;
  }

  cancel(id = this.active?.id) {
    const session = this.get(id);
    if (!session) return null;
    try { session.captureController.abort(); } catch {}
    try { session.job?.cancel(); } catch {}
    session.phase = 'cancelled';
    if (this.active === session) this.active = null;
    return session;
  }

  finish(session) {
    if (!session) return false;
    try { session.captureController.abort(); } catch {}
    session.phase = 'completed';
    if (!this.owns(session)) return false;
    this.active = null;
    return true;
  }

  _require(id) {
    const session = this.get(id);
    if (!session) {
      throw new RecordingSessionError('STALE_SESSION', '录音会话已过期');
    }
    return session;
  }
}

module.exports = {
  RecordingSessionCoordinator,
  RecordingSessionError,
};
