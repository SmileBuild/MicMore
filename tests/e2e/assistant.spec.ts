import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer, type Server } from "node:http";

// 已录到至少一秒。计时标签每秒刷新一次，负载高时可能从 00:00 直接跳到 00:02，
// 所以不等待某个精确的秒数。
const RECORDING = /录音 00:0[1-9]/;

// 本地假 DeepSeek 服务：记录每个请求，按路径返回固定结果。
interface Recorded {
  path: string;
  auth: string;
  body: Buffer;
}
async function fakeDeepseek() {
  const requests: Recorded[] = [];
  // 单个用例可以改写识别结果与普通对话的回答。
  const replies = {
    asrText: "上海明天天气怎么样",
    chatContent: "变量 x 未定义，先检查它的赋值。",
  };
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks);
      requests.push({
        path: request.url || "",
        auth: String(request.headers.authorization || ""),
        body,
      });
      if (request.url === "/v1/tools/tts") {
        // 0.4 秒、24 kHz、16 位单声道的 440 Hz 正弦波。
        const frames = 9600;
        const pcm = Buffer.alloc(frames * 2);
        for (let index = 0; index < frames; index += 1)
          pcm.writeInt16LE(
            Math.round(Math.sin((index / 24000) * Math.PI * 2 * 440) * 3000),
            index * 2,
          );
        response.writeHead(200, { "Content-Type": "application/octet-stream" });
        response.end(pcm);
        return;
      }
      response.writeHead(200, { "Content-Type": "application/json" });
      if (request.url === "/v1/tools/asr") {
        response.end(JSON.stringify({ text: replies.asrText, duration_ms: 1200 }));
      } else if (request.url === "/v1/tools/ocr") {
        // 识别期间的保活换行是 JSON 的前导空白。
        response.end(
          "\n\n" +
            JSON.stringify({
              page_count: 1,
              pages: [
                {
                  index: 0,
                  finish_reason: "stop",
                  text: "<｜ref｜>TypeError: x is undefined<｜/ref｜><｜box｜>[[1, 2, 3, 4]]<｜/box｜>",
                },
              ],
            }),
        );
      } else if (request.url === "/chat/completions") {
        response.end(
          JSON.stringify({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  role: "assistant",
                  content: "明天多云，18 到 24 度。",
                  annotations: [
                    {
                      type: "url_citation",
                      url_citation: {
                        url: "https://weather.example/sh",
                        title: "上海天气预报",
                        start_index: 0,
                        end_index: 4,
                      },
                    },
                  ],
                  server_tool_calls: [
                    {
                      index: 0,
                      calls: [
                        {
                          type: "deepseek_web_search",
                          kind: "search",
                          status: "completed",
                          sources: [
                            {
                              url: "https://weather.example/sh",
                              title: "上海天气预报",
                              site_name: "天气网",
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          }),
        );
      } else {
        response.end(
          JSON.stringify({
            choices: [
              {
                finish_reason: "stop",
                message: { role: "assistant", content: replies.chatContent },
              },
            ],
          }),
        );
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    origin,
    requests,
    replies,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function launch(origin: string, prefix: string) {
  const userData = await mkdtemp(path.join(tmpdir(), prefix));
  const app = await electron.launch({
    args: [
      "--no-sandbox",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      process.cwd(),
    ],
    env: {
      ...process.env,
      MICMORE_TEST_USER_DATA: userData,
      MICMORE_TEST_DEEPSEEK_ORIGIN: origin,
      ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
    },
  });
  const settings =
    app.windows().find((window) => window.url().includes("/settings/")) ||
    (await app.waitForEvent("window", (window) =>
      window.url().includes("/settings/"),
    ));
  await expect(
    settings.getByRole("heading", { name: "语音输入" }),
  ).toBeVisible();
  const recorder = app
    .windows()
    .find((window) => window.url().includes("/recorder/"))!;
  // Exercise the real IPC, crop, encode and request paths without reading the
  // developer's clipboard or capturing pixels outside this test application.
  await app.evaluate(({ clipboard, desktopCapturer, BrowserWindow }) => {
    let contents = "";
    clipboard.readText = () => contents;
    clipboard.writeText = (value: string) => { contents = value; };
    clipboard.clear = () => { contents = ""; };
    const fixture = BrowserWindow.getAllWindows().find((win) =>
      win.webContents.getURL().includes("/settings/"),
    )!;
    desktopCapturer.getSources = async ({ types, thumbnailSize }) => {
      if (!types.includes("screen")) return [];
      const thumbnail = (await fixture.webContents.capturePage()).resize(thumbnailSize!);
      return [{ id: "screen:0:0", name: "MicMore", display_id: "0", appIcon: null, thumbnail }];
    };
  });
  const close = () => app.close();
  return { app, settings, recorder, close };
}

async function configure(settings: Page, patch: Record<string, unknown>) {
  await settings.evaluate(async (patch) => {
    const api = (window as any).micmoreSettings;
    const config = await api.getConfig();
    await api.setConfig({ patch, baseRevision: config.revision });
  }, patch);
}

// 集成测试按不了全局快捷键，改用主进程在测试数据目录下暴露的入口。
function trigger(app: ElectronApplication, action: string) {
  return app.evaluate(
    (_electron, action) =>
      (globalThis as any).__micmoreTestHooks.triggerAction({
        action,
        phase: "toggle",
      }),
    action,
  );
}

test("DeepSeek 云端识别：试说把录音发到官方识别接口，只带 file 字段", async ({}, testInfo) => {
  const fake = await fakeDeepseek();
  let app: ElectronApplication | undefined;
  let closeApp: (() => Promise<void>) | undefined;
  try {
    const started = await launch(fake.origin, "micmore-deepseek-asr-");
    app = started.app;
    closeApp = started.close;
    await configure(started.settings, {
      asrBackend: "deepseek",
      asrApiKey: "sk-asr-test",
    });
    await started.settings.getByRole("button", { name: "试说一句话" }).click();
    await expect(started.recorder.getByRole("status")).toContainText(
      RECORDING,
      { timeout: 10000 },
    );
    await started.settings.getByRole("button", { name: "结束试说" }).click();
    await expect(started.settings.getByLabel("试说结果")).toHaveValue(
      "上海明天天气怎么样",
      { timeout: 15000 },
    );
    const asr = fake.requests.filter((item) => item.path === "/v1/tools/asr");
    expect(asr).toHaveLength(1);
    expect(asr[0].auth).toBe("Bearer sk-asr-test");
    const multipart = asr[0].body.toString("latin1");
    expect(multipart.match(/Content-Disposition: form-data/g)).toHaveLength(1);
    expect(multipart).toContain('name="file"; filename="audio.wav"');
    expect(asr[0].body.length).toBeGreaterThan(10000);
    await started.settings.screenshot({
      path: testInfo.outputPath("deepseek-asr.png"),
    });
  } finally {
    await closeApp?.();
    await fake.close();
  }
});

test("问一下：联网回答显示在答案卡片，不自动粘贴，复制后写入历史", async ({}, testInfo) => {
  const fake = await fakeDeepseek();
  let app: ElectronApplication | undefined;
  let closeApp: (() => Promise<void>) | undefined;
  try {
    const started = await launch(fake.origin, "micmore-ask-");
    app = started.app;
    closeApp = started.close;
    const { settings, recorder } = started;
    await configure(settings, {
      asrBackend: "deepseek",
      llmBackend: "cloud",
      llmURL: `${fake.origin}/v1`,
      llmApiKey: "sk-llm-test",
      assistantEnabled: true,
      assistantWebSearch: true,
      historyEnabled: true,
    });
    await app.evaluate(({ clipboard }) => clipboard.writeText("before"));

    await trigger(app, "ask");
    await expect(recorder.getByRole("status")).toContainText(RECORDING, {
      timeout: 10000,
    });
    // 浮窗第一行标明当前功能。
    await expect(recorder.getByRole("status")).toContainText("问一下");
    await recorder.screenshot({ path: testInfo.outputPath("pill-ask.png") });
    await trigger(app, "ask");

    const card = recorder.getByRole("region", { name: "问一下的回答" });
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card).toContainText("明天多云，18 到 24 度。");
    await expect(card).toContainText("上海明天天气怎么样");
    await expect(card).toContainText("问一下 · 已联网");
    await expect(card.getByRole("list", { name: "来源" })).toContainText(
      "上海天气预报",
    );
    await recorder.screenshot({ path: testInfo.outputPath("answer-card.png") });
    // 答案只显示，不会自己进剪贴板或被粘贴。
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
      "before",
    );

    // 识别 Key 留空时复用 AI 的 DeepSeek Key；带工具的请求走官方路径。
    const asr = fake.requests.find((item) => item.path === "/v1/tools/asr")!;
    expect(asr.auth).toBe("Bearer sk-llm-test");
    const chat = fake.requests.filter((item) => item.path === "/chat/completions");
    expect(chat).toHaveLength(1);
    const body = JSON.parse(chat[0].body.toString("utf8"));
    expect(body.tools).toEqual([
      { type: "deepseek_web_search" },
      { type: "deepseek_read_url" },
    ]);
    expect(body.thinking).toEqual({ type: "disabled" });
    expect(JSON.parse(body.messages[1].content)).toEqual({
      instruction: "上海明天天气怎么样",
      context: "",
    });

    await card.getByRole("button", { name: "复制", exact: true }).click();
    await expect(recorder.getByRole("status")).toContainText("已复制答案");
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
      "明天多云，18 到 24 度。",
    );
    const history = await settings.evaluate(() =>
      (window as any).micmoreSettings.listHistory(),
    );
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      operation: "ask",
      rawText: "上海明天天气怎么样",
      finalText: "明天多云，18 到 24 度。",
    });
  } finally {
    await closeApp?.();
    await fake.close();
  }
});

test("问一下：答案卡片打开时再按语音键，直接关闭卡片并开始新的录音", async () => {
  const fake = await fakeDeepseek();
  let app: ElectronApplication | undefined;
  let closeApp: (() => Promise<void>) | undefined;
  try {
    const started = await launch(fake.origin, "micmore-ask-interrupt-");
    app = started.app;
    closeApp = started.close;
    const { settings, recorder } = started;
    await configure(settings, {
      asrBackend: "deepseek",
      llmURL: `${fake.origin}/v1`,
      llmApiKey: "sk-llm-test",
      assistantEnabled: true,
      memoEnabled: true,
    });
    await trigger(app, "ask");
    await expect(recorder.getByRole("status")).toContainText(RECORDING, {
      timeout: 10000,
    });
    await trigger(app, "ask");
    const card = recorder.getByRole("region", { name: "问一下的回答" });
    await expect(card).toBeVisible({ timeout: 15000 });
    // 未开启联网：走普通对话路径，不声明服务端工具。
    await expect(card).toContainText("变量 x 未定义");
    const plain = fake.requests.find((item) => item.path === "/v1/chat/completions")!;
    expect(JSON.parse(plain.body.toString("utf8")).tools).toBeUndefined();

    // 用随口记作为“新的语音动作”：它不粘贴、不写剪贴板，在真实桌面上运行也不会
    // 把测试文字送进别的窗口。
    await trigger(app, "memo");
    await expect(card).toBeHidden();
    await expect(recorder.getByRole("status")).toContainText(RECORDING, {
      timeout: 10000,
    });
    await trigger(app, "memo");
    await expect(recorder.getByRole("status")).toContainText("已记下", {
      timeout: 15000,
    });
  } finally {
    await closeApp?.();
    await fake.close();
  }
});

test("看屏幕：框选区域后识别文字作为上下文，卡片显示发送的缩略图", async ({}, testInfo) => {
  const fake = await fakeDeepseek();
  let app: ElectronApplication | undefined;
  let closeApp: (() => Promise<void>) | undefined;
  try {
    const started = await launch(fake.origin, "micmore-look-");
    app = started.app;
    closeApp = started.close;
    const { settings, recorder } = started;
    // 未启用看屏幕时动作被拒绝，不截图也不请求识别。
    await configure(settings, {
      asrBackend: "deepseek",
      llmURL: `${fake.origin}/v1`,
      llmApiKey: "sk-llm-test",
      assistantEnabled: true,
    });
    await expect(trigger(app, "look-region")).rejects.toThrow(/启用看屏幕/);
    await configure(settings, { screenContextEnabled: true });

    // 这次调用要到框选结束才返回，先不等待它。
    const selecting = trigger(app, "look-region");
    selecting.catch(() => {});
    const layer = recorder.getByRole("application", {
      name: "框选要识别的屏幕区域",
    });
    await expect(layer).toBeVisible({ timeout: 10000 });
    await recorder.screenshot({ path: testInfo.outputPath("region-select.png") });
    await recorder.mouse.move(120, 140);
    await recorder.mouse.down();
    await recorder.mouse.move(520, 420, { steps: 4 });
    await recorder.mouse.up();
    await selecting;
    await expect(layer).toBeHidden();
    await expect(recorder.getByRole("status")).toContainText(RECORDING, {
      timeout: 10000,
    });
    await expect(recorder.getByRole("status")).toContainText("看屏幕 · 框选区域");
    await recorder.screenshot({ path: testInfo.outputPath("pill-look.png") });
    await trigger(app, "look-region");

    const card = recorder.getByRole("region", { name: "问一下的回答" });
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card).toContainText("变量 x 未定义");
    await expect(card).toContainText("已看框选区域 · 25 字");
    await expect(card.getByAltText("本次发送识别的截图")).toBeVisible();
    await recorder.screenshot({ path: testInfo.outputPath("look-card.png") });

    const ocr = fake.requests.filter((item) => item.path === "/v1/tools/ocr");
    expect(ocr).toHaveLength(1);
    const multipart = ocr[0].body.toString("latin1");
    expect(multipart).toContain('name="purpose"\r\n\r\ntext_recognition');
    expect(multipart).toContain('name="file"; filename="screen.png"');
    expect(multipart).toContain("\x89PNG");
    const chat = fake.requests.find((item) => item.path === "/v1/chat/completions")!;
    expect(
      JSON.parse(JSON.parse(chat.body.toString("utf8")).messages[1].content),
    ).toEqual({
      instruction: "上海明天天气怎么样",
      context: "TypeError: x is undefined",
    });

    await card.getByRole("button", { name: "复制识别原文" }).click();
    await expect(recorder.getByRole("status")).toContainText("已复制识别原文");
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
      "TypeError: x is undefined",
    );
  } finally {
    await closeApp?.();
    await fake.close();
  }
});

