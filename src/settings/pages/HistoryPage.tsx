import { useCallback, useEffect, useState } from "react";
import { Download, Search, Trash2 } from "lucide-react";
import {
  Button,
  Card,
  ConfirmDialog,
  Field,
  Select,
  Toggle,
} from "../../shared/ui";
import { useSettings } from "../store";
import type { HistoryEntry } from "../../shared/micmore";
import { api, errorText, useTask, Heading, TaskMessage } from "./shared";

export function HistoryPage() {
  const { config, patch } = useSettings();
  const task = useTask();
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("all");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const refresh = useCallback(async () => {
    setEntries(await api().listHistory());
  }, []);
  useEffect(() => {
    void refresh().catch((error) => task.setMessage(errorText(error)));
    return api().onHistoryChanged(() => {
      void refresh().catch(() => {});
    });
  }, [refresh]);
  const filtered = entries.filter(
    (entry) =>
      (kind === "all" || (entry.operation || "dictate") === kind) &&
      `${entry.rawText} ${entry.finalText}`
        .toLocaleLowerCase()
        .includes(search.toLocaleLowerCase()),
  );
  return (
    <>
      <Heading
        title="历史记录"
        description="回看、修改和复用你的表达。记录仅保存在这台设备上。"
      />
      <Card title="保存偏好">
        <Toggle
          label="保存本地文字历史"
          description="默认关闭，不保存录音；开启后记录新产生的文字。"
          checked={config!.historyEnabled}
          onChange={(historyEnabled) => patch({ historyEnabled })}
        />
        <div className="form-grid">
          <Select
            label="最多保留"
            value={String(config!.historyLimit)}
            onChange={(value) => patch({ historyLimit: Number(value) })}
            options={[20, 50, 100].map((value) => ({
              value: String(value),
              label: `${value} 条`,
            }))}
          />
          <Select
            label="保留时间"
            value={String(config!.historyRetentionDays)}
            onChange={(value) => patch({ historyRetentionDays: Number(value) })}
            options={[
              { value: "0", label: "按数量保留" },
              ...[7, 30, 90].map((value) => ({
                value: String(value),
                label: `${value} 天`,
              })),
            ]}
          />
        </div>
      </Card>
      <div className="history-toolbar">
        <Field
          label="搜索历史"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索原文或最终文字"
        />
        <Select
          label="任务类型"
          value={kind}
          onChange={setKind}
          options={[
            { value: "all", label: "全部" },
            { value: "dictate", label: "语音输入" },
            { value: "translate", label: "翻译" },
            { value: "edit", label: "语音编辑" },
            { value: "ask", label: "问一下" },
          ]}
        />
      </div>
      <div className="actions">
        <Button
          onClick={() => void task.run(() => api().exportData("history"))}
        >
          <Download size={15} />
          导出
        </Button>
        <ConfirmDialog
          title="清空全部历史？"
          description="这会删除本机保存的文字记录。"
          onConfirm={() => void task.run(() => api().clearHistory())}
        >
          <Button variant="danger" disabled={!entries.length}>
            清空历史
          </Button>
        </ConfirmDialog>
      </div>
      <TaskMessage message={task.message} />
      {filtered.map((entry) => (
        <Card
          key={entry.id}
          title={new Date(entry.createdAt).toLocaleString()}
          description={
            entry.operation === "ask"
              ? "问一下"
              : `${entry.operation === "translate" ? "翻译" : entry.operation === "edit" ? "语音编辑" : "语音输入"} · ${entry.pasteSucceeded ? "已粘贴" : "已复制"}`
          }
        >
          <p className="history-text">{entry.finalText}</p>
          <details>
            <summary>
              {entry.operation === "ask" ? "查看问题" : "查看识别原文"}
            </summary>
            <p className="history-text">{entry.rawText}</p>
          </details>
          {editing === entry.id && (
            <div className="field">
              <label htmlFor="history-editor">编辑结果</label>
              <textarea
                id="history-editor"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                rows={4}
              />
              <div className="actions">
                <Button
                  onClick={() =>
                    void task.run(async () => {
                      const result = await api().updateHistory(entry.id, draft);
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
              onClick={() =>
                void task.run(() => api().copyHistoryText(entry.finalText))
              }
            >
              复制
            </Button>
            <Button
              onClick={() =>
                void task.run(() => api().pasteHistoryText(entry.finalText))
              }
            >
              重贴到保留目标
            </Button>
            <Button
              onClick={() => {
                setEditing(entry.id);
                setDraft(entry.finalText);
              }}
            >
              编辑
            </Button>
            <Button
              aria-label="删除记录"
              onClick={() => void task.run(() => api().deleteHistory(entry.id))}
            >
              <Trash2 size={14} />
            </Button>
          </div>
        </Card>
      ))}
      {!filtered.length && (
        <div className="empty-state">
          <Search size={30} />
          <h2>暂无记录</h2>
          <p>
            {config!.historyEnabled
              ? "完成下一次语音输入后，会显示在这里。"
              : "开启并保存历史偏好后，新输入才会被记录。"}
          </p>
        </div>
      )}
    </>
  );
}
