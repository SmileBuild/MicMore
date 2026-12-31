'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('主进程只通过角色校验包装器注册 IPC', () => {
  const source = read('main.js');
  assert.equal((source.match(/ipcMain\.handle\(/g) || []).length, 1);
  assert.match(source, /function handleForRole[\s\S]*assertRoleSender/);
  assert.match(source, /event\.senderFrame !== event\.sender\.mainFrame/);
  assert.match(source, /handleForRole\('audio:process', 'recorder'/);
  assert.match(source, /handleForRole\('config:set', 'settings'/);
});

test('正式环境忽略 dev URL 且两个窗口使用 sandbox 与独立 preload', () => {
  const source = read('main.js');
  assert.match(source, /if \(app\.isPackaged \|\| !process\.env\.VITE_DEV_SERVER_URL\) return ''/);
  assert.match(source, /hostname === 'localhost'/);
  assert.match(source, /preload: path\.join\(__dirname, 'preload-recorder\.js'\)/);
  assert.match(source, /preload: path\.join\(__dirname, 'preload-settings\.js'\)/);
  assert.equal((source.match(/sandbox: true/g) || []).length, 2);
  assert.match(source, /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
  assert.match(source, /will-attach-webview/);
});

test('媒体权限只授予可信录音窗口的 audio 请求', () => {
  const source = read('main.js');
  const checkHandler = source.slice(
    source.indexOf('setPermissionCheckHandler'),
    source.indexOf('createRecordingWindow();', source.indexOf('setPermissionCheckHandler')),
  );
  assert.match(source, /permission === 'media'/);
  assert.match(source, /isTrustedRoleFrame\([\s\S]*?'recorder'/);
  assert.match(source, /details\.isMainFrame === false/);
  assert.match(source, /requestingUrl && requestingUrl !== expected/);
  assert.match(source, /requestingOrigin/);
  assert.match(source, /mediaTypes\.includes\('audio'\)/);
  assert.match(source, /!mediaTypes\.includes\('video'\)/);
  assert.match(checkHandler, /details\?\.mediaType === 'audio'/);
  assert.doesNotMatch(checkHandler, /details\?\.mediaTypes|\['audio'\]/);
  assert.doesNotMatch(source, /permission === 'mediaKeySystem'.*true/);
});

test('录音窗口关闭、崩溃或已就绪页面 reload 都释放会话并自动恢复窗口', () => {
  const source = read('main.js');

  assert.match(source, /function releaseRecordingWindow\(window, reason\)/);
  assert.match(source, /recordingWindow = null;[\s\S]*previewSession\.cancel\(reason\);[\s\S]*cancelCurrentFlow\(\)/);
  assert.match(source, /recordingWindow\.on\('closed', \(\) => \{[\s\S]*releaseRecordingWindow/);
  assert.match(source, /const wasReady = recorderReady;[\s\S]*if \(wasReady\) cancelCurrentFlow\(\)/);
  assert.match(source, /scheduleRecordingWindowRecovery\(\)/);
  assert.match(source, /app\.on\('before-quit'[\s\S]*app\.isQuitting = true/);
});

test('历史重贴目标在新录音代际清空，并只保留本代成功可用的目标', () => {
  const source = read('main.js');
  const start = source.slice(
    source.indexOf('function startRecording('),
    source.indexOf('function stopRecording', source.indexOf('function startRecording(')),
  );
  const delivery = source.slice(
    source.indexOf('const delivery = await injectText(text'),
    source.indexOf("job.setPhase('done')", source.indexOf('const delivery = await injectText(text')),
  );

  assert.match(start, /recordingSessions\.start[\s\S]*lastSuccessfulTarget = null/);
  assert.match(delivery, /cfg\.autoPaste === true[\s\S]*delivery\.pasted === true[\s\S]*deliveryTarget/);
  assert.match(source, /lastSuccessfulTarget = delivery\.pasted === true \? delivery\.target : null/);
});

test('设置页麦克风检测由受信录音窗口代理，不扩大 settings 媒体权限', () => {
  const main = read('main.js');
  const recorder = read('src/recorder/recorder-controller.ts');
  const settingsMic = read('src/settings/pages/AudioSettings.tsx');
  const recorderPreload = read('preload-recorder.js');
  const settingsPreload = read('preload-settings.js');

  assert.match(main, /handleForRole\('microphone:test', 'settings'/);
  assert.match(main, /handleForRole\('microphone:test-result', 'recorder'/);
  assert.match(main, /sendToRecorder\('microphone:test-request'/);
  assert.match(recorder, /runMicrophoneProbe[\s\S]*getUserMedia\(\{\s*audio: request\.deviceId/);
  assert.match(recorderPreload, /onMicrophoneTestRequested/);
  assert.match(settingsPreload, /testMicrophone/);
  assert.match(settingsMic, /api\(\)\.testMicrophone\(\s*config!\.microphoneDeviceId,?\s*\)/);
  assert.doesNotMatch(settingsMic, /getUserMedia|new AudioContext/);
});

test('两个 preload 均提供可释放的事件订阅且不存在旧全权限 preload', () => {
  for (const file of ['preload-recorder.js', 'preload-settings.js']) {
    const source = read(file);
    assert.match(source, /ipcRenderer\.removeListener\(channel, listener\)/);
    assert.match(source, /return \(\) => ipcRenderer\.removeListener/);
  }
  assert.equal(fs.existsSync(path.join(root, 'preload.js')), false);
});

test('ASR 与 LLM 连接测试合并草稿但不调用配置持久化', () => {
  const source = read('main.js');
  const sherpa = read('asr/sherpa.js');
  const sherpaProbe = read('asr/sherpa-probe.js');
  const asr = source.slice(
    source.indexOf("handleForRole('test:asr'"),
    source.indexOf('// sherpa-onnx 本地模型'),
  );
  const llm = source.slice(
    source.indexOf("handleForRole('test:llm'"),
    source.indexOf('// ----------------------------------------------------------------------------\n// ASR', source.indexOf("handleForRole('test:llm'")),
  );
  assert.match(asr, /mergeDraftConfig\(draft/);
  assert.match(llm, /mergeDraftConfig\(draft/);
  assert.doesNotMatch(asr, /persistConfigPatch|store\.set/);
  assert.doesNotMatch(llm, /persistConfigPatch|store\.set/);
  assert.doesNotMatch(asr, /return \{ ok: true[^}]*404/);
  assert.match(asr, /await probeSherpa\(/);
  assert.doesNotMatch(asr, /await transcribeSherpa\(/);
  assert.match(llm, /await prewarmLocalLlm\(buildSystemPrompt\(\), cfg\)/);
  assert.match(llm, /await testCloudLlmConnection\(cfg\)/);
  assert.match(sherpa, /probeSherpa[\s\S]*runSherpaProbeWorker/);
  assert.match(sherpaProbe, /new Worker\([\s\S]*sherpa-worker\.js/);
});
