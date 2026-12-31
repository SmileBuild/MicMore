import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, Card, Field } from "../../shared/ui";
import { useSettings } from "../store";

const MAX_SNIPPETS = 100;
// 与 core/voice-snippets.js 的口令比较规则一致：忽略大小写、标点、符号与空白。
const snippetKey = (value: string) =>
  value.toLocaleLowerCase().replace(/[\p{P}\p{S}\s]/gu, "");

// 语音快捷短语：整句等于口令时，原样输出预设内容。完全离线，不经过 AI。
export function SnippetsSection() {
  const { config, patch } = useSettings();
  const [trigger, setTrigger] = useState("");
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const snippets = config!.snippets;
  function reset() {
    setTrigger("");
    setText("");
    setEditing(null);
  }
  function save() {
    const key = snippetKey(trigger);
    if (key.length < 2) {
      setMessage("口令至少两个字");
      return;
    }
    const others = snippets.filter((row) => row.trigger !== editing);
    if (others.some((row) => snippetKey(row.trigger) === key)) {
      setMessage("这个口令已经存在");
      return;
    }
    if (others.length >= MAX_SNIPPETS) {
      setMessage(`最多保存 ${MAX_SNIPPETS} 条快捷短语`);
      return;
    }
    patch({ snippets: [...others, { trigger: trigger.trim(), text }] });
    setMessage("");
    reset();
  }
  return (
    <>
      <Card
        title="快捷短语"
        description="说出口令，直接输出预设内容，例如说“我的邮箱”输出邮箱地址。只有整句等于口令时才触发；完全离线，不经过 AI 润色。"
      >
        <Field
          label="口令"
          placeholder="例如：我的邮箱"
          value={trigger}
          maxLength={40}
          onChange={(event) => setTrigger(event.target.value)}
        />
        <div className="field">
          <label htmlFor="snippet-text">展开内容</label>
          <textarea
            id="snippet-text"
            value={text}
            maxLength={4000}
            rows={3}
            placeholder="可以是多行，例如邮件签名或周报模板"
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <div className="actions">
          <Button onClick={save} disabled={!trigger.trim() || !text.trim()}>
            <Plus size={15} />
            {editing ? "更新短语" : "添加短语"}
          </Button>
          {editing && <Button onClick={reset}>取消编辑</Button>}
        </div>
        <p className="task-message" role="status">
          {message}
        </p>
      </Card>
      <Card title={`我的短语 · ${snippets.length}/${MAX_SNIPPETS}`}>
        <div className="list">
          {snippets.map((row) => (
            <div className="list-row" key={row.trigger}>
              <div>
                <strong>{row.trigger}</strong>
                <p>{row.text.split("\n")[0].slice(0, 60)}</p>
              </div>
              <Button
                aria-label={`编辑短语 ${row.trigger}`}
                onClick={() => {
                  setEditing(row.trigger);
                  setTrigger(row.trigger);
                  setText(row.text);
                  setMessage("");
                }}
              >
                编辑
              </Button>
              <Button
                aria-label={`删除短语 ${row.trigger}`}
                onClick={() =>
                  patch({ snippets: snippets.filter((item) => item !== row) })
                }
              >
                <Trash2 size={15} />
              </Button>
            </div>
          ))}
          {!snippets.length && (
            <p className="empty-copy">还没有快捷短语，先添加一条常用内容。</p>
          )}
        </div>
      </Card>
    </>
  );
}
