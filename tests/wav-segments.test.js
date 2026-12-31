'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePcm16Wav, encodePcm16Wav, splitPcm16Wav } = require('../core/wav-segments');

function makeFrames(frameCount, channels = 2, sampleRate = 10) {
  const data = Buffer.alloc(frameCount * channels * 2);
  for (let frame = 0; frame < frameCount; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      data.writeInt16LE(frame * 10 + channel, (frame * channels + channel) * 2);
    }
  }
  return encodePcm16Wav(data, { channels, sampleRate, blockAlign: channels * 2 });
}

test('短 WAV 保持为单段', () => {
  const wav = makeFrames(40);
  const segments = splitPcm16Wav(wav, { thresholdSeconds: 5, segmentSeconds: 3 });
  assert.equal(segments.length, 1);
  assert.equal(segments[0], wav);
});

test('长 WAV 按完整 PCM 帧顺序分段并保留格式', () => {
  const wav = makeFrames(100);
  const original = parsePcm16Wav(wav);
  const segments = splitPcm16Wav(wav, { thresholdSeconds: 5, segmentSeconds: 3 });

  assert.deepEqual(segments.map((segment) => parsePcm16Wav(segment).frames), [30, 30, 30, 10]);
  for (const segment of segments) {
    const parsed = parsePcm16Wav(segment);
    assert.equal(parsed.channels, 2);
    assert.equal(parsed.sampleRate, 10);
    assert.equal(parsed.bitsPerSample, 16);
  }
  const joined = Buffer.concat(segments.map((segment) => {
    const parsed = parsePcm16Wav(segment);
    return parsed.buffer.subarray(parsed.dataOffset, parsed.dataOffset + parsed.dataLength);
  }));
  assert.deepEqual(joined, wav.subarray(original.dataOffset, original.dataOffset + original.dataLength));
});

test('拒绝非 PCM16 和未对齐的 WAV', () => {
  const wav = makeFrames(10, 1);
  wav.writeUInt16LE(24, 34);
  assert.throws(() => splitPcm16Wav(wav), /PCM 16-bit/);
});
