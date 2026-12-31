'use strict';

const { normalizeVocabulary } = require('./prompt');
const { normalizeCustomModes, BUILTIN_MODES } = require('./input-modes');
const { normalizeDictionary, normalizeAppRules, LANGUAGES } = require('./voice-operations');
const { normalizeBindings } = require('./shortcut-bindings');
const { normalizeDownloadRegion } = require('./model-download');
const { normalizeSnippets } = require('./voice-snippets');
const { TTS_VOICES } = require('./deepseek');

/**
 * 产品配置的单一事实来源。
 *
 * 主进程只负责持久化与执行，界面只负责编辑；默认值、可写字段和启动策略
 * 都集中在这里，避免不同窗口各自维护一套隐式规则。
 */
const DEFAULT_CONFIG = Object.freeze({
  // ASR
  asrBackend: 'sherpa',
  asrModelId: 'sense-voice-small',
  modelDownloadRegion: 'china',
  asrURL: 'http://127.0.0.1:8081/inference',
  asrApiKey: '',
  asrModel: 'whisper-1',
  language: 'zh',

  // LLM
  llmBackend: 'cloud',
  llmLocalModelId: 'qwen3.5-2b-q4_k_m',
  llmURL: 'https://api.deepseek.com/v1',
  llmApiKey: '',
  llmModel: 'deepseek-flash',

  // 行为
  shortcut: process.platform === 'win32' ? 'RightAlt' : 'F2',
  configSchemaVersion: 2,
  shortcutBindings: [],
  dictionary: [],
  appRules: [],
  microphoneDeviceId: '',
  translationTarget: 'en',
  translationTargets: ['en', 'zh'],
  translationEnabled: false,
  editingEnabled: false,
  // 语音助手：全部默认关闭，由用户显式开启
  assistantEnabled: false,
  assistantWebSearch: false,
  assistantSelectionContext: false,
  screenContextEnabled: false,
  allowScreenFallback: false,
  // 朗读（DeepSeek 语音合成）
  ttsEnabled: false,
  ttsVoice: 'stella',
  speakTranslation: false,
  // 随口记与离线快捷短语
  memoEnabled: false,
  snippets: [],
  historyRetentionDays: 0,
  // 新用户先获得稳定的本地识别链路，再按需开启润色；已有配置不受影响。
  enablePostProcess: false,
  autoPaste: true,
  onboardingCompleted: false,
  recordingMode: 'toggle',

  // 隐私优先：历史默认关闭，用户主动开启后才保存正文
  historyEnabled: false,
  historyLimit: 50,
  customVocabulary: '',
  diagnosticsEnabled: true,

  // 表达与上下文
  inputMode: 'clean',
  customModes: [],
  contextAwarenessEnabled: false,
  autoModeByApp: false,
  previewBeforePaste: false,
  prewarmLocalLlm: false,

  // 发布、恢复与隐私
  autoUpdateEnabled: true,
  updateChannel: 'stable',
  anonymousMetricsEnabled: false,

  // Windows 粘贴
  pasteMethod: 'auto',
  restoreClipboard: false,
  restoreDelayMs: 5000,
});

const SECRET_KEYS = Object.freeze(['asrApiKey', 'llmApiKey']);
const WRITABLE_KEYS = new Set(Object.keys(DEFAULT_CONFIG));
WRITABLE_KEYS.delete('configSchemaVersion');
const TRIMMED_STRING_KEYS = new Set([
  'asrBackend', 'asrModelId', 'asrURL', 'asrApiKey', 'asrModel', 'language',
  'llmBackend', 'llmLocalModelId', 'llmURL', 'llmApiKey', 'llmModel',
  'shortcut', 'inputMode', 'updateChannel', 'pasteMethod',
]);

function shouldShowOnboarding(config) {
  return !config || config.onboardingCompleted !== true;
}

function needsAsrServiceUrl(config) {
  // 本地 sherpa 与 DeepSeek 官方接口都不需要用户填写服务地址。
  return config && !['sherpa', 'deepseek'].includes(config.asrBackend)
    && !String(config.asrURL || '').trim();
}

// 识别后端还缺必填项（服务地址，或 DeepSeek 的 Key）时返回 true。
function needsAsrSetup(config, deepseekKey = '') {
  if (!config) return false;
  if (config.asrBackend === 'deepseek') return !String(deepseekKey || '').trim();
  return needsAsrServiceUrl(config);
}

