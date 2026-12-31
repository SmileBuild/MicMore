import { describe, it, expect, vi } from "vitest";
import { createSettingsStore } from "../../src/settings/store";
import type {
  AppConfig,
  MicMoreSettingsApi,
  ConfigSetResult,
} from "../../src/shared/micmore";
import defaults from "../../core/config.js";

const config = (): AppConfig =>
  structuredClone(defaults.DEFAULT_CONFIG) as AppConfig;
function setup(setConfig: MicMoreSettingsApi["setConfig"]) {
  const bridge = {
    getConfig: async () => ({ config: config(), revision: 0 }),
    setConfig,
  } as MicMoreSettingsApi;
  return createSettingsStore(() => bridge);
}
describe("配置草稿与主进程同步", () => {
  it("快捷键响应中的派生字段也同步到首页状态", async () => {
    const bindings = [
      { action: "dictate", shortcut: "F4", mode: "hold", enabled: true },
    ] as const;
    const store = setup(async () => ({
      revision: 1,
      applied: {
        shortcutBindings: [...bindings],
        shortcut: "F4",
        recordingMode: "push-to-talk",
      },
    }));
    await store.getState().load();
    store.getState().patch({ shortcutBindings: [...bindings] });
    await store.getState().save();
    expect(store.getState().config).toMatchObject({
      shortcut: "F4",
      recordingMode: "push-to-talk",
    });
  });
  it("保存失败保留草稿与旧基线，允许重试", async () => {
    const write = vi
      .fn()
      .mockRejectedValueOnce(new Error("快捷键不可用"))
      .mockResolvedValue({ applied: { autoPaste: false }, revision: 1 });
    const store = setup(write);
    await store.getState().load();
    store.getState().patch({ autoPaste: false });
    expect(await store.getState().save()).toBe(false);
    expect(store.getState().config?.autoPaste).toBe(false);
    expect(store.getState().baseline?.autoPaste).toBe(true);
    expect(await store.getState().save()).toBe(true);
    expect(store.getState().baseline?.autoPaste).toBe(false);
  });
  it("迟到的保存响应不覆盖新编辑", async () => {
    let finish!: (value: ConfigSetResult) => void;
    const store = setup(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await store.getState().load();
    store.getState().patch({ language: "en" });
    const saving = store.getState().save();
    await Promise.resolve();
    store.getState().patch({ language: "ja" });
    finish({ applied: { language: "en" }, revision: 1 });
    await saving;
    expect(store.getState().config?.language).toBe("ja");
    expect(store.getState().baseline?.language).toBe("en");
  });
  it("外部修改合并干净字段，但保留本地脏字段", async () => {
    const store = setup(vi.fn());
    await store.getState().load();
    store.getState().patch({ language: "ja" });
    store.getState().applyExternal({
      revision: 1,
      source: "tray",
      patch: { language: "en", autoPaste: false },
    });
    expect(store.getState().config).toMatchObject({
      language: "ja",
      autoPaste: false,
    });
    expect(store.getState().baseline?.language).toBe("en");
  });
  it("加载失败不显示可保存的默认配置", async () => {
    const store = createSettingsStore(
      () =>
        ({
          getConfig: async () => {
            throw new Error("磁盘错误");
          },
        }) as unknown as MicMoreSettingsApi,
    );
    await store.getState().load();
    expect(store.getState().config).toBeNull();
    expect(await store.getState().save()).toBe(false);
  });
});
