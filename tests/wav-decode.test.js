'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { decodeWav, senseVoiceLang, buildConfig } = require('../asr/recognizer-core');

function makeMonoWav(samples, sampleRate = 16000) {
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((value, index) => buffer.writeInt16LE(value, 44 + index * 2));
  return buffer;
}

test('WAV 解码保留采样率并把 PCM16 转换为 Float32', () => {
  const decoded = decodeWav(makeMonoWav([0, 16384, -16384]));
  assert.equal(decoded.sampleRate, 16000);
  assert.equal(decoded.samples.length, 3);
  assert.equal(decoded.samples[0], 0);
  assert.equal(decoded.samples[1], 0.5);
  assert.equal(decoded.samples[2], -0.5);
});

test('SenseVoice 只接收支持的语言，其余回退自动检测', () => {
  assert.equal(senseVoiceLang('zh'), 'zh');
  assert.equal(senseVoiceLang('fr'), '');
  assert.equal(senseVoiceLang('auto'), '');
});

test('新增 ASR 使用原生绑定支持的配置，Whisper turbo 使用 128 维特征与转写任务', () => {
  for (const type of ['zipformerCtc', 'omnilingual']) {
    const config = buildConfig({ type, tokens: '/models/tokens.txt', model: '/models/model.int8.onnx' }, 'auto');
    assert.deepEqual(config.modelConfig[type], { model: '/models/model.int8.onnx' });
    assert.equal(config.modelConfig.tokens, '/models/tokens.txt');
  }
  const paths = { encoder: '/models/encoder.onnx', decoder: '/models/decoder.onnx', tokens: '/models/tokens.txt' };
  assert.deepEqual(buildConfig({ ...paths, type: 'fireRedAsr' }, 'zh').modelConfig.fireRedAsr, {
    encoder: paths.encoder, decoder: paths.decoder,
  });
  const whisper = buildConfig({ ...paths, type: 'whisper' }, 'auto');
  assert.equal(whisper.featConfig.featureDim, 128);
  assert.equal(whisper.modelConfig.whisper.language, '');
  assert.equal(whisper.modelConfig.whisper.task, 'transcribe');
  assert.equal(buildConfig({ ...paths, type: 'whisper' }, 'ja').modelConfig.whisper.language, 'ja');
  assert.throws(() => buildConfig({ type: 'unsupported' }), /不支持的模型类型/);
});