test("看屏幕：无法单独截取窗口时默认不发送整屏", async () => {
  const fake = await fakeDeepseek();
  let closeApp: (() => Promise<void>) | undefined;
  try {
    const started = await launch(fake.origin, "micmore-private-look-");
    closeApp = started.close;
    const { settings, recorder, app } = started;
    await configure(settings, {
      asrBackend: "deepseek",
      llmURL: `${fake.origin}/v1`,
      llmApiKey: "sk-llm-test",
      assistantEnabled: true,
      screenContextEnabled: true,
    });
    await trigger(app, "look");
    await expect(recorder.getByRole("status")).toContainText(RECORDING, { timeout: 10000 });
    await trigger(app, "look");
    await expect(recorder.getByRole("status")).toContainText(/框选|未能截取/, { timeout: 15000 });
    expect(fake.requests.filter((item) => item.path === "/v1/tools/ocr")).toHaveLength(0);
  } finally {
    await closeApp?.();
    await fake.close();
  }
});

test("看屏幕：用户明确允许后才可回退到整屏，支持点击关闭卡片", async () => {
  const fake = await fakeDeepseek();
  let app: ElectronApplication | undefined;
  let closeApp: (() => Promise<void>) | undefined;
  try {
    const started = await launch(fake.origin, "micmore-look-window-");
    app = started.app;
    closeApp = started.close;
    const { settings, recorder } = started;
    await configure(settings, {
      asrBackend: "deepseek",
      llmURL: `${fake.origin}/v1`,
      llmApiKey: "sk-llm-test",
      assistantEnabled: true,
      screenContextEnabled: true,
      allowScreenFallback: true,
    });
    await trigger(app, "look");
    await expect(recorder.getByRole("status")).toContainText(RECORDING, {
      timeout: 10000,
    });
    await trigger(app, "look");
    const card = recorder.getByRole("region", { name: "问一下的回答" });
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card).toContainText(/已看(整个屏幕|当前窗口) · 25 字/);
    expect(
      fake.requests.filter((item) => item.path === "/v1/tools/ocr"),
    ).toHaveLength(1);
    await card.getByRole("button", { name: "关闭" }).click();
    await expect(card).toBeHidden();
    // 历史未开启：关闭卡片后不留下任何记录。
    expect(
      await settings.evaluate(() =>
        (window as any).micmoreSettings.listHistory(),
      ),
    ).toEqual([]);
  } finally {
    await closeApp?.();
    await fake.close();
  }
});

