# Windows 构建与验收

## 工具链

使用 Windows x64、Node.js 24 和 npm。默认编译器为 Visual Studio 2022 的 MSVC，需要 C++ 桌面开发工具、Windows SDK 和 CMake 3.20 或更新版本。也可以使用 LLVM-MinGW x64 UCRT 发行包，在当前 PowerShell 进程中将 `MICMORE_LLVM_MINGW` 设为含 `bin` 子目录的工具链路径。两条路径都会运行 C++ 快捷键引擎测试。

```powershell
$env:NODE_LLAMA_CPP_SKIP_DOWNLOAD = "true"
npm.cmd ci
npm.cmd run build:native
npm.cmd run check
npm.cmd run test:e2e
```

`check` 按顺序执行 Node 测试、React 组件测试、TypeScript 检查和 Vite 生产构建。端到端测试使用独立的 Electron 用户目录、合成音频、测试窗口图像和回环 HTTP 服务。截图写在 `test-results/` 中。它们验证接口格式和应用交互，不代表在线服务的实时可用性。

## Windows 输入测试

在已解锁、允许测试窗口取得前台焦点的交互式桌面上运行。先完成原生编译，并暂停其他剪贴板操作。

```powershell
npm.cmd run test:windows-input
```

脚本创建独立的 WPF 编辑框，检查其窗口句柄和进程 ID，读取选区、执行一次替换，验证更改选区和只读选区的保护，再检查窗口坐标。测试临时使用系统剪贴板，退出前尝试恢复，无法保证恢复每种自定义数据格式。若窗口没有获得焦点，脚本拒绝粘贴。可传入 `-- --wait-focus` 等待两分钟，手动激活该临时窗口。

物理键盘测试可用 `npm.cmd run test:windows-input -- --manual`。依照窗口提示测试右 Alt 和组合键，确认普通空格与左 Alt 不受影响。此项需要人工操作。

## 打包与发布前检查

```powershell
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
npm.cmd run verify:release -- v0.1.0
npm.cmd run dist
npm.cmd run test:windows-package
npm.cmd run checksums
```

打包脚本使用 `--publish never`。请在没有签名相关环境变量的干净环境中复现未签名构建。打包时检查应用文件白名单、入口、渲染资源、原生依赖、语言包和 x64 辅助程序。冒烟测试在临时数据目录启动真正的打包应用，确认使用随包的原生快捷键服务。

输出目录为 `release/`。请单独检查两份 EXE 的数字签名状态、SHA-256 及 `latest.yml` 中的安装版文件名、字节数和 SHA-512。发布资产只选安装版、便携版、`SHA256SUMS.txt`、`latest.yml` 和安装版的 `.blockmap`。调试清单、打包中间文件和本地测试目录不要上传。

### GitHub Actions

- [CI](../.github/workflows/ci.yml) 在 Windows 和 Linux 上从干净检出开始，Windows 还会运行专用 WPF 输入测试。
- [Windows release candidate](../.github/workflows/release.yml) 接受版本标签，手动生成候选文件供下载。该任务没有发布权限。
- [Verify Windows downloads](../.github/workflows/verify-assets.yml) 在一次性 Windows 机器上重新下载发行文件，核对两个可执行文件的哈希，再执行安装、启动和卸载。输入版本标签与构建时记录的两份 SHA-256。任务使用只读权限，需要该版本已经发布才能读取附件。

## 可选的真实权重测试

通过应用下载 SenseVoice Small 和 Qwen3.5 0.8B Q4_K_M 后退出应用。以下例子在带有普通话 SAPI 音色的 Windows 上生成一段非个人的语音，样本、模型、缓存不会提交到 Git。脚本在目的文件存在时会停下，请另选文件名或复用现有测试样本。

```powershell
$root = Join-Path $env:APPDATA "micmore"
$wav = Join-Path $PWD ".cache\fixtures\mandarin.wav"
powershell.exe -NoProfile -File scripts/create-speech-fixture.ps1 -OutputFile $wav
node scripts/verify-local-model.cjs sense-voice-small $root $wav
node scripts/verify-local-model.cjs qwen3.5-0.8b-q4_k_m $root
node scripts/windows-package-smoke.cjs release/win-unpacked/MicMore.exe "$root\models\sense-voice-small" $wav "请准时参加" "$root\models\llm\qwen3.5-0.8b-q4_k_m"
```

如果本机不允许运行 PowerShell 脚本，也可以准备一份经同意使用的单声道 PCM16、16 kHz WAV，替换示例中的路径和预期短语。测试直接读 WAV，验证打包应用的试说流程和本地模型运行库。真人语速、方言、噪声与特定硬件的测试需另行进行，见[语音质量基线](../quality/README.md)。

## 发布前人工检查

- 安装版能在隔离的测试系统完成安装、启动、退出和卸载。便携版能从普通用户可写目录启动。
- 在空白记事本中验证开始、结束、取消、自动粘贴和只复制。尝试在预览期间改变选区，确认不会误替换。
- 断网后使用已下载的本地模型听写。切换音频设备，检查权限拒绝、没有输入信号和重启后的反馈。
- 在不含私人内容的测试窗口检查缩放、两种主题、托盘重开、快捷键冲突和问题反馈。
- 云端服务仅使用有权使用的测试账号和非机密样本。`scripts/deepseek-smoke.mjs` 为独立的付费接口检查脚本，普通测试和 CI 不会运行它。
