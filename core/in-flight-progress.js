'use strict';

/**
 * Coalesces concurrent operations by key while keeping every caller's progress
 * listener attached to the shared work.
 */
function createInFlightProgressRegistry() {
  const operations = new Map();

  function run(key, onProgress, operation) {
    const listener = typeof onProgress === 'function' ? onProgress : null;
    const existing = operations.get(key);
    if (existing) {
      if (listener) existing.listeners.add(listener);
      return existing.promise;
    }

    const entry = {
      listeners: new Set(listener ? [listener] : []),
      promise: null,
    };
    operations.set(key, entry);

    const emit = (progress) => {
      for (const callback of [...entry.listeners]) {
        try {
          callback(progress);
        } catch {
          // A renderer listener must not abort a shared model download.
        }
      }
    };

    // Start in a microtask so entry.promise is installed before an operation can
    // synchronously emit progress and re-enter the registry.
    const work = Promise.resolve().then(() => operation(emit));
    entry.promise = work.finally(() => {
      if (operations.get(key) === entry) operations.delete(key);
      entry.listeners.clear();
    });
    return entry.promise;
  }

  return Object.freeze({
    run,
    isRunning: (key) => operations.has(key),
  });
}

module.exports = { createInFlightProgressRegistry };
