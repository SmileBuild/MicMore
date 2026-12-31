"use strict";
const { EventEmitter } = require("events");
const {
  ACTIONS,
  normalizeBindings,
  serializeBindings,
} = require("./shortcut-bindings");

class ShortcutService extends EventEmitter {
  constructor({
    native,
    shortcuts,
    platform = process.platform,
    onAction,
    onFault = () => {},
  }) {
    super();
    this.native = native;
    this.shortcuts = shortcuts;
    this.platform = platform;
    this.onAction = onAction;
    this.onFault = onFault;
    this.bindings = [];
    this.registered = [];
    this.queue = Promise.resolve();
    this.captureTimer = null;
    this.disposed = false;
    this.restarts = 0;
    this.status = {
      phase: "starting",
      backend: "",
      effective: "",
      message: "",
      tested: false,
    };
    native?.on("action", (event) => {
      if (
        !ACTIONS.includes(event.action) ||
        !["start", "stop", "toggle"].includes(event.phase)
      )
        return;
      this.setStatus({ tested: true });
      this.onAction(event);
    });
    native?.on("capture", (event) => this.emit("capture", event));
    native?.on("capture-ended", () => {
      this.emit("capture-ended");
    });
    native?.on("fault", () => {
      if (this.disposed) return;
      this.onFault();
      this.setStatus({
        phase: "failed",
        tested: false,
        message: "原生输入服务中断，正在恢复",
      });
      clearTimeout(this.restartTimer);
      this.restartTimer = setTimeout(
        () => {
          if (!this.disposed)
            void this.apply(this.bindings, { allowFallback: true }).catch(
              () => {},
            );
        },
        Math.min(1000 * ++this.restarts, 3000),
      );
    });
  }
  setStatus(patch) {
    this.status = { ...this.status, ...patch };
    this.emit("status", this.status);
  }
  apply(bindings, { allowFallback = false } = {}) {
    const next = normalizeBindings(bindings);
    const run = this.queue.then(async () => {
      if (this.disposed) throw new Error("快捷键服务已关闭");
      this.setStatus({ phase: "starting", tested: false });
      const old = this.bindings;
      try {
        if (this.platform === "win32") {
          if (this.restarts > 2 && allowFallback)
            throw new Error("原生输入服务多次退出");
          await this.native.start();
          await this.native.request("configure", serializeBindings(next));
          for (const shortcut of this.registered)
            this.shortcuts.unregister(shortcut);
          this.registered = [];
          this.setStatus({
            backend: "win32",
            phase: "ready",
            message: "原生监听已就绪，请按键测试",
            effective: next.find((b) => b.action === "dictate").shortcut,
          });
        } else {
          if (
            next.some(
              (b) =>
                b.enabled &&
                (b.mode === "hold" || /Right|Left/.test(b.shortcut)),
            )
          )
            throw new Error("当前平台支持标准组合键与按键切换");
          this.registerStandard(next);
          this.setStatus({
            backend: "electron",
            phase: "ready",
            message: "标准快捷键已注册",
            effective: next.find((b) => b.action === "dictate").shortcut,
          });
        }
        this.bindings = next;
        return this.status;
      } catch (error) {
        if (allowFallback) {
          this.native?.stop();
          try {
            this.registerStandard([
              {
                action: "dictate",
                shortcut: "F2",
                mode: "toggle",
                enabled: true,
              },
            ]);
            this.bindings = next;
            this.setStatus({
              backend: "electron",
              phase: "degraded",
              effective: "F2",
              message: "原生监听不可用，当前使用 F2 按键切换",
            });
            return this.status;
          } catch {}
        }
        if (old.length && this.native?.ready)
          await this.native
            .request("configure", serializeBindings(old))
            .catch(() => {});
        this.setStatus({
          phase:
            this.native?.ready || this.registered.length ? "ready" : "failed",
          message: error.message,
        });
        throw error;
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }
  registerStandard(bindings) {
    const next = bindings.filter((b) => b.enabled).map((b) => b.shortcut);
    const additions = [];
    try {
      for (const b of bindings.filter((b) => b.enabled)) {
        if (this.registered.includes(b.shortcut)) continue;
        if (
          !this.shortcuts.register(b.shortcut, () => {
            const binding =
              this.bindings.find(
                (current) => current.enabled && current.shortcut === b.shortcut,
              ) || b;
            this.setStatus({ tested: true });
            this.onAction({
              action:
                this.status.phase === "degraded" ? "dictate" : binding.action,
              phase: "toggle",
            });
          })
        )
          throw new Error(`快捷键 ${b.shortcut} 已被占用`);
        additions.push(b.shortcut);
      }
    } catch (error) {
      additions.forEach((key) => this.shortcuts.unregister(key));
      throw error;
    }
    this.registered
      .filter((key) => !next.includes(key))
      .forEach((key) => this.shortcuts.unregister(key));
    this.registered = next;
  }
  async capture(enabled) {
    clearTimeout(this.captureTimer);
    if (!this.native?.ready)
      throw new Error(
        "原生按键录制只在 Windows 输入服务就绪时可用，请输入组合键",
      );
    await this.native.request("capture", enabled ? 1 : 0);
    if (enabled)
      this.captureTimer = setTimeout(() => {
        void this.capture(false).catch(() => {});
        this.emit("capture-ended");
      }, 30000);
  }
  async resume() {
    this.onFault();
    this.native?.stop();
    this.restarts = 0;
    if (this.bindings.length)
      await this.apply(this.bindings, { allowFallback: true });
  }
  suspend() {
    this.onFault();
    clearTimeout(this.restartTimer);
    clearTimeout(this.captureTimer);
    this.native?.stop();
    this.setStatus({
      phase: "starting",
      tested: false,
      message: "系统暂停，恢复后重新注册快捷键",
    });
  }
  stop() {
    this.disposed = true;
    clearTimeout(this.restartTimer);
    clearTimeout(this.captureTimer);
    this.native?.stop();
    this.registered.forEach((key) => this.shortcuts.unregister(key));
    this.registered = [];
  }
}
module.exports = { ShortcutService };
