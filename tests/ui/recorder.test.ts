import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRecorderController } from "../../src/recorder/recorder-controller";
import type {
  MicMoreRecorderApi,
  ProcessAudioResult,
} from "../../src/shared/micmore";

// 音频解码依赖真实的 AudioContext；这里只验证控制器对处理结果的反应。
vi.mock("../../src/recorder/lib/wav", () => ({
  convertToWav16k: vi.fn(async () => new ArrayBuffer(64)),
}));

let events: Record<string, (...args: any[]) => any>;
let controller: ReturnType<typeof createRecorderController>;
let track: { stop: ReturnType<typeof vi.fn>; onended: null };
let stream: MediaStream;
let closes: ReturnType<typeof vi.fn>;
let instances: FakeRecorder[];
class FakeRecorder {
  static isTypeSupported() {
    return true;
  }
  state = "inactive";
  ondataavailable = null;
  onerror = null;
  onstop: (() => void) | null = null;
  constructor() {
    instances.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.onstop?.();
  }
}
beforeEach(() => {
  vi.useFakeTimers();
  events = {};
  instances = [];
  closes = vi.fn(async () => {});
  track = { stop: vi.fn(), onended: null };
  stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal(
    "AudioContext",
    class {
      close = closes;
      createMediaStreamSource() {
        return { connect() {} };
      }
      createAnalyser() {
        return {
          fftSize: 256,
          getFloatTimeDomainData(data: Float32Array) {
            data.fill(0.1);
          },
        };
      }
    },
  );
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => stream) },
  });
  const bridge: any = {
    ready: vi.fn(async () => {}),
    hideWindow: vi.fn(async () => {}),
    cancelAudio: vi.fn(async () => ({ ok: true })),
    processAudio: vi.fn(),
    resolvePreview: vi.fn(async () => ({ ok: true })),
    resolveRegion: vi.fn(async () => ({ ok: true })),
    toggleAnswerSpeech: vi.fn(async () => ({ ok: true, speaking: true })),
    cancelSpeech: vi.fn(async () => ({ ok: true })),
    finishSpeech: vi.fn(async () => ({ ok: true })),
  };
  for (const name of [
    "StartRecording",
    "StopRecording",
    "CancelRecording",
    "ProcessState",
    "PreviewRequested",
    "PreviewClosed",
    "UndoResult",
    "MicrophoneTestRequested",
    "MicrophoneTestCancelled",
    "RegionRequested",
    "RegionClosed",
    "SpeechStart",
    "SpeechPlay",
    "SpeechStop",
  ]) {
    bridge[`on${name}`] = vi.fn((callback: (...args: any[]) => any) => {
      events[name] = callback;
      return () => {
        delete events[name];
      };
    });
  }
  window.micmoreRecorder = bridge as MicMoreRecorderApi;
  controller = createRecorderController();
  controller.mount();
});
afterEach(() => {
  controller.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("取消立即释放设备、音量分析器与 recorder handlers", async () => {
  await events.StartRecording({ sessionId: "a", deviceId: "usb" });
  expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith(
    expect.objectContaining({
      audio: expect.objectContaining({ deviceId: { exact: "usb" } }),
    }),
  );
  expect(controller.state.value).toBe("recording");
  expect(controller.level.value).toBeGreaterThan(0);
  events.CancelRecording({ sessionId: "a" });
  expect(track.stop).toHaveBeenCalled();
  expect(closes).toHaveBeenCalled();
  expect(controller.level.value).toBe(0);
  expect(instances[0].ondataavailable).toBeNull();
  expect(instances[0].onstop).toBeNull();
  expect(window.micmoreRecorder.processAudio).not.toHaveBeenCalled();
});
it("取消后迟到的麦克风权限响应不能重启录音", async () => {
  let resolve!: (stream: MediaStream) => void;
  vi.mocked(navigator.mediaDevices.getUserMedia).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const starting = events.StartRecording({ sessionId: "a" });
  events.CancelRecording({ sessionId: "a" });
  resolve(stream);
  await starting;
  expect(track.stop).toHaveBeenCalled();
  expect(instances).toHaveLength(0);
  expect(controller.state.value).toBe("done");
});
it("旧会话的预览与取消事件不能影响新会话", async () => {
  await events.StartRecording({ sessionId: "b" });
  events.PreviewRequested({ sessionId: "a", previewId: "old", text: "old" });
  events.CancelRecording({ sessionId: "a" });
  expect(controller.preview.value).toBeNull();
  expect(controller.state.value).toBe("recording");
});
it("失败预览允许 Ctrl+Enter 重试，不要求提交空正文", async () => {
  await events.StartRecording({ sessionId: "a" });
  events.PreviewRequested({
    sessionId: "a",
    previewId: "p",
    text: "",
    rawText: "原文",
    canRetry: true,
    error: "timeout",
  });
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }),
  );
  await Promise.resolve();
  expect(window.micmoreRecorder.resolvePreview).toHaveBeenCalledWith({
    sessionId: "a",
    previewId: "p",
    action: "retry",
    text: "",
  });
});
it("StrictMode 重挂载不会重复订阅", () => {
  controller.dispose();
  expect(Object.keys(events)).toHaveLength(0);
  controller.mount();
  controller.mount();
  expect(Object.keys(events)).toHaveLength(14);
  expect(window.micmoreRecorder.onStartRecording).toHaveBeenCalledTimes(2);
});

