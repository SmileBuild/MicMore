import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { AnswerCard } from "../../src/recorder/AnswerCard";
import { RegionSelect } from "../../src/recorder/RegionSelect";
import SettingsApp from "../../src/settings/SettingsApp";
import { useSettings } from "../../src/settings/store";
import { shortcutLabel } from "../../src/settings/pages/shortcut-fields";
import defaults from "../../core/config.js";
import voiceActions from "../../core/voice-actions.json";
import type {
  MicMoreSettingsApi,
  PreviewPayload,
} from "../../src/shared/micmore";

const answer: PreviewPayload = {
  sessionId: "s",
  previewId: "p",
  kind: "answer",
  text: "明天多云，18 到 24 度。",
  rawText: "上海明天天气",
  modeName: "问一下",
  appLabel: "",
  autoPaste: false,
  canInsert: true,
  web: "used",
  sources: [{ title: "上海天气", site: "天气网" }],
  context: null,
};

it("答案卡片：无上下文时“插入”是主操作，并展示来源与联网状态", async () => {
  const onAction = vi.fn();
  const user = userEvent.setup();
  render(<AnswerCard preview={answer} busy={false} error="" onAction={onAction} />);
  expect(screen.getByText("明天多云，18 到 24 度。")).toBeInTheDocument();
  expect(screen.getByText("上海明天天气")).toBeInTheDocument();
  expect(screen.getByText("问一下 · 已联网")).toBeInTheDocument();
  expect(screen.getByRole("list", { name: "来源" })).toHaveTextContent(
    "上海天气天气网",
  );
  expect(screen.getByRole("button", { name: "插入" })).toHaveClass(
    "button-primary",
  );
  expect(
    screen.queryByRole("button", { name: "复制识别原文" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "插入" }));
  await user.click(screen.getByRole("button", { name: "复制" }));
  await user.click(screen.getByRole("button", { name: "关闭" }));
  expect(onAction.mock.calls.map(([action]) => action)).toEqual([
    "confirm",
    "copy",
    "cancel",
  ]);
});

it("答案卡片：带屏幕上下文时默认复制，显示发送的缩略图并可复制识别原文", async () => {
  const onAction = vi.fn();
  const user = userEvent.setup();
  render(
    <AnswerCard
      preview={{
        ...answer,
        web: "off",
        sources: [],
        context: {
          source: "region",
          chars: 128,
          thumbnail: "data:image/jpeg;base64,AA",
          truncated: false,
        },
      }}
      busy={false}
      error="操作失败"
      onAction={onAction}
    />,
  );
  expect(screen.getByText(/已看框选区域 · 128/)).toBeInTheDocument();
  expect(screen.getByAltText("本次发送识别的截图")).toHaveAttribute(
    "src",
    "data:image/jpeg;base64,AA",
  );
  expect(screen.getByRole("button", { name: "复制" })).toHaveClass(
    "button-primary",
  );
  expect(screen.getByRole("button", { name: "插入" })).toHaveClass(
    "button-secondary",
  );
  expect(screen.getByRole("status")).toHaveTextContent("操作失败");
  await user.click(screen.getByRole("button", { name: "复制识别原文" }));
  expect(onAction).toHaveBeenCalledWith("copy-context");
});

it("答案卡片：不能插入或正在处理时按钮相应隐藏、禁用；选中文字不提供复制原文", () => {
  render(
    <AnswerCard
      preview={{
        ...answer,
        canInsert: false,
        context: { source: "selection", chars: 20, thumbnail: "", truncated: true },
      }}
      busy
      error=""
      onAction={() => {}}
    />,
  );
  expect(screen.queryByRole("button", { name: "插入" })).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "复制识别原文" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "复制" })).toBeDisabled();
  expect(screen.getByText(/已带选中文字.*识别结果不完整/)).toBeInTheDocument();
});

it("框选层：拖出矩形后回传规范化坐标，过小的拖动与右键不确认", () => {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <RegionSelect image="data:image/jpeg;base64,AA" onConfirm={onConfirm} onCancel={onCancel} />,
  );
  const layer = screen.getByRole("application", {
    name: "框选要识别的屏幕区域",
  });
  // 从右下往左上拖，结果仍是左上角 + 宽高。
  fireEvent.mouseDown(layer, { button: 0, clientX: 400, clientY: 300 });
  fireEvent.mouseMove(layer, { clientX: 100, clientY: 120 });
  fireEvent.mouseUp(layer);
  expect(onConfirm).toHaveBeenCalledWith({ x: 100, y: 120, width: 300, height: 180 });

  fireEvent.mouseDown(layer, { button: 0, clientX: 10, clientY: 10 });
  fireEvent.mouseMove(layer, { clientX: 13, clientY: 12 });
  fireEvent.mouseUp(layer);
  expect(onConfirm).toHaveBeenCalledTimes(1);

  fireEvent.mouseDown(layer, { button: 2, clientX: 10, clientY: 10 });
  expect(onCancel).toHaveBeenCalledTimes(1);
});

