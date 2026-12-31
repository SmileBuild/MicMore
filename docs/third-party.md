# 第三方组件和模型

MicMore 的项目代码使用 [MIT 许可证](../LICENSE)。第三方代码和预编译库保留上游许可。应用图标和插画为 MicMore 制作，原始 PNG 保存在 [assets/brand](../assets/brand)。

## 随程序分发的组件

- Electron 在安装目录附带 `LICENSE.electron.txt` 和 `LICENSES.chromium.html`。
- `resources/LICENSE.MicMore.txt` 为项目许可。`resources/THIRD_PARTY_NOTICES.txt` 收录渲染进程依赖、随应用打包的 npm 依赖和原生推理库的许可文本。
- [构建脚本](../scripts/third-party-notices.cjs)读取 Vite 生成的依赖许可、锁文件和实际归档中的包。`lazy-val` 的 npm 包在包描述中声明 MIT 和作者，构建时据此补充声明。
- [build/licenses](../build/licenses) 包含上游许可副本，版本对应 Windows v0.1.0 构建。升级依赖时请同时检查二进制版本和相关声明。

| 上游版本 | 来源 |
| --- | --- |
| sherpa-onnx v1.13.8 | [LICENSE](https://github.com/k2-fsa/sherpa-onnx/blob/v1.13.8/LICENSE) |
| ONNX Runtime v1.28.2 | [LICENSE](https://github.com/microsoft/onnxruntime/blob/v1.28.2/LICENSE) · [ThirdPartyNotices](https://github.com/microsoft/onnxruntime/blob/v1.28.2/ThirdPartyNotices.txt) |
| llama.cpp v1.0.0 | [LICENSE](https://github.com/ggml-org/llama.cpp/blob/v1.0.0/LICENSE) · [JSON for Modern C++](https://github.com/ggml-org/llama.cpp/blob/v1.0.0/licenses/LICENSE-jsonhpp) |

## 另行下载的模型

仓库、安装版和便携版均不包含模型权重。[语音识别目录](../asr/catalog.json) 和 [本地语言模型目录](../llm/catalog.json) 列出上游项目、版本及文件校验信息。模型各有单独的许可条款。下载、使用或重新分发前请查阅相应模型发布方的最新说明。
