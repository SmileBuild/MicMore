'use strict';

const BREAK_CHARACTERS = Object.freeze(['\n', '。', '！', '？', '；', '.', '!', '?', ';', '，', ',']);

// 在不超过 maxChars 的前提下，尽量在句读处断开；返回断点位置。
function breakPosition(remaining, maxChars) {
  const minimumBreak = Math.floor(maxChars * 0.6);
  const window = remaining.slice(0, maxChars + 1);
  let breakAt = -1;
  for (const character of BREAK_CHARACTERS) {
    const index = window.lastIndexOf(character, maxChars);
    if (index >= minimumBreak) breakAt = Math.max(breakAt, index + 1);
  }
  return breakAt < minimumBreak ? maxChars : breakAt;
}

function splitTextForPostProcess(input, maxChars = 1800) {
  const text = String(input || '').trim();
  if (!text) return [];
  if (!Number.isInteger(maxChars) || maxChars < 100) throw new Error('文本分段长度至少为 100');

  const chunks = [];
  let remaining = text;
  while (remaining.length > maxChars) {
    const breakAt = breakPosition(remaining, maxChars);
    const chunk = remaining.slice(0, breakAt).trim();
    if (chunk) chunks.push(chunk);
    remaining = remaining.slice(breakAt).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

// 朗读分批：第一批更短，尽快出声；之后每批稍长，减少请求次数。
// 超过 totalMax 的部分不朗读，由调用方提示用户。
function splitTextForSpeech(input, { firstMax = 80, max = 220, totalMax = 2000 } = {}) {
  const full = String(input || '').trim();
  const truncated = full.length > totalMax;
  let remaining = truncated ? full.slice(0, totalMax).trim() : full;
  const chunks = [];
  while (remaining) {
    const limit = chunks.length ? max : firstMax;
    const breakAt = remaining.length > limit ? breakPosition(remaining, limit) : remaining.length;
    const chunk = remaining.slice(0, breakAt).trim();
    if (chunk) chunks.push(chunk);
    remaining = remaining.slice(breakAt).trim();
  }
  return { chunks, truncated };
}

module.exports = { splitTextForPostProcess, splitTextForSpeech };
