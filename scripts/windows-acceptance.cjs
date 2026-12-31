"use strict";
// Runs only against a dedicated WPF text box; never paste into another app.
const { spawn } = require("node:child_process");
const { mkdtempSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { WindowsNativeClient } = require("../platform/windows/native-client");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  if (process.platform !== "win32")
    throw new Error("Run this script with Windows Node.js");
  const manual = process.argv.includes("--manual");
  const commandFile = path.join(
    mkdtempSync(path.join(tmpdir(), "micmore-input-fixture-")),
    "command.json",
  );
  const client = new WindowsNativeClient({
    executable: path.resolve(
      __dirname,
      "../resources/native/micmore-native.exe",
    ),
  });
  const jobs = new Map();
  let sequence = 0;
  let fixture;
  let result;
  let timeout;
  function command(action, values = {}) {
    const id = String(++sequence);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        jobs.delete(id);
        reject(new Error(`fixture timeout: ${action}`));
      }, 4000);
      jobs.set(id, { resolve, reject, timer });
      writeFileSync(commandFile, JSON.stringify({ id, action, ...values }));
    });
  }
  try {
    await client.start();
    await client.request("configure", "dictate:135:0:0");
    const ready = new Promise((resolve, reject) => {
      timeout = setTimeout(
        () => reject(new Error("Test window did not open")),
        10000,
      );
      fixture = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-STA",
          "-WindowStyle",
          "Hidden",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          path.join(__dirname, "windows-acceptance-window.ps1"),
          "-CommandFile",
          commandFile,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let buffer = "";
      fixture.stdout.setEncoding("utf8");
      fixture.stdout.on("data", (chunk) => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, end).trim();
          buffer = buffer.slice(end + 1);
          let event;
          try {
            event = JSON.parse(line);
          } catch {
            continue;
          }
          if (event.event === "ready") {
            clearTimeout(timeout);
            resolve(event);
          }
          if (event.event === "response") {
            const job = jobs.get(event.id);
            if (job) {
              jobs.delete(event.id);
              clearTimeout(job.timer);
              if (event.ok) job.resolve(event);
              else job.reject(new Error("Test window command failed"));
            }
          }
          if (event.event === "window-key" && manual)
            console.log(JSON.stringify(event));
        }
      });
      fixture.stderr.on("data", (data) => process.stderr.write(data));
      fixture.on("error", reject);
    });
    const target = await ready;
    assert.equal(target.pid, String(fixture.pid), "Unexpected fixture process");
    await command("focus");
    const deadline = Date.now() + (process.argv.includes("--wait-focus") ? 120000 : 15000);
    let foreground;
    do {
      await pause(250);
      foreground = await client.request("target");
      if (foreground.hwnd === target.hwnd && foreground.pid === target.pid) break;
    } while (Date.now() < deadline);
    assert.equal(
      foreground.hwnd,
      target.hwnd,
      "Only the dedicated test window may be targeted",
    );
    assert.equal(foreground.pid, target.pid, "Only the fixture process may receive input");
    await command("select", { start: 0, length: 5 });
    let selection = await client.request("selection", target.hwnd, target.pid);
    assert.equal(selection.text, "alpha");
    await command("clipboard", { text: "delta" });
    await client.request("paste", target.hwnd, target.pid, selection.token);
    await pause(200);
    assert.equal((await command("snapshot")).text, "delta bravo charlie");
    console.log("PASS UIA capture and confirmed replacement");
    await command("text", { text: "alpha bravo charlie" });
    selection = await client.request("selection", target.hwnd, target.pid);
    await command("select", { start: 6, length: 5 });
    await assert.rejects(
      client.request("paste", target.hwnd, target.pid, selection.token),
    );
    assert.equal((await command("snapshot")).text, "alpha bravo charlie");
    console.log("PASS changed selection rejects replacement");
    await command("readonly", { value: true });
    await assert.rejects(client.request("selection", target.hwnd, target.pid));
    // “问一下”只读取文字作为上下文：只读选区可读，但不返回可用于替换的令牌。
    await command("select", { start: 6, length: 5 });
    const readOnly = await client.request(
      "selection-read",
      target.hwnd,
      target.pid,
    );
    assert.equal(readOnly.text, "bravo");
    assert.equal(readOnly.readOnly, true);
    assert.equal("token" in readOnly, false);
    await command("readonly", { value: false });
    const writable = await client.request(
      "selection-read",
      target.hwnd,
      target.pid,
    );
    assert.equal(writable.readOnly, false);
    // 读取不影响编辑持有的选区令牌。
    await client.request("selection-clear", selection.token);
    console.log("PASS readonly selection rejected for edit, readable for ask");
    const rect = await client.request("window-rect", target.hwnd, target.pid);
    assert.ok(rect.width > 0 && rect.height > 0);
    console.log("PASS window rect reported");
    result = { automated: "passed", manual: "not-run" };
    if (manual) {
      const counts = { dictate: 0, translate: 0, edit: 0 };
      client.on("action", (event) => {
        if (event.action in counts) counts[event.action]++;
        console.log(
          JSON.stringify({
            event: "action",
            action: event.action,
            phase: event.phase,
            counts,
          }),
        );
      });
      await client.request(
        "configure",
        "dictate:165:0:0,translate:161:16:0,edit:32:16:0",
      );
      await command("status", {
        message:
          "Physical keyboard: tap RIGHT Alt twice; then RIGHT Alt + RIGHT Shift; then RIGHT Alt + Space. Finally LEFT Alt and ordinary Space.",
        status:
          "Only shortcut events are counted. No recording or AI runs. Close this window when finished. Test ends after 3 minutes.",
      });
      await command("focus");
      console.log("MANUAL_READY");
      let deadline;
      try {
        await Promise.race([
          new Promise((resolve) => fixture.once("exit", resolve)),
          new Promise((resolve) => {
            deadline = setTimeout(resolve, 180000);
          }),
        ]);
      } finally {
        clearTimeout(deadline);
      }
      result.manual = { counts };
    }
    console.log(JSON.stringify({ result }));
  } finally {
    clearTimeout(timeout);
    client.stop();
    if (fixture && fixture.exitCode === null) {
      const closed = new Promise((resolve) => fixture.once("exit", resolve));
      await command("close").catch(() => {});
      await Promise.race([closed, pause(1500)]);
      if (fixture.exitCode === null) fixture.kill();
    }
    for (const job of jobs.values()) clearTimeout(job.timer);
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
