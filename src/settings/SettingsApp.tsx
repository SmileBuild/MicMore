import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import {
  BookOpen,
  History,
  Home,
  LayoutGrid,
  NotebookPen,
  Settings,
  SlidersHorizontal,
  Check,
  Save,
  ShieldCheck,
  Keyboard,
  AudioLines,
  Languages,
  Cpu,
  Sun,
  Moon,
  HardDrive,
  Cloud,
  PanelLeft,
} from "lucide-react";
import { useSettings } from "./store";
import { Button } from "../shared/ui";
import { BrandMark } from "../shared/BrandMark";
import { HomePage } from "./pages/HomePage";
const HistoryPage = lazy(() =>
  import("./pages/HistoryPage").then((module) => ({
    default: module.HistoryPage,
  })),
);
const DictionaryPage = lazy(() =>
  import("./pages/DictionaryPage").then((module) => ({
    default: module.DictionaryPage,
  })),
);
const StylesPage = lazy(() =>
  import("./pages/StylesPage").then((module) => ({
    default: module.StylesPage,
  })),
);
const FeaturesPage = lazy(() =>
  import("./pages/FeaturesPage").then((module) => ({
    default: module.FeaturesPage,
  })),
);
const MemoPage = lazy(() =>
  import("./pages/MemoPage").then((module) => ({
    default: module.MemoPage,
  })),
);
const PreferencesPage = lazy(() =>
  import("./pages/PreferencesPage").then((module) => ({
    default: module.PreferencesPage,
  })),
);
import { APP_VERSION_LABEL } from "../shared/version";

const quickSettings = [
  { path: "/settings/audio", label: "管理音频设备", icon: AudioLines },
  { path: "/settings/models", label: "管理模型与 AI", icon: Cpu },
  { path: "/settings/shortcuts", label: "配置快捷键", icon: Keyboard },
  { path: "/settings/languages", label: "切换输入语言", icon: Languages },
  { path: "/settings/privacy", label: "查看隐私与更新", icon: ShieldCheck },
];

