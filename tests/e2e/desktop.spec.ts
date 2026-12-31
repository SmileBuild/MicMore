import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
} from "@playwright/test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";

test("真实 Electron：导航、权限隔离、词典保存、窗口缩放与重启恢复", async ({}, testInfo) => {
  const userData = await mkdtemp(path.join(tmpdir(), "micmore-desktop-test-"));
  let app: ElectronApplication | undefined;
  const launch = async () => {
    app = await electron.launch({
      args: ["--no-sandbox", process.cwd()],
      env: {
        ...process.env,
        MICMORE_TEST_USER_DATA: userData,
        ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
      },
    });
    let page = app
      .windows()
      .find((window) => window.url().includes("/settings/"));
    if (!page)
      page = await app.waitForEvent("window", (window) =>
        window.url().includes("/settings/"),
      );
    try {
      await expect(
        page.getByRole("heading", { name: "语音输入" }),
      ).toBeVisible();
    } catch (error) {
      console.error('Settings startup layout', JSON.stringify(await page.evaluate(() => {
        const ancestors = [];
        for (let element = document.getElementById('home-heading'); element; element = element.parentElement) {
          const style = getComputedStyle(element);
          ancestors.push({ tag: element.tagName, class: element.className, rect: element.getBoundingClientRect().toJSON(),
            display: style.display, visibility: style.visibility, font: style.font, lineHeight: style.lineHeight });
        }
        return { viewport: [innerWidth, innerHeight], readyState: document.readyState, ancestors };
      })));
      throw error;
    }
    return page;
  };
  try {
    let page = await launch();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const url = page.url();
    expect(
      await page.evaluate(() => ({
        node: typeof (window as any).require,
        wrongRole: typeof (window as any).micmoreRecorder,
      })),
    ).toEqual({ node: "undefined", wrongRole: "undefined" });
    await expect(page.getByText("本地模型待下载", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("home.png"), animations: "disabled", scale: "css" });
    await page.getByRole("button", { name: "收起导航" }).click();
    await expect(page.getByRole("button", { name: "展开导航" })).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".desktop-shell")).toHaveClass(/is-collapsed/);
    await page.getByRole("button", { name: "展开导航" }).click();
    await page.getByRole("button", { name: "切换到浅色模式" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.screenshot({ path: testInfo.outputPath("home-light.png"), animations: "disabled", scale: "css" });
    await page.getByRole("link", { name: "个人词典", exact: true }).click();
    await page.getByLabel("标准写法").fill("micmore");
    await page.getByLabel("常见误写或别名").fill("mic more");
    await page.getByRole("button", { name: "添加词条", exact: true }).click();
    await page.getByRole("button", { name: /保存修改/ }).click();
    await expect(page.getByText("已保存", { exact: true })).toBeVisible();
    expect(
      JSON.parse(await readFile(path.join(userData, "config.json"), "utf8"))
        .dictionary,
    ).toEqual([{ word: "micmore", aliases: ["mic more"] }]);
    await page.screenshot({ path: testInfo.outputPath("dictionary.png") });
    await page.getByRole("link", { name: "设置", exact: true }).click();
    for (const name of [
      "音频设备",
      "语言",
      "快捷键",
      "模型与 AI",
      "常规",
    ]) {
      await page.getByRole("link", { name, exact: true }).click();
      await expect(page.locator("main")).toBeVisible();
      expect(page.url()).toBe(url);
    }
    await app!.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().includes("/settings/"))!
        .setContentSize(760, 640);
    });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
    await page.screenshot({ path: testInfo.outputPath("settings-small.png") });
    expect(errors).toEqual([]);
    await app!.close();
    app = undefined;
    page = await launch();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("button", { name: "切换到深色模式" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("link", { name: "个人词典", exact: true }).click();
    await expect(page.getByText("mic more", { exact: true })).toBeVisible();
  } finally {
    await app?.close();
  }
});

