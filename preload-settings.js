'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback, project = (_event, value) => value) {
  if (typeof callback !== 'function') return () => {};
  const listener = (event, ...args) => callback(project(event, ...args));
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('micmoreSettings', Object.freeze({
  getShortcutStatus: () => ipcRenderer.invoke('shortcut:status'),
  onShortcutStatus: callback => subscribe('shortcut:status', callback),
  captureShortcut: enabled => ipcRenderer.invoke('shortcut:capture', enabled),
  onShortcutCaptured: callback => subscribe('shortcut:captured', callback),
  practice: action => ipcRenderer.invoke('recording:practice', action),
  onPracticeResult: callback => subscribe('practice:result', callback),
  exportData: kind => ipcRenderer.invoke('data:export', kind),
  importDictionary: () => ipcRenderer.invoke('dictionary:import'),
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (request) => ipcRenderer.invoke('config:set', request),
  completeOnboarding: (request) => ipcRenderer.invoke('onboarding:complete', request),
  onConfigChanged: (callback) => subscribe('config:changed', callback),
  testMicrophone: deviceId => ipcRenderer.invoke('microphone:test', deviceId),
  testASR: (draft) => ipcRenderer.invoke('test:asr', draft),
  testLLM: (draft) => ipcRenderer.invoke('test:llm', draft),
  validatePushToTalk: (shortcut) => ipcRenderer.invoke('shortcut:validate-ptt', shortcut),

  listAsrModels: () => ipcRenderer.invoke('asr:list-models'),
  downloadAsrModel: (id, region) => ipcRenderer.invoke('asr:download-model', id, region),
  deleteAsrModel: (id) => ipcRenderer.invoke('asr:delete-model', id),
  onModelProgress: (callback) => subscribe('asr:model-progress', callback),

  listLlmModels: () => ipcRenderer.invoke('llm:list-models'),
  downloadLlmModel: (id, region) => ipcRenderer.invoke('llm:download-model', id, region),
  deleteLlmModel: (id) => ipcRenderer.invoke('llm:delete-model', id),
  onLlmModelProgress: (callback) => subscribe('llm:model-progress', callback),
  getModelRecommendation: () => ipcRenderer.invoke('system:model-recommendation'),
  openModelDownload: (kind, id, source, file) => ipcRenderer.invoke('model:open-download', kind, id, source, file),

  listHistory: () => ipcRenderer.invoke('history:list'),
  updateHistory: (id, text) => ipcRenderer.invoke('history:update', id, text),
  deleteHistory: (id) => ipcRenderer.invoke('history:delete', id),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  copyHistoryText: (text) => ipcRenderer.invoke('history:copy', text),
  pasteHistoryText: (text) => ipcRenderer.invoke('history:paste', text),
  onHistoryChanged: (callback) => subscribe('history:changed', callback),
  exportDiagnostics: () => ipcRenderer.invoke('diagnostics:export'),

  listMemos: () => ipcRenderer.invoke('memo:list'),
  updateMemo: (id, patch) => ipcRenderer.invoke('memo:update', id, patch),
  deleteMemo: (id) => ipcRenderer.invoke('memo:delete', id),
  clearMemos: () => ipcRenderer.invoke('memo:clear'),
  exportMemos: (request) => ipcRenderer.invoke('memo:export', request),
  onMemosChanged: (callback) => subscribe('memo:changed', callback),
  previewTts: (draft) => ipcRenderer.invoke('tts:preview', draft),

  getUpdateState: () => ipcRenderer.invoke('update:get-state'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateState: (callback) => subscribe('update:state', callback),
  getRuntimeHealth: () => ipcRenderer.invoke('runtime:get-health'),
  clearRecoveryState: () => ipcRenderer.invoke('runtime:clear-recovery'),
  getQualitySummary: () => ipcRenderer.invoke('quality:get-summary'),
  clearQualityMetrics: () => ipcRenderer.invoke('quality:clear'),
  getSystemPermissions: () => ipcRenderer.invoke('system:permissions'),
  requestSystemPermission: (kind) => ipcRenderer.invoke('system:request-permission', kind),
}));