const navigation = [
  { path: "/", label: "首页", icon: Home },
  { path: "/features", label: "功能", icon: LayoutGrid },
  { path: "/history", label: "历史记录", icon: History },
  { path: "/memos", label: "随口记", icon: NotebookPen },
  { path: "/dictionary", label: "个人词典", icon: BookOpen },
  { path: "/styles", label: "表达风格", icon: SlidersHorizontal },
  { path: "/settings", label: "设置", icon: Settings },
];
function ErrorBoundaryMessage({ children }: { children: ReactNode }) {
  return <div className="empty-state">{children}</div>;
}
export default function SettingsApp() {
  const { config, baseline, busy, message, error, load, save, applyExternal } =
    useSettings();
  const [startupError, setStartupError] = useState("");
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [light, setLight] = useState(() => {
    try {
      return localStorage.getItem("micmore.theme") === "light";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const theme = light ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("micmore.theme", theme);
    } catch {
      /* The session can still change theme. */
    }
  }, [light]);
  const current =
    navigation.find(
      (item) =>
        location.pathname === item.path ||
        location.pathname.startsWith(item.path + "/"),
    ) || navigation[0];
  const local = baseline?.asrBackend === "sherpa";
  const themeAction = light ? "切换到深色模式" : "切换到浅色模式";
  const dirty =
    config && baseline && JSON.stringify(config) !== JSON.stringify(baseline);
  const showSaveBar =
    location.pathname !== "/" || dirty || busy || !!message || !!error;
  useEffect(() => {
    if (!window.micmoreSettings) {
      setStartupError("请从 MicMore 桌面应用打开此页面");
      return;
    }
    const unsubscribe = window.micmoreSettings.onConfigChanged(applyExternal);
    void load();
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", keydown);
    return () => {
      unsubscribe();
      window.removeEventListener("keydown", keydown);
    };
  }, [load, save, applyExternal]);
  useEffect(() => {
    document.querySelector(".content-scroll")?.scrollTo?.({ top: 0 });
  }, [location.pathname]);
  return (
    <div className={"desktop-shell" + (collapsed ? " is-collapsed" : "")}>
      <aside className="tool-rail" aria-label="快速访问">
        <Link
          className="app-tile"
          to="/"
          aria-label="返回 MicMore 首页"
          title="MicMore"
        >
          <BrandMark />
        </Link>
        <span className="rail-divider" />
        {quickSettings.map(({ path, label, icon: Icon }) => (
          <NavLink
            key={path}
            className="rail-control"
            to={path}
            aria-label={label}
            title={label}
          >
            <Icon size={20} />
          </NavLink>
        ))}
        <button
          type="button"
          className="rail-control theme-toggle"
          onClick={() => setLight(!light)}
          aria-label={themeAction}
          title={themeAction}
        >
          {light ? <Moon size={20} /> : <Sun size={20} />}
        </button>
      </aside>
      <aside className="sidebar" id="primary-navigation">
        <div className="brand">
          <strong>MicMore</strong>
          <p>make your mic do more</p>
        </div>
        <nav aria-label="主导航">
          {navigation.map((item, index) => (
            <div
              key={item.path}
              className={
                index === navigation.length - 1 ? "nav-settings" : undefined
              }
            >
              {[0, 4].includes(index) && (
                <p className="nav-group">{index === 0 ? "工作区" : "个性化"}</p>
              )}
              <NavLink
                to={item.path}
                end={item.path === "/"}
                aria-label={item.label}
                title={item.label}
              >
                <item.icon size={18} />
                <span>{item.label}</span>
              </NavLink>
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <BrandMark />
          <div>
            <strong>MicMore</strong>
            <small>{APP_VERSION_LABEL}</small>
          </div>
        </div>
      </aside>
      <div className="workspace">
        <header className="window-bar">
          <button
            type="button"
            className="panel-control"
            aria-label={collapsed ? "展开导航" : "收起导航"}
            aria-expanded={!collapsed}
            aria-controls="primary-navigation"
            title={collapsed ? "展开导航" : "收起导航"}
            onClick={() => setCollapsed(!collapsed)}
          >
            <PanelLeft size={17} />
          </button>
          <span className="bar-divider" />
          <span className="bar-title">
            <current.icon size={17} />
            {current.label}
          </span>
          {baseline && (
            <Link
              className="engine-badge"
              to="/settings/models"
              aria-label="查看当前识别引擎"
              title="查看当前识别引擎"
            >
              {local ? <HardDrive size={14} /> : <Cloud size={14} />}
              {local
                ? "本地识别"
                : baseline.asrBackend === "deepseek"
                  ? "DeepSeek 识别"
                  : "自定义识别"}
            </Link>
          )}
        </header>
        <main className="content-scroll">
          <div
            className={
              "page-content" +
              (location.pathname === "/" ? " page-content-home" : "")
            }
          >
            {startupError || error ? (
              <ErrorBoundaryMessage>
                <h1>暂时无法打开设置</h1>
                <p role="alert">{startupError || error}</p>
                <Button onClick={() => void load()}>重新加载</Button>
              </ErrorBoundaryMessage>
            ) : !config ? (
              <ErrorBoundaryMessage>正在加载配置…</ErrorBoundaryMessage>
            ) : (
              <Suspense fallback={<p role="status">正在打开页面…</p>}>
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/features" element={<FeaturesPage />} />
                  <Route path="/history" element={<HistoryPage />} />
                  <Route path="/memos" element={<MemoPage />} />
                  <Route path="/dictionary" element={<DictionaryPage />} />
                  <Route path="/styles" element={<StylesPage />} />
                  <Route path="/settings/*" element={<PreferencesPage />} />
                </Routes>
              </Suspense>
            )}
          </div>
        </main>
        {showSaveBar && (
          <footer className={"save-bar" + (dirty ? " has-changes" : "")}>
            <span role="status" aria-live="polite">
              {message ||
                (dirty ? (
                  "有未保存的修改"
                ) : (
                  <>
                    <Check size={14} />
                    设置已同步
                  </>
                ))}
            </span>
            <Button
              variant="primary"
              disabled={!dirty || busy || !!error}
              onClick={() => void save()}
            >
              <Save size={15} />
              {busy ? "正在保存…" : "保存修改"}
              <kbd>Ctrl S</kbd>
            </Button>
          </footer>
        )}
      </div>
    </div>
  );
}