test("快捷短语：整句等于口令时输出预设内容，不调用 AI 润色", async () => {
  const fake = await fakeDeepseek();
  fake.replies.asrText = "我的邮箱。";
  let app: ElectronApplication | undefined;
  let closeApp: (() => Promise<void>) | undefined;
  try {
    const started = await launch(fake.origin, "micmore-snippet-");
    app = started.app;
    closeApp = started.close;
    await configure(started.settings, {
      asrBackend: "deepseek",
      llmURL: `${fake.origin}/v1`,
      llmApiKey: "sk-llm-test",
      enablePostProcess: true,
      snippets: [{ trigger: "我的邮箱", text: "me@example.com" }],
    });
    await started.settings.getByRole("button", { name: "试说一句话" }).click();
    await expect(started.recorder.getByRole("status")).toContainText(
      RECORDING,
      { timeout: 10000 },
    );
    await started.settings.getByRole("button", { name: "结束试说" }).click();
    await expect(started.settings.getByLabel("试说结果")).toHaveValue(
      "me@example.com",
      { timeout: 15000 },
    );
    expect(
      fake.requests.filter((item) => item.path.endsWith("/chat/completions")),
    ).toHaveLength(0);
  } finally {
    await closeApp?.();
    await fake.close();
  }
});

test("随口记：说一句话整理成带时间的日程，保存在本机并显示在随口记页", async ({}, testInfo) => {
  const fake = await fakeDeepseek();
  fake.replies.asrText = "嗯明天下午三点和王芳开项目评审会";
  fake.replies.chatContent = JSON.stringify({
    type: "event",
    title: "和王芳开项目评审会",
    content: "明天下午三点和王芳开项目评审会",
    due: "2026-11-15T15:00",
    tags: ["项目"],
  });
  let app: ElectronApplication | undefined;
  let closeApp: (() => Promise<void>) | undefined;
  try {
    const started = await launch(fake.origin, "micmore-memo-");
    app = started.app;
    closeApp = started.close;
    const { settings, recorder } = started;
    await configure(settings, {
      asrBackend: "deepseek",
      llmURL: `${fake.origin}/v1`,
      llmApiKey: "sk-llm-test",
      historyEnabled: true,
    });
    await expect(trigger(app, "memo")).rejects.toThrow(/启用随口记/);
    await configure(settings, { memoEnabled: true });
    await app.evaluate(({ clipboard }) => clipboard.writeText("before"));

    await trigger(app, "memo");
    await expect(recorder.getByRole("status")).toContainText(RECORDING, {
      timeout: 10000,
    });
    await trigger(app, "memo");
    await expect(recorder.getByRole("status")).toContainText("随口记");
    await expect(recorder.getByRole("status")).toContainText(
      "已记下：和王芳开项目评审会",
      { timeout: 15000 },
    );

    const chat = fake.requests.find((item) => item.path === "/v1/chat/completions")!;
    const body = JSON.parse(chat.body.toString("utf8"));
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[1].content).toBe("嗯明天下午三点和王芳开项目评审会");

    const memos = await settings.evaluate(() =>
      (window as any).micmoreSettings.listMemos(),
    );
    expect(memos).toHaveLength(1);
    expect(memos[0]).toMatchObject({
      type: "event",
      title: "和王芳开项目评审会",
      due: "2026-11-15T15:00",
      tags: ["项目"],
      done: false,
      rawText: "嗯明天下午三点和王芳开项目评审会",
    });
    // 随口记不粘贴、不写剪贴板、不进历史。
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
      "before",
    );
    expect(
      await settings.evaluate(() =>
        (window as any).micmoreSettings.listHistory(),
      ),
    ).toEqual([]);

    await settings.getByRole("link", { name: "随口记", exact: true }).click();
    await expect(
      settings.getByRole("heading", { name: "和王芳开项目评审会" }),
    ).toBeVisible();
    await expect(settings.getByText(/日程 · 2026-11-15 15:00 · #项目/)).toBeVisible();
    await settings.screenshot({ path: testInfo.outputPath("memo-page.png") });
  } finally {
    await closeApp?.();
    await fake.close();
  }
});

