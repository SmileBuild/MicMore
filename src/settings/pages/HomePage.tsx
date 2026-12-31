import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  AudioLines,
  BookOpen,
  Check,
  ChevronRight,
  Cloud,
  Cpu,
  Download,
  Keyboard,
  LoaderCircle,
  Mic,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import { Button, Card } from "../../shared/ui";
import mascot from "../../../assets/brand/mascot.png";
import { useSettings } from "../store";
import type { AsrModelInfo, ModelProgress } from "../../shared/micmore";
import { api, useTask, TaskMessage, useShortcutStatus } from "./shared";

export function HomePage() {
  // Recording always runs with the last saved configuration.
  const config = useSettings((state) => state.baseline!);
  const status = useShortcutStatus();
  const task = useTask();
  const [phase, setPhase] = useState<"idle" | "recording" | "processing">(
    "idle",
  );
  const recording = phase === "recording";
  const processing = phase === "processing";
  const [result, setResult] = useState("");
  const [mic, setMic] = useState("");
  const [verified, setVerified] = useState("");
  const [model, setModel] = useState<AsrModelInfo>();
  const [progress, setProgress] = useState<ModelProgress>();
  const [downloading, setDownloading] = useState(false);
  const session = useRef(0);
  const local = config.asrBackend === "sherpa";
  const shortcut = (status.effective || config.shortcut)
    .replaceAll("RightAlt", "右 Alt")
    .replaceAll("RightShift", "右 Shift");
  const needModel = local && model && !model.ready;
  const modelName = local
    ? model?.name.split("（")[0] || config.asrModelId
    : config.asrBackend === "deepseek"
      ? "DeepSeek"
      : config.asrBackend === "whispercpp"
        ? "whisper.cpp"
        : "OpenAI 兼容服务";
  const stopped = phase === "idle";
  const busy = task.busy || !stopped;
  const hint = recording
    ? "说完后点击结束试说，或按 Esc 取消。"
    : processing
      ? "正在把刚才的语音转成文字。"
      : needModel
        ? "先下载语音模型，就能在本机把语音转成文字。"
        : "把光标放进输入框，用快捷键开始听写。";

  useEffect(() => {
    const unsubscribe = api().onPracticeResult((value) => {
      session.current++;
      task.reset();
      setResult(value.text);
      setPhase("idle");
      task.setMessage(value.error || "");
    });
    return () => {
      session.current++;
      unsubscribe();
      void api()
        .practice("cancel")
        .catch(() => {});
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setModel(undefined);
    setProgress(undefined);
    setVerified("");
    if (!local) return;
    const refresh = () =>
      api()
        .listAsrModels()
        .then((models) => {
          if (alive)
            setModel(models.find((item) => item.id === config.asrModelId));
        })
        .catch(() => {
          if (alive) task.setMessage("读取模型列表失败，请打开模型设置重试。");
        });
    void refresh();
    const off = api().onModelProgress((event) => {
      if (!alive || event.id !== config.asrModelId) return;
      setProgress(event);
      if (event.phase === "ready") void refresh();
    });
    return () => {
      alive = false;
      off();
    };
  }, [local, config.asrModelId, config.language]);

  async function practice(action: "start" | "stop" | "cancel") {
    const request = ++session.current;
    const ok = await task.run(() => api().practice(action));
    // The result can arrive before the IPC call returns.
    if (ok) {
      if (request !== session.current) return;
      task.setMessage("");
      setPhase(
        action === "start"
          ? "recording"
          : action === "stop"
            ? "processing"
            : "idle",
      );
      if (action === "start") setResult("");
    }
  }

  async function download() {
    setDownloading(true);
    setProgress(undefined);
    try {
      const ok = await task.run(async () => {
        const response = await api().downloadAsrModel(
          config.asrModelId,
          config.modelDownloadRegion,
        );
        if (!response.ok) return response;
        const models = await api().listAsrModels();
        const current = models.find((entry) => entry.id === config.asrModelId);
        if (!current?.ready)
          throw new Error("模型尚未就绪，请到模型设置检查下载情况。");
        setModel(current);
        return response;
      });
      if (ok) task.setMessage("模型已就绪，现在可以试说一句话。");
    } finally {
      setDownloading(false);
    }
  }

  function finishOnboarding() {
    void task.run(async () => {
      const response = await api().completeOnboarding({
        patch: { onboardingCompleted: true },
        baseRevision: useSettings.getState().revision,
      });
      useSettings.getState().applyExternal({
        patch: response.applied,
        revision: response.revision,
        source: "onboarding",
      });
      return { message: "已完成初次设置" };
    });
  }

  return (
    <div className="home-page">
      <section className={"studio " + phase} aria-labelledby="home-heading">
        <img className="studio-mascot" src={mascot} alt="" draggable={false} />
        <div className="studio-copy">
          <div className="studio-overline">
            <AudioLines size={18} /> MicMore
          </div>
          <h1 id="home-heading">语音输入</h1>
          <p className="studio-hint" aria-live="polite">
            {hint}
          </p>
          <div className="actions studio-actions">
            {needModel && stopped && (
              <Button
                variant="primary"
                disabled={task.busy}
                onClick={() => void download()}
              >
                {downloading ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <Download size={17} />
                )}
                {downloading
                  ? "正在下载 " + (progress?.percent || 0) + "%"
                  : "下载模型 · " + model.approxMB + " MB"}
              </Button>
            )}
            <Button
              variant={needModel && stopped ? "secondary" : "primary"}
              className="practice-button"
              disabled={task.busy || processing}
              title={needModel ? "首次试说会自动下载语音模型" : undefined}
              onClick={() => void practice(recording ? "stop" : "start")}
            >
              {recording ? (
                <Square size={15} fill="currentColor" />
              ) : processing ? (
                <LoaderCircle className="spin" size={17} />
              ) : (
                <Mic size={17} />
              )}
              {processing ? "正在识别…" : recording ? "结束试说" : "试说一句话"}
            </Button>
            {!stopped && (
              <Button
                onClick={() => void practice("cancel")}
                disabled={task.busy}
              >
                <X size={15} />
                取消试说
              </Button>
            )}
          </div>
          <p className="practice-note">
            <ShieldCheck size={14} />
            {local
              ? "试说结果仅在此显示，不粘贴、不写入历史。"
              : "试说音频会发送至所选服务，结果不写入历史。"}
          </p>
        </div>
      </section>

      <TaskMessage message={task.message} />
      {result && (
        <Card title="这是你刚才说的" action={<Check size={18} />}>
          <textarea aria-label="试说结果" value={result} readOnly rows={3} />
          {!config.onboardingCompleted && (
            <Button
              variant="primary"
              disabled={task.busy}
              onClick={finishOnboarding}
            >
              完成初次输入
            </Button>
          )}
        </Card>
      )}

      <div className="section-heading">
        <h2>输入准备</h2>
        {!config.onboardingCompleted && !result && (
          <button
            className="text-action"
            disabled={busy}
            onClick={finishOnboarding}
          >
            跳过引导
          </button>
        )}
      </div>
      <section className="device-list" aria-label="输入准备">
        <div className="device-row">
          <div className="device-icon violet">
            <Keyboard size={19} />
          </div>
          <Link
            className="device-detail"
            to="/settings/shortcuts"
            aria-label="查看与测试快捷键"
          >
            <strong>听写快捷键</strong>
            <small>
              {status.phase !== "ready"
                ? status.message
                : config.recordingMode === "push-to-talk"
                  ? "按住说话，松开结束。"
                  : "按一下开始，再按一下结束。"}
            </small>
          </Link>
          <Link
            className="key-link"
            to="/settings/shortcuts"
            aria-label={"更改听写按键 " + shortcut}
          >
            <kbd>{shortcut}</kbd>
            <ChevronRight size={16} />
          </Link>
        </div>
        <div className="device-row">
          <div className="device-icon green">
            <Mic size={19} />
          </div>
          <Link
            className="device-detail"
            to="/settings/audio"
            aria-label="选择麦克风"
          >
            <strong>麦克风</strong>
            <small>
              {mic ||
                (config.microphoneDeviceId
                  ? "已选择自定义设备"
                  : "系统默认输入设备")}
            </small>
          </Link>
          <Button
            disabled={busy}
            onClick={() =>
              void task.run(async () => {
                const value = await api().testMicrophone(
                  config.microphoneDeviceId,
                );
                setMic(value.message);
                return value;
              })
            }
          >
            检测麦克风
          </Button>
        </div>
        <div className="device-row">
          <div className="device-icon amber">
            {local ? <Cpu size={19} /> : <Cloud size={19} />}
          </div>
          <Link
            className="device-detail"
            to="/settings/models"
            aria-label="管理与下载模型"
          >
            <strong>{modelName}</strong>
            <small>
              {verified ||
                (local
                  ? model
                    ? model.ready
                      ? "本地模型已下载"
                      : "本地模型待下载"
                    : "读取模型状态…"
                  : "音频将发送至所选识别服务")}
            </small>
          </Link>
          {needModel ? (
            <Link className="button" to="/settings/models">
              选择模型
              <ChevronRight size={14} />
            </Link>
          ) : (
            <Button
              disabled={busy || (local && !model)}
              onClick={() =>
                void task.run(async () => {
                  const response = await api().testASR(config);
                  setVerified(
                    response.ok
                      ? "识别服务验证通过"
                      : response.msg || "验证失败",
                  );
                  return response;
                })
              }
            >
              {local ? "验证语音模型" : "测试连接"}
            </Button>
          )}
        </div>
      </section>

      <div className="section-heading">
        <h2>个性化输入</h2>
      </div>
      <nav className="home-links" aria-label="输入与个性化">
        <Link to="/dictionary" aria-label="管理个人词典">
          <BookOpen size={19} />
          <span>
            <strong>个人词典</strong>
            <small>添加专有词与快捷短语</small>
          </span>
          <ArrowUpRight size={16} />
        </Link>
        <Link to="/styles" aria-label="选择表达风格">
          <SlidersHorizontal size={19} />
          <span>
            <strong>表达风格</strong>
            <small>为不同应用设置语气</small>
          </span>
          <ArrowUpRight size={16} />
        </Link>
      </nav>
    </div>
  );
}
