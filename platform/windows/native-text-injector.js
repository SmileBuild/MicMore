"use strict";
class NativeTextInjector {
  constructor(client) {
    this.client = client;
  }
  async captureTarget({ includeProcessName = false, signal, snapshot } = {}) {
    if (signal?.aborted) return null;
    const nativeInstance = this.client.instance;
    const target = snapshot || (await this.client.request("target"));
    if (!target?.hwnd || target.hwnd === "0") return null;
    if (includeProcessName)
      target.processName = await this.client
        .request("process-name", target.pid)
        .catch(() => "");
    if (signal?.aborted || nativeInstance !== this.client.instance) return null;
    return { ...target, nativeInstance, capturedAt: Date.now() };
  }
  async captureSelection(target) {
    if (target.nativeInstance !== this.client.instance)
      throw new Error("原生输入服务已重启");
    return this.client.request("selection", target.hwnd, target.pid);
  }
  // 只读取、不持有：供“问一下”作为上下文，允许只读文本；不返回可用于替换的令牌。
  async readSelection(target) {
    if (target.nativeInstance !== this.client.instance)
      throw new Error("原生输入服务已重启");
    const result = await this.client.request(
      "selection-read",
      target.hwnd,
      target.pid,
    );
    return { text: String(result?.text || ""), readOnly: result?.readOnly !== false };
  }
  // 窗口可见边框的物理像素矩形，用于整屏截图后的裁剪。
  async windowRect(target) {
    if (target.nativeInstance !== this.client.instance) return null;
    const rect = await this.client.request("window-rect", target.hwnd, target.pid);
    const values = ["x", "y", "width", "height"].map((key) => Number(rect?.[key]));
    if (!values.every(Number.isFinite) || values[2] <= 0 || values[3] <= 0)
      return null;
    return { x: values[0], y: values[1], width: values[2], height: values[3] };
  }
  async releaseTarget(target) {
    if (
      target?.selectionToken &&
      target.nativeInstance === this.client.instance
    )
      await this.client
        .request("selection-clear", target.selectionToken)
        .catch(() => {});
  }
  async paste(target) {
    if (
      target.nativeInstance !== undefined &&
      target.nativeInstance !== this.client.instance
    )
      return false;
    try {
      await this.client.request(
        "paste",
        target.hwnd,
        target.pid,
        target.selectionToken || "0",
      );
      return true;
    } catch {
      return false;
    }
  }
  async undo(target) {
    try {
      await this.client.request("undo", target.hwnd, target.pid);
      return true;
    } catch {
      return false;
    }
  }
}
module.exports = { NativeTextInjector };
