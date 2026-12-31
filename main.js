/**
 * MicMore desktop - Main Process
 *
 * v0.3 变更：
 *   - Electron 28 → 41.5.0 (Chromium 大版本提升，性能更好)
 *   - electron-builder 24 → 26.8.2
 *   - 移除 electron-store 依赖 (避免 ESM 升级的坑)，改为自实现 SimpleStore
 *   - 配置、密钥和处理任务状态拆分为独立模块
 *
 * 流程:
 *   全局快捷键 (toggle) → 浮窗(不抢焦点) → MediaRecorder → ASR → LLM 润色 → 剪贴板 + Ctrl+V
 */

const {
  app,
  BrowserWindow,
  globalShortcut,
  Tray,
  Menu,
  clipboard,
  ipcMain,
  screen,
  nativeImage,
  session,
  dialog,
  safeStorage,
  powerMonitor,
  systemPreferences,
  desktopCapturer,
} = require('electron');
const path = require('path');
const os = require('os');
const { URL } = require('url');
const { pathToFileURL } = require('url');
const crypto = require('crypto');

// 本地 sherpa-onnx ASR（进程内、离线、无需独立 server）
const sherpaModels = require('./asr/models');
const { transcribeSherpa, probeSherpa, resetRecognizers } = require('./asr/sherpa');

// 本地 LLM 后处理（进程内 GGUF / node-llama-cpp、离线、不依赖 Ollama）
const llmModels = require('./llm/models');
const { modelInfo, downloadSources, normalizeDownloadRegion } = require('./core/model-download');
const { postProcessLocal, prewarmLocalLlm, resetLocalLlm } = require('./llm/local');
const { ConfigStore } = require('./core/config-store');
const { fetchWithTimeout } = require('./core/http-response');
const { buildMultipart, nodeRequest } = require('./core/http-request');
const { resolveDeepseekOrigin, deepseekKey } = require('./core/deepseek');
const { postProcess, completeJson, testConnection: testCloudLlmConnection } = require('./llm/cloud');
const { synthesizeSpeech, canSpeakLanguage } = require('./llm/deepseek-tts');
const { askAssistant } = require('./llm/assistant');
const { recognizeImage } = require('./llm/deepseek-ocr');
const { transcribeDeepseek, probeDeepseekAsr } = require('./asr/deepseek');
const {
  shouldShowOnboarding,
  needsAsrSetup,
  normalizeConfigPatch,
  normalizeOnboardingPatch,
} = require('./core/config');
const { ProcessJob, ProcessCancelledError } = require('./core/process-job');
const { HistoryStore } = require('./core/history-store');
const {
  shortcutDisplayName,
  validatePushToTalk,
} = require('./core/shortcut');
const { WindowsNativeClient } = require('./platform/windows/native-client');
const { NativeTextInjector } = require('./platform/windows/native-text-injector');
const { ShortcutService } = require('./core/shortcut-service');
const { bindingsFromConfig, VOICE_ACTIONS } = require('./core/shortcut-bindings');
const { applyDictionary, assertActionAvailable, describeAction } = require('./core/voice-operations');
const { runAdvancedOperation } = require('./core/voice-operation-runner');
const { runAskFlow } = require('./core/ask-flow');
const { SpeechSession } = require('./core/speech-session');
const { matchSnippet } = require('./core/voice-snippets');
const { MemoStore } = require('./core/memo-store');
const { memoPrompt, plainMemo, parseMemoJson } = require('./core/memo-structure');
const { memosToMarkdown, memoToIcs } = require('./core/memo-export');
const { RegionSession } = require('./core/region-session');
const {
  physicalSize,
  captureWindow,
  captureDisplay,
  scaleRectToImage,
  windowRectInImage,
  toOcrPng,
  toJpegDataUrl,
} = require('./core/screen-capture');
const { buildSystemPrompt } = require('./core/prompt');
const { DiagnosticLog, classifyError } = require('./core/diagnostic-log');
const { MacOSTextInjector } = require('./platform/macos/text-injector');
const { classifyApp } = require('./core/app-context');
const { resolveEffectiveMode, listInputModes } = require('./core/input-modes');
const { PreviewSession } = require('./core/preview-session');
const { encodePcm16Wav, splitPcm16Wav } = require('./core/wav-segments');
const {
  MAX_RECORDING_MS,
  validateRecorderAudio,
} = require('./core/audio-input');
const {
  RecordingSessionCoordinator,
  RecordingSessionError,
} = require('./core/recording-session');
const { splitTextForPostProcess } = require('./core/text-chunks');
const { recommendLocalLlm, shouldPrewarmLocalLlm } = require('./core/model-runtime');
const { SessionHealth } = require('./core/session-health');
const { QualityMetrics } = require('./core/quality-metrics');
const { UpdateService } = require('./core/update-service');

// 配置在 app ready 后初始化：此时 Electron safeStorage 才能可靠使用。
let store = null;
let historyStore = null;
let memoStore = null;
let diagnosticLog = null;
let textInjector = null;
let sessionHealth = null;
let runtimeHealth = {
  recoveredFromUncleanExit: false,
  consecutiveUncleanStarts: 0,
  safeMode: false,
  updateApplied: false,
  pendingUpdate: null,
};
let qualityMetrics = null;
let updateService = null;
let autoUpdateTimer = null;
let healthyTimer = null;

// ----------------------------------------------------------------------------
// 全局状态
// ----------------------------------------------------------------------------
let recordingWindow = null;
let settingsWindow = null;
let tray = null;
let isRecording = false;
let isProcessing = false;
let activeProcessJob = null;
const recordingSessions = new RecordingSessionCoordinator();
let recorderReady = false;
let configRevision = 0;
let undoTimer = null;
let undoAvailable = false;
let undoTarget = null;
let lastSuccessfulTarget = null;
let prewarmTimer = null;
let prewarmInFlight = false;
let pendingMicrophoneTest = null;
const nativeInput = process.platform === 'win32' ? new WindowsNativeClient({
  executable: app.isPackaged ? path.join(process.resourcesPath, 'native/micmore-native.exe') : path.join(__dirname, 'resources/native/micmore-native.exe'),
}) : null;
let shortcutService = null;

// 两行：功能名＋当前状态。
const COMPACT_RECORDER_SIZE = Object.freeze({ width: 320, height: 78 });
const PREVIEW_RECORDER_SIZE = Object.freeze({ width: 500, height: 360 });
// 答案卡片不抢焦点：用户仍在原应用里打字时，按键不会误触卡片上的按钮。
const ANSWER_RECORDER_SIZE = Object.freeze({ width: 460, height: 400 });
const RECORDER_MODES = Object.freeze({
  compact: { size: COMPACT_RECORDER_SIZE, bottomMargin: 56, focusable: false },
  preview: { size: PREVIEW_RECORDER_SIZE, bottomMargin: 28, focusable: true },
  answer: { size: ANSWER_RECORDER_SIZE, bottomMargin: 28, focusable: false },
});
// 仅开发/测试环境可把 DeepSeek 官方地址替换为回环假服务。
const DEEPSEEK = resolveDeepseekOrigin({ env: process.env, isPackaged: app.isPackaged });
const OPERATION_BY_ACTION = new Map(VOICE_ACTIONS.map(action => [action.id, action.operation]));
const UNDO_SHORTCUT = 'CommandOrControl+Alt+Z';
const UNDO_WINDOW_MS = 8000;
const UPDATE_RECHECK_MS = 6 * 60 * 60 * 1000;
const UPDATE_RETRY_MS = 30 * 60 * 1000;
const MICROPHONE_TEST_TIMEOUT_MS = 7000;
const rendererEntries = new Map();

function syncFlowState() {
  const phase = recordingSessions.active?.phase || '';
  isRecording = phase === 'recording';
  isProcessing = ['awaiting-audio', 'processing', 'preview', 'delivering'].includes(phase);
}

function sendToRecorder(channel, payload, { requireReady = true } = {}) {
  if (!recordingWindow || recordingWindow.isDestroyed()) return false;
  if (requireReady && !recorderReady) return false;
  try {
    recordingWindow.webContents.send(channel, payload);
    return true;
  } catch {
    return false;
  }
}

function settleMicrophoneTest(requestId, result) {
  const pending = pendingMicrophoneTest;
  if (!pending || pending.requestId !== requestId) return false;
  pendingMicrophoneTest = null;
  clearTimeout(pending.timer);
  try { pending.sender.removeListener('destroyed', pending.onSenderDestroyed); } catch {}

  const requestedState = String(result?.state || '');
  const state = ['ok', 'quiet'].includes(requestedState) ? requestedState : 'error';
  const fallbackMessage = state === 'error' ? '麦克风检测失败' : '麦克风检测完成';
  pending.resolve({
    ok: state !== 'error',
    state,
    message: String(result?.message || fallbackMessage).slice(0, 200),
    level: Math.max(0, Math.min(1, Number(result?.level) || 0)),
    devices: Array.isArray(result?.devices) ? result.devices.slice(0, 32).map(device => ({ id: String(device.id || '').slice(0, 256), label: String(device.label || '').slice(0, 100) })) : [],
  });
  return true;
}

function cancelMicrophoneTest(message = '麦克风检测已取消', notifyRecorder = true) {
  const pending = pendingMicrophoneTest;
  if (!pending) return false;
  if (notifyRecorder) {
    sendToRecorder(
      'microphone:test-cancel',
      { requestId: pending.requestId },
      { requireReady: false },
    );
  }
  return settleMicrophoneTest(pending.requestId, {
    state: 'error',
    message,
    level: 0,
  });
}

// 当前预览的种类决定 preview:resolve 接受哪些动作；答案卡片的正文只以主进程保存的为准。
let activePreviewKind = '';
const previewSession = new PreviewSession({
  onShow(payload) {
    if (!recordingWindow || recordingWindow.isDestroyed() || !recorderReady) {
      throw new Error('录音窗口未就绪');
    }
    if (payload.kind === 'answer') {
      setRecordingWindowMode('answer');
      recordingWindow.showInactive();
    } else {
      setRecordingWindowMode('preview');
      recordingWindow.show();
      recordingWindow.focus();
    }
    if (!sendToRecorder('preview:show', payload)) throw new Error('无法显示预览');
    activePreviewKind = payload.kind === 'answer' ? 'answer' : 'text';
  },
  onClose(result) {
    activePreviewKind = '';
    setRecordingWindowMode('compact');
    sendToRecorder('preview:closed', {
      sessionId: result?.sessionId || '',
      previewId: result?.previewId || '',
      reason: result?.reason || result?.action || '',
    }, { requireReady: false });
  },
});

function getRecordingWindowBounds(size, bottomMargin) {
  const area = screen.getPrimaryDisplay().workArea;
  return {
    width: size.width,
    height: size.height,
    x: Math.round(area.x + area.width / 2 - size.width / 2),
    y: Math.round(area.y + area.height - size.height - bottomMargin),
  };
}

function setRecordingWindowMode(mode, display = null) {
  if (!recordingWindow || recordingWindow.isDestroyed()) return;
  if (mode === 'region' && display) {
    // 框选层铺满被冻结的那块显示器，且不抢焦点，原应用的输入位置保持不变。
    recordingWindow.setFocusable(false);
    recordingWindow.setBounds(display.bounds, false);
    return;
  }
  const layout = RECORDER_MODES[mode] || RECORDER_MODES.compact;
  recordingWindow.setFocusable(layout.focusable);
  recordingWindow.setBounds(getRecordingWindowBounds(layout.size, layout.bottomMargin), true);
}

// “看屏幕·框选区域”：冻结画面后由用户拖出矩形；松开鼠标才开始录音。
const regionSession = new RegionSession({
  onShow(payload) {
    if (!recordingWindow || recordingWindow.isDestroyed() || !recorderReady) {
      throw new Error('录音窗口未就绪');
    }
    setRecordingWindowMode('region', payload.display);
    recordingWindow.showInactive();
    if (!sendToRecorder('region:show', {
      regionId: payload.regionId,
      image: payload.image,
    })) throw new Error('无法显示框选层');
  },
  onClose(result) {
    sendToRecorder('region:closed', { regionId: result.regionId }, { requireReady: false });
    if (result.action !== 'confirm' && recordingWindow && !recordingWindow.isDestroyed()) {
      recordingWindow.hide();
    }
    setRecordingWindowMode('compact');
  },
});

// 朗读（DeepSeek 语音合成）：主进程分批合成，录音窗口用 WebAudio 播放。
// 答案卡片打开期间，activeAnswer 保存可朗读的正文；渲染进程不回传文字。
let activeAnswer = null;
const speechSession = new SpeechSession({
  onStart({ playbackId, truncated, source }) {
    if (recordingWindow && !recordingWindow.isDestroyed() && !recordingWindow.isVisible()) {
      recordingWindow.showInactive();
    }
    sendToRecorder('speech:start', { playbackId, truncated, source });
    registerCancelShortcut();
  },
  onChunk(payload) {
    if (recordingWindow && !recordingWindow.isDestroyed() && !recordingWindow.isVisible()) {
      recordingWindow.showInactive();
    }
    sendToRecorder('speech:play', payload);
  },
  onStop({ playbackId, reason, error }) {
    sendToRecorder('speech:stop', { playbackId, reason, error: error || '' }, { requireReady: false });
    // 答案卡片打开时不占用 Esc；仍在录音或处理的流程继续保留它。
    const flow = recordingSessions.active;
    if (!regionSession.active && (!flow || flow.interruptible)) unregisterCancelShortcut();
  },
});

