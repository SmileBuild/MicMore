import { useState } from "react";
import { Download, Plus, Trash2, Upload } from "lucide-react";
import { Button, Card, Field } from "../../shared/ui";
import { useSettings } from "../store";
import { api, useTask, Heading, TaskMessage } from "./shared";
import { SnippetsSection } from "./SnippetsSection";

export function DictionaryPage() {
  const { config, patch } = useSettings();
  const [search, setSearch] = useState("");
  const [word, setWord] = useState("");
  const [aliases, setAliases] = useState("");
  const [editingWord, setEditingWord] = useState<string | null>(null);
  const task = useTask();
  const dictionary = config!.dictionary;
  const filtered = dictionary.filter((row) =>
    `${row.word} ${row.aliases.join(" ")}`
      .toLocaleLowerCase()
      .includes(search.toLocaleLowerCase()),
  );
  function add() {
    const next = word.trim();
    if (!next) return;
    if (
      dictionary.some(
        (row) =>
          row.word !== editingWord &&
          row.word.toLowerCase() === next.toLowerCase(),
      )
    ) {
      task.setMessage("这个词已经存在");
      return;
    }
    if (!editingWord && dictionary.length >= 200) {
      task.setMessage("最多保存 200 个词");
      return;
    }
    patch({
      dictionary: [
        ...dictionary.filter((row) => row.word !== editingWord),
        {
          word: next,
          aliases: aliases
            .split(/[,，\n]/)
            .map((value) => value.trim())
            .filter(Boolean),
        },
      ],
    });
    setWord("");
    setAliases("");
    setEditingWord(null);
  }
  return (
    <>
      <Heading
        title="个人词典"
        description="人名、项目名、专业术语。让每一个重要的词都有正确写法。"
      />
      <Card
        title="添加词条"
        description="显式别名可离线替换；只填写标准词时，语义纠错需要启用 AI 润色。"
      >
        <div className="form-grid">
          <Field
            label="标准写法"
            placeholder="例如：MicMore"
            value={word}
            maxLength={80}
            onChange={(event) => setWord(event.target.value)}
          />
          <Field
            label="常见误写或别名"
            placeholder="多个别名用逗号分隔"
            value={aliases}
            onChange={(event) => setAliases(event.target.value)}
          />
        </div>
        <Button onClick={add} disabled={!word.trim()}>
          <Plus size={15} />
          {editingWord ? "更新词条" : "添加词条"}
        </Button>
        {editingWord && (
          <Button
            onClick={() => {
              setEditingWord(null);
              setWord("");
              setAliases("");
            }}
          >
            取消编辑
          </Button>
        )}
      </Card>
      <Card
        title={`我的词汇 · ${dictionary.length}/200`}
        action={
          <div className="actions">
            <Button
              disabled={task.busy}
              onClick={() => void task.run(() => api().importDictionary())}
            >
              <Upload size={14} />
              导入
            </Button>
            <Button
              disabled={task.busy}
              onClick={() =>
                void task.run(() => api().exportData("dictionary"))
              }
            >
              <Download size={14} />
              导出已保存词典
            </Button>
          </div>
        }
      >
        <Field
          label="搜索词汇"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索标准写法或别名"
        />
        <div className="list">
          {filtered.map((row) => (
            <div className="list-row" key={row.word}>
              <div>
                <strong>{row.word}</strong>
                <p>{row.aliases.join("、") || "标准词 · AI 润色时采用"}</p>
              </div>
              <Button
                aria-label={`编辑 ${row.word}`}
                onClick={() => {
                  setEditingWord(row.word);
                  setWord(row.word);
                  setAliases(row.aliases.join(", "));
                }}
              >
                编辑
              </Button>
              <Button
                aria-label={`删除 ${row.word}`}
                onClick={() =>
                  patch({
                    dictionary: dictionary.filter((item) => item !== row),
                  })
                }
              >
                <Trash2 size={15} />
              </Button>
            </div>
          ))}
          {!filtered.length && (
            <p className="empty-copy">
              {search ? "没有匹配的词条" : "还没有词条，先添加一个常用词。"}
            </p>
          )}
        </div>
      </Card>
      <TaskMessage message={task.message} />
      <SnippetsSection />
    </>
  );
}
