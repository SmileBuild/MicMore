import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Card, Select } from "../../shared/ui";
import { useSettings } from "../store";
import type { AsrModelInfo } from "../../shared/micmore";
import { api, languages } from "./shared";

export function LanguageSettings() {
  const { config, patch } = useSettings();
  const [models, setModels] = useState<AsrModelInfo[]>([]);
  useEffect(() => {
    let alive = true;
    api()
      .listAsrModels()
      .then((value) => {
        if (alive) setModels(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const localLanguages =
    models
      .find((model) => model.id === config!.asrModelId)
      ?.langs.split(/\s*\/\s*/) || [];
  const options = [
    { value: "auto", label: "自动识别（按模型能力）" },
    ...languages.filter(
      (lang) =>
        config!.asrBackend !== "sherpa" || localLanguages.includes(lang.value),
    ),
    ...(config!.asrBackend === "sherpa" && localLanguages.includes("yue")
      ? [{ value: "yue", label: "粤语" }]
      : []),
  ];
  if (!options.some((option) => option.value === config!.language))
    options.push({
      value: config!.language,
      label: `${config!.language}（请确认当前模型支持）`,
    });
  return (
    <>
      <Card title="语音语言">
        <Select
          label="识别语言"
          value={config!.language}
          onChange={(language) => patch({ language })}
          options={options}
        />
        <small>语言和中英混合识别效果取决于所选模型。</small>
      </Card>
      <Link className="text-link" to="/features">
        语音翻译和选区语音编辑在“功能”页开启和设置
        <ArrowRight size={14} />
      </Link>
    </>
  );
}
