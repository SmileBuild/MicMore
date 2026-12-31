'use strict';

const { parsePcm16Wav } = require('./wav-segments');

const MAX_RECORDING_MS = 5 * 60 * 1000;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MIN_RECORDING_SECONDS = 0.1;

class AudioInputError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AudioInputError';
    this.code = code;
  }
}

function validateRecorderAudio(audio) {
  if (!(audio instanceof ArrayBuffer)) {
    throw new AudioInputError('INVALID_AUDIO', '音频数据格式无效');
  }
  if (audio.byteLength > MAX_AUDIO_BYTES) {
    throw new AudioInputError('AUDIO_TOO_LARGE', '录音数据超过 10 MiB 限制');
  }

  const buffer = Buffer.from(audio);
  if (buffer.length < 12 || buffer.readUInt32LE(4) + 8 !== buffer.length) {
    throw new AudioInputError('INVALID_AUDIO', 'WAV 文件长度无效');
  }

  let wav;
  try {
    wav = parsePcm16Wav(buffer);
  } catch (error) {
    throw new AudioInputError('INVALID_AUDIO', error.message || '音频不是合法的 WAV');
  }

  if (wav.audioFormat !== 1
    || wav.bitsPerSample !== 16
    || wav.channels !== 1
    || wav.sampleRate !== 16000
    || wav.blockAlign !== 2
    || wav.byteRate !== 32000) {
    throw new AudioInputError('INVALID_AUDIO', '录音必须是 16 kHz 单声道 PCM 16-bit WAV');
  }
  // The recorder bridge emits the canonical 44-byte PCM WAV layout. Requiring
  // that exact layout rejects polyglot/trailing-chunk payloads before they reach
  // native ASR decoders.
  if (buffer.toString('ascii', 12, 16) !== 'fmt '
    || buffer.readUInt32LE(16) !== 16
    || buffer.toString('ascii', 36, 40) !== 'data'
    || wav.dataOffset !== 44
    || wav.dataLength !== buffer.length - 44
    || wav.dataOffset + wav.dataLength !== buffer.length) {
    throw new AudioInputError('INVALID_AUDIO', 'WAV PCM 数据不完整');
  }
  if (wav.durationSeconds < MIN_RECORDING_SECONDS) {
    throw new AudioInputError('AUDIO_TOO_SHORT', '录音时间太短');
  }
  if (wav.durationSeconds > MAX_RECORDING_MS / 1000) {
    throw new AudioInputError('AUDIO_TOO_LONG', '单次录音最长 5 分钟');
  }

  return { buffer, wav };
}

module.exports = {
  AudioInputError,
  MAX_RECORDING_MS,
  MAX_AUDIO_BYTES,
  MIN_RECORDING_SECONDS,
  validateRecorderAudio,
};