test("随口记：AI 不可用时按原文保存为笔记，不丢内容", async () => {
  const fake = await fakeDeepseek();
  fake.replies.asrText = "语音入口可以做成插件";
  let app: ElectronApplication | undefined;
  let closeApp: (() => Promise<void>) | undefined;
  try {
    const started = await launch(fake.origin, "micmore-memo-plain-");
    app = started.app;
    closeApp = started.close;
    // 只配置识别，不配置 AI 的 Key。
    await configure(started.settings, {
      asrBackend: "deepseek",
      asrApiKey: "sk-asr-test",
      memoEnabled: true,
    });
    await trigger(app, "memo");
    await expect(started.recorder.getByRole("status")).toContainText(
      RECORDING,
      { timeout: 10000 },
    );
    await trigger(app, "memo");
    await expect(started.recorder.getByRole("status")).toContainText(
      "已记下：语音入口可以做成插件",
      { timeout: 15000 },
    );
    const memos = await started.settings.evaluate(() =>
      (window as any).micmoreSettings.listMemos(),
    );
    expect(memos[0]).toMatchObject({
      type: "note",
      content: "语音入口可以做成插件",
    });
    expect(
      fake.requests.filter((item) => item.path.endsWith("/chat/completions")),
    ).toHaveLength(0);
  } finally {
    await closeApp?.();
    await fake.close();
  }
});

