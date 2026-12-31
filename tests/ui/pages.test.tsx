import { StrictMode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import SettingsApp from "../../src/settings/SettingsApp";
import { useSettings } from "../../src/settings/store";
import defaults from "../../core/config.js";
import type { MicMoreSettingsApi } from "../../src/shared/micmore";

beforeEach(() => {
  useSettings.setState({
    config: null,
    baseline: null,
    error: "",
    message: "",
    busy: false,
    revision: 0,
  });
  const off = vi.fn();
  window.micmoreSettings = {
    getConfig: vi.fn(async () => ({
      config: {
        ...structuredClone(defaults.DEFAULT_CONFIG),
        onboardingCompleted: true,
      },
      revision: 1,
    })),
    setConfig: vi.fn(async ({ patch }) => ({ applied: patch, revision: 2 })),
    onConfigChanged: vi.fn(() => off),
    onShortcutStatus: vi.fn(() => off),
    getShortcutStatus: vi.fn(async () => ({
      phase: "ready",
      backend: "electron",
      effective: "F2",
      message: "就绪",
      tested: false,
    })),
    onPracticeResult: vi.fn(() => off),
    practice: vi.fn(async () => ({ ok: true })),
    listAsrModels: vi.fn(async () => []),
    listLlmModels: vi.fn(async () => []),
    onModelProgress: vi.fn(() => off),
    onLlmModelProgress: vi.fn(() => off),
    testASR: vi.fn(async () => ({ ok: true, msg: "测试通过" })),
    testLLM: vi.fn(async () => ({ ok: true, msg: "测试通过" })),
    testMicrophone: vi.fn(async () => ({
      ok: true,
      state: "ok",
      message: "检测通过",
      level: 0.5,
      devices: [{ id: "mic-2", label: "USB Microphone" }],
    })),
    completeOnboarding: vi.fn(async () => ({
      applied: { onboardingCompleted: true },
      revision: 2,
    })),
    captureShortcut: vi.fn(async () => {}),
    onShortcutCaptured: vi.fn(() => off),
    listHistory: vi.fn(async () => []),
    onHistoryChanged: vi.fn(() => off),
  } as unknown as MicMoreSettingsApi;
});
it("首页下载失败可重试，重新读取目录确认就绪", async () => {
  const user = userEvent.setup();
  const model = {
    id: "sense-voice-small", name: "SenseVoice Small", approxMB: 240,
    ready: false, langs: "zh", sizeBytes: 0, description: "", license: "",
    recommendedMemoryGB: 4, verifiedAt: "", sources: [],
  };
  vi.mocked(window.micmoreSettings.listAsrModels)
    .mockResolvedValueOnce([model])
    .mockResolvedValue([{ ...model, ready: true }]);
  window.micmoreSettings.downloadAsrModel = vi.fn()
    .mockResolvedValueOnce({ ok: false, error: "下载中断" })
    .mockResolvedValueOnce({ ok: true });
  render(<MemoryRouter><SettingsApp /></MemoryRouter>);
  const download = await screen.findByRole("button", { name: /下载模型.*240 MB/ });
  await user.click(download);
  expect(await screen.findByText("下载中断")).toBeVisible();
  await user.click(download);
  expect(window.micmoreSettings.downloadAsrModel).toHaveBeenLastCalledWith(model.id, "china");
  expect(await screen.findByText("本地模型已下载")).toBeVisible();
  expect(screen.queryByRole("button", { name: /下载模型.*240 MB/ })).not.toBeInTheDocument();
});

it("首页试说先于调用返回的错误仍然可见", async () => {
  const user = userEvent.setup();
  let emit: Parameters<MicMoreSettingsApi["onPracticeResult"]>[0];
  window.micmoreSettings.onPracticeResult = (callback) => {
    emit = callback;
    return () => {};
  };
  window.micmoreSettings.practice = vi.fn(async (action: string) => {
    if (action === "start") emit({ text: "", rawText: "", error: "麦克风不可用" });
    return { ok: true };
  });
  render(<MemoryRouter><SettingsApp /></MemoryRouter>);
  await user.click(await screen.findByRole("button", { name: "试说一句话" }));
  expect(await screen.findByText("麦克风不可用")).toBeVisible();
  expect(screen.getByRole("button", { name: "试说一句话" })).toBeEnabled();
});

it("真实导航、词条草稿与保存可以连续完成", async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <SettingsApp />
    </MemoryRouter>,
  );
  await screen.findByText("语音输入");
  await user.click(screen.getByRole("link", { name: "个人词典" }));
  await user.type(await screen.findByLabelText("标准写法"), "micmore");
  await user.type(screen.getByLabelText("常见误写或别名"), "mic more");
  await user.click(screen.getByRole("button", { name: "添加词条" }));
  expect(useSettings.getState().config?.dictionary).toEqual([
    { word: "micmore", aliases: ["mic more"] },
  ]);
  await user.click(screen.getByRole("button", { name: /保存修改/ }));
  await waitFor(() =>
    expect(window.micmoreSettings.setConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        patch: { dictionary: [{ word: "micmore", aliases: ["mic more"] }] },
      }),
    ),
  );
  expect(await screen.findByText("已保存")).toBeInTheDocument();
});
it("StrictMode 挂载和卸载会释放主进程订阅", async () => {
  const view = render(
    <StrictMode>
      <MemoryRouter>
        <SettingsApp />
      </MemoryRouter>
    </StrictMode>,
  );
  await screen.findByText("语音输入");
  view.unmount();
  const off = vi.mocked(window.micmoreSettings.onConfigChanged).mock.results[0]
    .value;
  expect(off).toHaveBeenCalled();
});
it("历史默认关闭且空状态清楚说明新记录的条件", async () => {
  render(
    <MemoryRouter initialEntries={["/history"]}>
      <SettingsApp />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole("switch", { name: /保存本地文字历史/ }),
  ).not.toBeChecked();
  expect(
    await screen.findByText("开启并保存历史偏好后，新输入才会被记录。"),
  ).toBeInTheDocument();
});

