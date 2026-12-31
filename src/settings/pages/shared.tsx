import { useCallback, useEffect, useRef, useState } from "react";
import type { ShortcutStatus } from "../../shared/micmore";

export const api = () => window.micmoreSettings;
export const languages = [
  { value: "en", label: "英语" },
  { value: "zh", label: "中文" },
  { value: "ja", label: "日语" },
  { value: "ko", label: "韩语" },
  { value: "fr", label: "法语" },
  { value: "de", label: "德语" },
  { value: "es", label: "西班牙语" },
];
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
export function useTask() {
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );
  const [message, setMessage] = useState("");
  const run = async (operation: () => Promise<unknown>) => {
    if (locked.current) return false;
    locked.current = true;
    const current = generation.current;
    setBusy(true);
    setMessage("");
    try {
      const result = (await operation()) as
        | {
            ok?: boolean;
            canceled?: boolean;
            error?: string;
            message?: string;
            msg?: string;
          }
        | undefined;
      if (result?.canceled) return false;
      if (result?.ok === false)
        throw new Error(
          result.error || result.message || result.msg || "操作未完成",
        );
      if (current === generation.current)
        setMessage(result?.message || result?.msg || "已完成");
      return true;
    } catch (error) {
      if (current === generation.current) setMessage(errorText(error));
      return false;
    } finally {
      if (current === generation.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  };
  const reset = useCallback(() => {
    generation.current += 1;
    locked.current = false;
    setBusy(false);
    setMessage("");
  }, []);
  return { busy, message, run, setMessage, reset };
}
export function Heading({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <header className="page-heading">
      <h1>{title}</h1>
      <p>{description}</p>
    </header>
  );
}
export function TaskMessage({ message }: { message: string }) {
  return message ? (
    <p className="task-message" role="status">
      {message}
    </p>
  ) : null;
}
export function useShortcutStatus() {
  const [status, setStatus] = useState<ShortcutStatus>({
    phase: "starting",
    backend: "",
    effective: "",
    message: "正在读取快捷键状态",
    tested: false,
  });
  useEffect(() => {
    let alive = true;
    const off = api().onShortcutStatus(setStatus);
    api()
      .getShortcutStatus()
      .then((value) => {
        if (alive) setStatus(value);
      })
      .catch((error) => {
        if (alive)
          setStatus((current) => ({
            ...current,
            phase: "failed",
            message: errorText(error),
          }));
      });
    return () => {
      alive = false;
      off();
    };
  }, []);
  return status;
}
