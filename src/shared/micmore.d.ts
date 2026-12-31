// 两个最小权限 preload 分别暴露录音浮窗与设置窗口 API。

export type Unsubscribe = () => void;
// 与 core/voice-actions.json 保持一致：动作是快捷键触发的入口，操作是处理与历史中的类别。
export type VoiceAction = 'dictate' | 'translate' | 'edit' | 'ask' | 'look' | 'look-region' | 'speak' | 'memo';
export type VoiceOperation = 'dictate' | 'translate' | 'edit' | 'ask' | 'speak' | 'memo';
export type DownloadRegion = 'china' | 'global';
export interface ModelSource {
  id: string;
  label: string;
  region: DownloadRegion;
  files: { file: string; url: string }[];
}
export interface ModelDetails {
  description: string;
  license: string;
  recommendedMemoryGB: number;
  verifiedAt: string;
  sources: ModelSource[];
}

export interface AsrModelInfo extends ModelDetails {
  id: string;
  name: string;
  langs: string;
  approxMB: number;
  ready: boolean;
  sizeBytes: number;
}

export interface LlmModelInfo extends ModelDetails {
  id: string;
  name: string;
  approxMB: number;
  ready: boolean;
  sizeBytes: number;
}

export interface ModelProgress {
  sourceLabel?: string;
  id?: string;
  phase?: string;
  file?: string;
  fileIndex?: number;
  fileCount?: number;
  percent?: number;
  error?: string;
}

export interface ModelRecommendation {
  modelId: string;
  tier: string;
  memoryGB: number;
  logicalCpuCount: number;
  reason: string;
}

export interface MicrophoneTestResult {
  ok: boolean;
  state: 'ok' | 'quiet' | 'error';
  message: string;
  level: number;
  devices?: { id: string; label: string }[];
}

export interface UpdateState {
  phase: 'idle' | 'development' | 'checking' | 'available' | 'current' |
    'downloading' | 'downloaded' | 'error';
  version?: string;
  releaseDate?: string;
  percent: number;
  error?: string;
}

export interface RuntimeHealth {
  recoveredFromUncleanExit: boolean;
  consecutiveUncleanStarts: number;
  safeMode: boolean;
  updateApplied: boolean;
  pendingUpdate?: { fromVersion: string; targetVersion: string; requestedAt: string } | null;
}

export interface QualitySummary {
  sessions: number;
  successes: number;
  cancellations: number;
  errors: number;
  totalDurationMs: number;
  pasteAttempts: number;
  pasteSuccesses: number;
  rendererCrashes: number;
}

export interface SystemPermissions {
  platform: string;
  microphone: string;
  accessibility: string;
  screen?: string;
  autoPasteSupported: boolean;
}

export interface DownloadResult {
  ok: boolean;
  error?: string;
}

export interface TestResult {
  ok: boolean;
  msg: string;
}

export interface ProcessAudioResult {
  ok: boolean;
  sessionId?: string;
  text?: string;
  error?: string;
  code?: 'BUSY' | 'STALE_SESSION' | 'INVALID_AUDIO' | 'AUDIO_TOO_SHORT' |
    'AUDIO_TOO_LONG' | 'AUDIO_TOO_LARGE' | 'PREVIEW_UNAVAILABLE' |
    'CANCELLED' | 'PROCESS_FAILED';
  cancelled?: boolean;
  undoAvailable?: boolean;
  delivery?: 'pasted' | 'copied' | 'practice' | 'answer-copied' | 'context-copied' | 'dismissed' | 'memo';
  // 随口记完成后的提示，例如“已记下：周五交报告”
  notice?: string;
}

export interface ProcessState {
  sessionId: string;
  phase: 'preparing' | 'model-downloading' | 'transcribing' | 'polishing' |
    'polishing-fallback' | 'preview' | 'pasting' | 'done' | 'error' | 'cancelled';
  message: string;
  percent?: number;
}

export interface RecordingSessionPayload {
  sessionId: string;
  maxDurationMs: number;
  deviceId?: string;
  operation?: VoiceOperation;
  // 浮窗显示的“当前功能”：触发的动作、补充说明、用来结束录音的快捷键
  action?: VoiceAction;
  detail?: string;
  shortcut?: string;
}

