'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AudioInputError,
  MAX_AUDIO_BYTES,
  MAX_RECORDING_MS,
  validateRecorderAudio,
} = require('../core/audio-input');
const { encodePcm16Wav } = require('../core/wav-segments');

function arrayBufferOf(buffer) {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

function wavForSeconds(seconds, overrides = {}) {
  const format = {
    channels: 1,
    sampleRate: 16000,
    blockAlign: 2,
    ...overrides,
  };
  const frames = Math.round(format.sampleRate * seconds);
  return arrayBufferOf(encodePcm16Wav(Buffer.alloc(frames * format.blockAlign), format));
}

function hasCode(code) {
  return (error) => error instanceof AudioInputError && error.code === code;
}

test('只接受 16kHz 单声道 PCM16 WAV', () => {
  const result = validateRecorderAudio(wavForSeconds(1));
  assert.equal(result.wav.durationSeconds, 1);
  assert.throws(() => validateRecorderAudio(wavForSeconds(1, {
    channels: 2,
    blockAlign: 4,
  })), hasCode('INVALID_AUDIO'));
  assert.throws(() => validateRecorderAudio(wavForSeconds(1, {
    sampleRate: 48000,
  })), hasCode('INVALID_AUDIO'));
});

test('主进程拒绝过短、超过五分钟和超过 10MiB 的音频', () => {
  const maxSeconds = MAX_RECORDING_MS / 1000;
  assert.throws(() => validateRecorderAudio(wavForSeconds(0.05)), hasCode('AUDIO_TOO_SHORT'));
  assert.doesNotThrow(() => validateRecorderAudio(wavForSeconds(maxSeconds)));
  assert.throws(
    () => validateRecorderAudio(wavForSeconds(maxSeconds + (1 / 16000))),
    hasCode('AUDIO_TOO_LONG'),
  );
  assert.throws(
    () => validateRecorderAudio(new ArrayBuffer(MAX_AUDIO_BYTES + 1)),
    hasCode('AUDIO_TOO_LARGE'),
  );
});

test('拒绝非 ArrayBuffer、伪造 RIFF 长度和截断 WAV', () => {
  assert.throws(() => validateRecorderAudio(Buffer.alloc(100)), hasCode('INVALID_AUDIO'));
  const wav = Buffer.from(wavForSeconds(1));
  wav.writeUInt32LE(1, 4);
  assert.throws(() => validateRecorderAudio(arrayBufferOf(wav)), hasCode('INVALID_AUDIO'));
  assert.throws(
    () => validateRecorderAudio(arrayBufferOf(wav.subarray(0, 40))),
    hasCode('INVALID_AUDIO'),
  );

  const canonical = Buffer.from(wavForSeconds(1));
  const withTrailingChunk = Buffer.concat([canonical, Buffer.from('JUNK')]);
  withTrailingChunk.writeUInt32LE(withTrailingChunk.length - 8, 4);
  assert.throws(
    () => validateRecorderAudio(arrayBufferOf(withTrailingChunk)),
    hasCode('INVALID_AUDIO'),
  );
});