function startSpeech(text, cfg = store.store, source = 'selection') {
  const apiKey = deepseekKey(cfg, DEEPSEEK);
  return speechSession.start({
    text,
    source,
    synthesize: (chunk, signal) => synthesizeSpeech({
      text: chunk,
      voice: cfg.ttsVoice,
      apiKey,
      signal,
      origin: DEEPSEEK,
    }),
  });
}

// 全局 Esc：正在朗读时只停止朗读，否则取消当前的录音或处理。
function handleEscape() {
  if (speechSession.active) {
    speechSession.stop('user');
    return;
  }
  cancelCurrentFlow();
}

function settlePreview(result) {
  return previewSession.settle(result);
}

function requestTextPreview(sessionId, payload) {
  if (!recordingWindow || recordingWindow.isDestroyed() || !recorderReady) {
    return Promise.resolve({
      action: 'cancel',
      reason: 'unavailable',
      sessionId,
      previewId: '',
    });
  }
  return previewSession.request({ ...payload, sessionId });
}

function sendProcessState(sessionId, phase, message, extra = {}) {
  sendToRecorder('processing:state', { sessionId, phase, message, ...extra });
}

function broadcastHistoryChanged() {
  try {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.webContents.send('history:changed');
    }
  } catch {}
}

function broadcastConfigChanged(patch, source = 'main') {
  try {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.webContents.send('config:changed', {
        patch: { ...(patch || {}) },
        revision: configRevision,
        source,
      });
    }
  } catch {}
}

function broadcastUpdateState(state) {
  try {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.webContents.send('update:state', state);
    }
  } catch {}
  if (store?.get('autoUpdateEnabled') === true && !runtimeHealth.safeMode) {
    if (state?.phase === 'current') scheduleAutomaticUpdateCheck(UPDATE_RECHECK_MS);
    else if (state?.phase === 'error') scheduleAutomaticUpdateCheck(UPDATE_RETRY_MS);
  }
  updateTrayMenu();
}

function clearAutoUpdateTimer() {
  if (autoUpdateTimer) clearTimeout(autoUpdateTimer);
  autoUpdateTimer = null;
}

function scheduleAutomaticUpdateCheck(delayMs = 30000) {
  clearAutoUpdateTimer();
  if (!store || store.get('autoUpdateEnabled') !== true || runtimeHealth.safeMode) return;
  autoUpdateTimer = setTimeout(() => {
    autoUpdateTimer = null;
    updateService?.check();
  }, delayMs);
}

function registerCancelShortcut() {
  if (store.get('shortcut') === 'Escape' || globalShortcut.isRegistered('Escape')) return;
  globalShortcut.register('Escape', handleEscape);
}

function unregisterCancelShortcut() {
  if (store && store.get('shortcut') !== 'Escape') globalShortcut.unregister('Escape');
}

function clearUndoShortcut(refreshTray = false) {
  if (undoTimer) clearTimeout(undoTimer);
  undoTimer = null;
  if (undoAvailable) globalShortcut.unregister(UNDO_SHORTCUT);
  undoAvailable = false;
  undoTarget = null;
  if (refreshTray) updateTrayMenu();
}

async function performUndo() {
  if (!undoAvailable) return;
  const target = undoTarget;
  clearUndoShortcut(false);
  const ok = await textInjector?.undo(target) === true;
  updateTrayMenu();
  try {
    if (recordingWindow && !recordingWindow.isDestroyed()) {
      setRecordingWindowMode('compact');
      recordingWindow.showInactive();
      sendToRecorder('undo:result', {
        ok,
        message: ok ? '已撤销上次粘贴' : '原窗口不可用，未发送撤销',
      }, { requireReady: false });
    }
  } catch {}
}

function armUndoShortcut(target) {
  clearUndoShortcut(false);
  if (!textInjector || !target || globalShortcut.isRegistered(UNDO_SHORTCUT)) return false;
  undoTarget = target;
  undoAvailable = globalShortcut.register(UNDO_SHORTCUT, performUndo);
  if (!undoAvailable) {
    undoTarget = null;
    return false;
  }
  undoTimer = setTimeout(() => clearUndoShortcut(true), UNDO_WINDOW_MS);
  updateTrayMenu();
  return true;
}

function clearPrewarmTimer() {
  if (prewarmTimer) clearTimeout(prewarmTimer);
  prewarmTimer = null;
}

function scheduleLocalLlmPrewarm(delayMs = 15000) {
  clearPrewarmTimer();
  if (!store || store.get('prewarmLocalLlm') !== true || runtimeHealth.safeMode) return;
  prewarmTimer = setTimeout(runLocalLlmPrewarm, delayMs);
}

async function runLocalLlmPrewarm() {
  prewarmTimer = null;
  if (prewarmInFlight || !store) return;
  const cfg = store.store;
  let idleSeconds = 0;
  try { idleSeconds = powerMonitor.getSystemIdleTime(); } catch {}
  const allowed = shouldPrewarmLocalLlm({
    enabled: cfg.prewarmLocalLlm,
    backend: cfg.llmBackend,
    modelReady: llmModels.isLlmModelReady(cfg.llmLocalModelId),
    isBusy: isRecording || isProcessing,
    idleSeconds,
  });
  if (!allowed) {
    if (cfg.prewarmLocalLlm && cfg.llmBackend === 'local'
      && llmModels.isLlmModelReady(cfg.llmLocalModelId)) {
      scheduleLocalLlmPrewarm(15000);
    }
    return;
  }

  prewarmInFlight = true;
  broadcastLlmModelProgress({ id: cfg.llmLocalModelId, phase: 'prewarming', percent: 100 });
  try {
    const mode = resolveEffectiveMode({
      selectedModeId: cfg.inputMode,
      customModes: cfg.customModes,
      appCategory: 'unknown',
      autoModeByApp: false,
    });
    await prewarmLocalLlm(buildSystemPrompt({
      vocabulary: (cfg.dictionary || []).map(row => row.word).join('\n') || cfg.customVocabulary,
      mode,
      appCategory: 'unknown',
    }), cfg);
    broadcastLlmModelProgress({ id: cfg.llmLocalModelId, phase: 'prewarmed', percent: 100 });
  } catch (error) {
    console.warn('[MicMore] 本地 LLM 预热失败，稍后仍可正常按需加载:', error.message);
    broadcastLlmModelProgress({
      id: cfg.llmLocalModelId,
      phase: 'prewarm-error',
      error: error.message,
    });
  } finally {
    prewarmInFlight = false;
  }
}

function releaseFlowTarget(flow) {
  if (!flow || flow.targetReleased) return;
  flow.targetReleased = true;
  void flow.targetPromise.then(captured => textInjector?.releaseTarget?.(captured?.target)).catch(() => {});
}

function cancelCurrentFlow() {
  // 取消流程时一并静音，避免卡片已经消失而朗读还在继续。
  speechSession.stop('cancelled');
  if (regionSession.active) {
    regionSession.cancel('user');
    unregisterCancelShortcut();
    return true;
  }
  const current = recordingSessions.active;
  if (!current) return false;
  if (current.job && !current.job.cancel()) return false;
  if (current.practice && settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send('practice:result', { text: '', rawText: '', error: '试说已取消' });
  previewSession.cancel('user', current.id);
  recordingSessions.cancel(current.id);
  releaseFlowTarget(current);
  if (activeProcessJob === current.job) activeProcessJob = null;
  syncFlowState();

  sendProcessState(current.id, 'cancelled', '已取消');
  sendToRecorder('recording:cancel', { sessionId: current.id }, { requireReady: false });
  unregisterCancelShortcut();
  updateTrayMenu();
  return true;
}

// ----------------------------------------------------------------------------
// 单实例锁
// ----------------------------------------------------------------------------
// Isolated fixtures for real Electron integration tests; ignored by packaged builds.
if (!app.isPackaged && process.env.MICMORE_TEST_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.MICMORE_TEST_USER_DATA));
}
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (settingsWindow) {
      if (settingsWindow.isMinimized()) settingsWindow.restore();
      settingsWindow.focus();
    } else {
      createSettingsWindow();
    }
  });
}

// ----------------------------------------------------------------------------
// 渲染进程入口加载：dev 用 Vite dev server（HMR），生产用打包后的静态文件
// ----------------------------------------------------------------------------
function getTrustedDevServerUrl() {
  if (app.isPackaged || !process.env.VITE_DEV_SERVER_URL) return '';
  try {
    const url = new URL(process.env.VITE_DEV_SERVER_URL);
    const hostname = url.hostname.toLowerCase();
    const loopback = hostname === 'localhost'
      || hostname === '127.0.0.1'
      || hostname === '[::1]';
    if (!loopback || !['http:', 'https:'].includes(url.protocol)
      || url.username || url.password || (url.pathname && url.pathname !== '/')) {
      return '';
    }
    return `${url.origin}/`;
  } catch {
    return '';
  }
}

const VITE_DEV_SERVER_URL = getTrustedDevServerUrl();

function rendererEntryUrl(entry) {
  if (VITE_DEV_SERVER_URL) {
    return new URL(`src/${entry}/index.html`, VITE_DEV_SERVER_URL).href;
  }
  return pathToFileURL(path.join(__dirname, 'dist', 'src', entry, 'index.html')).href;
}

function loadRenderer(win, entry) {
  const expectedUrl = rendererEntryUrl(entry);
  rendererEntries.set(entry, expectedUrl);
  if (VITE_DEV_SERVER_URL) {
    return win.loadURL(expectedUrl);
  } else {
    return win.loadFile(path.join(__dirname, 'dist', 'src', entry, 'index.html'));
  }
}

function expectedWindowForRole(role) {
  return role === 'recorder' ? recordingWindow : settingsWindow;
}

function isTrustedRoleFrame(webContents, role, frameUrl = '') {
  const win = expectedWindowForRole(role);
  if (!win || win.isDestroyed() || webContents !== win.webContents) return false;
  const expected = rendererEntries.get(role);
  const actual = String(frameUrl || webContents.getURL() || '');
  return !!expected && actual === expected;
}

function isTrustedRecorderPermissionRequest(webContents, details = {}) {
  const expected = rendererEntries.get('recorder');
  if (!expected || details.isMainFrame === false) return false;
  if (!isTrustedRoleFrame(
    webContents,
    'recorder',
    webContents?.mainFrame?.url || webContents?.getURL?.(),
  )) {
    return false;
  }
  const requestingUrl = String(details.requestingUrl || '');
  if (requestingUrl && requestingUrl !== expected) return false;
  const requestingOrigin = String(details.requestingOrigin || details.securityOrigin || '');
  if (requestingOrigin) {
    try {
      if (new URL(requestingOrigin).origin !== new URL(expected).origin) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function assertRoleSender(event, role) {
  if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) {
    throw new Error('IPC_DENIED: 仅允许主 frame 调用');
  }
  const frameUrl = event.senderFrame?.url || event.sender.getURL();
  if (!isTrustedRoleFrame(event.sender, role, frameUrl)) {
    throw new Error('IPC_DENIED: 窗口角色或来源无效');
  }
}

function handleForRole(channel, role, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    assertRoleSender(event, role);
    return handler(event, ...args);
  });
}

function hardenWindow(win, role) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  for (const eventName of ['will-navigate', 'will-redirect']) {
    win.webContents.on(eventName, (event, url) => {
      if (url !== rendererEntries.get(role)) event.preventDefault();
    });
  }
}

function scheduleRecordingWindowRecovery() {
  if (app.isQuitting) return;
  setTimeout(() => {
    if (!app.isQuitting && (!recordingWindow || recordingWindow.isDestroyed())) {
      createRecordingWindow();
    }
  }, 500);
}

function releaseRecordingWindow(window, reason) {
  if (recordingWindow !== window) return false;
  recorderReady = false;
  recordingWindow = null;
  cancelMicrophoneTest('录音组件已关闭', false);
  previewSession.cancel(reason);
  cancelCurrentFlow();
  scheduleRecordingWindowRecovery();
  return true;
}

// ----------------------------------------------------------------------------
// 录音浮窗
// ----------------------------------------------------------------------------
function createRecordingWindow() {
  const bounds = getRecordingWindowBounds(COMPACT_RECORDER_SIZE, 56);

  recordingWindow = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    movable: false,
    show: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-recorder.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });

  recorderReady = false;
  recordingWindow.setAlwaysOnTop(true, 'screen-saver');
  recordingWindow.setVisibleOnAllWorkspaces(true);
  recordingWindow.webContents.on('did-start-loading', () => {
    const wasReady = recorderReady;
    recorderReady = false;
    cancelMicrophoneTest('录音组件正在重新加载', false);
    previewSession.cancel('recorder-reloading');
    // 初次加载时保留“先按快捷键、后完成 ready”的会话；已就绪页面的
    // reload 会丢失 MediaRecorder/转换 Promise，必须释放主进程会话。
    if (wasReady) cancelCurrentFlow();
  });
  const window = recordingWindow;
  recordingWindow.on('closed', () => {
    releaseRecordingWindow(window, 'recorder-closed');
  });
  hardenWindow(recordingWindow, 'recorder');
  attachRendererRecovery(recordingWindow, 'recorder');
  loadRenderer(recordingWindow, 'recorder');
}

