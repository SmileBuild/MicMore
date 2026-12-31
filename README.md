<div align="center">
  <img src="assets/icon.png" width="88" alt="MicMore 麦克风图标" />
  <h1>MicMore</h1>
  <p><strong>make your mic do more</strong></p>
  <p>按下右 Alt 开始说话，再按一下，文字就会出现在光标所在的位置。</p>
  <p>
    <a href="https://github.com/SmileBuild/MicMore/releases/tag/v0.1.0">下载 Windows 版</a> ·
    <a href="docs/privacy.md">隐私与数据</a> ·
    <a href="docs/testing.md">开发与测试</a> ·
    <a href="LICENSE">MIT</a>
  </p>
</div>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/home-light.png">
  <img src="docs/images/home.png" alt="MicMore 首页，可下载本地模型、试说、检测麦克风或配置快捷键" width="100%">
</picture>

MicMore 是一款优先在本机识别语音的桌面输入工具。写消息、记笔记、整理文档时，可以直接在当前应用听写。默认使用 SenseVoice Small，下载模型后，基础听写无需联网或 API 密钥。按需开启翻译、语音编辑和问答，也可以连接自己的模型服务。

## 安装和第一次听写

| Windows x64 · v0.1.0 | 适用场景 |
| --- | --- |
| [安装版](https://github.com/SmileBuild/MicMore/releases/download/v0.1.0/MicMore-0.1.0-x64-setup.exe) | 日常使用，可指定安装目录，安装向导会创建快捷方式 |
| [便携版](https://github.com/SmileBuild/MicMore/releases/download/v0.1.0/MicMore-0.1.0-x64-portable.exe) | 免安装运行，设置和模型仍保存在当前 Windows 用户目录 |
| [SHA256SUMS.txt](https://github.com/SmileBuild/MicMore/releases/download/v0.1.0/SHA256SUMS.txt) | 用于核对两个可执行文件的 SHA-256 值 |

**本版未签名。** Windows 可能显示未知发布者或 SmartScreen 提示。请从此仓库的 [Releases](https://github.com/SmileBuild/MicMore/releases) 下载。运行前可以在下载目录用 PowerShell 计算哈希，与上表中的校验文件逐一比对。如有不同，请勿运行。

```powershell
Get-FileHash .\MicMore-0.1.0-x64-*.exe -Algorithm SHA256
```

1. 打开 MicMore，在首页下载约 **240 MB** 的 SenseVoice Small。如果下载较慢，可在“设置 → 模型与 AI”切换下载环境。
2. 点击“检测麦克风”，根据系统提示允许访问。选择“试说一句话”，说完点击“结束试说”。试说结果只在首页显示。
3. 把光标放在记事本等应用的输入框里。按一下 **右 Alt** 开始，说完再按一下。按 **Esc** 可以取消。
4. 若当前应用不允许自动粘贴，可用 **Ctrl + V** 手动粘贴。需要按住说话或更改按键时，打开“设置 → 快捷键”。

## 除了听写，还能做什么

在“功能”页打开需要的功能并保存。下表列出 Windows 默认组合键，实际绑定以应用内显示为准。

| 功能 | 快捷键 | 用法 |
| --- | --- | --- |
| 语音翻译 | 右 Alt + 右 Shift | 说出中文，直接输入目标语言 |
| 选区语音编辑 | 右 Alt + 空格 | 选中一段话，说“改成三条要点”，预览确认后替换 |
| 问一下 | 右 Alt + / | 通过浮窗查看回答，可选择附带选中的文字或联网搜索 |
| 看屏幕 | 右 Alt + . 或右 Alt + , | 分别截取当前窗口或框选区域，识别文字后提问 |
| 听一下 | 右 Alt + L | 朗读选中文字，也能在回答卡片里播放 |
| 随口记 | 右 Alt + M | 保存一条本地笔记，配置 AI 后可整理内容 |

- **个性化输入** 支持词典别名、离线快捷短语、应用规则和自定义表达风格。
- **模型选择** 支持本地 sherpa-onnx、whisper.cpp 服务、OpenAI 兼容接口、DeepSeek 和本地 GGUF。可在 [语音模型目录](asr/catalog.json) 与 [语言模型目录](llm/catalog.json) 查询文件、大小和校验值。
- **本地与云端** 基础听写默认在本机完成。AI 润色默认关闭，可选择本地或云端模型。截图识别、语音合成和联网搜索需要配置对应的 DeepSeek 服务。第三方服务可能收费。
- **数据控制** 历史记录默认关闭。开启“看屏幕”后，选定截图会发往云端。自动回退整屏截图默认关闭。详见[数据流和存储位置](docs/privacy.md)。

## 从源码运行

推荐 Windows x64、Node.js 24、npm、CMake 3.20+ 和 Visual Studio 2022 的“使用 C++ 的桌面开发”工作负载。PowerShell 中可使用以下命令。

```powershell
git clone https://github.com/SmileBuild/MicMore.git
Set-Location MicMore
$env:NODE_LLAMA_CPP_SKIP_DOWNLOAD = "true"
npm.cmd ci
npm.cmd run build:native
npm.cmd run dev
```

`npm.cmd run check` 运行核心与界面测试并构建前端，`npm.cmd run test:e2e` 启动隔离的 Electron 桌面测试，`npm.cmd run dist` 生成 Windows 安装版和便携版。更多说明见[构建与验收](docs/testing.md)。

v0.1.0 发布 Windows x64 版本。仓库保留 macOS 平台适配代码，当前版本未在 macOS 上验收。

## 参与项目

欢迎提交可复现的问题和改进，详见[贡献指南](CONTRIBUTING.md)、[安全反馈](SECURITY.md)与[版本记录](CHANGELOG.md)。

MicMore 源码采用 [MIT 许可证](LICENSE)。依赖组件与模型适用各自的许可，详见[第三方声明](docs/third-party.md)。
