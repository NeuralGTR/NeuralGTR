---
title: ngtr 与 VS Code
description: 用 ngtr 在终端中对话和编程，登录你的账号，添加你自己的模型，并在 VS Code、Cursor 或 VSCodium 旁边打开它。
section: apps
order: 30
reviewed: 2026-12-07
sources: docs/product/code.md#ngtr, docs/product/vscode.md
translated: 0d85195359362342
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

## 在 VS Code 中

按 **Cmd+Alt+G**（Windows 和 Linux 上为 **Ctrl+Alt+G**），或从命令面板运行 **NeuralGTR: Open ngtr with this file**。`ngtr` 会在编辑器旁边的终端中打开，位于你的项目文件夹，消息框里已经带上当前打开的文件或你选中的行。

它需要 VS Code 1.146 或更高版本。基于 VS Code 的编辑器，例如 Cursor、VSCodium 和 Windsurf，用法完全相同。
