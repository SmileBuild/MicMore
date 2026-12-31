"use strict";

const { _electron: electron, expect } = require("@playwright/test");
const { mkdtempSync, writeFileSync, mkdirSync, copyFileSync, statSync, unlinkSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");

async function main() {
  if (process.platform !== "win32") throw new Error("Run with Windows Node.js");
  const executablePath = path.resolve(
    process.argv[2] || "release/win-unpacked/MicMore.exe",
  );
  const userData = mkdtempSync(path.join(tmpdir(), "micmore-packaged-test-"));
  const [modelPath, wavPath, expected, llmPath] = process.argv.slice(3);
  const fixtures = [];
  const copyModel = (source, destination, byteLength) => {
    assert.equal(statSync(source).size, byteLength);
    mkdirSync(path.dirname(destination), { recursive: true });
    copyFileSync(source, destination);
    fixtures.push(destination);
  };
  const args = [`--user-data-dir=${userData}`, "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
  if (modelPath || wavPath || expected) {
    assert.ok(modelPath && wavPath && expected, "Pass model folder, PCM WAV and expected text together");
    const model = require("../asr/catalog.json").find((item) => item.id === "sense-voice-small");
    const folder = path.join(userData, "models", model.id);
    for (const file of model.files) {
      copyModel(path.join(modelPath, file), path.join(folder, file), model.artifacts[file].size);
    }
    assert.ok(statSync(wavPath).size > 44);
    args.push(`--use-file-for-fake-audio-capture=${path.resolve(wavPath)}%noloop`);
  }
  const llmId = "qwen3.5-0.8b-q4_k_m";
  if (llmPath) {
    const llm = require("../llm/catalog.json").find((item) => item.id === llmId);
    copyModel(path.join(llmPath, llm.file), path.join(userData, "models", "llm", llm.id, llm.file), llm.artifacts[llm.file].size);
  }
  writeFileSync(
    path.join(userData, "config.json"),
    JSON.stringify({
      configSchemaVersion: 2,
      autoUpdateEnabled: false,
      shortcut: "F24",
    }),
  );
  const app = await electron.launch({
    executablePath,
    args,
    timeout: 40000,
  });
  try {
    const runtime = await app.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      userData: app.getPath("userData"),
      resources: process.resourcesPath,
      pid: process.pid,
    }));
    assert.equal(runtime.packaged, true);
    assert.equal(
      path.resolve(runtime.userData),
      userData,
      "Packaged tests must use isolated userData",
    );
    const page =
      app.windows().find((window) => window.url().includes("/settings/")) ||
      (await app.waitForEvent("window", (window) =>
        window.url().includes("/settings/"),
      ));
    await expect(
      page.getByRole("heading", { name: "语音输入" }),
    ).toBeVisible();
    await expect.poll(() => page.evaluate(async () =>
      (await window.micmoreSettings.getShortcutStatus()).phase,
    )).toBe("ready");
    const status = await page.evaluate(() => window.micmoreSettings.getShortcutStatus());
    assert.equal(status.phase, "ready");
    assert.equal(status.backend, "win32");
    assert.equal(status.effective, "F24");
    const helperPaths = JSON.parse(
      execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `$items = @(Get-CimInstance Win32_Process -Filter 'ParentProcessId = ${runtime.pid}' | Where-Object Name -eq 'micmore-native.exe' | Select-Object -ExpandProperty ExecutablePath); ConvertTo-Json -InputObject $items -Compress`,
        ],
        { encoding: "utf8", timeout: 10000 },
      ),
    );
    assert.deepEqual(
      helperPaths.map((value) => path.resolve(value)),
      [path.join(runtime.resources, "native/micmore-native.exe")],
    );
    const screenshot = path.resolve(
      ".cache/windows-acceptance/packaged-home.png",
    );
    mkdirSync(path.dirname(screenshot), { recursive: true });
    await page.getByText(modelPath ? "本地模型已下载" : "本地模型待下载", {exact:true}).waitFor();
    await page.screenshot({ path: screenshot, animations: "disabled", scale: "css" });
    console.log(
      "PASS packaged app starts with isolated data and bundled helper ready",
    );
    if (modelPath) {
      await page.getByRole("button", {name: "试说一句话"}).click();
      const recorder = app.windows().find((win) => win.url().includes("/recorder/"));
      const length = Math.ceil(statSync(wavPath).size / 32000) + 1;
      const clock = [Math.floor(length / 60), length % 60].map(n => String(n).padStart(2, "0")).join(":");
      await expect(recorder.getByRole("status")).toContainText("录音 " + clock, {timeout: (length+15)*1000});
      await page.getByRole("button", {name: "结束试说"}).click();
      await expect(page.getByLabel("试说结果")).toHaveValue(new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), {timeout: 45000});
      assert.deepEqual(await page.evaluate(() => window.micmoreSettings.listHistory()), []);
      await page.screenshot({path:path.join(path.dirname(screenshot),"packaged-practice.png"), animations:"disabled", scale:"css"});
      console.log("PASS real local model transcribed the fixture and practice history stayed empty");
    }
    if (llmPath) {
      const result = await page.evaluate((llmLocalModelId) =>
        window.micmoreSettings.testLLM({ llmBackend: "local", llmLocalModelId }), llmId);
      assert.equal(result.ok, true, result.msg);
      console.log("PASS packaged CPU runtime loaded the local GGUF model");
    }
  } finally {
    await app.close();
    for (const file of fixtures) unlinkSync(file);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