it("所有设置页可导航且不改变文件 URL", async () => {
  const user = userEvent.setup();
  const url = window.location.href;
  render(
    <MemoryRouter>
      <SettingsApp />
    </MemoryRouter>,
  );
  await screen.findByText("语音输入");
  await user.click(screen.getByRole("link", { name: "表达风格" }));
  expect(
    await screen.findByRole("heading", { name: "表达风格", level: 1 }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("link", { name: "设置", exact: true }));
  await user.click(
    await screen.findByRole("link", { name: "快捷键", exact: true }),
  );
  expect(await screen.findByText("当前运行状态")).toBeInTheDocument();
  expect(window.location.href).toBe(url);
});

it("手动修改快捷键只保存草稿，失败时保留输入", async () => {
  vi.mocked(window.micmoreSettings.setConfig).mockRejectedValueOnce(
    new Error("F3 已被占用"),
  );
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/settings/shortcuts"]}>
      <SettingsApp />
    </MemoryRouter>,
  );
  const input = (await screen.findAllByLabelText("快捷键"))[0];
  await user.clear(input);
  await user.type(input, "F3");
  expect(window.micmoreSettings.setConfig).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: /保存修改/ }));
  expect(await screen.findByText(/保存失败.*F3/)).toBeInTheDocument();
  expect(input).toHaveValue("F3");
});

it("快捷键捕获在页面离开时结束并释放订阅", async () => {
  vi.mocked(window.micmoreSettings.getShortcutStatus).mockResolvedValue({
    phase: "ready",
    backend: "win32",
    effective: "RightAlt",
    tested: false,
    message: "就绪",
  });
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/settings/shortcuts"]}>
      <SettingsApp />
    </MemoryRouter>,
  );
  const buttons = await screen.findAllByRole("button", { name: "录制" });
  await waitFor(() => expect(buttons[0]).toBeEnabled());
  await user.click(buttons[0]);
  expect(window.micmoreSettings.captureShortcut).toHaveBeenCalledWith(true);
  await user.click(screen.getByRole("link", { name: "首页" }));
  expect(window.micmoreSettings.captureShortcut).toHaveBeenLastCalledWith(false);
  expect(
    vi.mocked(window.micmoreSettings.onShortcutCaptured).mock.results[0].value,
  ).toHaveBeenCalled();
});

it("连接测试使用当前草稿，不保存配置", async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/settings/models"]}>
      <SettingsApp />
    </MemoryRouter>,
  );
  const input = await screen.findByLabelText("AI 服务地址");
  await user.clear(input);
  await user.type(input, "http://localhost:9999/v1");
  await user.click(screen.getByRole("button", { name: /测试当前 AI/ }));
  expect(window.micmoreSettings.testLLM).toHaveBeenCalledWith(
    expect.objectContaining({ llmURL: "http://localhost:9999/v1" }),
  );
  expect(window.micmoreSettings.setConfig).not.toHaveBeenCalled();
});