export interface PreviewPayload {
  sessionId: string;
  previewId: string;
  text: string;
  rawText: string;
  modeName: string;
  appLabel: string;
  autoPaste: boolean;
  error?: string;
  canRetry?: boolean;
  // 以下字段仅答案卡片（kind: 'answer'）使用
  kind?: 'answer';
  sources?: { title: string; site: string }[];
  web?: 'used' | 'idle' | 'off' | 'unavailable' | 'offline';
  context?: {
    source: 'selection' | 'window' | 'screen' | 'region';
    chars: number;
    thumbnail: string;
    truncated: boolean;
  } | null;
  canInsert?: boolean;
  canSpeak?: boolean;
}

// 朗读：主进程分批下发 24 kHz、16 位、单声道的 PCM
export interface SpeechChunk {
  playbackId: string;
  seq: number;
  final: boolean;
  sampleRate: number;
  pcm: Uint8Array;
}

export interface MemoEntry {
  id: string;
  createdAt: string;
  updatedAt: string;
  type: 'todo' | 'event' | 'note';
  title: string;
  content: string;
  // 本地时间：YYYY-MM-DD 或 YYYY-MM-DDTHH:mm；没有则为空字符串
  due: string;
  tags: string[];
  done: boolean;
  rawText: string;
}

export interface RegionPayload {
  regionId: string;
  image: string;
}

export interface PreviewResult {
  action: 'confirm' | 'cancel' | 'retry' | 'copy' | 'copy-context';
  sessionId: string;
  previewId: string;
  text?: string;
}

export interface HistoryEntry {
  id: string;
  createdAt: string;
  updatedAt: string;
  rawText: string;
  finalText: string;
  polished: boolean;
  asrBackend: string;
  llmBackend: string;
  autoPaste: boolean;
  pasteSucceeded: boolean;
  inputMode: string;
  appCategory: string;
  operation?: VoiceOperation;
  language?: string;
}

export interface InputModeDefinition {
  id: string;
  name: string;
  shortName?: string;
  description?: string;
  instruction: string;
  custom?: boolean;
}

export interface ActionResult {
  ok: boolean;
  copied?: boolean;
  error?: string;
  entry?: HistoryEntry;
}

export interface AppConfig {
  configSchemaVersion: number;
  dictionary: { word: string; aliases: string[] }[];
  appRules: { app: string; mode: string }[];
  microphoneDeviceId: string;
  translationTarget: string;
  translationTargets: string[];
  translationEnabled: boolean;
  editingEnabled: boolean;
  assistantEnabled: boolean;
  assistantWebSearch: boolean;
  assistantSelectionContext: boolean;
  screenContextEnabled: boolean;
  allowScreenFallback: boolean;
  ttsEnabled: boolean;
  ttsVoice: string;
  speakTranslation: boolean;
  memoEnabled: boolean;
  snippets: { trigger: string; text: string }[];
  historyRetentionDays: number;
  shortcutBindings: ShortcutBinding[];
  asrBackend: string;
  asrModelId: string;
  modelDownloadRegion: DownloadRegion;
  asrURL: string;
  asrApiKey: string;
  asrModel: string;
  language: string;
  llmBackend: string;
  llmLocalModelId: string;
  llmURL: string;
  llmApiKey: string;
  llmModel: string;
  shortcut: string;
  enablePostProcess: boolean;
  autoPaste: boolean;
  restoreClipboard: boolean;
  onboardingCompleted: boolean;
  recordingMode: 'toggle' | 'push-to-talk';
  historyEnabled: boolean;
  historyLimit: number;
  customVocabulary: string;
  diagnosticsEnabled: boolean;
  inputMode: string;
  customModes: InputModeDefinition[];
  contextAwarenessEnabled: boolean;
  autoModeByApp: boolean;
  previewBeforePaste: boolean;
  prewarmLocalLlm: boolean;
  autoUpdateEnabled: boolean;
  updateChannel: 'stable' | 'beta' | 'alpha';
  anonymousMetricsEnabled: boolean;
  securityMode?: 'encrypted' | 'unavailable';
}

