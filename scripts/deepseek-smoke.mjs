#!/usr/bin/env node
// 用真实的 DeepSeek Key 验证 MicMore 依赖的接口行为。仅供开发使用，不进安装包。
//
//   DEEPSEEK_API_KEY=sk-... node scripts/deepseek-smoke.mjs [音频.wav] [截图.png]
//
// 不带参数时使用合成的提示音与一张生成的文字图片；传入真实录音和截图可以
// 评估识别质量。脚本会产生少量费用（一次识别、一次 OCR、两次对话、一次搜索）。
// 输出只包含状态、耗时和结果摘要，不打印 Key。

import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const { transcribeDeepseek } = require('../asr/deepseek.js');
const { recognizeImage } = require('../llm/deepseek-ocr.js');
const { askAssistant } = require('../llm/assistant.js');
const { encodePcm16Wav } = require('../core/wav-segments.js');

const apiKey = String(process.env.DEEPSEEK_API_KEY || '').trim();
if (!apiKey) {
  console.log('SKIP 未设置 DEEPSEEK_API_KEY，未调用任何接口。');
  process.exit(0);
}
const [audioPath, imagePath] = process.argv.slice(2);
const cfg = {
  llmBackend: 'cloud',
  llmURL: 'https://api.deepseek.com/v1',
  llmApiKey: apiKey,
  llmModel: process.env.DEEPSEEK_MODEL || 'deepseek-flash',
};

function toneWav(seconds, frequency) {
  const sampleRate = 16000;
  const frames = Math.round(sampleRate * seconds);
  const pcm = Buffer.alloc(frames * 2);
  for (let index = 0; index < frames; index += 1) {
    const sample = frequency
      ? Math.round(Math.sin((index / sampleRate) * Math.PI * 2 * frequency) * 800)
      : 0;
    pcm.writeInt16LE(sample, index * 2);
  }
  return encodePcm16Wav(pcm, { channels: 1, sampleRate, blockAlign: 2 });
}

// 生成一张白底、带几条黑色横条的 PNG：不含文字，用来观察 OCR 对“无文字图片”的返回。
function blankPng(width = 640, height = 360) {
  const row = Buffer.alloc(1 + width * 3, 255);
  row[0] = 0;
  const dark = Buffer.from(row);
  dark.fill(40, 1);
  const rows = [];
  for (let y = 0; y < height; y += 1) rows.push(y % 60 > 50 ? dark : row);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function step(name, run) {
  const startedAt = Date.now();
  try {
    const detail = await run();
    console.log(`PASS ${name} (${Date.now() - startedAt} ms) ${detail}`);
    return true;
  } catch (error) {
    console.log(`FAIL ${name} (${Date.now() - startedAt} ms) ${error.message}`);
    return false;
  }
}

const results = [];

// 1. 语音识别：真实录音（如有）以及无语音的提示音、静音，对应设置页“测试当前语音配置”。
if (audioPath) {
  const audio = await readFile(audioPath);
  results.push(await step('ASR 真实录音', async () => {
    const text = await transcribeDeepseek(audio, { apiKey });
    return `→ ${JSON.stringify(text.slice(0, 80))}`;
  }));
}
results.push(await step('ASR 无语音提示音（连接测试所用）', async () => {
  const text = await transcribeDeepseek(toneWav(0.2, 440), { apiKey });
  return `→ 返回文字 ${JSON.stringify(text)}`;
}));
results.push(await step('ASR 一秒静音', async () => {
  const text = await transcribeDeepseek(toneWav(1, 0), { apiKey });
  return `→ 返回文字 ${JSON.stringify(text)}`;
}));

// 2. OCR：真实截图（如有）以及无文字图片。
const image = imagePath ? await readFile(imagePath) : blankPng();
results.push(await step(imagePath ? 'OCR 真实截图' : 'OCR 无文字图片', async () => {
  try {
    const { text, truncated } = await recognizeImage({ image, apiKey });
    return `→ ${text.length} 字，截断=${truncated}，开头 ${JSON.stringify(text.slice(0, 80))}`;
  } catch (error) {
    // 无文字图片被拒绝也算得到了答案：记录服务端的处理方式。
    if (!imagePath) return `→ 服务端返回：${error.message}`;
    throw error;
  }
}));

// 3. 问一下：不联网与联网两条路径；联网路径确认服务端工具在当前模型和路径上可用。
results.push(await step('问一下（不联网）', async () => {
  const answer = await askAssistant({ cfg, question: '用一句话解释什么是 OCR', webSearch: false });
  return `→ web=${answer.web}，${answer.text.length} 字`;
}));
results.push(await step('问一下（联网搜索）', async () => {
  const answer = await askAssistant({ cfg, question: 'DeepSeek 最新发布的模型叫什么？', webSearch: true });
  if (answer.web === 'unavailable') {
    throw new Error('带服务端工具的请求被 400 拒绝，已退回不联网回答；请检查模型名与账号权限');
  }
  return `→ web=${answer.web}，来源 ${answer.sources.length} 条，${answer.text.length} 字`;
}));

const failed = results.filter((ok) => !ok).length;
console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
process.exit(failed ? 1 : 0);
