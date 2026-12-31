import { NavLink, useLocation } from "react-router-dom";
import { languages, Heading } from "./shared";
import { GeneralSettings } from "./GeneralSettings";
import { AudioSettings } from "./AudioSettings";
import { LanguageSettings } from "./LanguageSettings";
import { ShortcutSettings } from "./ShortcutSettings";
import { ModelsSettings } from "./ModelsSettings";
import { PrivacySettings } from "./PrivacySettings";

const preferenceTabs = [
  { id: "general", label: "常规" },
  { id: "audio", label: "音频设备" },
  { id: "languages", label: "语言" },
  { id: "shortcuts", label: "快捷键" },
  { id: "models", label: "模型与 AI" },
  { id: "privacy", label: "隐私与更新" },
];
export function PreferencesPage() {
  const pathname = useLocation().pathname;
  const selected = pathname.split("/")[2] || "general";
  return (
    <>
      <Heading title="设置" description="让 MicMore 适应你的设备和工作方式。" />
      <nav className="settings-tabs" aria-label="设置分类">
        {preferenceTabs.map((tab) => (
          <NavLink
            key={tab.id}
            to={`/settings/${tab.id}`}
            className={selected === tab.id ? "active" : ""}
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>
      {selected === "models" ? (
        <ModelsSettings />
      ) : selected === "shortcuts" ? (
        <ShortcutSettings />
      ) : selected === "audio" ? (
        <AudioSettings />
      ) : selected === "languages" ? (
        <LanguageSettings />

      ) : selected === "privacy" ? (
        <PrivacySettings />
      ) : (
        <GeneralSettings />
      )}
    </>
  );
}
