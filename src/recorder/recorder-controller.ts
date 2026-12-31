import { convertToWav16k } from "./lib/wav";
import { createSpeechPlayer, type SpeechPlayer } from "./lib/speech-player";
import {
  createFlowOwnership,
  samePreviewIdentity,
} from "./lib/flow-ownership.mjs";
import voiceActions from "../../core/voice-actions.json";
import { shortcutText } from "../shared/shortcut-text";
import type {
  PreviewPayload,
  ProcessAudioResult,
  ProcessState,
  RecordingSessionPayload,
  RegionPayload,
  SpeechChunk,
  Unsubscribe,
} from "../shared/micmore";

type PillState = "" | "recording" | "processing" | "done" | "error";

// 浮窗第一行显示的“当前功能”。
export interface ActiveFeature {
  action: string;
  name: string;
  detail: string;
  shortcut: string;
}

const SPEECH_SOURCES: Record<string, string> = {
  selection: "朗读选中文字",
  answer: "朗读答案",
  translation: "朗读译文",
  preview: "试听",
};

function featureFor(action = "dictate", detail = "", shortcut = ""): ActiveFeature {
  const definition =
    voiceActions.find((item) => item.id === action) || voiceActions[0];
  // 看屏幕的两个动作在清单里已带范围说明，这里拆成“功能名 · 补充说明”统一展示。
  const name = definition.label.split(" · ")[0];
  return {
    action: definition.id,
    name,
    detail: detail || definition.label.split(" · ")[1] || "",
    shortcut: shortcutText(shortcut),
  };
}
type CapturePhase =
  | "opening"
  | "recording"
  | "stopping"
  | "converting"
  | "processing"
  | "settled";

interface CaptureFlow {
  generation: number;
  sessionId: string;
  phase: CapturePhase;
  cancelled: boolean;
  stopRequested: boolean;
  limitReason: "duration" | "size" | null;
  stream: MediaStream | null;
  recorder: MediaRecorder | null;
  chunks: Blob[];
  sourceBytes: number;
  startedAt: number;
  limitTimer: ReturnType<typeof setTimeout> | null;
  elapsedTimer: ReturnType<typeof setInterval> | null;
}

const MAX_DURATION_MS = 5 * 60 * 1000;
// setTimeout 只保证“不早于”截止时间触发；提前一秒停止，给最终 Opus 包、
// decodeAudioData 和重采样取整留出余量，主进程仍严格执行五分钟硬上限。
const AUTO_STOP_SAFETY_MS = 1000;
const MAX_WAV_BYTES = 10 * 1024 * 1024;
const MAX_SOURCE_BYTES = 10 * 1024 * 1024;

function stopStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // Track may already be ended.
    }
  });
}

