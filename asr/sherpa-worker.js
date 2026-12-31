'use strict';

const { parentPort } = require('worker_threads');
const { transcribeWithPaths, resetRecognizers } = require('./recognizer-core');

parentPort.on('message', (message) => {
  if (!message || message.type === 'reset') {
    resetRecognizers();
    return;
  }
  if (message.type !== 'transcribe') return;

  try {
    const text = transcribeWithPaths(message.audioBuffer, message.options);
    parentPort.postMessage({ id: message.id, ok: true, text });
  } catch (error) {
    parentPort.postMessage({
      id: message.id,
      ok: false,
      error: error && error.message ? error.message : String(error),
    });
  }
});