// ----------------------------------------------------------------------------
// 设置窗口
// ----------------------------------------------------------------------------
function createSettingsWindow() {
  if (settingsWindow) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 1040,
    height: 800,
    minWidth: 760,
    minHeight: 620,
    title: 'MicMore',
    titleBarStyle: process.platform === 'win32' ? 'hidden' : 'default',
    titleBarOverlay: process.platform === 'win32'
      ? { color: '#17181E', symbolColor: '#DEE0EC', height: 47 }
      : undefined,
    useContentSize: true,
    resizable: true,
    minimizable: true,
    maximizable: true,
    autoHideMenuBar: true,
    backgroundColor: '#17181E',
    icon: getTrayIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload-settings.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });

  settingsWindow.setMenuBarVisibility(false);
  hardenWindow(settingsWindow, 'settings');
  attachRendererRecovery(settingsWindow, 'settings');
  loadRenderer(settingsWindow, 'settings');

  settingsWindow.on('blur', () => { void shortcutService?.capture(false).catch(() => {}); });
  settingsWindow.on('closed', () => {
    void shortcutService?.capture(false).catch(() => {});
    if (recordingSessions.active?.practice) cancelCurrentFlow();
    settingsWindow = null;
  });
}

function attachRendererRecovery(window, kind) {
  window.webContents.on('render-process-gone', (_event, details) => {
    const reason = String(details?.reason || 'unknown').slice(0, 40);
    diagnosticLog?.record('renderer_gone', {
      phase: kind,
      reason,
      crashCount: runtimeHealth.consecutiveUncleanStarts,
      safeMode: runtimeHealth.safeMode,
    });
    qualityMetrics?.recordRendererCrash();
    if (app.isQuitting || reason === 'clean-exit') return;

    if (kind === 'recorder' && recordingWindow === window) {
      releaseRecordingWindow(window, 'recorder-crashed');
      try { window.destroy(); } catch {}
    } else if (kind === 'settings' && settingsWindow === window) {
      try { window.destroy(); } catch {}
      settingsWindow = null;
      setTimeout(() => { if (!app.isQuitting && !settingsWindow) createSettingsWindow(); }, 500);
    }
  });
}

// ----------------------------------------------------------------------------
// 托盘
// ----------------------------------------------------------------------------
function getTrayIconPath() {
  return path.join(__dirname, 'assets', 'icon.png');
}

function setupTray() {
  let trayIcon;
  try {
    trayIcon = nativeImage.createFromPath(getTrayIconPath());
    if (trayIcon.isEmpty()) trayIcon = nativeImage.createEmpty();
  } catch (_e) {
    trayIcon = nativeImage.createEmpty();
  }

  tray = new Tray(trayIcon);
  updateTrayMenu();
  tray.setToolTip('MicMore - 按下快捷键开始录音');
  tray.on('double-click', () => createSettingsWindow());
}

