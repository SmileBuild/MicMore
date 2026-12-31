import { create } from "zustand";
import {
  applyExternalPatchState,
  applySaveResponseState,
} from "./lib/config-state.mjs";
import type {
  AppConfig,
  MicMoreSettingsApi,
  ConfigPatch,
  ConfigChangedEvent,
} from "../shared/micmore";

const equal = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
export function createSettingsStore(api: () => MicMoreSettingsApi) {
  let queue: Promise<unknown> = Promise.resolve();
  return create<{
    config: AppConfig | null;
    baseline: AppConfig | null;
    revision: number;
    error: string;
    message: string;
    busy: boolean;
    load: () => Promise<void>;
    patch: (patch: ConfigPatch) => void;
    save: () => Promise<boolean>;
    applyExternal: (event: ConfigChangedEvent) => void;
    notify: (message: string) => void;
  }>((set, get) => ({
    config: null,
    baseline: null,
    revision: 0,
    error: "",
    message: "",
    busy: false,
    notify: (message) => set({ message }),
    load: async () => {
      try {
        const result = await api().getConfig();
        if (get().config) {
          get().applyExternal({
            patch: result.config,
            revision: result.revision,
            source: "reload",
          });
          set({ error: "" });
          return;
        }
        set({
          config: structuredClone(result.config),
          baseline: structuredClone(result.config),
          revision: result.revision,
          error: "",
        });
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) });
      }
    },
    patch: (patch) =>
      set((state) => ({
        config: state.config ? { ...state.config, ...patch } : null,
        message: "",
      })),
    save: () => {
      const operation = async () => {
        const state = get();
        if (!state.config || !state.baseline || state.error) return false;
        const submitted: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(state.config)) {
          if (["securityMode", "configSchemaVersion"].includes(key)) continue;
          if (!equal(value, state.baseline[key as keyof AppConfig]))
            submitted[key] = structuredClone(value);
        }
        if (!Object.keys(submitted).length) {
          set({ message: "没有未保存的修改" });
          return true;
        }
        set({ busy: true, message: "" });
        try {
          const result = await api().setConfig({
            patch: submitted as ConfigPatch,
            baseRevision: get().revision,
          });
          const current = structuredClone(get().config!) as unknown as Record<
            string,
            unknown
          >;
          const baseline = structuredClone(
            get().baseline!,
          ) as unknown as Record<string, unknown>;
          applySaveResponseState({
            submitted,
            sent: submitted,
            applied: result.applied,
            current,
            baseline,
            equals: equal,
            clone: structuredClone,
          });
          applyExternalPatchState({
            patch: Object.fromEntries(
              Object.entries(result.applied).filter(
                ([key]) => !(key in submitted),
              ),
            ),
            current,
            baseline,
            editableKeys: Object.keys(current),
            equals: equal,
            clone: structuredClone,
          });
          set({
            config: current as unknown as AppConfig,
            baseline: baseline as unknown as AppConfig,
            revision: Math.max(get().revision, result.revision),
            message: "已保存",
            busy: false,
          });
          return true;
        } catch (error) {
          set({
            message: `保存失败：${error instanceof Error ? error.message : error}`,
            busy: false,
          });
          return false;
        }
      };
      const result = queue.then(operation, operation);
      queue = result;
      return result;
    },
    applyExternal: (event) => {
      if (!get().config || !get().baseline) return;
      if (event.revision < get().revision) return;
      if (event.source === "settings") {
        set({ revision: event.revision });
        return;
      }
      const current = structuredClone(get().config!) as unknown as Record<
        string,
        unknown
      >;
      const baseline = structuredClone(get().baseline!) as unknown as Record<
        string,
        unknown
      >;
      const { conflict } = applyExternalPatchState({
        patch: event.patch,
        current,
        baseline,
        editableKeys: Object.keys(current),
        equals: equal,
        clone: structuredClone,
      });
      set({
        config: current as unknown as AppConfig,
        baseline: baseline as unknown as AppConfig,
        revision: event.revision,
        ...(conflict ? { message: "外部设置已更新，未保存草稿已保留" } : {}),
      });
    },
  }));
}
export const useSettings = createSettingsStore(() => window.micmoreSettings);
