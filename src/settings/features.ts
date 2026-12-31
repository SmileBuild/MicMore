import {
  Languages,
  MessageCircleQuestion,
  NotebookPen,
  PenLine,
  ScanText,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import type { AppConfig, VoiceAction } from "../shared/micmore";

type FeatureFlag =
  | "translationEnabled"
  | "editingEnabled"
  | "assistantEnabled"
  | "screenContextEnabled"
  | "ttsEnabled"
  | "memoEnabled";

export interface FeatureDefinition {
  id: string;
  name: string;
  icon: LucideIcon;
  summary: string;
  // 帮助正文：做什么、怎么用、会发送什么、有什么限制。
  help: string[];
  flag: FeatureFlag;
  actions: VoiceAction[];
  needsAi?: boolean;
  needsDeepseek?: boolean;
  // 快捷键依赖 Windows 原生输入服务（读取选中的文字）。
  windowsOnly?: boolean;
}

// 除语音输入外，用户可以按快捷键直接使用的功能。功能页的卡片、开关与帮助都来自这里。
export const FEATURES: FeatureDefinition[] = [
  {
    id: "translate",
    name: "语音翻译",
    icon: Languages,
    summary: "说中文，直接输入译文",
    flag: "translationEnabled",
    actions: ["translate"],
    needsAi: true,
    help: [
      "按翻译快捷键说话，结束后把你说的内容翻译成目标语言并粘贴到光标处。",
      "可以在设置里选择目标语言；开启“翻译后朗读”还会把译文读出来，适合面对面沟通。",
      "需要已配置的 AI。使用云端 AI 时会发送识别出的文字。",
    ],
  },
  {
    id: "edit",
    name: "选区语音编辑",
    icon: PenLine,
    summary: "选中文字，说出怎么改",
    flag: "editingEnabled",
    actions: ["edit"],
    needsAi: true,
    windowsOnly: true,
    help: [
      "先选中一段文字，按编辑快捷键说出要求，例如“精简一点”“改成正式语气”。",
      "结果会先显示预览，确认后才替换选中的文字；选区变化时只复制不替换。",
      "需要已配置的 AI 和 Windows 原生输入服务。使用云端 AI 时会发送选中的文字和你的要求。",
    ],
  },
  {
    id: "ask",
    name: "问一下",
    icon: MessageCircleQuestion,
    summary: "说出问题，答案显示在卡片里",
    flag: "assistantEnabled",
    actions: ["ask"],
    needsAi: true,
    help: [
      "按问一下快捷键说一句话，答案显示在浮窗卡片里，可以插入到光标处或复制；答案不会自动粘贴。",
      "也可以说要点让它写全文，例如“帮我回复他，周五下午可以”。",
      "可选联网搜索（仅 DeepSeek 官方接口，答案附来源）和带上选中的文字（例如“解释一下这段”）。",
      "需要已配置的 AI。使用云端 AI 时会发送你的问题；开启后还会发送选中的文字。",
    ],
  },
  {
    id: "look",
    name: "看屏幕",
    icon: ScanText,
    summary: "截屏识别文字，再提问",
    flag: "screenContextEnabled",
    actions: ["look", "look-region"],
    needsAi: true,
    needsDeepseek: true,
    help: [
      "按快捷键截取当前窗口，或拖框选择一块区域，识别其中的文字后交给问一下，例如“这个报错怎么解决”“把图里的字提取出来”。",
      "只在你按下快捷键时截一次，截图不保存到磁盘，也不进入历史；答案卡片会显示实际发送的缩略图。",
      "截图会发送到 DeepSeek 识别文字，截图里的密码、聊天内容等都会被识别并发送，框选可以只发送一小块区域。",
      "需要 DeepSeek API Key，并且会同时开启问一下。",
    ],
  },
  {
    id: "speak",
    name: "听一下",
    icon: Volume2,
    summary: "把文字读出来",
    flag: "ttsEnabled",
    actions: ["speak"],
    needsDeepseek: true,
    windowsOnly: true,
    help: [
      "用 DeepSeek 语音合成朗读文字：问一下答案卡片上的“朗读”按钮、朗读选中文字的快捷键，以及翻译后朗读译文。",
      "朗读时按 Esc 或再按一次朗读键停止；开始录音前会自动停止朗读。",
      "要朗读的文字会发送到 DeepSeek，按字符计费，音频不保存。需要 DeepSeek API Key。",
      "朗读选中文字的快捷键当前需要 Windows 原生输入服务；单次最多朗读约 2000 字。",
    ],
  },
  {
    id: "memo",
    name: "随口记",
    icon: NotebookPen,
    summary: "想到就说，自动整理成待办",
    flag: "memoEnabled",
    actions: ["memo"],
    help: [
      "按随口记快捷键说一句话，不需要光标，不粘贴也不写剪贴板。",
      "已配置 AI 时自动整理成待办、日程或笔记，并提炼标题、时间和标签；没有 AI 时按原文保存。",
      "记录只保存在这台设备上，可以在“随口记”页查看、勾选完成、导出 Markdown 和日历文件。",
      "使用云端 AI 时会发送你说的这句话。",
    ],
  },
];

const OFFICIAL_DEEPSEEK = /^https:\/\/api\.deepseek\.com(\/|$)/;

export function hasDeepseekKey(config: AppConfig) {
  return (
    (config.asrBackend === "deepseek" && !!config.asrApiKey) ||
    (OFFICIAL_DEEPSEEK.test(config.llmURL) && !!config.llmApiKey)
  );
}

export function hasAi(config: AppConfig) {
  return config.llmBackend === "local" || !!config.llmApiKey;
}

// “使用 DeepSeek”开关不单独存储，由识别与 AI 的现有字段推导。
export function usesDeepseek(config: AppConfig) {
  return (
    config.asrBackend === "deepseek" &&
    config.llmBackend === "cloud" &&
    OFFICIAL_DEEPSEEK.test(config.llmURL)
  );
}