function updateTrayMenu() {
  if (!tray) return;
  const sc = shortcutService?.status?.effective || store.get('shortcut');
  const modes = listInputModes(store.get('customModes'));
  const selectedMode = modes.find((mode) => mode.id === store.get('inputMode')) || modes[1];
  const contextMenu = Menu.buildFromTemplate([
    { label: `状态: ${isRecording ? '录音中' : isProcessing ? '处理中' : '空闲'}`, enabled: false },
    { label: `快捷键: ${sc}`, enabled: false },
    { label: `录音模式: ${store.get('recordingMode') === 'push-to-talk' ? '按住说话' : '按键切换'}`, enabled: false },
    {
      label: `表达模式: ${selectedMode?.name || '清理口语'}`,
      submenu: modes.map((mode) => ({
        label: mode.name,
        type: 'radio',
        checked: mode.id === selectedMode?.id,
        click: () => {
          void persistConfigPatch(
            { inputMode: mode.id, autoModeByApp: false },
            { source: 'tray' },
          ).catch(error => dialog.showErrorBox('无法切换表达模式', error.message));
        },
      })),
    },
    {
      label: '撤销上次粘贴（8 秒内）',
      accelerator: UNDO_SHORTCUT,
      enabled: undoAvailable,
      click: performUndo,
    },
    {
      label: updateService?.state?.phase === 'downloaded'
        ? `重启安装 ${updateService.state.version || '更新'}`
        : '检查更新',
      enabled: !['checking', 'downloading'].includes(updateService?.state?.phase),
      click: () => updateService?.state?.phase === 'downloaded'
        ? updateService.install()
        : updateService?.check(),
    },
    { type: 'separator' },
    { label: '设置...', click: createSettingsWindow },
    { type: 'separator' },
    { label: '退出', click: () => { app.isQuitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(contextMenu);
}

// ----------------------------------------------------------------------------
// 快捷键
// ----------------------------------------------------------------------------
function showShortcutRegistrationError(shortcut, detail = '') {
  const label = shortcutDisplayName(shortcut);
  const suffix = detail ? `\n\n${detail}` : '';
  console.warn(`[MicMore] 快捷键注册失败: ${shortcut}${detail ? ` (${detail})` : ''}`);
  diagnosticLog?.record('shortcut_registration_failed', {
    shortcut: String(shortcut || '').slice(0, 40),
    outcome: 'error',
  });
  dialog.showErrorBox(
    '快捷键不可用',
    `无法注册快捷键“${label}”。它可能被系统或其他软件占用，请在设置中换一个快捷键。${suffix}`
  );
}

async function registerShortcut(shortcut = store.get('shortcut'), { allowFallback = true } = {}) {
  const cfg = { ...store.store, shortcut };
  let bindings;
  try { bindings = bindingsFromConfig(cfg); }
  catch (error) {
    if (!allowFallback) throw error;
    await shortcutService.apply(bindingsFromConfig({ shortcut: 'F2' }), { allowFallback: true });
    shortcutService.setStatus({ phase: 'degraded', effective: 'F2', message: '旧快捷键暂不兼容，当前使用 F2。原配置已保留，请在设置中重新绑定。' });
    return shortcutService.status;
  }
  return shortcutService.apply(bindings, { allowFallback });
}

async function handleRecordingShortcut(event = { action: 'dictate', phase: 'toggle' }) {
  if (event.phase === 'stop') {
    const flow = recordingSessions.active;
    if (flow?.triggerAction === event.action && flow?.phase === 'recording') stopRecording(flow.id);
    return;
  }
  // 框选进行中再按任意语音键即取消框选。
  if (regionSession.active) { cancelCurrentFlow(); return; }
  // 朗读中：再按朗读键只是停止；按其他语音键先停止朗读，再继续处理这次按键。
  if (speechSession.active) {
    speechSession.stop('user');
    if (event.action === 'speak') return;
  }
  // 答案卡片打开时流程可被打断：关闭卡片后继续处理这次按键。
  if (isProcessing && !(await interruptAnswerCard())) return;
  if (isRecording) {
    if (event.phase === 'toggle') stopRecording();
    return;
  }
  const cfg = store.store;
  const key = deepseekKey(cfg, DEEPSEEK);
  // 朗读选中文字不经过语音识别，不要求识别服务已配置。
  if (event.action !== 'speak' && needsAsrSetup(cfg, key)) { createSettingsWindow(); return; }
  assertActionAvailable(event.action, cfg, {
    nativeReady: !!nativeInput?.ready,
    selectionSupported: process.platform === 'win32',
    deepseekKey: key,
  });
  if (event.action === 'speak') {
    await startSpeakSelection(event);
    return;
  }
  if (event.action === 'look-region') {
    await startRegionLook(event);
    return;
  }
  startRecording({
    action: event.action,
    operation: OPERATION_BY_ACTION.get(event.action) || 'dictate',
    snapshot: event.target,
    screen: event.action === 'look' ? { source: 'window' } : null,
  });
}

// 听一下：读取当前选中的文字并朗读。不录音，也不经过 AI。
async function startSpeakSelection(event) {
  if (!recordingWindow || recordingWindow.isDestroyed()) createRecordingWindow();
  const target = await textInjector.captureTarget({ snapshot: event.target });
  const selection = target ? await textInjector.readSelection(target).catch(() => null) : null;
  const text = String(selection?.text || '').trim();
  if (!text) {
    // 没有选区是常见情况，用浮窗提示即可，不弹出错误对话框。
    recordingWindow.showInactive();
    sendToRecorder('speech:stop', { playbackId: '', reason: 'error', error: '请先选中要朗读的文字' });
    return;
  }
  startSpeech(text);
}

async function interruptAnswerCard() {
  const flow = recordingSessions.active;
  if (!flow?.interruptible) return false;
  previewSession.cancel('interrupted', flow.id);
  // 卡片关闭后 audio:process 的收尾只剩同步步骤，让出几轮事件循环即可释放会话。
  for (let turn = 0; turn < 50 && recordingSessions.active === flow; turn += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }
  return recordingSessions.active !== flow;
}

// ----------------------------------------------------------------------------
// 看屏幕：截图只在内存中流转，不写磁盘、历史或日志
// ----------------------------------------------------------------------------
async function captureForLook(target, allowScreenFallback) {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  if (process.platform === 'win32' && target?.hwnd) {
    const image = await captureWindow({
      capturer: desktopCapturer,
      hwnd: target.hwnd,
      size: physicalSize(display),
    });
    if (image) return { image, source: 'window' };
    // Display captures can also include overlapping private windows.
    if (!allowScreenFallback) return null;
    try {
      const rect = await textInjector?.windowRect?.(target);
      if (rect) {
        const home = screen.getDisplayMatching(screen.screenToDipRect(null, rect));
        const full = await captureDisplay({ capturer: desktopCapturer, display: home });
        const crop = full && windowRectInImage(
          rect,
          screen.dipToScreenRect(null, home.bounds),
          full.getSize(),
        );
        if (crop) return { image: full.crop(crop), source: 'window' };
        if (full) return { image: full, source: 'screen' };
      }
    } catch {}
  }
  if (!allowScreenFallback) return null;
  const full = await captureDisplay({ capturer: desktopCapturer, display });
  return full ? { image: full, source: 'screen' } : null;
}

function beginScreenContext(flow, request, snapshot) {
  const run = async () => {
    let capture;
    try {
      if (request.image) capture = { image: request.image, source: 'region' };
      else {
        // 已捕获的目标带有原生服务实例号，窗口矩形查询需要它；取不到时退回按键时的快照。
        const captured = await flow.targetPromise;
        capture = await captureForLook(captured?.target || snapshot, flow.config.allowScreenFallback === true);
      }
    } finally {
      // 截图完成后恢复浮窗可被截屏，不影响用户自己的截图与录屏。
      try { recordingWindow?.setContentProtection(false); } catch {}
    }
    if (!capture) throw new Error('未能截取屏幕内容，请检查屏幕录制权限或改用框选');
    const thumbnail = toJpegDataUrl(capture.image, { maxWidth: 360, quality: 72 });
    const { text, truncated } = await recognizeImage({
      image: toOcrPng(capture.image),
      apiKey: deepseekKey(flow.config, DEEPSEEK),
      signal: flow.captureController.signal,
      origin: DEEPSEEK,
    });
    if (!text) throw new Error('截图中没有识别到文字');
    return { source: capture.source, text, thumbnail, truncated };
  };
  // OCR 与用户说话并行；结果在处理阶段才被 await，先挂空 catch 避免未处理的拒绝。
  const promise = run();
  promise.catch(() => {});
  return promise;
}

async function startRegionLook(event) {
  speechSession.stop('interrupted');
  if (!recordingWindow || recordingWindow.isDestroyed()) createRecordingWindow();
  if (!recorderReady) throw new Error('录音窗口尚未就绪，请稍后再试');
  clearUndoShortcut(true);
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  // 先冻结画面再显示框选层，框选层本身不会进入截图。
  const image = await captureDisplay({ capturer: desktopCapturer, display });
  if (!image) throw new Error('未能截取屏幕，请检查屏幕录制权限');
  if (isRecording || isProcessing || regionSession.active) return;
  registerCancelShortcut();
  const result = await regionSession.request({
    display,
    image: toJpegDataUrl(image, { quality: 82 }),
  });
  if (result.action !== 'confirm') {
    unregisterCancelShortcut();
    return;
  }
  const rect = scaleRectToImage(result.rect, display.bounds, image.getSize());
  if (!rect) {
    unregisterCancelShortcut();
    throw new Error('框选区域太小，请重新框选');
  }
  startRecording({
    action: event.action,
    operation: 'ask',
    snapshot: event.target,
    screen: { source: 'region', image: image.crop(rect) },
  });
}

function toggleRecording() {
  if (needsAsrSetup(store.store, deepseekKey(store.store, DEEPSEEK))) {
    createSettingsWindow();
    return;
  }
  if (isProcessing) return;
  if (!isRecording) startRecording();
  else stopRecording();
}

function captureTargetContext(includeProcessName, signal, snapshot = null, operation = 'dictate', readSelection = false) {
  if (!textInjector) {
    return Promise.resolve({
      target: null,
      appContext: { category: 'unknown', label: '不支持自动粘贴' },
    });
  }
  return Promise.resolve(textInjector.captureTarget({ includeProcessName, signal, snapshot }))
    .then(async (snapshot) => {
      if (!snapshot) {
        return {
          target: null,
          appContext: { category: 'unknown', label: '未捕获目标' },
        };
      }
      const appContext = includeProcessName
        ? classifyApp(snapshot.processName)
        : { category: 'unknown', label: '未启用' };
      const { processName, ...target } = snapshot;
      const appRule = store.get('appRules')?.find(rule => rule.app === String(processName || '').toLowerCase().replace(/\.exe$/, ''));
      // 编辑持有带令牌的可写选区；问一下只读取文字作为上下文，允许只读文本且不产生令牌。
      const selection = operation === 'edit'
        ? await textInjector.captureSelection?.(target).catch(() => null)
        : readSelection
          ? await textInjector.readSelection?.(target).catch(() => null)
          : null;
      if (selection?.token) target.selectionToken = selection.token;
      return { target: Object.freeze(target), appContext, appRule, selection };
    })
    .catch(() => ({
      target: null,
      appContext: { category: 'unknown', label: '未捕获目标' },
    }));
}

// 浮窗要显示的“当前功能”：动作、补充说明，以及用来结束录音的快捷键。
function recordingPayload(flow) {
  const action = flow.triggerAction || 'dictate';
  const binding = shortcutService?.bindings.find(item => item.action === action && item.enabled);
  // 降级为 F2 时所有动作都由 F2 触发；试说由首页按钮结束，不提示快捷键。
  const shortcut = flow.practice ? ''
    : shortcutService?.status.phase === 'degraded' ? 'F2'
      : binding?.shortcut || '';
  return {
    sessionId: flow.id,
    maxDurationMs: MAX_RECORDING_MS,
    deviceId: flow.config?.microphoneDeviceId || '',
    operation: flow.operation || 'dictate',
    action,
    detail: describeAction(action, flow.config || store.store, { practice: flow.practice === true }),
    shortcut,
  };
}

function startRecording({ action = 'dictate', operation = 'dictate', snapshot = null, practice = false, screen: screenRequest = null } = {}) {
  // 开始录音前停止朗读，避免把朗读的声音录进去。
  speechSession.stop('interrupted');
  clearUndoShortcut(true);
  const includeProcessName = store.get('contextAwarenessEnabled') === true;
  // 看屏幕时上下文来自截图；否则仅在用户开启后读取选中文字。
  const readSelection = operation === 'ask' && !screenRequest
    && store.get('assistantSelectionContext') === true;
  let flow;
  try {
    // targetFactory 在 start 内同步调用，保证浮窗显示前就开始捕获前台窗口；
    // controller 归该 UUID 会话所有，取消/结束会中止仍在运行的系统查询。
    flow = recordingSessions.start({
      targetFactory: (signal) => captureTargetContext(includeProcessName, signal, snapshot, operation, readSelection),
    });
  } catch (error) {
    if (error instanceof RecordingSessionError && error.code === 'BUSY') return '';
    throw error;
  }
  // 历史重贴只能复用当前代际成功保留下来的脱敏快照。新会话开始后，
  // 上一代目标即使仍存活也不再可用。
  flow.operation = operation;
  flow.triggerAction = action;
  flow.config = structuredClone(store.store);
  flow.practice = practice;
  lastSuccessfulTarget = null;
  cancelMicrophoneTest('麦克风检测已被录音操作中断');
  syncFlowState();
  updateTrayMenu();
  if (!recordingWindow || recordingWindow.isDestroyed()) createRecordingWindow();
  if (screenRequest) {
    // 整屏回退截图时不能把自己的浮窗截进去；截图完成后立即恢复。
    if (!screenRequest.image) {
      try { recordingWindow.setContentProtection(true); } catch {}
    }
    flow.contextPromise = beginScreenContext(flow, screenRequest, snapshot);
  }
  recordingWindow.showInactive();
  sendToRecorder('recording:start', recordingPayload(flow));
  registerCancelShortcut();
  return flow.id;
}

function stopRecording(sessionId = recordingSessions.active?.id) {
  let flow;
  try {
    flow = recordingSessions.stop(sessionId);
  } catch {
    return false;
  }
  syncFlowState();
  updateTrayMenu();
  sendProcessState(flow.id, 'preparing', '正在整理录音…');
  if (!sendToRecorder('recording:stop', { sessionId: flow.id })) {
    cancelCurrentFlow();
    return false;
  }
  return true;
}

// ----------------------------------------------------------------------------
// IPC: 主流程
// ----------------------------------------------------------------------------
function errorResult(error, sessionId = '') {
  const code = error?.code || 'PROCESS_FAILED';
  return {
    ok: false,
    code,
    error: error?.message || String(error),
    sessionId,
  };
}

handleForRole('recorder:ready', 'recorder', () => {
  const becameReady = !recorderReady;
  recorderReady = true;
  const flow = recordingSessions.active;
  if (becameReady && flow?.phase === 'recording') {
    sendToRecorder('recording:start', recordingPayload(flow));
  }
  return {
    ok: true,
    active: flow ? { sessionId: flow.id, phase: flow.phase } : null,
  };
});

handleForRole('audio:process', 'recorder', async (_event, request) => {
  const sessionId = String(request?.sessionId || '');
  const current = recordingSessions.get(sessionId);
  if (!current) {
    return errorResult(
      new RecordingSessionError('STALE_SESSION', '录音会话已过期'),
      sessionId,
    );
  }
  if (!['recording', 'awaiting-audio'].includes(current.phase) || current.job) {
    return errorResult(
      new RecordingSessionError('BUSY', '音频正在处理中'),
      sessionId,
    );
  }

  let audioBuffer;
  try {
    ({ buffer: audioBuffer } = validateRecorderAudio(request?.audio));
  } catch (error) {
    releaseFlowTarget(recordingSessions.cancel(sessionId));
    syncFlowState();
    unregisterCancelShortcut();
    updateTrayMenu();
    sendProcessState(sessionId, 'error', error.message, { code: error.code });
    return errorResult(error, sessionId);
  }

  const job = new ProcessJob(sessionId);
  let flow;
  try {
    flow = recordingSessions.beginProcessing(sessionId, job);
  } catch (error) {
    return errorResult(error, sessionId);
  }
  activeProcessJob = job;
  syncFlowState();
  const startedAt = Date.now();
  let cfg = null;
  let outcome = 'error';
  let errorCategory = '';
  let pasteAttempted = false;
  let pasteSucceeded = false;
  let appContext = { category: 'unknown', label: '未启用' };
  let deliveryTarget = null;

  try {
    cfg = flow.config || store.store;
    if (needsAsrSetup(cfg, deepseekKey(cfg, DEEPSEEK))) {
      throw new Error(cfg.asrBackend === 'deepseek' ? '未配置 DeepSeek API Key' : '未配置 ASR 服务地址');
    }

    job.setPhase('transcribing');
    sendProcessState(flow.id, 'transcribing', '正在识别语音…');
    let text = await transcribe(audioBuffer, cfg, job.signal, (current, total) => {
      sendProcessState(flow.id, 'transcribing', `正在识别 ${current}/${total} 段…`);
    }, (progress) => broadcastModelProgress(progress, flow.id));
    job.ensureActive();
    if (!text || !text.trim()) throw new Error('未识别到语音内容');
    const rawText = text;
    text = applyDictionary(text, cfg.dictionary);
    let polished = false;
    // 快捷短语：整句等于口令时原样输出预设内容，完全离线，不再交给 AI 润色。
    const snippet = flow.operation === 'dictate' ? matchSnippet(text, cfg.snippets) : null;
    if (snippet) text = snippet.text;
    const captured = await flow.targetPromise;
    job.ensureActive();
    appContext = captured?.appContext || appContext;
    deliveryTarget = captured?.target || null;
    const inputMode = resolveEffectiveMode({
      selectedModeId: cfg.enablePostProcess ? (cfg.contextAwarenessEnabled && cfg.autoModeByApp && captured?.appRule?.mode || cfg.inputMode) : 'original',
      customModes: cfg.customModes,
      appCategory: appContext.category,
      autoModeByApp: cfg.enablePostProcess && cfg.contextAwarenessEnabled && cfg.autoModeByApp && !captured?.appRule,
    });

    if (flow.operation === 'memo') {
      // 随口记只写入本机的随口记列表，不粘贴、不进历史。
      const notice = await runMemoOperation({ flow, job, cfg, text, rawText });
      outcome = 'success';
      return { ok: true, sessionId: flow.id, delivery: 'memo', notice };
    }

    if (flow.operation === 'ask') {
      // 问一下有自己的交付方式（答案卡片），不进入下面的润色、预览与自动粘贴。
      const asked = await runAskOperation({ flow, job, cfg, question: text, captured });
      pasteAttempted = asked.pasteAttempted;
      pasteSucceeded = asked.pasteSucceeded;
      outcome = 'success';
      return asked.response;
    }

    if (flow.operation === 'translate' || flow.operation === 'edit') {
      job.setPhase('polishing');
      sendProcessState(flow.id, 'polishing', flow.operation === 'edit' ? '正在编辑所选文字…' : '正在翻译…');
      text = await runAdvancedOperation({
        operation: flow.operation, text, rawText, selection: captured?.selection, cfg,
        ensureActive: () => job.ensureActive(),
        generate: (input, prompt) => cfg.llmBackend === 'local'
          ? postProcessLocal(input, prompt, cfg, progress => broadcastLlmModelProgress(progress, flow.id), job.signal)
          : postProcess(input, cfg, job.signal, prompt),
        recover: async payload => {
          recordingSessions.setPhase(flow.id, 'preview');
          const response = await requestTextPreview(flow.id, { ...payload, appLabel: appContext.label });
          job.ensureActive();
          if (response.action === 'retry') {
            recordingSessions.setPhase(flow.id, 'processing');
            sendProcessState(flow.id, 'polishing', '正在重试 AI 处理…');
          }
          return response;
        },
      });
      polished = true;
      job.ensureActive();
    } else if (!snippet && cfg.enablePostProcess && inputMode.id !== 'original') {
      const systemPrompt = buildSystemPrompt({
        vocabulary: (cfg.dictionary || []).map(row => row.word).join('\n') || cfg.customVocabulary,
        mode: inputMode,
        appCategory: appContext.category,
      });
      try {
        const shouldPolish = cfg.llmBackend === 'local' || !!cfg.llmApiKey;
        if (shouldPolish) {
          const chunks = splitTextForPostProcess(text);
          const outputs = [];
          job.setPhase('polishing');
          for (let index = 0; index < chunks.length; index += 1) {
            job.ensureActive();
            const progress = chunks.length > 1 ? ` ${index + 1}/${chunks.length} 段` : '';
            if (cfg.llmBackend === 'local') {
              // 本地 GGUF：无需 API key，全程离线
              sendProcessState(
                flow.id,
                'polishing',
                `正在以“${inputMode.name}”本地润色${progress}…`,
              );
              outputs.push(await postProcessLocal(
                chunks[index],
                systemPrompt,
                cfg,
                (modelProgress) => broadcastLlmModelProgress(modelProgress, flow.id),
                job.signal,
              ));
            } else {
              // 云端 OpenAI 兼容（DeepSeek 等）
              sendProcessState(
                flow.id,
                'polishing',
                `正在以“${inputMode.name}”AI 润色${progress}…`,
              );
              outputs.push(await postProcess(chunks[index], cfg, job.signal, systemPrompt));
            }
          }
          text = outputs.join('\n');
          polished = outputs.length > 0;
        }
        job.ensureActive();
      } catch (e) {
        if (e instanceof ProcessCancelledError) throw e;
        console.warn('[MicMore] LLM 润色失败，使用原始转写:', e.message);
        sendProcessState(flow.id, 'polishing-fallback', '润色失败，正在使用识别原文…');
      }
    }

    if (flow.practice) {
      if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send('practice:result', { text, rawText });
      outcome = 'success';
      sendProcessState(flow.id, 'done', '试说完成，请回到首页查看');
      return { ok: true, text, sessionId: flow.id, delivery: 'practice' };
    }

    if (cfg.previewBeforePaste || flow.operation === 'edit') {
      job.setPhase('preview');
      recordingSessions.setPhase(flow.id, 'preview');
      sendProcessState(flow.id, 'preview', '等待确认…');
      const preview = await requestTextPreview(flow.id, {
        text,
        rawText: flow.operation === 'edit' ? captured.selection.text : rawText,
        modeName: flow.operation === 'edit' ? '语音编辑' : flow.operation === 'translate' ? '语音翻译' : inputMode.name,
        appLabel: appContext.label,
        autoPaste: cfg.autoPaste === true,
      });
      if (preview.action !== 'confirm') {
        if ([
          'unavailable',
          'display-error',
          'recorder-reloading',
          'recorder-crashed',
          'disposed',
        ].includes(preview.reason)) {
          const error = new Error('预览窗口不可用，已取消交付');
          error.code = 'PREVIEW_UNAVAILABLE';
          throw error;
        }
        throw new ProcessCancelledError(
          preview.reason === 'timeout' ? '预览超时，已取消' : '预览已取消',
        );
      }
      text = String(preview.text || '').trim();
      if (!text) throw new Error('预览文本不能为空');
      job.ensureActive();
    }

    recordingSessions.setPhase(flow.id, 'delivering');
    job.setPhase('pasting');
    unregisterCancelShortcut();
    sendProcessState(
      flow.id,
      'pasting',
      cfg.autoPaste ? '正在粘贴…' : '正在写入剪贴板…',
    );
    const delivery = await injectText(text, cfg.autoPaste, deliveryTarget);
    pasteAttempted = cfg.autoPaste === true;
    pasteSucceeded = delivery.pasted === true;
    job.ensureActive();
    // 自动粘贴会在注入器内验证 HWND/PID 或 Bundle ID/PID；验证失败
    // 必须丢弃快照。仅复制模式保留本代捕获目标，供随后显式历史重贴使用。
    lastSuccessfulTarget = cfg.autoPaste === true
      ? (delivery.pasted === true ? deliveryTarget : null)
      : deliveryTarget;
    job.setPhase('done');
    const canUndo = delivery.pasted === true && armUndoShortcut(deliveryTarget);
    sendProcessState(flow.id, 'done', delivery.pasted ? (canUndo ? '已粘贴，可在 8 秒内撤销' : '已粘贴') : '已复制，可手动粘贴');
    outcome = 'success';

    if (cfg.historyEnabled) {
      try {
        historyStore.prune(cfg.historyRetentionDays);
        historyStore.add({
          rawText,
          finalText: text,
          operation: flow.operation || 'dictate',
          language: flow.operation === 'translate' ? cfg.translationTarget : cfg.language,
          polished,
          asrBackend: cfg.asrBackend,
          llmBackend: polished ? cfg.llmBackend : '',
          autoPaste: cfg.autoPaste,
          pasteSucceeded: delivery.pasted === true,
          inputMode: inputMode.id,
          appCategory: appContext.category,
        });
        broadcastHistoryChanged();
      } catch (historyError) {
        console.warn('[MicMore] 历史记录写入失败:', historyError.message);
      }
    }
    if (flow.operation === 'translate' && cfg.ttsEnabled && cfg.speakTranslation
      && canSpeakLanguage(cfg.translationTarget) && deepseekKey(cfg, DEEPSEEK)) {
      // 翻译后朗读：等本次会话收尾（释放 Esc 等）之后再开始，朗读失败不影响已完成的粘贴。
      const spoken = text;
      setImmediate(() => { if (!recordingSessions.active) startSpeech(spoken, cfg, 'translation'); });
    }
    return {
      ok: true,
      text,
      undoAvailable: canUndo,
      delivery: delivery.pasted ? 'pasted' : 'copied',
      sessionId: flow.id,
    };
  } catch (err) {
    if (err instanceof ProcessCancelledError || job.cancelled) {
      outcome = 'cancelled';
      errorCategory = 'cancelled';
      sendProcessState(flow.id, 'cancelled', err.message || '已取消');
      return {
        ok: false,
        cancelled: true,
        code: 'CANCELLED',
        error: err.message || '已取消',
        sessionId: flow.id,
      };
    }
    if (flow.practice && settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send('practice:result', { text: '', rawText: '', error: err.message || '试说未完成' });
    errorCategory = classifyError(err);
    console.error('[MicMore] 处理失败:', err);
    sendProcessState(flow.id, 'error', err.message || '处理失败', {
      code: err.code || 'PROCESS_FAILED',
    });
    return errorResult(err, flow.id);
  } finally {
    if (activeProcessJob === job) activeProcessJob = null;
    const owned = recordingSessions.finish(flow);
    releaseFlowTarget(flow);
    if (owned) {
      syncFlowState();
      unregisterCancelShortcut();
      updateTrayMenu();
    }
    diagnosticLog?.record('audio_process', {
      outcome,
      errorCategory,
      durationMs: Date.now() - startedAt,
      asrBackend: cfg?.asrBackend || '',
      llmBackend: cfg?.llmBackend || '',
      postProcess: !!cfg?.enablePostProcess,
      autoPaste: !!cfg?.autoPaste,
      recordingMode: cfg?.recordingMode || '',
      inputMode: cfg?.inputMode || '',
      appCategory: appContext.category,
    });
    qualityMetrics?.recordAudio({
      outcome,
      durationMs: Date.now() - startedAt,
      pasteAttempted,
      pasteSucceeded,
    });
  }
});

// 随口记：把一条口述整理成待办／日程／笔记并保存到本机。
// AI 不可用或失败时按原文保存为笔记，任何情况下都不丢内容、不弹重试。
async function runMemoOperation({ flow, job, cfg, text, rawText }) {
  job.setPhase('polishing');
  let memo = plainMemo(text);
  // 本地模型未下载时不为了一条记录触发下载。
  const useLocal = cfg.llmBackend === 'local' && llmModels.isLlmModelReady(cfg.llmLocalModelId);
  const useCloud = cfg.llmBackend !== 'local' && !!String(cfg.llmApiKey || '').trim();
  if (useLocal || useCloud) {
    sendProcessState(flow.id, 'polishing', '正在整理这条记录…');
    try {
      const prompt = memoPrompt();
      const raw = useLocal
        ? await postProcessLocal(text, prompt, cfg, progress => broadcastLlmModelProgress(progress, flow.id), job.signal)
        : await completeJson(cfg, prompt, text, job.signal);
      memo = parseMemoJson(raw, text);
    } catch (error) {
      if (error instanceof ProcessCancelledError || job.cancelled) throw error;
      console.warn('[MicMore] 随口记整理失败，按原文保存:', error.message);
    }
  }
  job.ensureActive();
  const entry = memoStore.add({ ...memo, rawText });
  if (!entry) throw new Error('没有可记录的内容');
  broadcastMemosChanged();
  job.setPhase('done');
  return `已记下：${entry.title}`.slice(0, 26);
}

function broadcastMemosChanged() {
  try {
    if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send('memo:changed');
  } catch {}
}

handleForRole('memo:list', 'settings', () => memoStore.list());
handleForRole('memo:update', 'settings', (_event, id, patch) => {
  const entry = memoStore.update(String(id || ''), patch);
  if (entry) broadcastMemosChanged();
  return entry ? { ok: true, entry } : { ok: false, error: '记录不存在或内容为空' };
});
handleForRole('memo:delete', 'settings', (_event, id) => {
  const ok = memoStore.delete(String(id || ''));
  if (ok) broadcastMemosChanged();
  return { ok };
});
handleForRole('memo:clear', 'settings', () => {
  memoStore.clear();
  broadcastMemosChanged();
  return { ok: true };
});
handleForRole('memo:export', 'settings', async (_event, request) => {
  const format = request?.format === 'ics' ? 'ics' : 'markdown';
  const entries = memoStore.list();
  let content;
  let defaultPath = 'micmore-随口记.md';
  if (format === 'ics') {
    const entry = entries.find(item => item.id === String(request?.id || ''));
    if (!entry) return { ok: false, error: '记录不存在' };
    content = memoToIcs(entry);
    defaultPath = `${entry.title.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 40) || '日程'}.ics`;
  } else {
    content = memosToMarkdown(entries);
  }
  const result = await dialog.showSaveDialog(settingsWindow, {
    defaultPath,
    filters: [format === 'ics'
      ? { name: '日历', extensions: ['ics'] }
      : { name: 'Markdown', extensions: ['md'] }],
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  await require('fs').promises.writeFile(result.filePath, content, 'utf8');
  return { ok: true };
});

// 朗读：答案卡片上的“朗读”、浮窗上的停止、播放端的结束回报，以及设置页的试听。
handleForRole('speech:toggle', 'recorder', () => {
  if (speechSession.active) {
    speechSession.stop('user');
    return { ok: true, speaking: false };
  }
  if (activePreviewKind !== 'answer' || !activeAnswer) return { ok: false, error: '没有可朗读的内容' };
  startSpeech(activeAnswer.text, activeAnswer.cfg, 'answer');
  return { ok: true, speaking: true };
});
handleForRole('speech:cancel', 'recorder', () => ({ ok: speechSession.stop('user') }));
handleForRole('speech:finished', 'recorder', (_event, request) => ({
  ok: speechSession.finish(String(request?.playbackId || '')),
}));
handleForRole('tts:preview', 'settings', async (_event, draft) => {
  const cfg = mergeDraftConfig(draft, ['ttsVoice', 'asrBackend', 'asrApiKey', 'llmURL', 'llmApiKey']);
  if (!deepseekKey(cfg, DEEPSEEK)) return { ok: false, msg: '试听需要 DeepSeek API Key，请先在“模型与 AI”中填写' };
  if (isRecording || isProcessing || regionSession.active) return { ok: false, msg: '请先结束当前的语音任务' };
  if (!recordingWindow || recordingWindow.isDestroyed()) createRecordingWindow();
  if (!recorderReady) return { ok: false, msg: '录音窗口尚未就绪，请稍后再试' };
  const result = await startSpeech('你好，我是 MicMore 的朗读声音。', cfg, 'preview').done;
  if (result.reason === 'ended') return { ok: true, msg: '试听完成' };
  if (result.reason === 'error') return { ok: false, msg: result.error };
  if (result.reason === 'timeout') return { ok: false, msg: '没有收到播放结束的确认，请检查音频输出设备' };
  return { ok: false, msg: '试听已停止' };
});

// 问一下：生成答案并展示卡片；插入、复制都由用户在卡片上明确选择。
async function runAskOperation({ flow, job, cfg, question, captured }) {
  const target = captured?.target || null;
  let context = null;
  job.setPhase('polishing');
  if (flow.contextPromise) {
    sendProcessState(flow.id, 'polishing', '正在识别屏幕文字…');
    context = await flow.contextPromise;
    job.ensureActive();
  } else if (captured?.selection?.text) {
    context = { source: 'selection', text: captured.selection.text };
  }
  sendProcessState(flow.id, 'polishing', cfg.assistantWebSearch ? '正在查找答案…' : '正在思考…');

  const { answer, action } = await runAskFlow({
    question,
    context,
    ensureActive: () => job.ensureActive(),
    ask: ({ question: instruction, context: contextText }) => askAssistant({
      cfg,
      question: instruction,
      context: contextText,
      webSearch: cfg.assistantWebSearch === true,
      vocabulary: (cfg.dictionary || []).map(row => row.word).join('\n'),
      signal: job.signal,
      origin: DEEPSEEK,
      generateLocal: (input, prompt) => postProcessLocal(
        input, prompt, cfg, progress => broadcastLlmModelProgress(progress, flow.id), job.signal,
      ),
    }),
    recover: async payload => {
      recordingSessions.setPhase(flow.id, 'preview');
      const response = await requestTextPreview(flow.id, { ...payload, appLabel: '' });
      job.ensureActive();
      if (response.action === 'retry') {
        recordingSessions.setPhase(flow.id, 'processing');
        sendProcessState(flow.id, 'polishing', '正在重试 AI 处理…');
      }
      return response;
    },
    addHistory: result => {
      if (!cfg.historyEnabled) return;
      historyStore.prune(cfg.historyRetentionDays);
      // 只保存问题与答案；选中文字和屏幕识别文字不进入历史。
      historyStore.add({
        rawText: question,
        finalText: result.text,
        operation: 'ask',
        language: cfg.language,
        polished: true,
        asrBackend: cfg.asrBackend,
        llmBackend: cfg.llmBackend,
        autoPaste: false,
        pasteSucceeded: false,
        inputMode: 'original',
        appCategory: captured?.appContext?.category || 'unknown',
      });
      broadcastHistoryChanged();
    },
    showCard: async result => {
      job.setPhase('preview');
      recordingSessions.setPhase(flow.id, 'preview');
      // 卡片可能停留几分钟：期间不占用全局 Esc，新的语音键可以直接打断它。
      unregisterCancelShortcut();
      flow.interruptible = true;
      activeAnswer = { sessionId: flow.id, text: result.text, cfg };
      sendProcessState(flow.id, 'preview', '');
      const response = await requestTextPreview(flow.id, {
        kind: 'answer',
        canSpeak: cfg.ttsEnabled === true && !!deepseekKey(cfg, DEEPSEEK),
        text: result.text,
        rawText: question,
        modeName: '问一下',
        appLabel: '',
        autoPaste: false,
        sources: result.sources.map(({ title, site }) => ({ title, site })),
        web: result.web,
        context: context ? {
          source: context.source,
          chars: context.text.length,
          thumbnail: context.thumbnail || '',
          truncated: context.truncated === true,
        } : null,
        canInsert: !!target && !!textInjector,
      });
      flow.interruptible = false;
      // 卡片关闭后不再朗读它的内容。
      if (activeAnswer?.sessionId === flow.id) {
        activeAnswer = null;
        speechSession.stop('card-closed');
      }
      if (response.action === 'confirm') return { action: 'insert' };
      // 卡片显示不出来时不能让答案白白丢掉：改为复制到剪贴板。
      if (['unavailable', 'display-error', 'recorder-reloading', 'recorder-crashed', 'recorder-closed'].includes(response.reason)) {
        return { action: 'copy' };
      }
      return { action: response.action };
    },
  });

  const response = { ok: true, sessionId: flow.id };
  if (action === 'insert') {
    recordingSessions.setPhase(flow.id, 'delivering');
    job.setPhase('pasting');
    sendProcessState(flow.id, 'pasting', '正在插入…');
    const inserted = await injectText(answer.text, true, target);
    lastSuccessfulTarget = inserted.pasted === true ? target : null;
    job.setPhase('done');
    const canUndo = inserted.pasted === true && armUndoShortcut(target);
    return {
      response: { ...response, undoAvailable: canUndo, delivery: inserted.pasted ? 'pasted' : 'copied' },
      pasteAttempted: true,
      pasteSucceeded: inserted.pasted === true,
    };
  }
  if (action === 'copy' || action === 'copy-context') {
    clipboard.writeText(action === 'copy' ? answer.text : context?.text || '');
    return {
      response: { ...response, delivery: action === 'copy' ? 'answer-copied' : 'context-copied' },
      pasteAttempted: false,
      pasteSucceeded: false,
    };
  }
  return { response: { ...response, delivery: 'dismissed' }, pasteAttempted: false, pasteSucceeded: false };
}

handleForRole('preview:resolve', 'recorder', (_event, result) => {
  const allowed = activePreviewKind === 'answer'
    ? ['confirm', 'copy', 'copy-context']
    : ['confirm', 'retry'];
  const action = allowed.includes(result?.action) ? result.action : 'cancel';
  // 答案卡片的正文由主进程持有，不采用渲染进程回传的文字。
  const text = activePreviewKind === 'answer' ? '' : String(result?.text || '').trim().slice(0, 20000);
  if (action === 'confirm' && activePreviewKind !== 'answer' && !text) {
    return { ok: false, error: '文本不能为空' };
  }

  const ok = settlePreview({
    action,
    text,
    reason: action === 'cancel' ? 'user' : '',
    sessionId: String(result?.sessionId || ''),
    previewId: String(result?.previewId || ''),
  });
  return ok ? { ok: true } : { ok: false, error: '预览已结束' };
});

handleForRole('region:resolve', 'recorder', (_event, result) => {
  const regionId = String(result?.regionId || '');
  const ok = result?.action === 'confirm'
    ? regionSession.confirm(regionId, result.rect)
    : regionSession.cancel('user', regionId);
  if (ok && result?.action !== 'confirm') unregisterCancelShortcut();
  return ok ? { ok: true } : { ok: false, error: '框选已结束或区域太小' };
});

handleForRole('window:hide-recording', 'recorder', (_event, request) => {
  const sessionId = String(request?.sessionId || '');
  const active = recordingSessions.active;
  // A 的延迟隐藏回调绝不能隐藏或取消后来启动的 B。
  if (active && (!sessionId || active.id !== sessionId)) {
    return errorResult(
      new RecordingSessionError('STALE_SESSION', '录音会话已过期'),
      sessionId,
    );
  }
  if (recordingWindow && recordingWindow.isVisible()) recordingWindow.hide();
  // 麦克风失败、录音过短、音频解码失败都不会进入 audio:process，
  // 在窗口收起时必须释放主进程状态，否则快捷键会永久失效。
  const current = active?.id === sessionId ? active : null;
  if (current && !current.job) {
    if (current.practice && settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send('practice:result', { text: '', rawText: '', error: '试说未完成，请检查麦克风后重试' });
    releaseFlowTarget(recordingSessions.cancel(sessionId));
    syncFlowState();
    unregisterCancelShortcut();
    updateTrayMenu();
  }
  return { ok: true };
});

handleForRole('audio:cancel', 'recorder', (_event, request) => {
  const sessionId = String(request?.sessionId || '');
  if (!recordingSessions.get(sessionId)) {
    return errorResult(
      new RecordingSessionError('STALE_SESSION', '录音会话已过期'),
      sessionId,
    );
  }
  if (!cancelCurrentFlow()) {
    return errorResult(
      new RecordingSessionError('BUSY', '文本已经开始交付，无法取消'),
      sessionId,
    );
  }
  return { ok: true, sessionId };
});

handleForRole('shortcut:validate-ptt', 'settings', (_event, shortcut) =>
  validatePushToTalk(shortcut, process.platform)
);

handleForRole('shortcut:status', 'settings', () => shortcutService?.status || { phase: 'starting', backend: '', effective: '', message: '正在启动', tested: false });
handleForRole('shortcut:capture', 'settings', (_event, enabled) => {
  if (typeof enabled !== 'boolean') throw new Error('无效的捕获参数');
  if (enabled && (isRecording || isProcessing)) throw new Error('请先结束录音任务');
  return shortcutService.capture(enabled);
});
handleForRole('recording:practice', 'settings', (_event, action) => {
  if (action === 'start') {
    if (isRecording || isProcessing) throw new Error('已有任务正在进行');
    startRecording({ practice: true });
  } else {
    if (!recordingSessions.active?.practice) return { ok: false, error: '试说已结束' };
    if (action === 'stop') stopRecording();
    else if (action === 'cancel') cancelCurrentFlow();
    else throw new Error('无效的试说操作');
  }
  return { ok: true };
});
handleForRole('data:export', 'settings', async (_event, kind) => {
  if (!['history', 'dictionary'].includes(kind)) throw new Error('不支持的导出类型');
  const result = await dialog.showSaveDialog(settingsWindow, { defaultPath: `micmore-${kind}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  if (kind === 'history') historyStore.prune(store.get('historyRetentionDays'));
  const data = kind === 'history' ? historyStore.list() : store.get('dictionary');
  await require('fs').promises.writeFile(result.filePath, JSON.stringify(data, null, 2), 'utf8');
  return { ok: true };
});
handleForRole('dictionary:import', 'settings', async () => {
  const result = await dialog.showOpenDialog(settingsWindow, { properties: ['openFile'], filters: [{ name: '词典', extensions: ['json', 'txt'] }] });
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
  const file = result.filePaths[0]; const fs = require('fs').promises;
  if ((await fs.stat(file)).size > 1024 * 1024) throw new Error('词典文件不能超过 1 MiB');
  const source = await fs.readFile(file, 'utf8');
  const value = file.toLowerCase().endsWith('.json') ? JSON.parse(source) : source;
  const { normalizeDictionary } = require('./core/voice-operations');
  if (typeof value !== 'string' && !Array.isArray(value)) throw new Error('词典格式应为词条数组或一行一个词');
  await persistConfigPatch({ dictionary: normalizeDictionary(value) }, { source: 'import' });
  return { ok: true };
});

handleForRole('config:get', 'settings', () => ({
  config: store.store,
  revision: configRevision,
}));

let configWriteQueue = Promise.resolve();
function persistConfigPatch(...args) {
  const operation = configWriteQueue.then(() => applyConfigPatch(...args));
  configWriteQueue = operation.catch(() => {});
  return operation;
}
async function applyConfigPatch(
  partial,
  {
    completeOnboarding = false,
    source = 'settings',
    baseRevision = configRevision,
  } = {},
) {
  const normalized = completeOnboarding
    ? normalizeOnboardingPatch(partial)
    : normalizeConfigPatch(partial);
  const revisionWasStale = Number(baseRevision) !== configRevision;
  const nextRecordingMode = normalized.recordingMode || store.get('recordingMode');
  const nextShortcut = normalized.shortcut || store.get('shortcut');
  const shortcutBehaviorChanged = normalized.recordingMode !== undefined
    || normalized.shortcut !== undefined;
  if (shortcutBehaviorChanged && nextRecordingMode === 'push-to-talk') {
    const validation = validatePushToTalk(nextShortcut, process.platform);
    if (!validation.supported) throw new Error(validation.reason);
  }

  const oldSherpaKey = `${store.get('asrModelId')}|${store.get('language')}|${store.get('asrBackend')}`;
  const oldLocalLlmKey = `${store.get('llmBackend')}|${store.get('llmLocalModelId')}`;
  if (normalized.shortcutBindings || shortcutBehaviorChanged) {
    if (isRecording || isProcessing) throw new Error('请结束当前录音任务后修改快捷键');
    let bindings;
    if (normalized.shortcutBindings) bindings = normalized.shortcutBindings;
    else bindings = bindingsFromConfig({ ...store.store, ...normalized, shortcutBindings: [] });
    const nextConfig = { ...store.store, ...normalized };
    // 保存时只检查功能开关与 Key；原生服务是否就绪在触发时再判断。
    const nextKey = deepseekKey(nextConfig, DEEPSEEK);
    for (const binding of bindings) {
      if (binding.enabled) {
        assertActionAvailable(binding.action, nextConfig, {
          deepseekKey: nextKey,
          selectionSupported: process.platform === 'win32',
        });
      }
    }
    await shortcutService.apply(bindings);
    normalized.shortcutBindings = bindings;
    const dictate = bindings.find(binding => binding.action === 'dictate');
    normalized.shortcut = dictate.shortcut;
    normalized.recordingMode = dictate.mode === 'hold' ? 'push-to-talk' : 'toggle';
  }

  try { store.commit(normalized); }
  catch (error) {
    if (normalized.shortcutBindings) await registerShortcut().catch(() => {});
    throw error;
  }
  if (normalized.historyRetentionDays !== undefined) historyStore.prune(normalized.historyRetentionDays);
  if (normalized.historyLimit !== undefined) {
    try {
      historyStore.setLimit(normalized.historyLimit);
      broadcastHistoryChanged();
    } catch (error) {
      console.warn('[MicMore] 历史上限应用失败:', error.message);
    }
  }

  // sherpa 模型/语言/后端变化 → 丢弃旧识别器缓存，下次重建
  const newSherpaKey = `${store.get('asrModelId')}|${store.get('language')}|${store.get('asrBackend')}`;

  // 本地 LLM 后端/模型变化 → 释放已加载的 GGUF 实例，下次重建
  const newLocalLlmKey = `${store.get('llmBackend')}|${store.get('llmLocalModelId')}`;

  if (normalized.prewarmLocalLlm !== undefined || newLocalLlmKey !== oldLocalLlmKey) {
    scheduleLocalLlmPrewarm();
  }
  if (normalized.autoUpdateEnabled !== undefined || normalized.updateChannel !== undefined) {
    scheduleAutomaticUpdateCheck(1000);
  }
  if (normalized.anonymousMetricsEnabled === false) qualityMetrics?.clear();

  const applied = {};
  for (const key of Object.keys(normalized)) applied[key] = store.get(key);
  if (Object.keys(applied).length > 0) {
    configRevision += 1;
    broadcastConfigChanged(applied, source);
  }
  updateTrayMenu();
  return {
    applied,
    revision: configRevision,
    stale: revisionWasStale,
    sherpaChanged: newSherpaKey !== oldSherpaKey,
    localLlmChanged: newLocalLlmKey !== oldLocalLlmKey,
  };
}

handleForRole('config:set', 'settings', async (_event, request) => {
  const result = await persistConfigPatch(request?.patch, {
    baseRevision: request?.baseRevision,
    source: 'settings',
  });
  if (result.sherpaChanged) await resetRecognizers();
  if (result.localLlmChanged) await resetLocalLlm();
  return {
    applied: result.applied,
    revision: result.revision,
    stale: result.stale,
  };
});

handleForRole('onboarding:complete', 'settings', async (_event, request) => {
  // 模型适配器本身按模型/语言键重建；引导退出不等待可能耗时较长的缓存释放。
  // 这样“跳过”和“开始使用”都只做校验与原子持久化，不会卡在模型清理上。
  const result = await persistConfigPatch(request?.patch, {
    completeOnboarding: true,
    baseRevision: request?.baseRevision,
    source: 'onboarding',
  });
  return {
    applied: result.applied,
    revision: result.revision,
    stale: result.stale,
  };
});

// ----------------------------------------------------------------------------
// 本地历史记录（用户主动开启后才写入正文）
// ----------------------------------------------------------------------------
handleForRole('history:list', 'settings', () => { historyStore.prune(store.get('historyRetentionDays')); return historyStore.list(); });

handleForRole('history:update', 'settings', (_event, id, finalText) => {
  try {
    const entry = historyStore.update(String(id || ''), finalText);
    if (entry) broadcastHistoryChanged();
    return entry ? { ok: true, entry } : { ok: false, error: '记录不存在或正文为空' };
  } catch (error) {
    return { ok: false, error: error.message || String(error) };
  }
});

handleForRole('history:delete', 'settings', (_event, id) => {
  try {
    const ok = historyStore.delete(String(id || ''));
    if (ok) broadcastHistoryChanged();
    return { ok };
  } catch (error) {
    return { ok: false, error: error.message || String(error) };
  }
});

handleForRole('history:clear', 'settings', () => {
  try {
    historyStore.clear();
    broadcastHistoryChanged();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message || String(error) };
  }
});

handleForRole('history:copy', 'settings', (_event, text) => {
  const value = String(text || '').trim();
  if (!value) return { ok: false, error: '正文为空' };
  clipboard.writeText(value);
  return { ok: true };
});

handleForRole('history:paste', 'settings', async (_event, text) => {
  const value = String(text || '').trim();
  if (!value) return { ok: false, error: '正文为空' };
  const delivery = await injectText(value, true, lastSuccessfulTarget);
  lastSuccessfulTarget = delivery.pasted === true ? delivery.target : null;
  return {
    ok: delivery.pasted === true,
    copied: delivery.copied,
    error: delivery.pasted ? undefined : '目标窗口不可用，文本已复制到剪贴板',
  };
});

handleForRole('diagnostics:export', 'settings', async () => {
  const options = {
    title: '导出脱敏诊断日志',
    defaultPath: `micmore-diagnostics-${new Date().toISOString().slice(0, 10)}.jsonl`,
    filters: [{ name: 'JSON Lines', extensions: ['jsonl'] }],
  };
  const result = settingsWindow
    ? await dialog.showSaveDialog(settingsWindow, options)
    : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    diagnosticLog.exportTo(result.filePath);
    return { ok: true, filePath: result.filePath };
  } catch (error) {
    return { ok: false, error: error.message || String(error) };
  }
});

handleForRole('update:get-state', 'settings', () => updateService?.state || {
  phase: app.isPackaged ? 'idle' : 'development', percent: 0,
});
handleForRole('update:check', 'settings', () => updateService?.check()
  || { ok: false, error: '更新服务未就绪' });
handleForRole('update:download', 'settings', () => updateService?.download()
  || { ok: false, error: '更新服务未就绪' });
handleForRole('update:install', 'settings', () => updateService?.install()
  || { ok: false, error: '更新服务未就绪' });

handleForRole('runtime:get-health', 'settings', () => ({ ...runtimeHealth }));
handleForRole('runtime:clear-recovery', 'settings', () => {
  sessionHealth?.clearRecoveryState();
  runtimeHealth = { ...runtimeHealth, safeMode: false, consecutiveUncleanStarts: 0 };
  scheduleLocalLlmPrewarm();
  scheduleAutomaticUpdateCheck();
  return { ok: true };
});

handleForRole('quality:get-summary', 'settings', () => qualityMetrics?.summary() || {
  sessions: 0, successes: 0, cancellations: 0, errors: 0,
  totalDurationMs: 0, pasteAttempts: 0, pasteSuccesses: 0, rendererCrashes: 0,
});
handleForRole('quality:clear', 'settings', () => {
  qualityMetrics?.clear();
  return { ok: true };
});

function getSystemPermissionStatus() {
  if (process.platform !== 'darwin') {
    return {
      platform: process.platform,
      microphone: 'managed-by-system',
      accessibility: 'not-required',
      screen: 'managed-by-system',
      autoPasteSupported: process.platform === 'win32',
    };
  }
  let microphone = 'unknown';
  let accessibility = false;
  let screenRecording = 'unknown';
  try { microphone = systemPreferences.getMediaAccessStatus('microphone'); } catch {}
  try { accessibility = systemPreferences.isTrustedAccessibilityClient(false); } catch {}
  // “看屏幕”需要屏幕录制权限；系统只在首次截图时弹出授权，这里仅读取状态。
  try { screenRecording = systemPreferences.getMediaAccessStatus('screen'); } catch {}
  return {
    platform: 'darwin',
    screen: screenRecording,
    microphone,
    accessibility: accessibility ? 'granted' : 'denied',
    autoPasteSupported: accessibility,
  };
}

handleForRole('system:permissions', 'settings', () => getSystemPermissionStatus());
handleForRole('system:request-permission', 'settings', async (_event, kind) => {
  if (process.platform !== 'darwin') return getSystemPermissionStatus();
  if (kind === 'microphone') {
    try { await systemPreferences.askForMediaAccess('microphone'); } catch {}
  } else if (kind === 'accessibility') {
    try { systemPreferences.isTrustedAccessibilityClient(true); } catch {}
  }
  return getSystemPermissionStatus();
});

handleForRole('microphone:test', 'settings', (event, requestedDeviceId) => {
  const deviceId = typeof requestedDeviceId === 'string' ? requestedDeviceId.slice(0, 512) : store.get('microphoneDeviceId');
  if (recordingSessions.active) {
    return {
      ok: false,
      state: 'error',
      message: '正在录音或处理语音，请稍后再检测麦克风',
      level: 0,
    };
  }
  if (pendingMicrophoneTest) {
    return {
      ok: false,
      state: 'error',
      message: '已有麦克风检测正在进行',
      level: 0,
    };
  }
  if (!recordingWindow || recordingWindow.isDestroyed() || !recorderReady) {
    return {
      ok: false,
      state: 'error',
      message: '录音组件尚未就绪，请稍后重试',
      level: 0,
    };
  }

  return new Promise((resolve) => {
    const requestId = crypto.randomUUID();
    const onSenderDestroyed = () => cancelMicrophoneTest('设置窗口已关闭');
    const timer = setTimeout(
      () => cancelMicrophoneTest('麦克风检测超时'),
      MICROPHONE_TEST_TIMEOUT_MS,
    );
    pendingMicrophoneTest = {
      requestId,
      resolve,
      timer,
      sender: event.sender,
      onSenderDestroyed,
    };
    event.sender.once('destroyed', onSenderDestroyed);
    if (!sendToRecorder('microphone:test-request', { requestId, deviceId })) {
      cancelMicrophoneTest('无法连接录音组件', false);
    }
  });
});

handleForRole('microphone:test-result', 'recorder', (_event, result) => ({
  ok: settleMicrophoneTest(String(result?.requestId || ''), result),
}));

// 把任意 whisper.cpp 地址规范化为以 /inference 结尾的完整路径
function normalizeWhisperCppURL(raw) {
  let url = String(raw).trim().replace(/\/+$/, '');
  if (!url) return url;
  if (!/\/inference$/i.test(url)) url += '/inference';
  return url;
}

function mergeDraftConfig(draft, allowedKeys) {
  // Probe only its own fields; unrelated unfinished settings must not block it.
  const selected = {};
  for (const key of allowedKeys) {
    if (Object.prototype.hasOwnProperty.call(draft || {}, key)) {
      selected[key] = draft[key];
    }
  }
  return { ...store.store, ...normalizeConfigPatch(selected) };
}

function createAsrProbeWav() {
  const sampleRate = 16000;
  const frames = Math.round(sampleRate * 0.2);
  const pcm = Buffer.alloc(frames * 2);
  for (let index = 0; index < frames; index += 1) {
    const sample = Math.round(Math.sin((index / sampleRate) * Math.PI * 2 * 440) * 800);
    pcm.writeInt16LE(sample, index * 2);
  }
  return encodePcm16Wav(pcm, { channels: 1, sampleRate, blockAlign: 2 });
}

const ASR_PROBE_WAV = createAsrProbeWav();

function asrStatusMessage(status, body = '') {
  if (status === 401 || status === 403) return `认证失败 (HTTP ${status})`;
  if (status === 404) return '服务地址或接口路径不存在 (HTTP 404)';
  if (status === 400 || status === 415) {
    return `服务可达，但请求配置或音频探测不被接受 (HTTP ${status})`;
  }
  return `服务返回异常状态 ${status}${body ? `：${body.slice(0, 100)}` : ''}`;
}

async function probeOpenAiAsr(cfg) {
  if (!String(cfg.asrURL || '').trim()) return { ok: false, msg: '未填写 ASR 服务地址' };
  const url = cfg.asrURL.endsWith('/audio/transcriptions')
    ? cfg.asrURL
    : `${cfg.asrURL.replace(/\/$/, '')}/audio/transcriptions`;
  const fields = { model: cfg.asrModel };
  if (cfg.language) fields.language = cfg.language;
  const { body, contentType } = buildMultipart(fields, {
    file: { data: ASR_PROBE_WAV, filename: 'probe.wav', contentType: 'audio/wav' },
  });
  const headers = { 'Content-Type': contentType };
  if (cfg.asrApiKey) headers.Authorization = `Bearer ${cfg.asrApiKey}`;
  const res = await nodeRequest(url, {
    method: 'POST',
    headers,
    body,
    timeoutMs: 5000,
  });
  if (!res.ok) return { ok: false, msg: asrStatusMessage(res.status, res.text()) };
  try {
    const data = res.json();
    if (typeof data?.text !== 'string') {
      return { ok: false, msg: '服务返回成功，但响应缺少有效的 text 字段' };
    }
  } catch {
    return { ok: false, msg: '服务返回成功，但响应不是合法 JSON' };
  }
  return { ok: true, msg: `ASR 可用 (${cfg.asrModel})` };
}

handleForRole('test:asr', 'settings', async (_event, draft) => {
  const cfg = mergeDraftConfig(draft, [
    'asrBackend',
    'asrModelId',
    'asrURL',
    'asrApiKey',
    'asrModel',
    'language',
    // DeepSeek 识别可复用 AI 的 Key，探测时也要看到尚未保存的草稿。
    'llmURL',
    'llmApiKey',
  ]);

  if (cfg.asrBackend === 'deepseek') {
    return probeDeepseekAsr({
      apiKey: deepseekKey(cfg, DEEPSEEK),
      wav: ASR_PROBE_WAV,
      origin: DEEPSEEK,
    });
  }

  if (cfg.asrBackend === 'sherpa') {
    const m = sherpaModels.getModel(cfg.asrModelId);
    if (!m) return { ok: false, msg: `未知模型: ${cfg.asrModelId}` };
    if (!sherpaModels.isModelReady(cfg.asrModelId)) {
      return {
        ok: false,
        msg: `模型未下载：${m.name}（约 ${m.approxMB}MB）`,
      };
    }
    try {
      await probeSherpa(ASR_PROBE_WAV, cfg, () => {});
      return { ok: true, msg: `模型已加载：${m.name}（本地离线）` };
    } catch (error) {
      return { ok: false, msg: `模型加载失败：${error.message || String(error)}` };
    }
  }

  if (cfg.asrBackend === 'whispercpp') {
    try {
      const fullURL = normalizeWhisperCppURL(cfg.asrURL);
      if (!fullURL) return { ok: false, msg: '未填写 whisper.cpp 服务地址' };
      const text = await transcribeWhisperCpp(ASR_PROBE_WAV, cfg);
      return {
        ok: true,
        msg: `whisper.cpp 可用${text ? '，探测请求已返回转写' : ''}`,
      };
    } catch (e) {
      const m = e.message || '';
      if (e.name === 'AbortError' || /aborted/i.test(m)) {
        return { ok: false, msg: '超时（3秒）— 检查 IP/端口/防火墙' };
      }
      if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|fetch failed/i.test(m)) {
        return { ok: false, msg: `连接失败：${m}` };
      }
      return { ok: false, msg: m || '未知错误' };
    }
  }

  try {
    return await probeOpenAiAsr(cfg);
  } catch (e) {
    const m = e.message || '';
    if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|fetch failed/i.test(m)) {
      return { ok: false, msg: `连接失败：${m}` };
    }
    if (e.name === 'AbortError' || /请求超时/i.test(m)) return { ok: false, msg: '超时' };
    return { ok: false, msg: m || '未知错误' };
  }
});

// sherpa-onnx 本地模型：列表 / 状态 / 下载
handleForRole('asr:list-models', 'settings', () =>
  sherpaModels.MODELS.map((m) => ({
    ...modelInfo(m),
    ready: sherpaModels.isModelReady(m.id),
    sizeBytes: sherpaModels.modelDiskBytes(m.id),
  }))
);

handleForRole('asr:download-model', 'settings', async (_event, id, region) => {
  try {
    await sherpaModels.ensureModel(id, broadcastModelProgress, normalizeDownloadRegion(region ?? store.get('modelDownloadRegion')));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
});

handleForRole('asr:delete-model', 'settings', async (_event, id) => {
  try {
    await resetRecognizers();
    sherpaModels.deleteModel(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
});

// 本地 LLM（GGUF）：列表 / 状态 / 下载
handleForRole('llm:list-models', 'settings', () =>
  llmModels.LLM_MODELS.map((m) => ({
    ...modelInfo(m),
    ready: llmModels.isLlmModelReady(m.id),
    sizeBytes: llmModels.llmModelDiskBytes(m.id),
  }))
);

handleForRole('system:model-recommendation', 'settings', () => recommendLocalLlm({
  totalMemoryBytes: os.totalmem(),
  logicalCpuCount: os.cpus().length,
}));

handleForRole('llm:download-model', 'settings', async (_event, id, region) => {
  try {
    await llmModels.ensureLlmModel(id, broadcastLlmModelProgress, normalizeDownloadRegion(region ?? store.get('modelDownloadRegion')));
    if (id === store.get('llmLocalModelId')) scheduleLocalLlmPrewarm();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
});

handleForRole('llm:delete-model', 'settings', async (_event, id) => {
  try {
    await resetLocalLlm();
    llmModels.deleteLlmModel(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
});

// Renderer sends catalog identifiers, never an arbitrary URL to the OS.
handleForRole('model:open-download', 'settings', async (_event, kind, id, sourceId, file) => {
  try {
    const model = kind === 'asr' ? sherpaModels.getModel(id) : kind === 'llm' ? llmModels.getLlmModel(id) : null;
    if (!model) throw new Error('未知模型');
    const url = downloadSources(model).find(source => source.id === sourceId)?.files.find(item => item.file === file)?.url;
    if (!url) throw new Error('未知模型下载链接');
    await require('electron').shell.openExternal(url);
    return { ok: true };
  } catch (error) { return { ok: false, error: error.message }; }
});

handleForRole('test:llm', 'settings', async (_event, draft) => {
  const cfg = mergeDraftConfig(draft, [
    'llmBackend',
    'llmLocalModelId',
    'llmURL',
    'llmApiKey',
    'llmModel',
  ]);

  // 本地后端：显式加载 GGUF，避免把截断/损坏但非空的文件误报为可用。
  if (cfg.llmBackend === 'local') {
    const m = llmModels.getLlmModel(cfg.llmLocalModelId);
    if (!m) return { ok: false, msg: `未知本地模型: ${cfg.llmLocalModelId}` };
    if (!llmModels.isLlmModelReady(cfg.llmLocalModelId)) {
      return { ok: false, msg: `本地模型未下载：${m.name}（约 ${m.approxMB}MB）` };
    }
    if (recordingSessions.active) {
      return { ok: false, msg: '正在录音或处理语音，请完成后再验证本地模型' };
    }
    try {
      await prewarmLocalLlm(buildSystemPrompt(), cfg);
      return { ok: true, msg: `本地模型已加载验证：${m.name}（离线运行）` };
    } catch (error) {
      return {
        ok: false,
        msg: `本地模型加载失败：${error.message || String(error)}`,
      };
    }
  }

  if (!cfg.llmApiKey) return { ok: false, msg: '未填 LLM API Key' };
  if (!cfg.llmURL) return { ok: false, msg: '未填写 LLM 服务地址' };

  try {
    await testCloudLlmConnection(cfg);
    return { ok: true, msg: `LLM 可用 (${cfg.llmModel})` };
  } catch (e) {
    return { ok: false, msg: e.message || String(e) };
  }
});

// ----------------------------------------------------------------------------
// ASR
// ----------------------------------------------------------------------------
async function transcribe(
  audioBuffer,
  cfg,
  signal,
  onSegmentProgress,
  onModelProgress = broadcastModelProgress,
) {
  const source = Buffer.isBuffer(audioBuffer) ? audioBuffer : Buffer.from(audioBuffer);
  const isWav = source.length >= 12
    && source.toString('ascii', 0, 4) === 'RIFF'
    && source.toString('ascii', 8, 12) === 'WAVE';
  const segments = isWav ? splitPcm16Wav(source) : [source];
  const outputs = [];
  for (let index = 0; index < segments.length; index += 1) {
    if (signal?.aborted) throw new ProcessCancelledError();
    if (segments.length > 1) onSegmentProgress?.(index + 1, segments.length);
    const text = await transcribeSingle(segments[index], cfg, signal, onModelProgress);
    if (String(text || '').trim()) outputs.push(String(text).trim());
  }
  return outputs.join('\n');
}

async function transcribeSingle(audioBuffer, cfg, signal, onModelProgress) {
  if (cfg.asrBackend === 'sherpa') {
    return await transcribeSherpa(audioBuffer, cfg, onModelProgress, signal);
  }

  if (cfg.asrBackend === 'whispercpp') {
    return await transcribeWhisperCpp(audioBuffer, cfg, signal);
  }

  if (cfg.asrBackend === 'deepseek') {
    return await transcribeDeepseek(audioBuffer, {
      apiKey: deepseekKey(cfg, DEEPSEEK),
      signal,
      origin: DEEPSEEK,
    });
  }

  return await transcribeOpenAI(audioBuffer, cfg, signal);
}

// 把模型下载进度推给设置窗口（若打开）
function broadcastModelProgress(p, sessionId = '') {
  try {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.webContents.send('asr:model-progress', p);
    }
  } catch {}

  const flow = sessionId ? recordingSessions.get(sessionId) : null;
  const job = flow?.job;
  if (job && !job.cancelled && p
    && ['downloading', 'ready'].includes(p.phase)) {
    job.setPhase('model-downloading');
    const message = p.phase === 'ready'
      ? '语音模型已就绪，正在识别…'
      : `首次准备语音模型 ${p.percent || 0}%`;
    sendProcessState(sessionId, 'model-downloading', message, { percent: p.percent || 0 });
  }
}

// 本地 LLM（GGUF）下载进度，单独通道避免与 ASR 进度混淆
function broadcastLlmModelProgress(p, sessionId = '') {
  try {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.webContents.send('llm:model-progress', p);
    }
  } catch {}

  const flow = sessionId ? recordingSessions.get(sessionId) : null;
  const job = flow?.job;
  if (job && !job.cancelled && p
    && ['downloading', 'ready'].includes(p.phase)) {
    job.setPhase('model-downloading');
    const message = p.phase === 'ready'
      ? '本地润色模型已就绪…'
      : `首次准备润色模型 ${p.percent || 0}%`;
    sendProcessState(sessionId, 'model-downloading', message, { percent: p.percent || 0 });
  }
}

async function transcribeWhisperCpp(audioBuffer, cfg, signal) {
  const url = normalizeWhisperCppURL(cfg.asrURL);

  const fields = {
    temperature: '0.0',
    temperature_inc: '0.2',
    response_format: 'json',
  };

  if (cfg.language) fields.language = cfg.language;

  const files = {
    file: {
      data: audioBuffer,
      filename: 'audio.wav',
      contentType: 'audio/wav',
    },
  };

  const { body, contentType } = buildMultipart(fields, files);

  const res = await nodeRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body,
    timeoutMs: 60000,
    signal,
  });

  if (!res.ok) {
    const errText = res.text();
    throw new Error(`Whisper.cpp ${res.status}: ${errText.slice(0, 200)}`);
  }

  const ct = res.headers['content-type'] || '';

  if (ct.includes('application/json')) {
    const data = res.json();
    return (data.text || data.transcription || '').trim();
  }

  return res.text().trim();
}

async function transcribeOpenAI(audioBuffer, cfg, signal) {
  const url = cfg.asrURL.endsWith('/audio/transcriptions')
    ? cfg.asrURL
    : `${cfg.asrURL.replace(/\/$/, '')}/audio/transcriptions`;

  const fields = { model: cfg.asrModel };
  if (cfg.language) fields.language = cfg.language;

  const files = {
    file: {
      data: audioBuffer,
      filename: 'audio.wav',
      contentType: 'audio/wav',
    },
  };

  const { body, contentType } = buildMultipart(fields, files);

  const headers = { 'Content-Type': contentType };
  if (cfg.asrApiKey) headers.Authorization = `Bearer ${cfg.asrApiKey}`;

  const res = await nodeRequest(url, {
    method: 'POST',
    headers,
    body,
    timeoutMs: 60000,
    signal,
  });

  if (!res.ok) {
    const errText = res.text();
    throw new Error(`ASR ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = res.json();
  return (data.text || '').trim();
}

// ----------------------------------------------------------------------------
// LLM 后处理
// ----------------------------------------------------------------------------
// ----------------------------------------------------------------------------
// 文本注入
// ----------------------------------------------------------------------------
async function injectText(text, autoPaste, target) {
  const cleanText = String(text || '').trim();

  if (!cleanText) {
    console.warn('[MicMore] injectText 收到空文本');
    return { copied: false, pasted: false, target: null };
  }

  const restore = autoPaste && store.get('restoreClipboard') === true;
  const previousClipboard = restore ? clipboard.readText() : '';

  // 先由 Electron 写一次剪贴板，保证“只复制不粘贴”模式也可用
  clipboard.writeText(cleanText);
  console.log('[MicMore] 文本已写入剪贴板');

  let pasted = null;

  if (autoPaste && target && ['win32', 'darwin'].includes(process.platform) && textInjector) {
    // 给系统剪贴板一点同步时间，避免粘贴快捷键早于剪贴板更新
    await sleep(200);

    const pasteMethod = String(store.get('pasteMethod') || 'auto').toLowerCase();

    pasted = false;

    pasted = await textInjector.paste(target, pasteMethod);

    if (!pasted) {
      console.warn('[MicMore] 自动粘贴失败，但文本已经保留在剪贴板中');
    }
  }

  // Only restore text after a confirmed paste, and leave newer clipboard content alone.
  if (pasted === true && restore) {
    const delay = Number(store.get('restoreDelayMs') || 5000);
    setTimeout(() => {
      try {
        if (clipboard.readText() === cleanText) clipboard.writeText(previousClipboard);
      } catch (_) {}
    }, delay);
  }

  return { copied: true, pasted, target: pasted === true ? target : null };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ----------------------------------------------------------------------------
// 生命周期
// ----------------------------------------------------------------------------
app.whenReady().then(async () => {
  store = new ConfigStore({
    userDataPath: app.getPath('userData'),
    safeStorage,
  });
  historyStore = new HistoryStore({
    filePath: path.join(app.getPath('userData'), 'history.json'),
    limit: store.get('historyLimit'),
  });
  historyStore.prune(store.get('historyRetentionDays'));
  memoStore = new MemoStore({
    filePath: path.join(app.getPath('userData'), 'memos.json'),
  });
  diagnosticLog = new DiagnosticLog({
    filePath: path.join(app.getPath('userData'), 'diagnostics.jsonl'),
    enabled: () => store.get('diagnosticsEnabled') !== false,
  });
  sessionHealth = new SessionHealth({
    filePath: path.join(app.getPath('userData'), 'session-health.json'),
  });
  runtimeHealth = sessionHealth.start(app.getVersion());
  qualityMetrics = new QualityMetrics({
    filePath: path.join(app.getPath('userData'), 'quality-metrics.json'),
    enabled: () => store.get('anonymousMetricsEnabled') === true,
  });
  diagnosticLog.record('app_started', {
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
  });
  if (process.platform === 'win32') {
    textInjector = new NativeTextInjector(nativeInput);
  } else if (process.platform === 'darwin') {
    textInjector = new MacOSTextInjector();
  }

  try {
    const electronUpdater = require('electron-updater');
    updateService = new UpdateService({
      updater: electronUpdater.autoUpdater,
      isPackaged: app.isPackaged,
      getChannel: () => store.get('updateChannel'),
      onState: broadcastUpdateState,
      beforeInstall: ({ version }) => sessionHealth.notePendingUpdate({
        fromVersion: app.getVersion(),
        targetVersion: version,
      }),
    });
    updateService.start();
  } catch (error) {
    console.warn(`[MicMore] 更新服务不可用: ${error.message}`);
  }

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const mediaTypes = Array.isArray(details?.mediaTypes) ? details.mediaTypes : [];
    callback(permission === 'media'
      && isTrustedRecorderPermissionRequest(webContents, details)
      && mediaTypes.includes('audio')
      && !mediaTypes.includes('video'));
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission, origin, details) => {
    return permission === 'media'
      && isTrustedRecorderPermissionRequest(webContents, {
        ...details,
        requestingOrigin: origin || details?.requestingOrigin,
      })
      // Electron 的 check handler 是单值 mediaType；mediaTypes 只属于
      // request handler。缺失/unknown 必须 fail closed，不能默认成 audio。
      && details?.mediaType === 'audio';
  });

  createRecordingWindow();
  setupTray();
  shortcutService = new ShortcutService({
    native: nativeInput, shortcuts: globalShortcut,
    onAction: event => { void configWriteQueue.then(() => handleRecordingShortcut(event)).catch(error => dialog.showErrorBox('无法开始语音输入', error.message)); },
    onFault: () => cancelCurrentFlow(),
  });
  // 集成测试无法按下全局快捷键：仅在未打包且使用隔离测试数据目录时，暴露语音动作的入口。
  if (!app.isPackaged && process.env.MICMORE_TEST_USER_DATA) {
    globalThis.__micmoreTestHooks = { triggerAction: event => handleRecordingShortcut(event) };
  }
  shortcutService.on('status', status => {
    if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send('shortcut:status', status);
    updateTrayMenu();
  });
  shortcutService.on('capture', event => {
    if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send('shortcut:captured', event);
  });
  powerMonitor.on('resume', () => { void shortcutService.resume().catch(() => {}); });
  powerMonitor.on('suspend', () => shortcutService.suspend());
  powerMonitor.on('lock-screen', () => shortcutService.suspend());
  powerMonitor.on('unlock-screen', () => { void shortcutService.resume().catch(() => {}); });
  await registerShortcut().catch(error => showShortcutRegistrationError(store.get('shortcut'), error.message));
  scheduleLocalLlmPrewarm();
  scheduleAutomaticUpdateCheck();
  healthyTimer = setTimeout(() => sessionHealth?.markHealthy(), 30000);

  if (shouldShowOnboarding(store.store)
    || runtimeHealth.recoveredFromUncleanExit
    || runtimeHealth.safeMode) {
    createSettingsWindow();
  }
});

app.on('window-all-closed', (e) => {
  e.preventDefault?.();
});

app.on('before-quit', () => {
  // quitAndInstall、系统关机等退出路径不会经过托盘菜单；统一置位，避免
  // 窗口 closed/render-process-gone 的恢复定时器在退出过程中重建窗口。
  app.isQuitting = true;
});

app.on('will-quit', () => {
  if (store) store.flush();
  sessionHealth?.markCleanExit();
  previewSession.dispose();
  regionSession.cancel('disposed');
  speechSession.stop('disposed');
  cancelMicrophoneTest('应用正在退出', false);
  clearPrewarmTimer();
  clearAutoUpdateTimer();
  if (healthyTimer) clearTimeout(healthyTimer);
  clearUndoShortcut(false);
  shortcutService?.stop();
  globalShortcut.unregisterAll();
});

process.on('uncaughtException', (error) => {
  diagnosticLog?.record('main_crash', {
    outcome: 'error',
    errorCategory: classifyError(error),
    safeMode: runtimeHealth.safeMode,
  });
  app.exit(1);
});

process.on('unhandledRejection', (error) => {
  diagnosticLog?.record('unhandled_rejection', {
    outcome: 'error',
    errorCategory: classifyError(error),
    safeMode: runtimeHealth.safeMode,
  });
});