it("模型下载使用当前网络草稿，显示双区链接并可保存供自动下载使用", async () => {
  const user = userEvent.setup();
  const details = {
    description: '适合中文短句', license: 'Apache-2.0', recommendedMemoryGB: 8,
    verifiedAt: '2026-09-23',
    sources: [
      { id: 'hf-mirror', label: 'HF-Mirror（国内镜像）', region: 'china' as const, files: [{ file: 'model.onnx', url: 'https://hf-mirror.com/test/model.onnx' }] },
      { id: 'huggingface', label: 'Hugging Face（海外）', region: 'global' as const, files: [{ file: 'model.onnx', url: 'https://huggingface.co/test/model.onnx' }] },
    ],
  };
  vi.mocked(window.micmoreSettings.listAsrModels).mockResolvedValue([
    { ...details, id: 'sense-voice-small', name: 'SenseVoice Small', approxMB: 240, langs: 'zh', ready: false, sizeBytes: 0 },
    { ...details, id: 'fire-red-asr2-zh-en', name: 'FireRedASR2', approxMB: 1235, langs: 'zh/en', ready: false, sizeBytes: 0 },
  ]);
  window.micmoreSettings.downloadAsrModel = vi.fn(async () => ({ ok: true }));
  window.micmoreSettings.openModelDownload = vi.fn(async () => ({ ok: true }));
  render(<MemoryRouter initialEntries={["/settings/models"]}><SettingsApp /></MemoryRouter>);
  await user.selectOptions(await screen.findByLabelText('下载环境'), 'global');
  await user.selectOptions(screen.getByLabelText('语音模型'), 'fire-red-asr2-zh-en');
  await user.click(screen.getByRole('button', { name: '下载语音模型' }));
  expect(window.micmoreSettings.downloadAsrModel).toHaveBeenCalledWith('fire-red-asr2-zh-en', 'global');
  expect(window.micmoreSettings.setConfig).not.toHaveBeenCalled();
  await user.click(screen.getByText('中国国内 / 海外下载链接'));
  const links = screen.getAllByRole('link', { name: 'model.onnx' });
  expect(links[0]).toHaveAttribute('href', 'https://hf-mirror.com/test/model.onnx');
  await user.click(links[1]);
  expect(window.micmoreSettings.openModelDownload).toHaveBeenCalledWith('asr', 'fire-red-asr2-zh-en', 'huggingface', 'model.onnx');
  await user.click(screen.getByRole('button', { name: /保存修改/ }));
  expect(window.micmoreSettings.setConfig).toHaveBeenCalledWith(expect.objectContaining({ patch: { asrModelId: 'fire-red-asr2-zh-en', modelDownloadRegion: 'global' } }));
});

it("新增本地 AI 可一键下载，失败后可切换网络重试", async () => {
  const user = userEvent.setup();
  vi.mocked(window.micmoreSettings.listLlmModels).mockResolvedValue([{
    id: 'qwen3.5-2b-q4_k_m', name: 'Qwen3.5 2B', approxMB: 1281, ready: false, sizeBytes: 0,
    description: '均衡选择', license: 'Apache-2.0', recommendedMemoryGB: 12, verifiedAt: '2026-09-23', sources: [],
  }]);
  window.micmoreSettings.downloadLlmModel = vi.fn()
    .mockResolvedValueOnce({ ok: false, error: '下载失败，请切换下载环境后重试' })
    .mockImplementationOnce(async () => {
      vi.mocked(window.micmoreSettings.listLlmModels).mockResolvedValue([{
        ...(await window.micmoreSettings.listLlmModels())[0], ready: true,
      }]);
      return { ok: true };
    });
  render(<MemoryRouter initialEntries={["/settings/models"]}><SettingsApp /></MemoryRouter>);
  await user.selectOptions(await screen.findByLabelText('AI 运行方式'), 'local');
  await user.click(screen.getByRole('button', { name: '下载 AI 模型' }));
  expect(await screen.findByText('下载失败，请切换下载环境后重试')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('下载环境'), 'global');
  await user.click(screen.getByRole('button', { name: '下载 AI 模型' }));
  expect(window.micmoreSettings.downloadLlmModel).toHaveBeenLastCalledWith('qwen3.5-2b-q4_k_m', 'global');
  expect(await screen.findByRole('button', { name: '已下载 AI 模型' })).toBeDisabled();
});

it("检测选中的麦克风并保留设备草稿", async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/settings/audio"]}>
      <SettingsApp />
    </MemoryRouter>,
  );
  await user.click(
    await screen.findByRole("button", { name: "检测并刷新设备" }),
  );
  const select = screen.getByLabelText("输入设备");
  await user.selectOptions(select, "mic-2");
  await user.click(screen.getByRole("button", { name: "检测并刷新设备" }));
  expect(window.micmoreSettings.testMicrophone).toHaveBeenLastCalledWith(
    "mic-2",
  );
  expect(window.micmoreSettings.setConfig).not.toHaveBeenCalled();
});

it("配置加载失败时阻断引导和保存", async () => {
  vi.mocked(window.micmoreSettings.getConfig).mockRejectedValue(
    new Error("配置读取失败"),
  );
  render(
    <MemoryRouter>
      <SettingsApp />
    </MemoryRouter>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("配置读取失败");
  expect(screen.queryByText("欢迎使用 MicMore")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /保存修改/ })).toBeDisabled();
});