test("听一下：答案卡片上朗读答案，设置页试听使用草稿音色", async () => {
  const fake = await fakeDeepseek();
  let app: ElectronApplication | undefined;
  let closeApp: (() => Promise<void>) | undefined;
  try {
    const started = await launch(fake.origin, "micmore-speech-");
    app = started.app;
    closeApp = started.close;
    const { settings, recorder } = started;
    await configure(settings, {
      asrBackend: "deepseek",
      llmURL: `${fake.origin}/v1`,
      llmApiKey: "sk-llm-test",
      assistantEnabled: true,
      ttsEnabled: true,
      ttsVoice: "tide",
    });
    await trigger(app, "ask");
    await expect(recorder.getByRole("status")).toContainText(RECORDING, {
      timeout: 10000,
    });
    await trigger(app, "ask");
    const card = recorder.getByRole("region", { name: "问一下的回答" });
    await expect(card).toBeVisible({ timeout: 15000 });
    await card.getByRole("button", { name: "朗读", exact: true }).click();
    // 播放结束（或没有音频设备时的兜底计时）后按钮回到“朗读”。
    await expect(card.getByRole("button", { name: "停止朗读" })).toBeVisible();
    await expect(
      card.getByRole("button", { name: "朗读", exact: true }),
    ).toBeVisible({ timeout: 15000 });
    const tts = fake.requests.filter((item) => item.path === "/v1/tools/tts");
    expect(tts).toHaveLength(1);
    expect(tts[0].auth).toBe("Bearer sk-llm-test");
    expect(JSON.parse(tts[0].body.toString("utf8"))).toEqual({
      text: "变量 x 未定义，先检查它的赋值。",
      voice_id: "tide",
      format: "pcm",
      filter_markdown: true,
    });
    // 关闭卡片时正在进行的朗读一并停止。
    await card.getByRole("button", { name: "朗读", exact: true }).click();
    await card.getByRole("button", { name: "关闭" }).click();
    await expect(card).toBeHidden();

    const preview = await settings.evaluate(() =>
      (window as any).micmoreSettings.previewTts({ ttsVoice: "stella" }),
    );
    console.log("tts preview result:", JSON.stringify(preview));
    const last = fake.requests
      .filter((item) => item.path === "/v1/tools/tts")
      .at(-1)!;
    expect(JSON.parse(last.body.toString("utf8"))).toMatchObject({
      text: "你好，我是 MicMore 的朗读声音。",
      voice_id: "stella",
    });
    expect(preview.ok || /播放结束的确认/.test(preview.msg)).toBe(true);
  } finally {
    await closeApp?.();
    await fake.close();
  }
});

