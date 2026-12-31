'use strict';

let sherpa = null;
function loadSherpa() {
  if (sherpa) return sherpa;
  try {
    sherpa = require('sherpa-onnx-node');
  } catch (error) {
    throw new Error(`sherpa-onnx 原生插件加载失败（请确认已 npm install 且平台二进制存在）：${error.message}`);
  }
  return sherpa;
}

function senseVoiceLang(appLang) {
  const value = String(appLang || '').trim();
  if (!value || value === 'auto') return '';
  return ['zh', 'en', 'ja', 'ko', 'yue'].includes(value) ? value : '';
}

function buildConfig(paths, language) {
  const base = {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      tokens: paths.tokens,
      numThreads: 2,
      provider: 'cpu',
      debug: 0,
    },
  };

  if (paths.type === 'senseVoice') {
    base.modelConfig.senseVoice = {
      model: paths.model,
      useInverseTextNormalization: 1,
      language: senseVoiceLang(language),
    };
  } else if (paths.type === 'paraformer') {
    base.modelConfig.paraformer = { model: paths.model };
  } else if (paths.type === 'moonshine') {
    base.modelConfig.moonshine = {
      preprocessor: paths.preprocessor,
      encoder: paths.encoder,
      uncachedDecoder: paths.uncachedDecoder,
      cachedDecoder: paths.cachedDecoder,
    };
  } else if (paths.type === 'zipformerCtc' || paths.type === 'omnilingual') {
    base.modelConfig[paths.type] = { model: paths.model };
  } else if (paths.type === 'fireRedAsr') {
    base.modelConfig.fireRedAsr = { encoder: paths.encoder, decoder: paths.decoder };
  } else if (paths.type === 'whisper') {
    base.featConfig.featureDim = 128;
    base.modelConfig.whisper = {
      encoder: paths.encoder, decoder: paths.decoder,
      language: language === 'auto' ? '' : (language || ''), task: 'transcribe',
      tailPaddings: -1,
    };
  } else {
    throw new Error(`不支持的模型类型: ${paths.type}`);
  }

  return base;
}

function decodeWav(buf) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') {
    throw new Error('音频不是合法的 WAV');
  }

  let sampleRate = 16000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataLength = 0;

  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') {
      numChannels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bitsPerSample = buf.readUInt16LE(body + 14);
    } else if (id === 'data') {
      dataOffset = body;
      dataLength = Math.min(size, buf.length - body);
      break;
    }
    pos = body + size + (size % 2);
  }

  if (dataOffset < 0) throw new Error('WAV 缺少 data 块');
  if (bitsPerSample !== 16) throw new Error(`仅支持 16-bit PCM，当前 ${bitsPerSample}-bit`);
  if (numChannels < 1) throw new Error('WAV 声道数无效');

  const totalSamples = Math.floor(dataLength / 2);
  const frames = Math.floor(totalSamples / numChannels);
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    samples[i] = buf.readInt16LE(dataOffset + i * numChannels * 2) / 32768;
  }

  return { samples, sampleRate };
}

const recognizers = new Map();
function getRecognizer(modelId, paths, language) {
  const lang = paths.type === 'senseVoice' ? senseVoiceLang(language) : paths.type === 'whisper' ? (language || '') : '';
  const key = `${modelId}:${lang}`;
  if (recognizers.has(key)) return recognizers.get(key);

  const { OfflineRecognizer } = loadSherpa();
  const recognizer = new OfflineRecognizer(buildConfig(paths, language));
  recognizers.set(key, recognizer);
  return recognizer;
}

function transcribeWithPaths(audioBuffer, { modelId, paths, language }) {
  const recognizer = getRecognizer(modelId, paths, language);
  const { samples, sampleRate } = decodeWav(Buffer.from(audioBuffer));
  const stream = recognizer.createStream();
  stream.acceptWaveform({ sampleRate, samples });
  recognizer.decode(stream);
  const result = recognizer.getResult(stream);
  return ((result && result.text) || '').trim();
}

function resetRecognizers() {
  recognizers.clear();
}

module.exports = {
  buildConfig,
  decodeWav,
  senseVoiceLang,
  transcribeWithPaths,
  resetRecognizers,
};
