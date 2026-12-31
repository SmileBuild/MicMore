// 音频处理：webm/opus → WAV 16kHz mono PCM
// 逻辑从旧 renderer.js 原样移植（涉及 whisper.cpp 解码兼容性，勿改算法）。

/**
 * 解码任意浏览器支持的音频格式 → 重采样到 16kHz mono → 编码成 WAV
 * 返回 ArrayBuffer（完整 WAV 文件，包含 RIFF header + PCM 数据）
 */
export async function convertToWav16k(arrayBuffer: ArrayBuffer): Promise<ArrayBuffer> {
  // Step 1: 用 AudioContext 解码（Chromium 自带 webm/opus 解码能力）
  const tempCtx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await tempCtx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    // decodeAudioData 抛错时同样释放底层音频设备和解码资源。
    await tempCtx.close().catch(() => {});
  }

  // Step 2: 用 OfflineAudioContext 重采样到 16kHz mono
  const targetRate = 16000;
  const targetLength = Math.max(1, Math.ceil(decoded.duration * targetRate));
  const offlineCtx = new OfflineAudioContext(1, targetLength, targetRate);
  const src = offlineCtx.createBufferSource();
  src.buffer = decoded;
  src.connect(offlineCtx.destination);
  src.start(0);
  const rendered = await offlineCtx.startRendering();

  // Step 3: 取 mono channel（OfflineAudioContext 已经混音到 1 通道）
  const samples = rendered.getChannelData(0);

  // Step 4: 编码 WAV
  return encodeWAV(samples, targetRate);
}

/**
 * Float32Array PCM → 16-bit PCM WAV ArrayBuffer
 *  WAV 格式: RIFF header (12B) + fmt chunk (24B) + data chunk header (8B) + samples (2B each)
 */
export function encodeWAV(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  let offset = 0;
  const writeStr = (s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset++, s.charCodeAt(i));
  };
  const writeU32 = (n: number) => { view.setUint32(offset, n, true); offset += 4; };
  const writeU16 = (n: number) => { view.setUint16(offset, n, true); offset += 2; };

  // RIFF header
  writeStr('RIFF');
  writeU32(36 + dataSize);
  writeStr('WAVE');

  // fmt chunk
  writeStr('fmt ');
  writeU32(16);              // PCM 格式 chunk size
  writeU16(1);               // PCM 格式
  writeU16(1);               // mono
  writeU32(sampleRate);
  writeU32(sampleRate * 2);  // byte rate (sampleRate * numChannels * bytesPerSample)
  writeU16(2);               // block align (numChannels * bytesPerSample)
  writeU16(16);              // bits per sample

  // data chunk
  writeStr('data');
  writeU32(dataSize);

  // PCM samples: Float32 [-1, 1] → Int16 LE
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}