test("功能页与 DeepSeek 一键配置：卡片开关联动快捷键，保存后重新读取仍然生效", async ({}, testInfo) => {
  const fake = await fakeDeepseek();
  let app: ElectronApplication | undefined;
  let closeApp: (() => Promise<void>) | undefined;
  try {
    const started = await launch(fake.origin, "micmore-features-");
    app = started.app;
    closeApp = started.close;
    const { settings } = started;
    // 只用界面操作：打开 DeepSeek 开关并填一把 Key。
    await settings.getByRole("link", { name: "设置", exact: true }).click();
    await settings.getByRole("link", { name: "模型与 AI", exact: true }).click();
    await settings.getByRole("switch", { name: /使用 DeepSeek/ }).click();
    await expect(settings.getByLabel("识别服务")).toHaveCount(0);
    await settings.getByLabel("DeepSeek API Key").fill("sk-one-key");
    await settings.screenshot({ path: testInfo.outputPath("models-deepseek.png") });

    await settings.getByRole("link", { name: "功能", exact: true }).click();
    const memo = settings.getByRole("region", { name: "随口记" });
    await memo.getByRole("switch").click();
    await settings.getByRole("region", { name: "问一下" }).getByRole("switch").click();
    await settings.getByRole("button", { name: "问一下是做什么的" }).click();
    await expect(
      settings.getByRole("dialog", { name: "问一下" }),
    ).toContainText("答案不会自动粘贴");
    await settings.screenshot({ path: testInfo.outputPath("feature-help.png") });
    await settings.keyboard.press("Escape");
    await settings.screenshot({ path: testInfo.outputPath("features.png"), fullPage: true });
    await settings.getByRole("button", { name: /保存修改/ }).click();
    await expect(settings.getByRole("button", { name: /保存修改/ })).toBeDisabled();

    const saved = await settings.evaluate(async () =>
      (await (window as any).micmoreSettings.getConfig()).config,
    );
    expect(saved).toMatchObject({
      asrBackend: "deepseek",
      llmApiKey: "sk-one-key",
      memoEnabled: true,
      assistantEnabled: true,
    });
    expect(
      saved.shortcutBindings
        .filter((binding: any) => binding.enabled)
        .map((binding: any) => `${binding.action}=${binding.shortcut}`)
        .slice(1),
    ).toEqual(process.platform === "win32" ? ["ask=RightAlt+/", "memo=RightAlt+M"] : []);
  } finally {
    await closeApp?.();
    await fake.close();
  }
});
