import { useCallback, useEffect, useState } from "react";
import {
  Button,
  Card,
  ConfirmDialog,
  Field,
  Select,
  Toggle,
} from "../../shared/ui";
import { useSettings } from "../store";
import type {
  AsrModelInfo,
  LlmModelInfo,
  ModelProgress,
  DownloadRegion,
} from "../../shared/micmore";
import { api, errorText, useTask, TaskMessage } from "./shared";
import { usesDeepseek } from "../features";

function ModelSummary({ model, kind }: { model?: AsrModelInfo | LlmModelInfo; kind: 'asr' | 'llm' }) {
  const links = useTask();
  if (!model) return null;
  return <div className="model-summary">
    <p>{model.description}</p>
    <p className="muted">建议设备内存 {model.recommendedMemoryGB} GB 起 · {model.license}</p>
    <details>
      <summary>中国国内 / 海外下载链接</summary>
      <p className="muted">「下载模型」会自动安装。以下链接可在浏览器中单独下载文件。</p>
      {model.sources.map(source => <div key={source.id} className="model-source">
        <strong>{source.label}</strong>
        {source.files.map(item => <a key={item.file} href={item.url} onClick={event => {
          event.preventDefault();
          void links.run(() => api().openModelDownload(kind, model.id, source.id, item.file));
        }}>{item.file}</a>)}
      </div>)}
    </details>
    <TaskMessage message={links.message} />
  </div>;
}