test("真实采集管线：合成麦克风试说只回到首页，不写剪贴板或历史", async ({}, testInfo) => {
  let received = 0;
  const server = createServer((request, response) => {
    request.on("data", (chunk) => {
      received += chunk.length;
    });
    request.on("end", () => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ text: "这是一次自动化试说。" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const userData = await mkdtemp(path.join(tmpdir(), "micmore-audio-test-"));
  let app: ElectronApplication | undefined;
  try {
    app = await electron.launch({
      args: [
        "--no-sandbox",
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        process.cwd(),
      ],
      env: {
        ...process.env,
        MICMORE_TEST_USER_DATA: userData,
        ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
      },
    });
    const page =
      app.windows().find((window) => window.url().includes("/settings/")) ||
      (await app.waitForEvent("window", (window) =>
        window.url().includes("/settings/"),
      ));
    await expect(
      page.getByRole("heading", { name: "语音输入" }),
    ).toBeVisible();
    await page.evaluate(async (port) => {
      const api = (window as any).micmoreSettings;
      const config = await api.getConfig();
      await api.setConfig({
        patch: {
          asrBackend: "openai",
          asrURL: `http://127.0.0.1:${port}/v1`,
          historyEnabled: true,
        },
        baseRevision: config.revision,
      });
    }, port);
    const before = await app.evaluate(({ clipboard }) => {
      let value = "isolated test clipboard";
      clipboard.readText = () => value;
      clipboard.writeText = (text: string) => { value = text; };
      return value;
    });
    await page.getByRole("button", { name: "试说一句话" }).click();
    const recorder = app
      .windows()
      .find((window) => window.url().includes("/recorder/"))!;
    await expect(recorder.getByRole("status")).toContainText("录音 00:01", {
      timeout: 10000,
    });
    await recorder.screenshot({ path: testInfo.outputPath("recording.png") });
    await page.getByRole("button", { name: "结束试说" }).click();
    await expect(page.getByLabel("试说结果")).toHaveValue(
      "这是一次自动化试说。",
      { timeout: 15000 },
    );
    expect(received).toBeGreaterThan(10000);
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
      before,
    );
    expect(
      await page.evaluate(() => (window as any).micmoreSettings.listHistory()),
    ).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath("practice-result.png") });
  } finally {
    await app?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("模型目录：国内海外选择、下载直链和重启恢复", async ({}, testInfo) => {
  const userData = await mkdtemp(path.join(tmpdir(), "micmore-model-ui-"));
  let app: ElectronApplication | undefined;
  const launch = async () => {
    app = await electron.launch({ args: ["--no-sandbox", process.cwd()], env: { ...process.env, MICMORE_TEST_USER_DATA: userData, ELECTRON_DISABLE_SECURITY_WARNINGS: "true" } });
    const page = app.windows().find(window => window.url().includes('/settings/')) || await app.waitForEvent('window', window => window.url().includes('/settings/'));
    await page.getByRole('link', { name: '设置', exact: true }).click();
    await page.getByRole('link', { name: '模型与 AI', exact: true }).click();
    return page;
  };
  try {
    let page = await launch();
    await page.getByLabel('下载环境').selectOption('global');
    await page.getByLabel('语音模型').selectOption('fire-red-asr2-zh-en');
    await page.getByLabel('AI 运行方式').selectOption('local');
    await page.getByLabel('本地 AI 模型').selectOption('qwen3.5-2b-q4_k_m');
    await page.getByText('中国国内 / 海外下载链接', { exact: true }).last().click();
    await expect(page.getByRole('link', { name: 'Qwen3.5-2B-Q4_K_M.gguf' })).toHaveCount(3);
    await expect(page.getByRole('button', { name: '下载 AI 模型' })).toBeEnabled();
    await expect(page.getByRole('button', { name: '下载语音模型' })).toBeEnabled();
    const invalid = await page.evaluate(() => (window as any).micmoreSettings.openModelDownload('llm', 'qwen3.5-2b-q4_k_m', 'huggingface', 'https://invalid.example'));
    expect(invalid.ok).toBe(false);
    await page.getByRole('button', { name: /保存修改/ }).click();
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    const saved = JSON.parse(await readFile(path.join(userData, 'config.json'), 'utf8'));
    expect(saved.modelDownloadRegion).toBe('global');
    expect(saved.llmLocalModelId).toBe('qwen3.5-2b-q4_k_m');
    await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('/settings/'))!.setContentSize(760, 640));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('model-settings.png'), fullPage: true });
    await app!.close();
    page = await launch();
    await expect(page.getByLabel('下载环境')).toHaveValue('global');
    await expect(page.getByLabel('语音模型')).toHaveValue('fire-red-asr2-zh-en');
    await expect(page.getByLabel('本地 AI 模型')).toHaveValue('qwen3.5-2b-q4_k_m');
  } finally { await app?.close(); }
});

test("云端 AI 连接测试：草稿配置、完整正文与思考截断提示", async () => {
  const requests: Record<string, unknown>[] = [];
  let reasoningOnly = false;
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      const payload = JSON.parse(body);
      requests.push(payload);
      const truncated = reasoningOnly || payload.max_tokens <= 4;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ choices: [{
        finish_reason: truncated ? 'length' : 'stop',
        message: truncated
          ? { content: '', reasoning_content: 'private-reasoning' }
          : { content: 'OK' },
      }] }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const userData = await mkdtemp(path.join(tmpdir(), 'micmore-cloud-test-'));
  let app: ElectronApplication | undefined;
  try {
    app = await electron.launch({
      args: ['--no-sandbox', process.cwd()],
      env: { ...process.env, MICMORE_TEST_USER_DATA: userData, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    });
    const page = app.windows().find(window => window.url().includes('/settings/'))
      || await app.waitForEvent('window', window => window.url().includes('/settings/'));
    await page.getByRole('link', { name: '设置', exact: true }).click();
    await page.getByRole('link', { name: '模型与 AI', exact: true }).click();
    await page.getByLabel('AI 服务地址').fill(`http://127.0.0.1:${port}/v1`);
    await page.getByLabel('AI API Key').fill('test-key');
    await page.getByLabel('AI 模型名称').fill('test-model');
    await page.getByRole('button', { name: '测试当前 AI 配置' }).click();
    await expect(page.getByText('LLM 可用 (test-model)', { exact: true })).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0].stream).toBe(false);
    const persisted = JSON.parse(await readFile(path.join(userData, 'config.json'), 'utf8'));
    expect(persisted.llmURL).not.toContain(`:${port}`);

    reasoningOnly = true;
    await page.getByRole('button', { name: '测试当前 AI 配置' }).click();
    await expect(page.getByText(/AI 输出达到长度上限，仍在思考且未生成正文/)).toBeVisible();
    await expect(page.getByText('private-reasoning')).toHaveCount(0);
    await expect(page.getByText('LLM 可用 (test-model)', { exact: true })).toHaveCount(0);
  } finally {
    await app?.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
