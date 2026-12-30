<h1 align="center">NeuralGTR</h1>

<p align="center">
  <b>一款开源 AI 应用：替你对话、写代码、搜索网页，还能操作你的电脑。</b><br>
  在办公桌前开始一个编程任务，然后在手机上跟进并批准它。
</p>

<p align="center">
  <a href="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh-Hans.md">简体中文</a></p>

<p align="center">
  <a href="https://neuralgtr.com/download">下载</a> ·
  <a href="#功能">功能</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="docs/README.md">文档</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a>
</p>

<p align="center">
  <img alt="正在使用的 NeuralGTR Desktop：这台电脑上的模型画出的图表、模型选择器、带来源的网页搜索回答、Code 修复两个失败的测试，以及设置 → 模型" src="docs/images/demo.gif" width="100%">
</p>

**NeuralGTR** 适用于任何模型：在你自己电脑上运行的模型、你自己的提供商密钥或任何兼容 OpenAI 的服务器，或者托管模型。它免费、默认私密，而且无需账号。
→ [产品方向](docs/product/direction.md)

## 功能

| | |
| --- | --- |
| **任何模型** | 用 llama.cpp 运行本地模型，在 Mac 上还可用 MLX（Hugging Face 上的任何 GGUF，按你电脑的配置选好大小，或者直接用 Ollama 和 LM Studio 里已有的模型；用到时才加载，并通过本地 API 开放给你的编辑器；能读图、朗读和转写；可加入指令和适配器做成自己的版本；`ngtr launch` 可以让 Claude Code、Codex 等编程工具用上它们；在没有应用的服务器上，用 `ngtr models serve` 或 Docker 镜像运行），你自己的密钥（OpenAI、Anthropic、Gemini、OpenRouter 等 40 多家），或任何兼容 OpenAI 的服务器。→ [本地模型](docs/product/local-models.md) · [提供商](docs/product/providers.md) |
| **对话** | 带引用的网页搜索，添加文件和文件夹，拥有自己的文件、指令和记忆的项目（可关联 Code 文件夹），你自己文档的知识库，模型预设，跨对话的记忆，回复中的图表和表格，语音模式，技能。→ [Web 应用](docs/product/web.md) · [搜索](docs/product/search.md) · [记忆](docs/product/memory.md) |
| **NeuralGTR Code** | 在你电脑上某个文件夹里工作的编程智能体：一开始就有项目地图以及项目自己的测试和构建命令，沙盒中运行的命令，diff 和 git（blame、冲突、用 `gh` 处理拉取请求和 CI；改写历史一律先询问），计划模式，子智能体，MCP，来自 npm 或 Git 的插件，真正的终端，用 `@` 提及文件；也可以用 `ngtr`：在终端里、在 Zed 或 JetBrains 里、通过 `ngtr serve` 在浏览器里，以及用于 SSH 或 WSL 上的项目。→ [Code](docs/product/code.md) |
| **连接器** | 一键连接 Notion、Linear、GitHub、Sentry 等 40 多个应用，或任何 MCP 服务器；NeuralGTR 本身也可以作为 MCP 服务器供 Claude 等 AI 应用使用（`ngtr mcp serve`）。→ [连接器](docs/product/connectors.md) |
| **桌面应用** | macOS、Windows 和 Linux，带本地模型、电脑访问和屏幕控制（在后台操作一个应用，或操作整个屏幕），还有与智能体共用的内置浏览器、会话标签页和窗口、文件预览、主题和自定义快捷键。用 Rust 编写的原生应用。→ [下载](https://neuralgtr.com/download) · [桌面应用](docs/product/desktop-core.md) |
| **其他地方** | 可安装的 Web 应用、Chrome 扩展、VS Code，以及与桌面应用配对的手机：跟进 Code，或与你电脑上的本地模型对话（Local Anywhere），还可以邀请朋友或团队使用它们，并设置每日限额。→ [扩展](docs/product/browser-extension.md) · [VS Code](docs/product/vscode.md) · [手机](docs/product/phone.md) · [Local Anywhere](docs/product/local-anywhere.md) |
| **账号（可选）** | 通行密钥、Google 登录、跨设备加密同步、分享的对话和 Code 会话链接、与其他账号共享的模型（你的服务器或密钥，每人有每日限额）、定时对话、通过邮件重置密码和接收安全提醒。→ [账号](docs/product/accounts.md) · [同步](docs/product/sync.md) · [邮件](docs/product/mail.md) |
| **托管** | 整套系统部署在 Modal 上，GPU 可缩容到零；管理控制台在独立的主机上，带第一方使用统计。→ [托管](docs/operations/hosting.md) · [管理](docs/product/admin.md) · [使用统计](docs/product/analytics.md) |

## 快速开始

**[下载桌面应用](https://neuralgtr.com/download)**（macOS、Windows 或 Linux；[从之前的应用迁移？](https://docs.neuralgtr.com/moving)），或在浏览器中打开
[neuralgtr.com/app](https://neuralgtr.com/app) 使用 NeuralGTR。

从源代码运行需要 Node.js。然后在 **设置 → 模型** 中添加一个模型：你自己的 API 密钥，或 Ollama、LM Studio 这样的本地服务器
（[使用你自己的模型](docs/product/providers.md)）。桌面应用无需任何设置即可运行本地模型和搜索网页。

```bash
cd web && npm install && npm run dev   # the app at http://localhost:3000/app
```

`ngtr` 让你在终端里使用 NeuralGTR Code 和对话（`ngtr login` 登录你的账号，`ngtr models add` 添加你自己的模型），可以通过 npm 或 Homebrew 安装
（[ngtr](docs/product/code.md#ngtr)）：

```bash
npm install -g @neuralgtr/ngtr
brew install neuralgtr/tap/ngtr
```

<details>
<summary><b>桌面应用、扩展和更多命令</b></summary>

```bash
(cd web && npm install) && (cd desktop && npm install && npm run web && npm run build)   # NeuralGTR Desktop，还需要 Rust：先构建窗口背后运行的部分
cd app && cargo run --release -p ngtr-native -- --node "$(command -v node)" --app-host "$PWD/../desktop/dist/app-host.js" --data "$HOME/ngtr-native"   # 然后是应用
cd desktop && npm run cli && node build/cli/ngtr.cjs    # ngtr in a terminal
cd extension && npm install && npm run build            # Chrome extension: load extension/dist unpacked
cd vscode && npm ci && npm run build                    # VS Code extension
```

所有命令及其作用：[AGENTS.md](AGENTS.md#commands)。可选服务（网页搜索、文档搜索、语音）：[Web 应用](docs/product/web.md)。
</details>

## 文档

| | |
| --- | --- |
| **[应用](docs/README.md#the-app)** | Web 应用、桌面应用、提供商、搜索、记忆、账号、同步、扩展 |
| **[运维](docs/README.md#operations)** | 托管、服务、安全 |
| **[项目](docs/README.md#project)** | 决策、路线图 |

## 参与贡献

请参阅 [CONTRIBUTING.md](CONTRIBUTING.md)。最欢迎 bug 修复和标有 [`help wanted`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) 的 issue
（可以从 [`good first issue`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) 开始）；
其他较大的工作请先讨论。贡献者在第一次提交拉取请求时签署一次[贡献者许可协议](CLA.md)。
安全问题请私下报告：[SECURITY.md](SECURITY.md)。

### 贡献者

感谢每一位让 NeuralGTR 变得更好的人。 → [所有贡献者](https://neuralgtr.com/contributors)

<a href="https://github.com/NeuralGTR/NeuralGTR/graphs/contributors">
  <img alt="为 NeuralGTR 做出贡献的人" src="https://contrib.rocks/image?repo=NeuralGTR/NeuralGTR&max=100&columns=12">
</a>

<p align="center">
  <a href="https://discord.gg/GC95BDGfcW" title="Discord"><img alt="Discord" src="https://img.shields.io/badge/-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  <a href="https://x.com/neuralgtr" title="X"><img alt="X" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=x&logoColor=white"></a>
  <a href="https://www.instagram.com/neuralgtr" title="Instagram"><img alt="Instagram" src="https://img.shields.io/badge/-E4405F?style=for-the-badge&logo=instagram&logoColor=white"></a>
  <a href="https://www.tiktok.com/@neuralgtr_" title="TikTok"><img alt="TikTok" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=tiktok&logoColor=white"></a>
  <a href="https://www.youtube.com/@neuralgtr" title="YouTube"><img alt="YouTube" src="https://img.shields.io/badge/-FF0000?style=for-the-badge&logo=youtube&logoColor=white"></a>
</p>

## 许可证

Copyright (c) 2026 Cemal Shabinas。[GNU AGPL v3.0](LICENSE)（`AGPL-3.0-only`）。NeuralGTR 的名称和标志不在许可证范围内：
欢迎以你们自己的名称发布分支（[商标政策](TRADEMARKS.md)）。
