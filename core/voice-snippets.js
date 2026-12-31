'use strict';

const MAX_SNIPPETS = 100;
const MAX_TRIGGER_LENGTH = 40;
const MAX_TEXT_LENGTH = 4000;

// 口令比较时忽略大小写、标点、符号与空白：识别结果常带句号或多余空格。
function snippetKey(value) {
  return String(value || '').toLocaleLowerCase().replace(/[\p{P}\p{S}\s]/gu, '');
}

/**
 * 语音快捷短语：口令 → 展开内容。完全离线，不经过 AI。
 * 口令去掉标点后至少两个字符，避免单字误触发；重复口令只保留第一条。
 */
function normalizeSnippets(value) {
  const seen = new Set();
  const result = [];
  for (const row of Array.isArray(value) ? value : []) {
    const trigger = String(row?.trigger || '').trim().slice(0, MAX_TRIGGER_LENGTH);
    const text = String(row?.text || '').replace(/\s+$/, '').slice(0, MAX_TEXT_LENGTH);
    const key = snippetKey(trigger);
    if (key.length < 2 || !text.trim() || seen.has(key)) continue;
    seen.add(key);
    result.push({ trigger, text });
    if (result.length >= MAX_SNIPPETS) break;
  }
  return result;
}

// 只在“整句等于口令”时命中；句子里顺带提到口令不会被替换。
function matchSnippet(utterance, snippets) {
  const key = snippetKey(utterance);
  if (!key) return null;
  return normalizeSnippets(snippets).find((row) => snippetKey(row.trigger) === key) || null;
}

module.exports = {
  MAX_SNIPPETS,
  MAX_TRIGGER_LENGTH,
  MAX_TEXT_LENGTH,
  snippetKey,
  normalizeSnippets,
  matchSnippet,
};