export interface ShortcutBinding {
  action: VoiceAction;
  shortcut: string;
  mode: 'toggle' | 'hold';
  enabled: boolean;
  consume?: boolean;
}
export interface ShortcutStatus {
  phase: 'starting' | 'ready' | 'degraded' | 'failed';
  backend: string;
  effective: string;
  message: string;
  tested: boolean;
}
export type EditableConfigKey = Exclude<keyof AppConfig, 'securityMode' | 'configSchemaVersion'>;
export type ConfigPatch = Partial<Pick<AppConfig, EditableConfigKey>>;
export type OnboardingConfigPatch = Pick<AppConfig, 'onboardingCompleted'> & Partial<Pick<
  AppConfig,
  'asrBackend' | 'asrModelId' | 'enablePostProcess' | 'llmBackend' |
  'llmLocalModelId' | 'llmApiKey' | 'shortcut' | 'autoPaste'
>>;

export interface ConfigEnvelope {
  config: AppConfig;
  revision: number;
}

export interface ConfigSetRequest {
  patch: ConfigPatch;
  baseRevision: number;
}

export interface ConfigSetResult {
  applied: ConfigPatch;
  revision: number;
}

export interface ConfigChangedEvent {
  patch: ConfigPatch;
  revision: number;
  source: string;
}

export type AsrTestConfig = Partial<Pick<
  AppConfig,
  'asrBackend' | 'asrModelId' | 'asrURL' | 'asrApiKey' | 'asrModel' | 'language' |
  'llmURL' | 'llmApiKey'
>>;

export type LlmTestConfig = Partial<Pick<
  AppConfig,
  'llmBackend' | 'llmLocalModelId' | 'llmURL' | 'llmApiKey' | 'llmModel'
>>;

export interface MicMoreRecorderApi {
  ready: () => Promise<void>;
  onStartRecording: (cb: (payload: RecordingSessionPayload) => void) => Unsubscribe;
  onStopRecording: (cb: (payload: { sessionId: string }) => void) => Unsubscribe;
  onCancelRecording: (cb: (payload: { sessionId: string }) => void) => Unsubscribe;
  onProcessState: (cb: (state: ProcessState) => void) => Unsubscribe;
  onPreviewRequested: (cb: (payload: PreviewPayload) => void) => Unsubscribe;
  onPreviewClosed: (cb: (payload: {
    sessionId: string;
    previewId: string;
    reason: string;
  }) => void) => Unsubscribe;
  resolvePreview: (result: PreviewResult) => Promise<ActionResult>;
  onRegionRequested: (cb: (payload: RegionPayload) => void) => Unsubscribe;
  onRegionClosed: (cb: (payload: { regionId: string }) => void) => Unsubscribe;
  resolveRegion: (result: {
    regionId: string;
    action: 'confirm' | 'cancel';
    rect?: { x: number; y: number; width: number; height: number };
  }) => Promise<ActionResult>;
  onSpeechStart: (cb: (payload: {
    playbackId: string;
    truncated: boolean;
    source?: 'selection' | 'answer' | 'translation' | 'preview';
  }) => void) => Unsubscribe;
  onSpeechPlay: (cb: (chunk: SpeechChunk) => void) => Unsubscribe;
  onSpeechStop: (cb: (payload: { playbackId: string; reason: string; error: string }) => void) => Unsubscribe;
  toggleAnswerSpeech: () => Promise<ActionResult & { speaking?: boolean }>;
  cancelSpeech: () => Promise<{ ok: boolean }>;
  finishSpeech: (playbackId: string) => Promise<{ ok: boolean }>;
  onUndoResult: (cb: (result: { ok: boolean; message: string }) => void) => Unsubscribe;
  onMicrophoneTestRequested: (cb: (request: { requestId: string; deviceId?: string }) => void) => Unsubscribe;
  onMicrophoneTestCancelled: (cb: (request: { requestId: string }) => void) => Unsubscribe;
  processAudio: (request: { sessionId: string; audio: ArrayBuffer }) => Promise<ProcessAudioResult>;
  cancelAudio: (sessionId: string) => Promise<{ ok: boolean }>;
  resolveMicrophoneTest: (
    result: MicrophoneTestResult & { requestId: string },
  ) => Promise<{ ok: boolean }>;
  hideWindow: (sessionId?: string) => Promise<void>;
}

