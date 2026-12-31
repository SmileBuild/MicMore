"use strict";
const { EventEmitter } = require("events");
const { spawn } = require("child_process");
const { StringDecoder } = require("string_decoder");

const PROTOCOL_VERSION = 2;

class WindowsNativeClient extends EventEmitter {
  constructor({ executable, spawnImpl = spawn, timeoutMs = 4000 } = {}) {
    super();
    this.executable = executable;
    this.spawnImpl = spawnImpl;
    this.timeoutMs = timeoutMs;
    this.child = null;
    this.pending = new Map();
    this.sequence = 0;
    this.instance = 0;
    this.ready = false;
    this.starting = null;
  }
  start() {
    if (this.ready) return Promise.resolve();
    if (this.starting) return this.starting;
    this.starting = new Promise((resolve, reject) => {
      let child;
      try {
        child = this.spawnImpl(this.executable, [], {
          windowsHide: true,
          stdio: ["pipe", "pipe", "ignore"],
        });
      } catch (error) {
        reject(error);
        return;
      }
      this.child = child;
      this.instance += 1;
      let buffer = "";
      let settled = false;
      const decoder = new StringDecoder("utf8");
      const timer = setTimeout(
        () => fail(new Error("原生输入服务启动超时")),
        this.timeoutMs,
      );
      const fail = (error) => {
        if (this.child !== child) return;
        this.child = null;
        this.ready = false;
        clearTimeout(timer);
        clearInterval(this.heartbeat);
        for (const job of this.pending.values()) {
          clearTimeout(job.timer);
          job.reject(error);
        }
        this.pending.clear();
        try {
          child.kill();
        } catch {}
        if (!settled) {
          settled = true;
          reject(error);
        }
        this.emit("fault", error);
      };
      this.cancelStart = () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(new Error("输入服务已停止"));
        }
      };
      child.once("error", fail);
      child.once("close", () => fail(new Error("原生输入服务已退出")));
      child.stdin?.on("error", fail);
      child.stdout.on("data", (chunk) => {
        if (this.child !== child) return;
        buffer += decoder.write(chunk);
        if (buffer.length > 262144)
          return fail(new Error("原生输入协议超出限制"));
        let end;
        while ((end = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          let event;
          try {
            event = JSON.parse(line);
          } catch {
            return fail(new Error("原生输入协议无效"));
          }
          if (!event || typeof event !== "object")
            return fail(new Error("原生输入协议无效"));
          if (event.event === "ready") {
            if (this.ready) return fail(new Error("原生输入服务重复握手"));
            // 协议 2：最多 12 个绑定，新增 selection-read 与 window-rect。
            if (event.version !== PROTOCOL_VERSION)
              return fail(
                new Error("原生输入协议版本不兼容，请重新构建 helper"),
              );
            this.ready = true;
            clearTimeout(timer);
            this.heartbeat = setInterval(() => {
              if (this.child === child) child.stdin.write("0\tping\n");
            }, 1000);
            this.heartbeat.unref?.();
            settled = true;
            resolve();
          } else if (event.id) {
            const job = this.pending.get(event.id);
            if (!job) continue;
            this.pending.delete(event.id);
            clearTimeout(job.timer);
            if (event.ok) job.resolve(event.result);
            else
              job.reject(
                new Error("系统无法完成该操作，目标可能已改变或不支持"),
              );
          } else if (
            ["action", "capture", "capture-ended"].includes(event.event)
          )
            this.emit(event.event, event);
        }
      });
    }).finally(() => {
      this.starting = null;
    });
    return this.starting;
  }
  request(command, ...args) {
    if (!this.ready || !this.child)
      return Promise.reject(new Error("原生输入服务未就绪"));
    if ([command, ...args].some((value) => /[\r\n\t]/.test(String(value))))
      return Promise.reject(new Error("无效的原生输入参数"));
    const id = String(++this.sequence);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("原生输入操作超时"));
        this.child?.kill();
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write([id, command, ...args].join("\t") + "\n");
    });
  }
  stop() {
    this.cancelStart?.();
    const child = this.child;
    this.child = null;
    this.ready = false;
    clearInterval(this.heartbeat);
    for (const job of this.pending.values()) {
      clearTimeout(job.timer);
      job.reject(new Error("输入服务已停止"));
    }
    this.pending.clear();
    try {
      child?.kill();
    } catch {}
  }
}
module.exports = { WindowsNativeClient, PROTOCOL_VERSION };