function formatDuration(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${String(minutes).padStart(2, "0")}:${seconds}`;
}

export function createRecorderController() {
  const listeners = new Set<() => void>();
  let revision = 0;
  const notify = () => {
    revision += 1;
    listeners.forEach((listener) => listener());
  };
  function signal<T>(initial: T) {
    let current = initial;
    return {
      get value() {
        return current;
      },
      set value(next: T) {
        if (next !== current) {
          current = next;
          notify();
        }
      },
    };
  }
  const level = signal(0);
  let meterContext: AudioContext | null = null;
  let meterFrame = 0;
  function stopMeter() {
    cancelAnimationFrame(meterFrame);
    meterFrame = 0;
    void meterContext?.close().catch(() => {});
    meterContext = null;
    level.value = 0;
  }
  function startMeter(stream: MediaStream) {
    stopMeter();
    const context = new AudioContext();
    meterContext = context;
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const tick = () => {
      if (meterContext !== context) return;
      analyser.getFloatTimeDomainData(samples);
      level.value = Math.min(
        1,
        Math.sqrt(
          samples.reduce((sum, sample) => sum + sample * sample, 0) /
            samples.length,
        ) * 5,
      );
      meterFrame = requestAnimationFrame(tick);
    };
    tick();
  }
  const state = signal<PillState>("");
  const label = signal("Ready");
  const visible = signal(false);
  const preview = signal<PreviewPayload | null>(null);
  const previewText = signal("");
  const previewError = signal("");
  const previewBusy = signal(false);
  // “看屏幕·框选”：主进程冻结画面后请求用户拖出矩形，此时还没有录音会话。
  const region = signal<RegionPayload | null>(null);
  const feature = signal<ActiveFeature | null>(null);
  // 朗读：preparing 表示已请求合成、尚未出声。
  const speech = signal<{
    playbackId: string;
    phase: "preparing" | "playing";
  } | null>(null);
  let speechPlayer: SpeechPlayer | null = null;

  const flowOwnership = createFlowOwnership<CaptureFlow>();
  let nextGeneration = 0;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let windowHideTimer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribers: Unsubscribe[] = [];
  let microphoneProbeGeneration = 0;
  let microphoneProbeRequestId = "";
  let microphoneProbeStream: MediaStream | null = null;
  let microphoneProbeContext: AudioContext | null = null;
  let microphoneProbeFrame = 0;
  let finishMicrophoneSampling: (() => void) | null = null;

  function setState(next: PillState, text?: string) {
    state.value = next;
    if (text !== undefined) label.value = text;
    visible.value = true;
  }

  function clearPreview() {
    preview.value = null;
    previewText.value = "";
    previewError.value = "";
    previewBusy.value = false;
  }

  function clearScheduledHide() {
    if (hideTimer) clearTimeout(hideTimer);
    if (windowHideTimer) clearTimeout(windowHideTimer);
    hideTimer = null;
    windowHideTimer = null;
  }

  function cleanupMicrophoneProbe(invalidate = true) {
    if (invalidate) microphoneProbeGeneration += 1;
    microphoneProbeRequestId = "";
    finishMicrophoneSampling?.();
    finishMicrophoneSampling = null;
    if (microphoneProbeFrame) cancelAnimationFrame(microphoneProbeFrame);
    microphoneProbeFrame = 0;
    stopStream(microphoneProbeStream);
    microphoneProbeStream = null;
    microphoneProbeContext?.close().catch(() => {});
    microphoneProbeContext = null;
  }

  async function resolveMicrophoneProbe(
    requestId: string,
    result: {
      state: "ok" | "quiet" | "error";
      message: string;
      level: number;
      devices?: { id: string; label: string }[];
    },
  ) {
    try {
      await window.micmoreRecorder.resolveMicrophoneTest({
        requestId,
        ok: result.state !== "error",
        ...result,
      });
    } catch {
      // The settings request may have timed out or closed while the probe was finishing.
    }
  }

  async function runMicrophoneProbe(request: {
    requestId: string;
    deviceId?: string;
  }) {
    const requestId = String(request?.requestId || "");
    if (!requestId) return;
    cleanupMicrophoneProbe();
    const generation = ++microphoneProbeGeneration;
    microphoneProbeRequestId = requestId;

    if (flowOwnership.current()) {
      cleanupMicrophoneProbe(false);
      await resolveMicrophoneProbe(requestId, {
        state: "error",
        message: "正在录音或处理语音，请稍后再检测麦克风",
        level: 0,
      });
      return;
    }

    let result: {
      state: "ok" | "quiet" | "error";
      message: string;
      level: number;
      devices?: { id: string; label: string }[];
    };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: request.deviceId
          ? { deviceId: { exact: request.deviceId } }
          : true,
      });
      if (
        generation !== microphoneProbeGeneration ||
        microphoneProbeRequestId !== requestId
      ) {
        stopStream(stream);
        return;
      }
      microphoneProbeStream = stream;
      const context = new AudioContext();
      microphoneProbeContext = context;
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const samples = new Uint8Array(analyser.frequencyBinCount);
      let peak = 0;

      await new Promise<void>((resolve) => {
        finishMicrophoneSampling = resolve;
        const startedAt = performance.now();
        const tick = () => {
          if (
            generation !== microphoneProbeGeneration ||
            microphoneProbeRequestId !== requestId
          ) {
            finishMicrophoneSampling = null;
            resolve();
            return;
          }
          analyser.getByteFrequencyData(samples);
          peak = Math.max(peak, Math.max(...samples) / 255);
          if (performance.now() - startedAt >= 1800) {
            finishMicrophoneSampling = null;
            resolve();
          } else {
            microphoneProbeFrame = requestAnimationFrame(tick);
          }
        };
        tick();
      });

      if (
        generation !== microphoneProbeGeneration ||
        microphoneProbeRequestId !== requestId
      )
        return;
      result =
        peak >= 0.04
          ? { state: "ok", message: "麦克风工作正常", level: peak }
          : {
              state: "quiet",
              message: "已连接，但声音较小，请检查输入设备",
              level: peak,
            };
      result.devices = (await navigator.mediaDevices.enumerateDevices())
        .filter((device) => device.kind === "audioinput")
        .map((device) => ({
          id: device.deviceId,
          label: device.label || "麦克风",
        }));
    } catch (error) {
      if (
        generation !== microphoneProbeGeneration ||
        microphoneProbeRequestId !== requestId
      )
        return;
      result = {
        state: "error",
        message:
          error instanceof DOMException && error.name === "NotAllowedError"
            ? "麦克风权限被拒绝，请在系统设置中允许"
            : `麦克风检测失败：${error instanceof Error ? error.message : String(error)}`,
        level: 0,
      };
    }

    if (
      generation !== microphoneProbeGeneration ||
      microphoneProbeRequestId !== requestId
    )
      return;
    cleanupMicrophoneProbe(false);
    await resolveMicrophoneProbe(requestId, result);
  }

  function cancelMicrophoneProbe(request: { requestId: string }) {
    if (String(request?.requestId || "") !== microphoneProbeRequestId) return;
    cleanupMicrophoneProbe();
  }

  function scheduleHide(ms: number, sessionId = "") {
    clearScheduledHide();
    hideTimer = setTimeout(() => {
      hideTimer = null;
      visible.value = false;
      windowHideTimer = setTimeout(() => {
        windowHideTimer = null;
        clearPreview();
        state.value = "";
        label.value = "Ready";
        feature.value = null;
        window.micmoreRecorder.hideWindow(sessionId).catch(() => {});
      }, 220);
    }, ms);
  }

  function isCurrent(flow: CaptureFlow) {
    return flowOwnership.owns(flow);
  }

  function clearFlowTimers(flow: CaptureFlow) {
    if (flow.limitTimer) clearTimeout(flow.limitTimer);
    if (flow.elapsedTimer) clearInterval(flow.elapsedTimer);
    flow.limitTimer = null;
    flow.elapsedTimer = null;
  }

  function detachRecorder(flow: CaptureFlow, stop = false) {
    const recorder = flow.recorder;
    if (!recorder) return;
    recorder.ondataavailable = null;
    recorder.onstop = null;
    recorder.onerror = null;
    if (stop && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // The recorder can transition to inactive between the state check and stop().
      }
    }
    flow.recorder = null;
  }

  function releaseCapture(flow: CaptureFlow, stopRecorder = false) {
    if (flowOwnership.current() === flow) stopMeter();
    clearFlowTimers(flow);
    detachRecorder(flow, stopRecorder);
    stopStream(flow.stream);
    flow.stream = null;
  }

  function settleFlow(flow: CaptureFlow) {
    releaseCapture(flow, true);
    flow.chunks.length = 0;
    flow.sourceBytes = 0;
    flow.phase = "settled";
    flowOwnership.clear(flow);
  }

  function cancelFlow(flow: CaptureFlow) {
    flow.cancelled = true;
    settleFlow(flow);
  }

  function updateRecordingLabel(flow: CaptureFlow, maxDurationMs: number) {
    if (!isCurrent(flow) || flow.phase !== "recording") return;
    const elapsed = Date.now() - flow.startedAt;
    const remaining = Math.max(0, maxDurationMs - elapsed);
    if (remaining <= 30_000) {
      label.value = `剩余 ${Math.ceil(remaining / 1000)} 秒`;
    } else {
      label.value = recordingLabel(elapsed);
    }
  }

  // 录音中的第二行：已录时长，以及用哪个键结束。
  function recordingLabel(elapsedMs: number) {
    const key = feature.value?.shortcut;
    return `录音 ${formatDuration(elapsedMs)} · ${key ? `再按 ${key} 结束` : "再按结束"}`;
  }

  function stopFlow(
    flow: CaptureFlow,
    limitReason: CaptureFlow["limitReason"] = null,
  ) {
    if (!isCurrent(flow)) return;
    if (limitReason) flow.limitReason = limitReason;
    if (flow.phase === "opening") {
      flow.stopRequested = true;
      setState(
        "processing",
        limitReason === "duration"
          ? "已达 5 分钟上限，正在处理…"
          : "正在准备录音…",
      );
      return;
    }
    if (flow.phase !== "recording") return;

    flow.phase = "stopping";
    clearFlowTimers(flow);
    setState(
      "processing",
      limitReason === "duration"
        ? "已达 5 分钟上限，正在处理…"
        : limitReason === "size"
          ? "录音数据过大"
          : "正在整理录音…",
    );
    try {
      flow.recorder?.stop();
    } catch (error) {
      console.error("MediaRecorder.stop failed", error);
      settleFlow(flow);
      setState("error", "录音停止失败");
      scheduleHide(2000, flow.sessionId);
    }
  }

  async function handleStopped(flow: CaptureFlow, recorder: MediaRecorder) {
    if (!isCurrent(flow)) {
      settleFlow(flow);
      return;
    }

    const chunks = flow.chunks.splice(0);
    releaseCapture(flow);

    if (flow.limitReason === "size") {
      chunks.length = 0;
      settleFlow(flow);
      setState("error", "录音数据超过 10 MiB");
      scheduleHide(2200, flow.sessionId);
      return;
    }

    let sourceBlob: Blob | null = new Blob(chunks, {
      type: recorder.mimeType || "audio/webm",
    });
    chunks.length = 0;
    if (sourceBlob.size === 0) {
      sourceBlob = null;
      settleFlow(flow);
      setState("error", "录音太短");
      scheduleHide(1500, flow.sessionId);
      return;
    }
    if (sourceBlob.size > MAX_SOURCE_BYTES) {
      sourceBlob = null;
      settleFlow(flow);
      setState("error", "录音数据超过 10 MiB");
      scheduleHide(2200, flow.sessionId);
      return;
    }

    flow.phase = "converting";
    setState("processing", "正在转换音频…");
    let inputBuffer: ArrayBuffer | null = null;
    let wavBuffer: ArrayBuffer | null = null;
    try {
      inputBuffer = await sourceBlob.arrayBuffer();
      sourceBlob = null;
      if (!isCurrent(flow)) return;

      wavBuffer = await convertToWav16k(inputBuffer);
      inputBuffer = null;
      if (!isCurrent(flow)) return;
      if (wavBuffer.byteLength > MAX_WAV_BYTES) {
        setState("error", "录音超过 10 MiB 限制");
        scheduleHide(2200, flow.sessionId);
        return;
      }

      flow.phase = "processing";
      setState("processing", "正在识别…");
      let result: ProcessAudioResult;
      try {
        result = await window.micmoreRecorder.processAudio({
          sessionId: flow.sessionId,
          audio: wavBuffer,
        });
      } finally {
        wavBuffer = null;
      }

      if (!isCurrent(flow)) return;
      if (result.cancelled) {
        clearPreview();
        setState("done", "已取消");
        scheduleHide(650, flow.sessionId);
        return;
      }
      if (!result.ok) {
        setState("error", `✗ ${result.error || "处理失败"}`.slice(0, 28));
        scheduleHide(2500, flow.sessionId);
        return;
      }

      clearPreview();
      if (result.delivery === "dismissed") {
        // 答案卡片被关闭或被新的语音动作打断：直接收起，不显示结果提示。
        visible.value = false;
        scheduleHide(0, flow.sessionId);
      } else if (result.undoAvailable) {
        setState("done", "✓ Ctrl+Alt+Z 可撤销");
        scheduleHide(7000, flow.sessionId);
      } else {
        // 不在浮窗中保留或回显转写正文。
        const doneLabels: Record<string, string> = {
          memo: result.notice || "已记下",
          practice: "试说完成",
          pasted: "已粘贴",
          "answer-copied": "已复制答案",
          "context-copied": "已复制识别原文",
        };
        setState(
          "done",
          doneLabels[result.delivery || ""] || "已复制，可手动粘贴",
        );
        scheduleHide(result.delivery === "memo" ? 1800 : 1200, flow.sessionId);
      }
    } catch (error) {
      if (!isCurrent(flow)) return;
      console.error("recording flow failed", error);
      setState(
        "error",
        `✗ ${error instanceof Error ? error.message : "处理失败"}`.slice(0, 28),
      );
      scheduleHide(2500, flow.sessionId);
    } finally {
      sourceBlob = null;
      inputBuffer = null;
      wavBuffer = null;
      settleFlow(flow);
    }
  }

  async function startRecording(payload: RecordingSessionPayload) {
    if (!payload?.sessionId) return;
    cleanupMicrophoneProbe();
    const previousFlow = flowOwnership.current();
    if (previousFlow) cancelFlow(previousFlow);
    clearScheduledHide();
    clearPreview();
    region.value = null;
    releaseSpeechPlayer();
    speech.value = null;

    const flow: CaptureFlow = {
      generation: ++nextGeneration,
      sessionId: payload.sessionId,
      phase: "opening",
      cancelled: false,
      stopRequested: false,
      limitReason: null,
      stream: null,
      recorder: null,
      chunks: [],
      sourceBytes: 0,
      startedAt: 0,
      limitTimer: null,
      elapsedTimer: null,
    };
    flowOwnership.replace(flow);
    feature.value = featureFor(payload.action, payload.detail, payload.shortcut);
    setState("processing", "正在打开麦克风…");

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(payload.deviceId
            ? { deviceId: { exact: payload.deviceId } }
            : {}),
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (error) {
      if (!isCurrent(flow)) return;
      console.error("getUserMedia failed", error);
      settleFlow(flow);
      setState("error", "麦克风不可用");
      scheduleHide(2000, flow.sessionId);
      return;
    }

    if (!isCurrent(flow)) {
      stopStream(stream);
      return;
    }
    flow.stream = stream;
    try {
      startMeter(stream);
    } catch {
      /* Recording can continue without a meter. */
    }
    stream.getAudioTracks().forEach((track) => {
      track.onended = () => {
        if (isCurrent(flow)) {
          setState("error", "麦克风已断开");
          stopFlow(flow);
        }
      };
    });

    const mimeCandidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
    ];
    const mime =
      mimeCandidates.find((candidate) =>
        MediaRecorder.isTypeSupported(candidate),
      ) || "";
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(
        stream,
        mime ? { mimeType: mime, audioBitsPerSecond: 64000 } : undefined,
      );
    } catch (error) {
      console.error("MediaRecorder construction failed", error);
      settleFlow(flow);
      setState("error", "当前环境无法开始录音");
      scheduleHide(2000, flow.sessionId);
      return;
    }

    if (!isCurrent(flow)) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      stopStream(stream);
      return;
    }

    flow.recorder = recorder;
    recorder.ondataavailable = (event) => {
      if (!isCurrent(flow) || !event.data || event.data.size <= 0) return;
      flow.chunks.push(event.data);
      flow.sourceBytes += event.data.size;
      if (flow.sourceBytes > MAX_SOURCE_BYTES && flow.phase === "recording") {
        stopFlow(flow, "size");
      }
    };
    recorder.onerror = (event) => {
      if (!isCurrent(flow)) return;
      console.error("MediaRecorder error", event);
      settleFlow(flow);
      setState("error", "录音设备发生错误");
      scheduleHide(2200, flow.sessionId);
    };
    recorder.onstop = () => {
      void handleStopped(flow, recorder);
    };

    try {
      recorder.start(1000);
    } catch (error) {
      console.error("MediaRecorder.start failed", error);
      settleFlow(flow);
      setState("error", "录音启动失败");
      scheduleHide(2000, flow.sessionId);
      return;
    }

    if (!isCurrent(flow)) {
      settleFlow(flow);
      return;
    }
    flow.phase = "recording";
    flow.startedAt = Date.now();
    const maxDurationMs = Math.min(
      MAX_DURATION_MS,
      Math.max(1000, Number(payload.maxDurationMs) || MAX_DURATION_MS),
    );
    const autoStopMs = Math.max(1000, maxDurationMs - AUTO_STOP_SAFETY_MS);
    flow.limitTimer = setTimeout(() => stopFlow(flow, "duration"), autoStopMs);
    flow.elapsedTimer = setInterval(
      () => updateRecordingLabel(flow, autoStopMs),
      1000,
    );

    if (flow.stopRequested) {
      queueMicrotask(() => stopFlow(flow, flow.limitReason));
    } else {
      setState("recording", recordingLabel(0));
    }
  }

  function stopRecording(payload: { sessionId: string }) {
    const flow = flowOwnership.current();
    if (!flow || payload?.sessionId !== flow.sessionId) return;
    stopFlow(flow);
  }

  function cancelRecording(payload: { sessionId: string }) {
    const flow = flowOwnership.current();
    if (!flow || payload?.sessionId !== flow.sessionId) return;
    cancelFlow(flow);
    clearPreview();
    setState("done", "已取消");
    scheduleHide(650, flow.sessionId);
  }

  function showPreview(payload: PreviewPayload) {
    const flow = flowOwnership.current();
    if (
      !payload?.sessionId ||
      !payload.previewId ||
      !flow ||
      payload.sessionId !== flow.sessionId
    )
      return;
    clearScheduledHide();
    clearPreview();
    preview.value = payload;
    previewText.value = payload.text || "";
    visible.value = true;
  }

  function isSamePreview(candidate: PreviewPayload) {
    return samePreviewIdentity(preview.value, candidate);
  }

  function closePreview(payload: {
    sessionId: string;
    previewId: string;
    reason: string;
  }) {
    const current = preview.value;
    if (
      !current ||
      payload?.sessionId !== current.sessionId ||
      payload?.previewId !== current.previewId
    )
      return;
    const wasAnswer = current.kind === "answer";
    clearPreview();
    // 答案卡片关闭后的提示由 processAudio 的结果决定，这里不显示“已取消”。
    if (!wasAnswer && !["confirm", "retry"].includes(payload.reason)) {
      setState(
        "done",
        payload.reason === "timeout" ? "预览已超时取消" : "已取消",
      );
      scheduleHide(900, payload.sessionId);
    }
  }

  async function confirmPreview(action: "confirm" | "retry" = "confirm") {
    const current = preview.value;
    if (!current || previewBusy.value) return;
    const text = previewText.value.trim();
    if (!text && action === "confirm") {
      previewError.value = "文本不能为空";
      return;
    }
    previewBusy.value = true;
    previewError.value = "";
    try {
      const result = await window.micmoreRecorder.resolvePreview({
        action,
        sessionId: current.sessionId,
        previewId: current.previewId,
        text,
      });
      if (!isSamePreview(current)) return;
      if (!result.ok) {
        previewError.value = result.error || "确认失败";
        return;
      }
      clearPreview();
      setState("processing", "正在发送…");
    } catch (error) {
      if (!isSamePreview(current)) return;
      previewError.value = `确认失败：${error instanceof Error ? error.message : String(error)}`;
    } finally {
      if (isSamePreview(current)) previewBusy.value = false;
    }
  }

  async function cancelPreview() {
    const current = preview.value;
    if (!current || previewBusy.value) return;
    previewBusy.value = true;
    previewError.value = "";
    try {
      const result = await window.micmoreRecorder.resolvePreview({
        action: "cancel",
        sessionId: current.sessionId,
        previewId: current.previewId,
      });
      if (!isSamePreview(current)) return;
      if (!result.ok) {
        previewError.value = result.error || "取消失败";
        return;
      }
      clearPreview();
      setState("done", "已取消");
      scheduleHide(650, current.sessionId);
    } catch (error) {
      if (!isSamePreview(current)) return;
      previewError.value = `取消失败：${error instanceof Error ? error.message : String(error)}`;
    } finally {
      if (isSamePreview(current)) previewBusy.value = false;
    }
  }

  // 答案卡片的动作：插入（confirm）、复制答案、复制识别原文、关闭。
  async function resolveAnswer(
    action: "confirm" | "copy" | "copy-context" | "cancel",
  ) {
    const current = preview.value;
    if (!current || current.kind !== "answer" || previewBusy.value) return;
    previewBusy.value = true;
    previewError.value = "";
    try {
      const result = await window.micmoreRecorder.resolvePreview({
        action,
        sessionId: current.sessionId,
        previewId: current.previewId,
      });
      if (!isSamePreview(current)) return;
      if (!result.ok) {
        previewError.value = result.error || "操作失败";
        return;
      }
      clearPreview();
      if (action === "confirm") setState("processing", "正在插入…");
    } catch (error) {
      if (!isSamePreview(current)) return;
      previewError.value = `操作失败：${error instanceof Error ? error.message : String(error)}`;
    } finally {
      if (isSamePreview(current)) previewBusy.value = false;
    }
  }

  function releaseSpeechPlayer() {
    speechPlayer?.stop();
    speechPlayer = null;
  }

  // 浮窗只在没有录音流程、也没有预览或答案卡片时显示朗读状态。
  function pillIsFree() {
    return !preview.value && !flowOwnership.current();
  }

  function startSpeech(payload: {
    playbackId: string;
    truncated: boolean;
    source?: string;
  }) {
    if (!payload?.playbackId) return;
    releaseSpeechPlayer();
    const playbackId = payload.playbackId;
    speech.value = { playbackId, phase: "preparing" };
    speechPlayer = createSpeechPlayer(() => {
      if (speech.value?.playbackId !== playbackId) return;
      void window.micmoreRecorder.finishSpeech(playbackId).catch(() => {});
    });
    if (pillIsFree()) {
      clearScheduledHide();
      feature.value = featureFor(
        "speak",
        SPEECH_SOURCES[payload.source || "selection"] || "",
      );
      setState("processing", "正在准备朗读…");
    }
  }

  function playSpeech(chunk: SpeechChunk) {
    const current = speech.value;
    if (!current || current.playbackId !== chunk?.playbackId || !speechPlayer)
      return;
    speechPlayer.enqueue(chunk);
    if (current.phase !== "playing") {
      speech.value = { playbackId: current.playbackId, phase: "playing" };
      if (pillIsFree()) setState("processing", "正在朗读 · Esc 停止");
    }
  }

  function stopSpeech(payload: {
    playbackId: string;
    reason: string;
    error: string;
  }) {
    const current = speech.value;
    // 带 playbackId 的停止事件只作用于它自己那一次朗读；不带的是“没能开始”的提示。
    if (payload?.playbackId && current?.playbackId !== payload.playbackId)
      return;
    releaseSpeechPlayer();
    speech.value = null;
    const failed = payload?.reason === "error";
    // “没能开始”的提示（例如没有选中文字）也标明是听一下。
    if (!payload?.playbackId && pillIsFree()) feature.value = featureFor("speak");
    if (preview.value) {
      if (failed) previewError.value = payload.error || "朗读失败";
      return;
    }
    if (flowOwnership.current()) return;
    if (failed) {
      setState("error", `✗ ${payload.error || "朗读失败"}`.slice(0, 28));
      scheduleHide(2200);
    } else {
      setState("done", payload?.reason === "ended" ? "朗读完成" : "已停止朗读");
      scheduleHide(700);
    }
  }

  async function toggleAnswerSpeech() {
    if (preview.value?.kind !== "answer") return;
    previewError.value = "";
    try {
      const result = await window.micmoreRecorder.toggleAnswerSpeech();
      if (!result.ok) previewError.value = result.error || "无法朗读";
    } catch (error) {
      previewError.value = `无法朗读：${error instanceof Error ? error.message : String(error)}`;
    }
  }

  function showRegion(payload: RegionPayload) {
    if (!payload?.regionId || !payload.image) return;
    clearScheduledHide();
    clearPreview();
    visible.value = false;
    region.value = payload;
  }

  function closeRegion(payload: { regionId: string }) {
    if (region.value?.regionId === payload?.regionId) region.value = null;
  }

  async function resolveRegion(
    action: "confirm" | "cancel",
    rect?: { x: number; y: number; width: number; height: number },
  ) {
    const current = region.value;
    if (!current) return;
    try {
      const result = await window.micmoreRecorder.resolveRegion({
        regionId: current.regionId,
        action,
        rect,
      });
      // 主进程拒绝（例如区域太小）时保留框选层，让用户重新拖动。
      if (result.ok && region.value === current) region.value = null;
    } catch {
      if (region.value === current) region.value = null;
    }
  }

  function onPreviewKeydown(event: KeyboardEvent) {
    // 答案卡片不获取键盘焦点，只响应鼠标。
    if (!preview.value || preview.value.kind === "answer") return;
    if (event.key === "Escape") {
      event.preventDefault();
      void cancelPreview();
    } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void confirmPreview(preview.value.canRetry ? "retry" : "confirm");
    }
  }

  function showUndoResult(result: { ok: boolean; message: string }) {
    if (flowOwnership.current() || preview.value) return;
    clearPreview();
    setState(
      result.ok ? "done" : "error",
      result.ok ? "✓ 已撤销" : "✗ 撤销失败",
    );
    scheduleHide(result.ok ? 1200 : 2200);
  }

  function updateProcessState(next: ProcessState) {
    if (!next) return;
    const flow = flowOwnership.current();
    if (!flow || next.sessionId !== flow.sessionId) return;
    if (next.phase === "cancelled") {
      if (flow) cancelFlow(flow);
      clearPreview();
      setState("done", "已取消");
      scheduleHide(650, flow.sessionId);
      return;
    }
    if (next.phase === "error") {
      clearPreview();
      setState("error", `✗ ${next.message}`.slice(0, 28));
      return;
    }
    if (next.phase === "done" || next.phase === "preview") return;
    setState("processing", next.message || "处理中…");
  }

  let mounted = false;
  function mount() {
    if (mounted) return;
    mounted = true;
    const api = window.micmoreRecorder;
    unsubscribers.push(
      api.onStartRecording(startRecording),
      api.onStopRecording(stopRecording),
      api.onCancelRecording(cancelRecording),
      api.onProcessState(updateProcessState),
      api.onPreviewRequested(showPreview),
      api.onPreviewClosed(closePreview),
      api.onUndoResult(showUndoResult),
      api.onRegionRequested(showRegion),
      api.onRegionClosed(closeRegion),
      api.onSpeechStart(startSpeech),
      api.onSpeechPlay(playSpeech),
      api.onSpeechStop(stopSpeech),
      api.onMicrophoneTestRequested((request) => {
        void runMicrophoneProbe(request);
      }),
      api.onMicrophoneTestCancelled(cancelMicrophoneProbe),
    );
    window.addEventListener("keydown", onPreviewKeydown);
    api.ready().catch(() => {
      setState("error", "录音窗口初始化失败");
    });
  }

  function dispose() {
    mounted = false;
    stopMeter();
    clearScheduledHide();
    clearPreview();
    region.value = null;
    releaseSpeechPlayer();
    speech.value = null;
    cleanupMicrophoneProbe();
    const flow = flowOwnership.current();
    if (flow) cancelFlow(flow);
    while (unsubscribers.length) unsubscribers.pop()?.();
    window.removeEventListener("keydown", onPreviewKeydown);
  }

  return {
    mount,
    dispose,
    level,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => revision,
    cancel: () => {
      const flow = flowOwnership.current();
      if (flow) void window.micmoreRecorder.cancelAudio(flow.sessionId);
      // 没有录音流程时，浮窗上的取消按钮用来停止朗读。
      else if (speech.value) void window.micmoreRecorder.cancelSpeech();
    },
    state,
    label,
    visible,
    preview,
    previewText,
    previewError,
    previewBusy,
    confirmPreview,
    cancelPreview,
    resolveAnswer,
    region,
    resolveRegion,
    speech,
    toggleAnswerSpeech,
    feature,
  };
}
