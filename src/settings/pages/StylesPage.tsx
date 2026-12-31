import { useState } from "react";
import { Trash2, Check } from "lucide-react";
import { Button, Card, Field, Select, Toggle } from "../../shared/ui";
import { useSettings } from "../store";
import type { InputModeDefinition } from "../../shared/micmore";
import modes from "../../../core/input-modes.json";
import { Heading } from "./shared";

export function StylesPage() {
  const { config, patch } = useSettings();
  const [appName, setAppName] = useState("");
  const [appMode, setAppMode] = useState("clean");
  const [name, setName] = useState("");
  const [instruction, setInstruction] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const allModes: InputModeDefinition[] = [...modes, ...config!.customModes];
  return (
    <>
      <Heading
        title="表达风格"
        description="同一个想法，用适合当下的方式表达。"
      />
      <Card title="AI 润色">
        <Toggle
          label="启用智能成文"
          description="需要配置云端 AI，或准备本地润色模型。"
          checked={config!.enablePostProcess}
          onChange={(enablePostProcess) => patch({ enablePostProcess })}
        />
      </Card>
      <div className="mode-grid">
        {allModes.map((mode) => (
          <button
            key={mode.id}
            className={`mode-choice ${config!.inputMode === mode.id ? "selected" : ""}`}
            onClick={() => patch({ inputMode: mode.id })}
          >
            <span>
              {mode.name}
              {config!.inputMode === mode.id && <Check size={15} />}
            </span>
            <p>{mode.description || mode.instruction}</p>
          </button>
        ))}
      </div>
      <Card title="自定义表达模式">
        <Field
          label="模式名称"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={40}
        />
        <div className="field">
          <label htmlFor="mode-instruction">表达要求</label>
          <textarea
            id="mode-instruction"
            value={instruction}
            maxLength={500}
            onChange={(event) => setInstruction(event.target.value)}
            placeholder="例如：整理成行动项，保留负责人和时间"
          />
        </div>
        <Button
          disabled={!name.trim() || !instruction.trim()}
          onClick={() => {
            patch({
              customModes: [
                ...config!.customModes.filter((mode) => mode.id !== editing),
                {
                  id: editing || `custom-${crypto.randomUUID()}`,
                  name: name.trim(),
                  instruction: instruction.trim(),
                  custom: true,
                },
              ],
            });
            setName("");
            setInstruction("");
            setEditing(null);
          }}
        >
          {editing ? "更新模式" : "添加模式"}
        </Button>
        {config!.customModes.map((mode) => (
          <div className="list-row" key={mode.id}>
            <span>{mode.name}</span>
            <Button
              aria-label={`编辑 ${mode.name}`}
              onClick={() => {
                setEditing(mode.id);
                setName(mode.name);
                setInstruction(mode.instruction);
              }}
            >
              编辑
            </Button>
            <Button
              aria-label={`删除 ${mode.name}`}
              onClick={() =>
                patch({
                  appRules: config!.appRules.filter(
                    (rule) => rule.mode !== mode.id,
                  ),
                  customModes: config!.customModes.filter(
                    (item) => item.id !== mode.id,
                  ),
                  ...(config!.inputMode === mode.id
                    ? { inputMode: "clean" }
                    : {}),
                })
              }
            >
              <Trash2 size={14} />
            </Button>
          </div>
        ))}
      </Card>
      <Card
        title="按应用选择风格"
        description="只读取应用进程名，不读取标题、网页或正文。"
      >
        <Toggle
          label="启用应用类型感知"
          checked={config!.contextAwarenessEnabled}
          onChange={(contextAwarenessEnabled) =>
            patch({ contextAwarenessEnabled })
          }
        />
        <Toggle
          label="自动匹配表达模式"
          checked={config!.autoModeByApp}
          onChange={(autoModeByApp) => patch({ autoModeByApp })}
        />
        <div className="form-grid">
          <Field
            label="应用进程名"
            placeholder="例如：wechat、code、outlook"
            value={appName}
            onChange={(event) => setAppName(event.target.value)}
          />
          <Select
            label="表达模式"
            value={appMode}
            onChange={setAppMode}
            options={allModes.map((mode) => ({
              value: mode.id,
              label: mode.name,
            }))}
          />
        </div>
        <Button
          disabled={!appName.trim()}
          onClick={() => {
            patch({
              appRules: [
                ...config!.appRules,
                { app: appName.trim(), mode: appMode },
              ],
            });
            setAppName("");
          }}
        >
          添加应用规则
        </Button>
        {config!.appRules.map((rule, index) => (
          <div className="list-row" key={`${rule.app}-${index}`}>
            <span>
              {rule.app} →{" "}
              {allModes.find((mode) => mode.id === rule.mode)?.name ||
                rule.mode}
            </span>
            <Button
              aria-label={`删除 ${rule.app} 规则`}
              onClick={() =>
                patch({
                  appRules: config!.appRules.filter((_, i) => i !== index),
                })
              }
            >
              <Trash2 size={14} />
            </Button>
          </div>
        ))}
      </Card>
    </>
  );
}
