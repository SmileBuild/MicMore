import { Link } from "react-router-dom";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, CalendarPlus, Download, Trash2 } from "lucide-react";
import {
  Button,
  Card,
  ConfirmDialog,
  Field,
  Select,
} from "../../shared/ui";
import { useSettings } from "../store";
import type { MemoEntry } from "../../shared/micmore";
import { api, errorText, useTask, Heading, TaskMessage } from "./shared";

const TYPE_LABELS: Record<MemoEntry["type"], string> = {
  todo: "待办",
  event: "日程",
  note: "笔记",
};

// 随口记：不需要光标，说一句就记下。记录只保存在这台设备上，与历史记录分开。
export function MemoPage() {
  const { config } = useSettings();
  const task = useTask();
  const [entries, setEntries] = useState<MemoEntry[]>([]);
  const [kind, setKind] = useState("all");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const refresh = useCallback(async () => {
    setEntries(await api().listMemos());
  }, []);
  useEffect(() => {
    void refresh().catch((error) => task.setMessage(errorText(error)));
    return api().onMemosChanged(() => {
      void refresh().catch(() => {});
    });
  }, [refresh]);
  const filtered = entries.filter(
    (entry) =>
      (kind === "all" || entry.type === kind) &&
      `${entry.title} ${entry.content} ${entry.tags.join(" ")}`
        .toLocaleLowerCase()
        .includes(search.toLocaleLowerCase()),
  );
  return (
    <>
      <Heading
        title="随口记"
        description="想到就说。自动整理成待办、日程或笔记，只保存在这台设备上。"
      />
      <Card title="使用方式">
        <p>
          按随口记快捷键说一句话，不需要光标。已配置 AI
          时自动提炼标题、时间和标签；没有 AI 时按原文保存。
          {config!.memoEnabled ? "当前已开启。" : "当前未开启。"}
        </p>
        <Link className="text-link" to="/features">
          在“功能”页开启随口记并设置快捷键
          <ArrowRight size={14} />
        </Link>
      </Card>
      <div className="history-toolbar">
        <Field
          label="搜索记录"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索标题、内容或标签"
        />
        <Select
          label="类型"
          value={kind}
          onChange={setKind}
          options={[
            { value: "all", label: "全部" },
            { value: "todo", label: "待办" },
            { value: "event", label: "日程" },
            { value: "note", label: "笔记" },
          ]}
        />
      </div>
      <div className="actions">
        <Button
          disabled={!entries.length}
          onClick={() =>
            void task.run(() => api().exportMemos({ format: "markdown" }))
          }
        >
          <Download size={15} />
          导出 Markdown
        </Button>
        <ConfirmDialog
          title="清空全部随口记？"
          description="这会删除本机保存的全部记录，无法恢复。"
          onConfirm={() => void task.run(() => api().clearMemos())}
        >
          <Button variant="danger" disabled={!entries.length}>
            清空
          </Button>
        </ConfirmDialog>
      </div>
      <TaskMessage message={task.message} />
      {filtered.map((entry) => (
        <Card
          key={entry.id}
          title={entry.title}
          description={[
            TYPE_LABELS[entry.type],
            entry.due && entry.due.replace("T", " "),
            ...entry.tags.map((tag) => `#${tag}`),
            new Date(entry.createdAt).toLocaleString(),
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          {entry.type === "todo" && (
            <label className="memo-done">
              <input
                type="checkbox"
                checked={entry.done}
                onChange={(event) =>
                  void task.run(() =>
                    api().updateMemo(entry.id, { done: event.target.checked }),
                  )
                }
              />
              已完成
            </label>
          )}
          {entry.content !== entry.title && (
            <p className={`history-text${entry.done ? " memo-finished" : ""}`}>
              {entry.content}
            </p>
          )}
          {editing === entry.id && (
            <div className="field">
              <Field
                label="标题"
                value={title}
                maxLength={120}
                onChange={(event) => setTitle(event.target.value)}
              />
              <label htmlFor="memo-editor">内容</label>
              <textarea
                id="memo-editor"
                value={content}
                onChange={(event) => setContent(event.target.value)}
                rows={4}
              />
              <div className="actions">
                <Button
                  onClick={() =>
                    void task.run(async () => {
                      const result = await api().updateMemo(entry.id, {
                        title,
                        content,
                      });
                      if (result.ok) setEditing(null);
                      return result;
                    })
                  }
                >
                  保存这条记录
                </Button>
                <Button onClick={() => setEditing(null)}>取消</Button>
              </div>
            </div>
          )}
          <div className="actions">
            <Button
              onClick={() => {
                setEditing(entry.id);
                setTitle(entry.title);
                setContent(entry.content);
              }}
            >
              编辑
            </Button>
            {entry.due && (
              <Button
                onClick={() =>
                  void task.run(() =>
                    api().exportMemos({ format: "ics", id: entry.id }),
                  )
                }
              >
                <CalendarPlus size={15} />
                导出到日历
              </Button>
            )}
            <Button
              aria-label={`删除 ${entry.title}`}
              onClick={() => void task.run(() => api().deleteMemo(entry.id))}
            >
              <Trash2 size={15} />
            </Button>
          </div>
        </Card>
      ))}
      {!filtered.length && (
        <p className="empty-copy">
          {entries.length
            ? "没有匹配的记录"
            : config!.memoEnabled
              ? "还没有记录。按随口记快捷键，说出你想记下的事。"
              : "随口记尚未开启。在“功能”页开启后，按快捷键说一句话就能记下来。"}
        </p>
      )}
    </>
  );
}
