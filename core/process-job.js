'use strict';

class ProcessCancelledError extends Error {
  constructor(message = '处理已取消') {
    super(message);
    this.name = 'ProcessCancelledError';
  }
}

class ProcessJob {
  constructor(id = `${Date.now()}-${Math.random().toString(36).slice(2)}`) {
    this.id = id;
    this.cancelled = false;
    this.phase = 'created';
    this.controller = new AbortController();
  }

  cancel() {
    if (this.phase === 'pasting' || this.phase === 'done') return false;
    this.cancelled = true;
    this.controller.abort();
    return true;
  }

  get signal() { return this.controller.signal; }

  setPhase(phase) {
    this.ensureActive();
    this.phase = phase;
  }

  ensureActive() {
    if (this.cancelled) throw new ProcessCancelledError();
  }
}

module.exports = { ProcessJob, ProcessCancelledError };