const answer = {
  sessionId: "a",
  previewId: "p",
  kind: "answer" as const,
  text: "明天多云",
  rawText: "上海明天天气",
  modeName: "问一下",
  appLabel: "",
  autoPaste: false,
  canInsert: true,
};
it("答案卡片的动作只回传动作本身，正文由主进程持有", async () => {
  await events.StartRecording({ sessionId: "a" });
  events.PreviewRequested(answer);
  expect(controller.preview.value?.kind).toBe("answer");
  // 卡片不获取键盘焦点：Esc 与 Ctrl+Enter 不能触发任何动作。
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }),
  );
  await Promise.resolve();
  expect(window.micmoreRecorder.resolvePreview).not.toHaveBeenCalled();
  await controller.resolveAnswer("copy");
  expect(window.micmoreRecorder.resolvePreview).toHaveBeenCalledWith({
    action: "copy",
    sessionId: "a",
    previewId: "p",
  });
  expect(controller.preview.value).toBeNull();
});
it("答案卡片被打断或关闭时不显示“已取消”，主进程拒绝时保留卡片", async () => {
  await events.StartRecording({ sessionId: "a" });
  events.PreviewRequested(answer);
  vi.mocked(window.micmoreRecorder.resolvePreview).mockResolvedValueOnce({
    ok: false,
    error: "预览已结束",
  });
  await controller.resolveAnswer("confirm");
  expect(controller.preview.value).not.toBeNull();
  expect(controller.previewError.value).toBe("预览已结束");
  events.PreviewClosed({ sessionId: "a", previewId: "p", reason: "interrupted" });
  expect(controller.preview.value).toBeNull();
  expect(controller.label.value).not.toBe("已取消");
});
it("框选层：确认回传矩形后关闭，被拒绝时保留以便重新拖动", async () => {
  events.RegionRequested({ regionId: "r1", image: "data:image/jpeg;base64,AA" });
  expect(controller.region.value?.regionId).toBe("r1");
  vi.mocked(window.micmoreRecorder.resolveRegion).mockResolvedValueOnce({
    ok: false,
    error: "区域太小",
  });
  await controller.resolveRegion("confirm", { x: 0, y: 0, width: 4, height: 4 });
  expect(controller.region.value?.regionId).toBe("r1");
  const rect = { x: 10, y: 20, width: 300, height: 200 };
  await controller.resolveRegion("confirm", rect);
  expect(window.micmoreRecorder.resolveRegion).toHaveBeenLastCalledWith({
    regionId: "r1",
    action: "confirm",
    rect,
  });
  expect(controller.region.value).toBeNull();
  // 主进程超时或被 Esc 取消时通过 region:closed 收起；过期的关闭事件不影响新的框选。
  events.RegionRequested({ regionId: "r2", image: "data:image/jpeg;base64,AA" });
  events.RegionClosed({ regionId: "r1" });
  expect(controller.region.value?.regionId).toBe("r2");
  events.RegionClosed({ regionId: "r2" });
  expect(controller.region.value).toBeNull();
});
// 走完“录到数据 → 停止 → 主进程返回结果”的路径。
async function finishRecording(result: ProcessAudioResult) {
  vi.mocked(window.micmoreRecorder.processAudio).mockResolvedValueOnce(result);
  await events.StartRecording({ sessionId: "a" });
  const recorder = instances.at(-1) as unknown as {
    ondataavailable: (event: { data: Blob }) => void;
  };
  // jsdom 的 Blob 没有 arrayBuffer；控制器会把分片重新合成一个 Blob 再读取。
  if (!Blob.prototype.arrayBuffer)
    Object.defineProperty(Blob.prototype, "arrayBuffer", {
      configurable: true,
      value: async () => new ArrayBuffer(8),
    });
  recorder.ondataavailable({ data: new Blob(["audio"]) });
  events.StopRecording({ sessionId: "a" });
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
}
it("问一下的处理结果对应各自的提示，关闭卡片时直接收起", async () => {
  await finishRecording({ ok: true, sessionId: "a", delivery: "answer-copied" });
  expect(window.micmoreRecorder.processAudio).toHaveBeenCalledTimes(1);
  expect(controller.label.value).toBe("已复制答案");
  await finishRecording({ ok: true, sessionId: "a", delivery: "context-copied" });
  expect(controller.label.value).toBe("已复制识别原文");
  await finishRecording({ ok: true, sessionId: "a", delivery: "pasted" });
  expect(controller.label.value).toBe("已粘贴");
  await finishRecording({ ok: true, sessionId: "a", delivery: "dismissed" });
  expect(window.micmoreRecorder.processAudio).toHaveBeenCalledTimes(4);
  expect(controller.visible.value).toBe(false);
});

