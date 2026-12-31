'use strict';

const CATEGORY_RULES = Object.freeze([
  ['chat', /^(wechat|weixin|wxwork|wecom|qq|dingtalk|slack|discord|telegram|teams|whatsapp|messages)$/],
  ['email', /^(outlook|olk|thunderbird|mailbird|mail)$/],
  ['code', /^(code|cursor|windsurf|devenv|idea64|webstorm64|pycharm64|clion64|rider64|sublime_text|notepad\+\+|xcode)$/],
  ['document', /^(winword|microsoftword|wps|et|wpp|notion|obsidian|typora|onenote|textedit|pages)$/],
  ['browser', /^(chrome|googlechrome|msedge|firefox|brave|opera|vivaldi|safari)$/],
]);

function normalizeProcessName(value) {
  return String(value || '').trim().toLowerCase().replace(/\.exe$/, '').replace(/[^a-z0-9+_.-]/g, '').slice(0, 80);
}

function classifyApp(processName) {
  const normalized = normalizeProcessName(processName);
  if (!normalized) return { category: 'unknown', label: '未知应用' };
  for (const [category, pattern] of CATEGORY_RULES) {
    if (pattern.test(normalized)) {
      const labels = { chat: '聊天', email: '邮件', code: '代码', document: '文档', browser: '浏览器' };
      return { category, label: labels[category] };
    }
  }
  return { category: 'other', label: '其他应用' };
}

module.exports = { CATEGORY_RULES, normalizeProcessName, classifyApp };