export interface MicMoreSettingsApi {
  getShortcutStatus: () => Promise<ShortcutStatus>;
  onShortcutStatus: (cb: (status: ShortcutStatus) => void) => Unsubscribe;
  captureShortcut: (enabled: boolean) => Promise<void>;
  onShortcutCaptured: (cb: (event: { vk: number; modifiers: number }) => void) => Unsubscribe;
  practice: (action: 'start' | 'stop' | 'cancel') => Promise<ActionResult>;
  onPracticeResult: (cb: (result: { text: string; rawText: string; error?: string }) => void) => Unsubscribe;
  exportData: (kind: 'history' | 'dictionary') => Promise<ActionResult & { canceled?: boolean }>;
  importDictionary: () => Promise<ActionResult & { canceled?: boolean }>;
  getConfig: () => Promise<ConfigEnvelope>;
  setConfig: (request: ConfigSetRequest) => Promise<ConfigSetResult>;
  completeOnboarding: (request: {
    patch: OnboardingConfigPatch;
    baseRevision: number;
  }) => Promise<ConfigSetResult>;
  onConfigChanged: (cb: (event: ConfigChangedEvent) => void) => Unsubscribe;
  testMicrophone: (deviceId?: string) => Promise<MicrophoneTestResult>;
  testASR: (draft?: AsrTestConfig) => Promise<TestResult>;
  testLLM: (draft?: LlmTestConfig) => Promise<TestResult>;
  validatePushToTalk: (shortcut: string) => Promise<{ supported: boolean; reason?: string; virtualKey?: number }>;

  // sherpa 本地模型
  listAsrModels: () => Promise<AsrModelInfo[]>;
  downloadAsrModel: (id: string, region?: DownloadRegion) => Promise<DownloadResult>;
  deleteAsrModel: (id: string) => Promise<DownloadResult>;
  onModelProgress: (cb: (p: ModelProgress) => void) => Unsubscribe;

  // 本地 LLM（GGUF）模型
  listLlmModels: () => Promise<LlmModelInfo[]>;
  downloadLlmModel: (id: string, region?: DownloadRegion) => Promise<DownloadResult>;
  openModelDownload: (kind: 'asr' | 'llm', id: string, source: string, file: string) => Promise<DownloadResult>;
  deleteLlmModel: (id: string) => Promise<DownloadResult>;
  onLlmModelProgress: (cb: (p: ModelProgress) => void) => Unsubscribe;
  getModelRecommendation: () => Promise<ModelRecommendation>;

  // 本地历史记录
  listHistory: () => Promise<HistoryEntry[]>;
  updateHistory: (id: string, text: string) => Promise<ActionResult>;
  deleteHistory: (id: string) => Promise<ActionResult>;
  clearHistory: () => Promise<ActionResult>;
  copyHistoryText: (text: string) => Promise<ActionResult>;
  pasteHistoryText: (text: string) => Promise<ActionResult>;
  onHistoryChanged: (cb: () => void) => Unsubscribe;
  exportDiagnostics: () => Promise<ActionResult & { canceled?: boolean; filePath?: string }>;

  // 随口记与朗读试听
  listMemos: () => Promise<MemoEntry[]>;
  updateMemo: (
    id: string,
    patch: Partial<Pick<MemoEntry, 'type' | 'title' | 'content' | 'due' | 'tags' | 'done'>>,
  ) => Promise<{ ok: boolean; error?: string; entry?: MemoEntry }>;
  deleteMemo: (id: string) => Promise<{ ok: boolean }>;
  clearMemos: () => Promise<{ ok: boolean }>;
  exportMemos: (
    request: { format: 'markdown' } | { format: 'ics'; id: string },
  ) => Promise<ActionResult & { canceled?: boolean }>;
  onMemosChanged: (cb: () => void) => Unsubscribe;
  previewTts: (draft?: Partial<AppConfig>) => Promise<TestResult>;

  // 发布、恢复与匿名质量汇总
  getUpdateState: () => Promise<UpdateState>;
  checkForUpdates: () => Promise<ActionResult>;
  downloadUpdate: () => Promise<ActionResult>;
  installUpdate: () => Promise<ActionResult>;
  onUpdateState: (cb: (state: UpdateState) => void) => Unsubscribe;
  getRuntimeHealth: () => Promise<RuntimeHealth>;
  clearRecoveryState: () => Promise<ActionResult>;
  getQualitySummary: () => Promise<QualitySummary>;
  clearQualityMetrics: () => Promise<ActionResult>;
  getSystemPermissions: () => Promise<SystemPermissions>;
  requestSystemPermission: (kind: 'microphone' | 'accessibility') => Promise<SystemPermissions>;
}

declare global {
  interface Window {
    micmoreRecorder: MicMoreRecorderApi;
    micmoreSettings: MicMoreSettingsApi;
  }
}

export {};