export function ModelsSettings() {
  const { config, patch } = useSettings();
  const task = useTask();
  const [asr, setAsr] = useState<AsrModelInfo[]>([]);
  const [llm, setLlm] = useState<LlmModelInfo[]>([]);
  const [progress, setProgress] = useState<ModelProgress | null>(null);
  const region = config!.modelDownloadRegion || 'china';
  // “使用 DeepSeek”：识别与 AI 都指向 DeepSeek 官方接口，只需要一把 Key。
  const deepseek = usesDeepseek(config!);
  const deepseekTask = useTask();
  function setDeepseek(enabled: boolean) {
    patch(
      enabled
        ? {
            asrBackend: "deepseek",
            // 识别 Key 留空即复用下面这把 Key，避免把别家的 Key 发给 DeepSeek。
            asrApiKey: "",
            llmBackend: "cloud",
            llmURL: "https://api.deepseek.com/v1",
            llmModel: "deepseek-flash",
          }
        : { asrBackend: "sherpa", asrApiKey: "" },
    );
  }
  async function testDeepseek() {
    const ai = await api().testLLM(config!);
    if (!ai.ok) return { ok: false, msg: `AI：${ai.msg}` };
    const speech = await api().testASR(config!);
    return speech.ok
      ? { ok: true, msg: "DeepSeek 连接正常，识别与 AI 都可用" }
      : { ok: false, msg: `语音识别：${speech.msg}` };
  }
  const selectedAsr = asr.find(model => model.id === config!.asrModelId);
  const selectedLlm = llm.find(model => model.id === config!.llmLocalModelId);
  const progressLabel = progress?.phase === 'ready' ? '下载完成'
    : progress?.phase === 'prewarming' ? '正在预热'
    : progress?.phase === 'prewarmed' ? '预热完成'
    : progress?.phase === 'error' ? '模型操作失败' : '正在下载';
  const refresh = useCallback(async () => {
    const results = await Promise.all([
      api().listAsrModels(),
      api().listLlmModels(),
    ]);
    setAsr(results[0]);
    setLlm(results[1]);
  }, []);
  useEffect(() => {
    void refresh().catch((error) => task.setMessage(errorText(error)));
    const a = api().onModelProgress((p) => {
      if (p.id === useSettings.getState().config?.asrModelId) setProgress(p);
    });
    const b = api().onLlmModelProgress((p) => {
      if (p.id === useSettings.getState().config?.llmLocalModelId)
        setProgress(p);
    });
    return () => {
      a();
      b();
    };
  }, [refresh]);
  useEffect(() => {
    task.reset();
    setProgress(null);
  }, [
    config!.asrBackend,
    config!.asrModelId,
    config!.language,
    config!.llmBackend,
    config!.llmLocalModelId,
    task.reset,
  ]);
  return (
    <>
      {config!.securityMode === "unavailable" && (
        <p role="status" className="notice">
          系统安全存储不可用，密钥仅在本次运行有效。下次启动后需要重新输入。
        </p>
      )}
      <Card
        title="DeepSeek（推荐）"
        description="只填这一把 Key，语音识别、润色、翻译、问一下、看屏幕和朗读就都能用，不需要下载模型。"
      >
        <Toggle
          label="使用 DeepSeek"
          description="录音和文字会发送到 DeepSeek 官方接口处理，按用量计费。关闭后可以改用本地模型或其他服务。"
          checked={deepseek}
          onChange={setDeepseek}
        />
        {deepseek && (
          <>
            <Field
              label="DeepSeek API Key"
              type="password"
              placeholder="sk-…"
              value={config!.llmApiKey}
              onChange={(event) => patch({ llmApiKey: event.target.value })}
            />
            <Button
              disabled={deepseekTask.busy || !config!.llmApiKey}
              onClick={() => void deepseekTask.run(testDeepseek)}
            >
              测试连接
            </Button>
            <TaskMessage message={deepseekTask.message} />
          </>
        )}
      </Card>
      {!deepseek && (
      <>
      <h2 className="settings-section-title">其他服务与本地模型</h2>
      <Card title="模型下载" description="目录核验于 2026-09-23。选择适合当前网络的下载环境。">
        <Select label="下载环境" value={region} disabled={task.busy}
          onChange={value => patch({ modelDownloadRegion: value as DownloadRegion })}
          options={[
            { value: 'china', label: '中国国内（魔搭 / HF-Mirror 优先）' },
            { value: 'global', label: '海外（Hugging Face）' },
          ]} />
        <p className="muted">{region === 'china'
          ? '有魔搭源的模型优先使用魔搭，其余使用 HF-Mirror 镜像；失败后尝试 Hugging Face。镜像可用性取决于当前网络。'
          : '直接使用 Hugging Face 官方下载地址。'}</p>
        <p className="muted">本页下载立即使用当前选择；点击「保存修改」后，首次使用时的自动下载也会使用此环境。</p>
      </Card>
      <Card
        title="语音识别"
        description="本地识别不上传录音。远端识别会把录音发给你配置的服务。"
      >
        <Select
          disabled={task.busy}
          label="识别服务"
          value={config!.asrBackend}
          onChange={(asrBackend) =>
            patch({
              asrBackend,
              // 识别 Key 在各服务之间共用一个字段；进出 DeepSeek 时清空，避免把别家的 Key 发给它。
              ...(asrBackend === "deepseek" || config!.asrBackend === "deepseek"
                ? { asrApiKey: "" }
                : {}),
            })
          }
          options={[
            { value: "sherpa", label: "本地 sherpa-onnx" },
            { value: "deepseek", label: "DeepSeek 云端识别（免下载模型）" },
            { value: "whispercpp", label: "whisper.cpp 服务" },
            { value: "openai", label: "OpenAI 兼容服务" },
          ]}
        />
        {config!.asrBackend === "sherpa" ? (
          <>
            <Select
              disabled={task.busy}
              label="语音模型"
              value={config!.asrModelId}
              onChange={(asrModelId) => patch({ asrModelId })}
              options={asr.map((model) => ({
                value: model.id,
                label: `${model.name} · ${model.approxMB} MB${model.ready ? " · 已下载" : ""}`,
              }))}
            />
            <ModelSummary model={selectedAsr} kind="asr" />
            <div className="actions">
              <Button
                disabled={task.busy || !selectedAsr || selectedAsr.ready}
                onClick={() =>
                  void task.run(async () => {
                    const result = await api().downloadAsrModel(
                      config!.asrModelId,
                      region,
                    );
                    await refresh();
                    return result;
                  })
                }
              >
                {selectedAsr?.ready ? '已下载语音模型' : '下载语音模型'}
              </Button>
              <ConfirmDialog
                key={`asr-${config!.asrModelId}`}
                title="删除语音模型？"
                description="之后使用此模型需要重新下载。"
                onConfirm={() =>
                  void task.run(async () => {
                    const result = await api().deleteAsrModel(
                      config!.asrModelId,
                    );
                    await refresh();
                    return result;
                  })
                }
              >
                <Button disabled={task.busy}>删除模型</Button>
              </ConfirmDialog>
            </div>
          </>
        ) : config!.asrBackend === "deepseek" ? (
          <>
            <Field
              label="DeepSeek API Key"
              type="password"
              placeholder="留空则复用下方 AI 的 DeepSeek Key"
              value={config!.asrApiKey}
              onChange={(event) => patch({ asrApiKey: event.target.value })}
            />
            <p className="muted">
              录音会发送到 DeepSeek 识别，无需下载模型；自动识别中文、粤语、英语、日语、韩语等
              21 种语言，不使用“识别语言”设置。按音频时长计费。
            </p>
          </>
        ) : (
          <>
            <Field
              label="识别服务地址"
              value={config!.asrURL}
              onChange={(event) => patch({ asrURL: event.target.value })}
            />
            <Field
              label="识别 API Key"
              type="password"
              value={config!.asrApiKey}
              onChange={(event) => patch({ asrApiKey: event.target.value })}
            />
            <Field
              label="服务模型名称"
              value={config!.asrModel}
              onChange={(event) => patch({ asrModel: event.target.value })}
            />
          </>
        )}
        <Button
          disabled={task.busy}
          onClick={() => void task.run(() => api().testASR(config!))}
        >
          测试当前语音配置
        </Button>
      </Card>
      <Card
        title="AI 润色、翻译与编辑"
        description="本地模型在设备上运行；云端 AI 接收转写文字，语音编辑还会发送你选择的文本。"
      >
        <Select
          disabled={task.busy}
          label="AI 运行方式"
          value={config!.llmBackend}
          onChange={(llmBackend) => patch({ llmBackend })}
          options={[
            { value: "cloud", label: "云端 OpenAI 兼容服务" },
            { value: "local", label: "本地 GGUF 模型" },
          ]}
        />
        {config!.llmBackend === "local" ? (
          <>
            <Select
              disabled={task.busy}
              label="本地 AI 模型"
              value={config!.llmLocalModelId}
              onChange={(llmLocalModelId) => patch({ llmLocalModelId })}
              options={llm.map((model) => ({
                value: model.id,
                label: `${model.name} · ${model.approxMB} MB${model.ready ? " · 已下载" : ""}`,
              }))}
            />
            <ModelSummary model={selectedLlm} kind="llm" />
            <div className="actions">
              <Button
                disabled={task.busy || !selectedLlm || selectedLlm.ready}
                onClick={() =>
                  void task.run(async () => {
                    const result = await api().downloadLlmModel(
                      config!.llmLocalModelId,
                      region,
                    );
                    await refresh();
                    return result;
                  })
                }
              >
                {selectedLlm?.ready ? '已下载 AI 模型' : '下载 AI 模型'}
              </Button>
              <ConfirmDialog
                key={`llm-${config!.llmLocalModelId}`}
                title="删除本地 AI 模型？"
                description="之后使用此模型需要重新下载。"
                onConfirm={() =>
                  void task.run(async () => {
                    const result = await api().deleteLlmModel(
                      config!.llmLocalModelId,
                    );
                    await refresh();
                    return result;
                  })
                }
              >
                <Button disabled={task.busy}>删除模型</Button>
              </ConfirmDialog>
            </div>
            <Toggle
              label="空闲时预热本地 AI"
              description="会增加内存占用，首次生成等待更短。"
              checked={config!.prewarmLocalLlm}
              onChange={(prewarmLocalLlm) => patch({ prewarmLocalLlm })}
            />
          </>
        ) : (
          <>
            <Field
              label="AI 服务地址"
              value={config!.llmURL}
              onChange={(event) => patch({ llmURL: event.target.value })}
            />
            <Field
              label="AI API Key"
              type="password"
              value={config!.llmApiKey}
              onChange={(event) => patch({ llmApiKey: event.target.value })}
            />
            <Field
              label="AI 模型名称"
              value={config!.llmModel}
              onChange={(event) => patch({ llmModel: event.target.value })}
            />
          </>
        )}
        <Button
          disabled={task.busy}
          onClick={() => void task.run(() => api().testLLM(config!))}
        >
          测试当前 AI 配置
        </Button>
      </Card>
      </>
      )}
      {progress && (
        <div className="task-message" role="status">
          {progressLabel}{progress.sourceLabel && ` · ${progress.sourceLabel}`} {" "}
          {progress.file && `${progress.file}（${progress.fileIndex}/${progress.fileCount}） `}
          {progress.percent !== undefined && `${progress.percent}%`}
          {progress.error && ` · ${progress.error}`}
        </div>
      )}
      <TaskMessage message={task.message} />
    </>
  );
}