// 记录播放器收到的音频与停止调用；真实的 WebAudio 调度在 Electron 集成测试中验证。
const player = vi.hoisted(() => ({
  chunks: [] as { final: boolean }[],
  stops: 0,
  ended: null as null | (() => void),
}));
vi.mock("../../src/recorder/lib/speech-player", () => ({
  createSpeechPlayer: (onEnded: () => void) => {
    player.ended = onEnded;
    return {
      enqueue: (chunk: { final: boolean }) => player.chunks.push(chunk),
      stop: () => {
        player.stops += 1;
      },
    };
  },
}));
const pcm = (final: boolean, playbackId = "p1", seq = 0) => ({
  playbackId,
  seq,
  final,
  sampleRate: 24000,
  pcm: new Uint8Array(4),
});
it("朗读：没有录音流程时浮窗显示状态，播完后回报主进程并收起", async () => {
  player.chunks = [];
  events.SpeechStart({ playbackId: "p1", truncated: false });
  expect(controller.speech.value).toEqual({ playbackId: "p1", phase: "preparing" });
  expect(controller.label.value).toBe("正在准备朗读…");
  events.SpeechPlay(pcm(false));
  expect(controller.speech.value?.phase).toBe("playing");
  expect(controller.label.value).toBe("正在朗读 · Esc 停止");
  // 过期朗读的音频不会进入当前播放器。
  events.SpeechPlay(pcm(true, "old"));
  events.SpeechPlay(pcm(true, "p1", 1));
  expect(player.chunks).toHaveLength(2);
  // 浮窗上的取消按钮此时用来停止朗读，而不是取消录音。
  controller.cancel();
  expect(window.micmoreRecorder.cancelSpeech).toHaveBeenCalledTimes(1);
  expect(window.micmoreRecorder.cancelAudio).not.toHaveBeenCalled();
  player.ended!();
  expect(window.micmoreRecorder.finishSpeech).toHaveBeenCalledWith("p1");
  events.SpeechStop({ playbackId: "p1", reason: "ended", error: "" });
  expect(controller.speech.value).toBeNull();
  expect(controller.label.value).toBe("朗读完成");
});
it("朗读：失败与“没有选中文字”都在浮窗提示；开始录音会立刻静音", async () => {
  events.SpeechStop({ playbackId: "", reason: "error", error: "请先选中要朗读的文字" });
  expect(controller.state.value).toBe("error");
  expect(controller.label.value).toBe("✗ 请先选中要朗读的文字");
  const stopsBefore = player.stops;
  events.SpeechStart({ playbackId: "p2", truncated: false });
  await events.StartRecording({ sessionId: "a" });
  expect(player.stops).toBe(stopsBefore + 1);
  expect(controller.speech.value).toBeNull();
  expect(controller.state.value).toBe("recording");
  // 录音进行中收到迟到的停止事件，不能改动录音浮窗。
  events.SpeechStop({ playbackId: "p2", reason: "interrupted", error: "" });
  expect(controller.state.value).toBe("recording");
});
it("朗读答案：卡片上切换朗读，失败信息显示在卡片里；随口记显示记下的标题", async () => {
  await events.StartRecording({ sessionId: "a" });
  events.PreviewRequested({ ...answer, canSpeak: true });
  await controller.toggleAnswerSpeech();
  expect(window.micmoreRecorder.toggleAnswerSpeech).toHaveBeenCalledTimes(1);
  events.SpeechStart({ playbackId: "p3", truncated: false });
  // 卡片打开时不用浮窗文字显示朗读状态。
  expect(controller.label.value).not.toBe("正在准备朗读…");
  events.SpeechStop({ playbackId: "p3", reason: "error", error: "DeepSeek 服务繁忙" });
  expect(controller.previewError.value).toBe("DeepSeek 服务繁忙");
  expect(controller.preview.value).not.toBeNull();
  events.PreviewClosed({ sessionId: "a", previewId: "p", reason: "user" });
  await finishRecording({ ok: true, sessionId: "a", delivery: "memo", notice: "已记下：周五交报告" });
  expect(controller.label.value).toBe("已记下：周五交报告");
});

