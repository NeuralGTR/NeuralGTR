---
title: ngtr 与 VS Code
description: 用 ngtr 在终端中对话和编程，登录你的账号，添加你自己的模型，并在 VS Code、Cursor 或 VSCodium 旁边打开它。
section: apps
order: 30
reviewed: 2026-12-22
sources: docs/product/code.md#ngtr, docs/product/code.md#in-your-editor-ngtr-acp, docs/product/remote.md#a-server-ngtr-serve, docs/product/remote.md#projects-over-ssh-and-in-wsl, docs/product/vscode.md, docs/product/local-models.md#starting-a-coding-tool-on-your-local-models
translated: c98b357b263fe554
---

`ngtr` 是终端里的 [NeuralGTR Code](/code)：与桌面应用相同的智能体、工具和安全规则，在你启动它的文件夹中工作。它也可以用 `ngtr chat` 进行普通对话。VS Code 扩展会在你的编辑器旁边打开它。

## 获取方式

`ngtr` 随桌面应用提供，也可以用 `npm install -g @neuralgtr/ngtr` 或 `brew install neuralgtr/tap/ngtr` 单独安装。它需要 Node.js 22 或更高版本。VS Code 扩展即将推出；在此之前，开发者可以从[源代码](https://github.com/NeuralGTR/NeuralGTR)自行构建。

## 使用 ngtr

```bash
ngtr                                 # 在这个文件夹里与智能体对话
ngtr -p "fix the failing test"       # 一个任务；打印回复后退出
ngtr -c                              # 继续这个文件夹里的上一个会话
ngtr stats                           # 这个文件夹里的会话、令牌和费用
ngtr chat                            # 与模型的普通对话（ngtr chat -p "…" 用于单个问题）
git diff | ngtr chat "review this"   # 管道输入会随问题一起发送
```

## 你的账号和你自己的模型

默认情况下，`ngtr` 以访客身份使用 neuralgtr.com，和浏览器应用一样。`ngtr login` 会在浏览器中把它登录到你的账号，使它使用你账号的模型、密钥和额度；`ngtr logout` 会让它退出登录。它的会话可以对话和编程，但不能更改你的账号。

`ngtr models add` 用于添加你自己的模型。`ngtr` 直接从你的电脑调用它们，因此密钥从不离开你的电脑，你电脑上的模型服务器也可以使用：

```bash
ngtr models add anthropic                         # 询问你的密钥，但不显示
ngtr models add http://127.0.0.1:11434/v1 --name ollama
ngtr models                                       # ngtr 能使用的所有模型
```

常用选项：

| 选项 | 作用 |
| --- | --- |
| `--model <id>` | 要使用的模型。 |
| `--mode <mode>` | `ask`（默认）、`auto-edit`、`full-auto` 或 `plan`。参阅[权限与沙盒](/code-permissions)。 |
| `--sandbox` | 在沙盒中运行命令。 |
| `--server <url>` | 另一个 NeuralGTR 服务器，例如你自己托管的。 |
| `--standalone` | 不使用 NeuralGTR 服务器：使用你环境中的提供商密钥。 |
| `--file <path>` | 给第一条消息附加一个文件。 |
| `--language <id>` | 本次运行中 `ngtr` 使用的语言。在 `ngtr` 中用 `/language` 可以永久更改。 |

`ngtr -p "…" --output-format json` 会在最后输出一个 JSON 结果，供脚本和 CI 使用。

## 在其他工具中使用本地模型

在桌面应用中打开 **供其他应用使用的本地 API** 后，`ngtr launch` 可以用[本地模型](/local-models)启动其他编程工具，而不改动该工具自己的设置：Claude Code、Codex、opencode、Copilot CLI、Aider 等。直接运行可从列表中选择，也可以指定工具，例如 `ngtr launch codex`。**设置 → 模型** 中的 **在其他应用中使用你的模型** 也有同样的列表和可复制的命令。

## 在编辑器、浏览器或另一台电脑上使用

`ngtr acp` 让智能体在 Zed、JetBrains IDE 或其他支持 Agent Client Protocol 的编辑器中运行。桌面应用的 **设置 → Code → 在编辑器中使用 Code** 里有可直接复制的配置。

`ngtr serve` 可以在浏览器中打开没有窗口的电脑或服务器上的 Code。终端会显示地址和一次性代码，用来允许你的浏览器访问。除非你另行指定，它只响应来自该电脑的访问。

`ngtr ssh` 使用你自己的 SSH 设置处理另一台电脑上的项目，`ngtr wsl` 则处理 Windows 上 WSL 发行版中的项目。在桌面应用中，请使用 Code 里的 **在另一台电脑上打开**。在那里安装任何东西之前都会先询问你，使用的模型是那台电脑上设置的模型。

```bash
ngtr serve                # 此文件夹: http://127.0.0.1:4790
ngtr ssh devbox ~/site    # 在另一台电脑上
```

## 在 VS Code 中

按 **Cmd+Alt+G**（Windows 和 Linux 上为 **Ctrl+Alt+G**），或从命令面板运行 **NeuralGTR: Open ngtr with this file**。`ngtr` 会在编辑器旁边的终端中打开，位于你的项目文件夹，消息框里已经带上当前打开的文件或你选中的行。

它需要 VS Code 1.146 或更高版本。基于 VS Code 的编辑器，例如 Cursor、VSCodium 和 Windsurf，用法完全相同。

通过同一个扩展，你的本地模型还能在 VS Code 自带的聊天中回答。从命令面板运行 **NeuralGTR: 设置本地 API 密钥**，粘贴桌面应用显示的密钥，模型就会出现在聊天的模型选择器中。