function normalizeConfigPatch(partial) {
  const normalized = {};
  if (!partial || typeof partial !== 'object') return normalized;

  for (const [key, value] of Object.entries(partial)) {
    if (!WRITABLE_KEYS.has(key)) continue;
    if (typeof DEFAULT_CONFIG[key] === 'boolean' && typeof value !== 'boolean') throw new Error(`${key} 必须是布尔值`);
    normalized[key] = TRIMMED_STRING_KEYS.has(key) ? String(value || '').trim() : value;
  }

  if (normalized.dictionary !== undefined) normalized.dictionary = normalizeDictionary(normalized.dictionary);
  if (normalized.snippets !== undefined) normalized.snippets = normalizeSnippets(normalized.snippets);
  if (normalized.ttsVoice !== undefined) {
    const voice = String(normalized.ttsVoice || '').trim();
    normalized.ttsVoice = TTS_VOICES.some((item) => item.id === voice) ? voice : TTS_VOICES[0].id;
  }
  if (normalized.modelDownloadRegion !== undefined) normalized.modelDownloadRegion = normalizeDownloadRegion(normalized.modelDownloadRegion);
  if (normalized.appRules !== undefined) normalized.appRules = normalizeAppRules(normalized.appRules);
  if (normalized.shortcutBindings !== undefined) normalized.shortcutBindings = normalizeBindings(normalized.shortcutBindings);
  if (normalized.microphoneDeviceId !== undefined) normalized.microphoneDeviceId = String(normalized.microphoneDeviceId || '').slice(0, 256);
  if (normalized.translationTarget !== undefined && !LANGUAGES[normalized.translationTarget]) throw new Error('不支持的目标语言');
  if (normalized.translationTargets !== undefined) {
    if (!Array.isArray(normalized.translationTargets)) throw new Error('目标语言列表无效');
    normalized.translationTargets = [...new Set(normalized.translationTargets.filter(code => LANGUAGES[code]))].slice(0, 7);
    if (!normalized.translationTargets.length) throw new Error('至少选择一种目标语言');
  }
  if (normalized.historyRetentionDays !== undefined) {
    if (![0, 7, 30, 90].includes(normalized.historyRetentionDays)) throw new Error('历史保留时间无效');
  }

  if (normalized.shortcut !== undefined) {
    const shortcut = String(normalized.shortcut || '').trim();
    normalized.shortcut = shortcut.toUpperCase() === 'RIGHTALT' ? 'RightAlt' : shortcut;
  }

  if (normalized.asrBackend === 'whispercpp' && normalized.asrURL) {
    let url = String(normalized.asrURL).trim().replace(/\/+$/, '');
    if (url && !/\/inference$/i.test(url)) url += '/inference';
    normalized.asrURL = url;
  }

  if (normalized.recordingMode && !['toggle', 'push-to-talk'].includes(normalized.recordingMode)) {
    normalized.recordingMode = 'toggle';
  }
  if (normalized.historyLimit !== undefined) {
    const limit = Number(normalized.historyLimit);
    normalized.historyLimit = [20, 50, 100].includes(limit) ? limit : 50;
  }
  if (normalized.customVocabulary !== undefined) {
    normalized.customVocabulary = normalizeVocabulary(normalized.customVocabulary).join('\n');
  }
  if (normalized.customModes !== undefined) {
    normalized.customModes = normalizeCustomModes(normalized.customModes);
  }
  if (normalized.inputMode !== undefined) {
    const id = String(normalized.inputMode || 'clean');
    const isBuiltin = BUILTIN_MODES.some((mode) => mode.id === id);
    normalized.inputMode = isBuiltin || /^custom-[a-z0-9-]{1,48}$/.test(id) ? id : 'clean';
  }
  if (normalized.updateChannel !== undefined) {
    normalized.updateChannel = ['alpha', 'beta'].includes(normalized.updateChannel)
      ? normalized.updateChannel
      : 'stable';
  }

  return normalized;
}

function normalizeOnboardingPatch(partial) {
  return normalizeConfigPatch({ ...(partial || {}), onboardingCompleted: true });
}

module.exports = {
  DEFAULT_CONFIG,
  SECRET_KEYS,
  shouldShowOnboarding,
  needsAsrServiceUrl,
  needsAsrSetup,
  normalizeConfigPatch,
  normalizeOnboardingPatch,
};
