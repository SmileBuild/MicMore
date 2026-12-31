'use strict';

function parsePcm16Wav(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buffer.length < 44
    || buffer.toString('ascii', 0, 4) !== 'RIFF'
    || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('音频不是合法的 WAV');
  }

  let format = null;
  let dataOffset = -1;
  let dataLength = 0;
  let position = 12;
  while (position + 8 <= buffer.length) {
    const id = buffer.toString('ascii', position, position + 4);
    const size = buffer.readUInt32LE(position + 4);
    const body = position + 8;
    if (body + size > buffer.length) throw new Error(`WAV ${id.trim()} 块不完整`);
    if (id === 'fmt ') {
      if (size < 16) throw new Error('WAV fmt 块无效');
      format = {
        audioFormat: buffer.readUInt16LE(body),
        channels: buffer.readUInt16LE(body + 2),
        sampleRate: buffer.readUInt32LE(body + 4),
        byteRate: buffer.readUInt32LE(body + 8),
        blockAlign: buffer.readUInt16LE(body + 12),
        bitsPerSample: buffer.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      dataOffset = body;
      dataLength = size;
      break;
    }
    position = body + size + (size % 2);
  }

  if (!format || dataOffset < 0) throw new Error('WAV 缺少 fmt 或 data 块');
  if (format.audioFormat !== 1 || format.bitsPerSample !== 16) {
    throw new Error('仅支持 PCM 16-bit WAV 分段');
  }
  if (!format.channels || !format.sampleRate
    || format.blockAlign !== format.channels * 2
    || format.byteRate !== format.sampleRate * format.blockAlign) {
    throw new Error('WAV 音频参数无效');
  }
  if (dataLength % format.blockAlign !== 0) throw new Error('WAV PCM 数据未按帧对齐');

  const frames = dataLength / format.blockAlign;
  return {
    buffer,
    ...format,
    dataOffset,
    dataLength,
    frames,
    durationSeconds: frames / format.sampleRate,
  };
}

function encodePcm16Wav(pcmData, format) {
  const data = Buffer.isBuffer(pcmData) ? pcmData : Buffer.from(pcmData);
  const output = Buffer.alloc(44 + data.length);
  output.write('RIFF', 0);
  output.writeUInt32LE(36 + data.length, 4);
  output.write('WAVEfmt ', 8);
  output.writeUInt32LE(16, 16);
  output.writeUInt16LE(1, 20);
  output.writeUInt16LE(format.channels, 22);
  output.writeUInt32LE(format.sampleRate, 24);
  output.writeUInt32LE(format.sampleRate * format.blockAlign, 28);
  output.writeUInt16LE(format.blockAlign, 32);
  output.writeUInt16LE(16, 34);
  output.write('data', 36);
  output.writeUInt32LE(data.length, 40);
  data.copy(output, 44);
  return output;
}

function splitPcm16Wav(input, { thresholdSeconds = 45, segmentSeconds = 30 } = {}) {
  const wav = parsePcm16Wav(input);
  if (wav.durationSeconds <= thresholdSeconds) return [wav.buffer];
  if (!Number.isFinite(segmentSeconds) || segmentSeconds <= 0) {
    throw new Error('WAV 分段时长必须大于 0');
  }

  const framesPerSegment = Math.max(1, Math.floor(wav.sampleRate * segmentSeconds));
  const bytesPerSegment = framesPerSegment * wav.blockAlign;
  const dataEnd = wav.dataOffset + wav.dataLength;
  const segments = [];
  for (let offset = wav.dataOffset; offset < dataEnd; offset += bytesPerSegment) {
    const end = Math.min(offset + bytesPerSegment, dataEnd);
    segments.push(encodePcm16Wav(wav.buffer.subarray(offset, end), wav));
  }
  return segments;
}

module.exports = { parsePcm16Wav, encodePcm16Wav, splitPcm16Wav };