it("浮窗标明当前功能：功能名、补充说明和用来结束的快捷键，贯穿到处理结束", async () => {
  await events.StartRecording({
    sessionId: "a",
    action: "translate",
    detail: "译成英语",
    shortcut: "RightAlt+RightShift",
  });
  expect(controller.feature.value).toEqual({
    action: "translate",
    name: "语音翻译",
    detail: "译成英语",
    shortcut: "右Alt+右Shift",
  });
  expect(controller.label.value).toBe("录音 00:00 · 再按 右Alt+右Shift 结束");
  vi.advanceTimersByTime(2000);
  expect(controller.label.value).toBe("录音 00:02 · 再按 右Alt+右Shift 结束");
  events.ProcessState({ sessionId: "a", phase: "polishing", message: "正在翻译…" });
  expect(controller.label.value).toBe("正在翻译…");
  expect(controller.feature.value?.name).toBe("语音翻译");
  events.CancelRecording({ sessionId: "a" });
  expect(controller.feature.value?.name).toBe("语音翻译");
  // 浮窗收起后清空，下一次不会带着上一次的功能名。
  vi.advanceTimersByTime(2000);
  expect(controller.feature.value).toBeNull();
});
it("各动作的功能名来自动作清单；看屏幕拆成功能名与范围，缺省按语音输入显示", async () => {
  const cases: [Record<string, string>, string, string, string][] = [
    [{ action: "ask", shortcut: "RightAlt+/" }, "问一下", "", "录音 00:00 · 再按 右Alt+/ 结束"],
    [{ action: "look", detail: "当前窗口", shortcut: "RightAlt+." }, "看屏幕", "当前窗口", "录音 00:00 · 再按 右Alt+. 结束"],
    [{ action: "look-region", shortcut: "RightAlt+," }, "看屏幕", "框选区域", "录音 00:00 · 再按 右Alt+, 结束"],
    [{ action: "memo", shortcut: "RightAlt+M" }, "随口记", "", "录音 00:00 · 再按 右Alt+M 结束"],
    [{ action: "dictate", detail: "试说" }, "语音输入", "试说", "录音 00:00 · 再按结束"],
    [{}, "语音输入", "", "录音 00:00 · 再按结束"],
  ];
  for (const [payload, name, detail, label] of cases) {
    await events.StartRecording({ sessionId: "a", ...payload });
    expect(controller.feature.value).toMatchObject({ name, detail });
    expect(controller.label.value).toBe(label);
    events.CancelRecording({ sessionId: "a" });
  }
});
it("朗读时浮窗标明听一下和朗读的内容来源", async () => {
  events.SpeechStart({ playbackId: "p9", truncated: false, source: "translation" });
  expect(controller.feature.value).toMatchObject({ name: "听一下", detail: "朗读译文" });
  events.SpeechStop({ playbackId: "p9", reason: "ended", error: "" });
  events.SpeechStop({ playbackId: "", reason: "error", error: "请先选中要朗读的文字" });
  expect(controller.feature.value).toMatchObject({ name: "听一下", detail: "朗读选中文字" });
});
