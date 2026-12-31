'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback, project = (_event, value) => value) {
  if (typeof callback !== 'function') return () => {};
  const listener = (event, ...args) => callback(project(event, ...args));
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('micmoreRecorder', Object.freeze({
  ready: async () => { await ipcRenderer.invoke('recorder:ready'); },
  onStartRecording: (callback) => subscribe('recording:start', callback),
  onStopRecording: (callback) => subscribe('recording:stop', callback),
  onCancelRecording: (callback) => subscribe('recording:cancel', callback),
  onProcessState: (callback) => subscribe('processing:state', callback),
  onPreviewRequested: (callback) => subscribe('preview:show', callback),
  onPreviewClosed: (callback) => subscribe('preview:closed', callback),
  onUndoResult: (callback) => subscribe('undo:result', callback),
  onRegionRequested: (callback) => subscribe('region:show', callback),
  onRegionClosed: (callback) => subscribe('region:closed', callback),
  onSpeechStart: (callback) => subscribe('speech:start', callback),
  onSpeechPlay: (callback) => subscribe('speech:play', callback),
  onSpeechStop: (callback) => subscribe('speech:stop', callback),
  onMicrophoneTestRequested: (callback) => subscribe('microphone:test-request', callback),
  onMicrophoneTestCancelled: (callback) => subscribe('microphone:test-cancel', callback),
  processAudio: (request) => ipcRenderer.invoke('audio:process', request),
  resolvePreview: (result) => ipcRenderer.invoke('preview:resolve', result),
  resolveRegion: (result) => ipcRenderer.invoke('region:resolve', result),
  toggleAnswerSpeech: () => ipcRenderer.invoke('speech:toggle'),
  cancelSpeech: () => ipcRenderer.invoke('speech:cancel'),
  finishSpeech: (playbackId) => ipcRenderer.invoke('speech:finished', { playbackId }),
  resolveMicrophoneTest: (result) => ipcRenderer.invoke('microphone:test-result', result),
  cancelAudio: (sessionId) => ipcRenderer.invoke('audio:cancel', { sessionId }),
  hideWindow: (sessionId) => ipcRenderer.invoke('window:hide-recording', { sessionId }),
}));