const memoFixtures = [
  {
    id: "m1",
    createdAt: "2026-11-14T08:00:00.000Z",
    updatedAt: "2026-11-14T08:00:00.000Z",
    type: "todo",
    title: "交季度报告",
    content: "周五前把季度报告交给李雷",
    due: "2026-11-20",
    tags: ["工作"],
    done: false,
    rawText: "",
  },
  {
    id: "m2",
    createdAt: "2026-11-14T08:01:00.000Z",
    updatedAt: "2026-11-14T08:01:00.000Z",
    type: "event",
    title: "项目评审会",
    content: "项目评审会",
    due: "2026-11-15T15:00",
    tags: [],
    done: false,
    rawText: "",
  },
  {
    id: "m3",
    createdAt: "2026-11-14T08:02:00.000Z",
    updatedAt: "2026-11-14T08:02:00.000Z",
    type: "note",
    title: "一个想法",
    content: "语音入口可以做成插件",
    due: "",
    tags: [],
    done: false,
    rawText: "",
  },
];
function mountSettings(
  path: string,
  config: Record<string, unknown> = {},
  backend = "electron",
) {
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
        ...config,
      },
      revision: 1,
    })),
    setConfig: vi.fn(async ({ patch }) => ({ applied: patch, revision: 2 })),
    onConfigChanged: vi.fn(() => off),
    onShortcutStatus: vi.fn(() => off),
    getShortcutStatus: vi.fn(async () => ({
      phase: "ready",
      backend,
      effective: "F2",
      message: "就绪",
      tested: false,
    })),
    listAsrModels: vi.fn(async () => []),
    listLlmModels: vi.fn(async () => []),
    onModelProgress: vi.fn(() => off),
    onLlmModelProgress: vi.fn(() => off),
    testASR: vi.fn(async () => ({ ok: true, msg: "测试通过" })),
    testLLM: vi.fn(async () => ({ ok: true, msg: "测试通过" })),
    captureShortcut: vi.fn(async () => {}),
    onShortcutCaptured: vi.fn(() => off),
    previewTts: vi.fn(async () => ({ ok: true, msg: "试听完成" })),
    listMemos: vi.fn(async () => memoFixtures),
    onMemosChanged: vi.fn(() => off),
    updateMemo: vi.fn(async () => ({ ok: true })),
    deleteMemo: vi.fn(async () => ({ ok: true })),
    clearMemos: vi.fn(async () => ({ ok: true })),
    exportMemos: vi.fn(async () => ({ ok: true })),
    getSystemPermissions: vi.fn(async () => ({
      platform: "darwin",
      microphone: "granted",
      accessibility: "granted",
      screen: "denied",
      autoPasteSupported: true,
    })),
  } as unknown as MicMoreSettingsApi;
  render(
    <MemoryRouter initialEntries={[path]}>
      <SettingsApp />
    </MemoryRouter>,
  );
}
beforeEach(() => vi.clearAllMocks());

it("答案卡片：启用朗读时显示朗读按钮，朗读中变为停止", async () => {
  const onSpeak = vi.fn();
  const user = userEvent.setup();
  const view = render(
    <AnswerCard preview={{ ...answer, canSpeak: true }} busy={false} error="" onAction={() => {}} onSpeak={onSpeak} />,
  );
  await user.click(screen.getByRole("button", { name: "朗读" }));
  expect(onSpeak).toHaveBeenCalledTimes(1);
  view.rerender(
    <AnswerCard preview={{ ...answer, canSpeak: true }} busy={false} error="" speaking onAction={() => {}} onSpeak={onSpeak} />,
  );
  expect(screen.getByRole("button", { name: "停止朗读" })).toBeInTheDocument();
  view.rerender(
    <AnswerCard preview={answer} busy={false} error="" onAction={() => {}} onSpeak={onSpeak} />,
  );
  expect(screen.queryByRole("button", { name: /朗读/ })).not.toBeInTheDocument();
});

it("个人词典页：快捷短语的添加、重复口令提示与删除只改草稿", async () => {
  const user = userEvent.setup();
  mountSettings("/dictionary", {
    snippets: [{ trigger: "我的邮箱", text: "me@example.com" }],
  });
  expect(await screen.findByText("me@example.com")).toBeInTheDocument();
  await user.type(screen.getByLabelText("口令"), "我的邮箱。");
  await user.type(screen.getByLabelText("展开内容"), "other@example.com");
  await user.click(screen.getByRole("button", { name: "添加短语" }));
  expect(screen.getByText("这个口令已经存在")).toBeInTheDocument();
  await user.clear(screen.getByLabelText("口令"));
  await user.type(screen.getByLabelText("口令"), "周报模板");
  await user.click(screen.getByRole("button", { name: "添加短语" }));
  expect(screen.getByText("我的短语 · 2/100")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "删除短语 我的邮箱" }));
  expect(useSettings.getState().config!.snippets).toEqual([
    { trigger: "周报模板", text: "other@example.com" },
  ]);
  expect(window.micmoreSettings.setConfig).not.toHaveBeenCalled();
});

it("随口记页：按类型筛选，勾选完成、导出日程与 Markdown", async () => {
  const user = userEvent.setup();
  mountSettings("/memos", { memoEnabled: true });
  expect(
    await screen.findByRole("heading", { name: "交季度报告" }),
  ).toBeInTheDocument();
  expect(screen.getByText(/待办 · 2026-11-20 · #工作/)).toBeInTheDocument();
  expect(screen.getByText(/日程 · 2026-11-15 15:00/)).toBeInTheDocument();
  await user.click(screen.getByRole("checkbox", { name: "已完成" }));
  expect(window.micmoreSettings.updateMemo).toHaveBeenCalledWith("m1", {
    done: true,
  });
  // 只有带时间的记录可以导出到日历。
  const calendar = screen.getAllByRole("button", { name: "导出到日历" });
  expect(calendar).toHaveLength(2);
  await user.click(calendar[1]);
  expect(window.micmoreSettings.exportMemos).toHaveBeenCalledWith({
    format: "ics",
    id: "m2",
  });
  await user.click(screen.getByRole("button", { name: "导出 Markdown" }));
  expect(window.micmoreSettings.exportMemos).toHaveBeenLastCalledWith({
    format: "markdown",
  });
  await user.selectOptions(screen.getByLabelText("类型"), "note");
  expect(
    screen.queryByRole("heading", { name: "交季度报告" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "一个想法" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "删除 一个想法" }));
  expect(window.micmoreSettings.deleteMemo).toHaveBeenCalledWith("m3");
});

it("模型页：打开“使用 DeepSeek”后只剩一把 Key，其他设置收起；关闭后重新展开", async () => {
  const user = userEvent.setup();
  mountSettings("/settings/models", { asrBackend: "openai", asrApiKey: "other-service-key" });
  const toggle = await screen.findByRole("switch", { name: /使用 DeepSeek/ });
  expect(toggle).not.toBeChecked();
  expect(screen.getByLabelText("识别服务")).toBeInTheDocument();
  await user.click(toggle);
  expect(screen.queryByLabelText("识别服务")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("AI 服务地址")).not.toBeInTheDocument();
  await user.type(screen.getByLabelText("DeepSeek API Key"), "sk-one-key");
  // 识别与 AI 都指向 DeepSeek；别家的识别 Key 被清空，不会发给 DeepSeek。
  expect(useSettings.getState().config).toMatchObject({
    asrBackend: "deepseek",
    asrApiKey: "",
    llmBackend: "cloud",
    llmURL: "https://api.deepseek.com/v1",
    llmModel: "deepseek-flash",
    llmApiKey: "sk-one-key",
  });
  await user.click(screen.getByRole("button", { name: "测试连接" }));
  expect(window.micmoreSettings.testLLM).toHaveBeenCalledWith(
    expect.objectContaining({ llmApiKey: "sk-one-key" }),
  );
  expect(window.micmoreSettings.testASR).toHaveBeenCalledWith(
    expect.objectContaining({ asrBackend: "deepseek" }),
  );
  expect(
    await screen.findByText("DeepSeek 连接正常，识别与 AI 都可用"),
  ).toBeInTheDocument();
  await user.click(toggle);
  expect(useSettings.getState().config!.asrBackend).toBe("sherpa");
  expect(screen.getByLabelText("识别服务")).toBeInTheDocument();
  expect(window.micmoreSettings.setConfig).not.toHaveBeenCalled();
});

it("快捷键页列出全部动作；新默认键在右 Alt 附近，未启用的旧默认值被替换", async () => {
  mountSettings("/settings/shortcuts", {
    shortcutBindings: [
      { action: "dictate", shortcut: "F2", mode: "toggle", enabled: true },
      { action: "ask", shortcut: "RightAlt+RightControl", mode: "toggle", enabled: false },
      { action: "look", shortcut: "RightAlt+W", mode: "toggle", enabled: true },
      { action: "speak", shortcut: "Control+Alt+S", mode: "toggle", enabled: false },
    ],
  });
  for (const action of voiceActions)
    expect(
      await screen.findByRole("heading", { name: action.label }),
    ).toBeInTheDocument();
  const inputs = screen.getAllByLabelText("快捷键");
  expect(inputs.map((input) => (input as HTMLInputElement).value)).toEqual([
    "F2",
    "RightAlt+RightShift",
    "RightAlt+Space",
    "RightAlt+/", // 未启用的旧默认值换成新默认
    "RightAlt+W", // 已启用的保持不动
    "RightAlt+,",
    "Control+Alt+S", // 用户改过的保持不动
    "RightAlt+M",
  ]);
  for (const input of inputs)
    expect((input as HTMLInputElement).value).not.toContain("RightControl");
});

it("功能页：六个功能以卡片展示，一个开关同时开启功能和快捷键", async () => {
  const user = userEvent.setup();
  mountSettings("/features", { llmApiKey: "sk-test" }, "win32");
  for (const name of ["语音翻译", "选区语音编辑", "问一下", "看屏幕", "听一下", "随口记"])
    expect(await screen.findByRole("region", { name })).toBeInTheDocument();
  const memo = screen.getByRole("region", { name: "随口记" });
  expect(within(memo).getByText("RightAlt+M")).toBeInTheDocument();
  await user.click(within(memo).getByRole("switch"));
  let config = useSettings.getState().config!;
  expect(config.memoEnabled).toBe(true);
  expect(config.shortcutBindings.find((b) => b.action === "memo")).toMatchObject({
    shortcut: "RightAlt+M",
    enabled: true,
  });
  // 看屏幕建立在问一下之上：开看屏幕会带上问一下，两个快捷键一起启用。
  await user.click(within(screen.getByRole("region", { name: "看屏幕" })).getByRole("switch"));
  config = useSettings.getState().config!;
  expect(config).toMatchObject({ screenContextEnabled: true, assistantEnabled: true });
  expect(
    config.shortcutBindings.filter((b) => b.enabled).map((b) => b.action),
  ).toEqual(["dictate", "look", "look-region", "memo"]);
  // 关掉问一下时看屏幕一并关闭。
  const ask = screen.getByRole("region", { name: "问一下" });
  await user.click(within(ask).getByRole("switch"));
  config = useSettings.getState().config!;
  expect(config).toMatchObject({ assistantEnabled: false, screenContextEnabled: false });
  expect(
    config.shortcutBindings.filter((b) => b.enabled).map((b) => b.action),
  ).toEqual(["dictate", "memo"]);
  expect(window.micmoreSettings.setConfig).not.toHaveBeenCalled();
});

it("功能页（非 Windows）：功能可以开启，但右 Alt 类快捷键不会被启用，并提示改成标准组合键", async () => {
  const user = userEvent.setup();
  mountSettings("/features", { llmApiKey: "sk-test" });
  const memo = await screen.findByRole("region", { name: "随口记" });
  await user.click(within(memo).getByRole("switch"));
  await user.click(within(screen.getByRole("region", { name: "听一下" })).getByRole("switch"));
  let config = useSettings.getState().config!;
  expect(config).toMatchObject({ memoEnabled: true, ttsEnabled: true });
  expect(config.shortcutBindings.filter((b) => b.enabled).map((b) => b.action)).toEqual(["dictate"]);
  await user.click(within(memo).getByRole("button", { name: "设置" }));
  const dialog = await screen.findByRole("dialog", { name: "随口记" });
  expect(within(dialog).getByText(/只支持标准组合键/)).toBeInTheDocument();
  // 改成标准组合键后重新打开开关，快捷键随之启用。
  const shortcut = within(dialog).getByLabelText("快捷键");
  await user.clear(shortcut);
  await user.type(shortcut, "Control+Shift+M");
  const toggle = within(dialog).getByRole("switch", { name: /开启随口记/ });
  await user.click(toggle);
  await user.click(toggle);
  config = useSettings.getState().config!;
  expect(config.shortcutBindings.find((b) => b.action === "memo")).toMatchObject({
    shortcut: "Control+Shift+M",
    enabled: true,
  });
});

it("功能页：帮助说明这是做什么的；设置面板里能改选项、快捷键并试听", async () => {
  const user = userEvent.setup();
  mountSettings("/features", { llmApiKey: "sk-test", ttsEnabled: true }, "win32");
  await user.click(
    await screen.findByRole("button", { name: "看屏幕是做什么的" }),
  );
  const help = await screen.findByRole("dialog", { name: "看屏幕" });
  expect(within(help).getByText(/只在你按下快捷键时截一次/)).toBeInTheDocument();
  await user.click(within(help).getByRole("button", { name: "去设置" }));
  const look = await screen.findByRole("dialog", { name: "看屏幕" });
  expect(within(look).getByLabelText("快捷键 · 看屏幕 · 当前窗口")).toHaveValue("RightAlt+.");
  expect(within(look).getByLabelText("快捷键 · 看屏幕 · 框选区域")).toHaveValue("RightAlt+,");
  expect(await within(look).findByText(/屏幕录制/)).toBeInTheDocument();
  await user.click(within(look).getByRole("button", { name: "完成" }));

  await user.click(
    within(screen.getByRole("region", { name: "语音翻译" })).getByRole("button", { name: "设置" }),
  );
  const translate = await screen.findByRole("dialog", { name: "语音翻译" });
  await user.selectOptions(within(translate).getByLabelText("当前目标语言"), "zh");
  await user.click(within(translate).getByRole("switch", { name: /翻译后朗读译文/ }));
  const shortcut = within(translate).getByLabelText("快捷键");
  await user.clear(shortcut);
  await user.type(shortcut, "RightAlt+K");
  expect(useSettings.getState().config).toMatchObject({
    translationTarget: "zh",
    speakTranslation: true,
  });
  expect(
    useSettings.getState().config!.shortcutBindings.find((b) => b.action === "translate")!.shortcut,
  ).toBe("RightAlt+K");
  await user.click(within(translate).getByRole("button", { name: "完成" }));

  await user.click(
    within(screen.getByRole("region", { name: "听一下" })).getByRole("button", { name: "设置" }),
  );
  const speak = await screen.findByRole("dialog", { name: "听一下" });
  await user.selectOptions(within(speak).getByLabelText("音色"), "tide");
  await user.click(within(speak).getByRole("button", { name: "试听当前音色" }));
  expect(window.micmoreSettings.previewTts).toHaveBeenCalledWith(
    expect.objectContaining({ ttsVoice: "tide" }),
  );
  expect(await within(speak).findByText("试听完成")).toBeInTheDocument();
});

it("功能页：已开启但缺少条件时在卡片上提示，并指向模型设置", async () => {
  const user = userEvent.setup();
  mountSettings("/features", {
    llmURL: "https://example.test/v1",
    llmApiKey: "",
    assistantEnabled: true,
    screenContextEnabled: true,
  });
  const look = await screen.findByRole("region", { name: "看屏幕" });
  expect(within(look).getByRole("note")).toHaveTextContent("需要 DeepSeek API Key");
  expect(
    within(screen.getByRole("region", { name: "问一下" })).getByRole("note"),
  ).toHaveTextContent("需要先配置 AI");
  await user.click(within(look).getByRole("button", { name: "设置" }));
  const dialog = await screen.findByRole("dialog", { name: "看屏幕" });
  expect(within(dialog).getByRole("link", { name: /模型与 AI/ })).toHaveAttribute(
    "href",
    "/settings/models",
  );
});

it("录制快捷键时能识别右 Alt 加标点键", () => {
  expect(shortcutLabel({ vk: 0xbf, modifiers: 16 })).toBe("RightAlt+/");
  expect(shortcutLabel({ vk: 0xbe, modifiers: 16 })).toBe("RightAlt+.");
  expect(shortcutLabel({ vk: 0xbc, modifiers: 16 })).toBe("RightAlt+,");
  expect(shortcutLabel({ vk: 0x4c, modifiers: 16 })).toBe("RightAlt+L");
  expect(shortcutLabel({ vk: 0xff, modifiers: 0 })).toBe("");
});
