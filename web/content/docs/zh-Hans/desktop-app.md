---
title: 桌面应用
description: 适用于 macOS、Windows 和 Linux 的 NeuralGTR Desktop：本地模型、NeuralGTR Code、电脑访问和屏幕控制。获取方式与首次运行。
section: apps
order: 10
reviewed: 2026-11-30
sources: docs/product/desktop.md
translated: a124ec17616ee8d4
---

NeuralGTR Desktop 是使用 NeuralGTR 的主要方式：整个工作区作为一个应用装在你的电脑上，外加浏览器做不到的那些功能。

## 获取方式

从[下载页面](https://neuralgtr.com/download)下载适用于 macOS（13 或更高版本）、Windows（10 或更高版本）和 Linux 的版本。在 Mac 上也可以用 Homebrew 安装：`brew install --cask neuralgtr/tap/neuralgtr`。

应用会自动保持更新。在 macOS 和 Windows 上，它会在后台下载新版本，并在重启前询问你，所以你正在运行的任何东西都不会被中断。在 Linux 上，它会在有新版本时通知你并打开下载；把新版本安装在旧版本之上，你的对话和设置都会保留。应用菜单中的 **检查更新…** 会立即检查。Windows 安装程序目前还没有代码签名，所以第一次运行时 Windows 可能会发出警告：请选择 **更多信息 → 仍要运行**。

## 它比 Web 应用多了什么

- **[本地模型](/local-models)**：下载模型并在你的电脑上运行，对话从不离开电脑。
- **[NeuralGTR Code](/code)**：在你电脑上某个文件夹里工作的编程智能体。
- **[电脑访问与屏幕控制](/computer-access)**：经你同意后，模型可以运行命令、读写文件并使用你的应用。
- **[你的手机和其他浏览器](/phone-and-remote)**：离开办公桌时也能跟进和引导 Code 会话。
- 无需账号：应用完全在你的电脑上运行。登录是可选的，登录后可使用你账号的提供商和同步。

## 首次运行

第一次打开时，应用会问 **你的对话要在哪里运行？**

| 选项 | 会发生什么 | 消息发往哪里 |
| --- | --- | --- |
| **在这台电脑上**（推荐） | 一键下载并启动为你的电脑推荐的模型 | 哪里都不去：留在你的电脑上 |
| **使用你自己的 API 密钥** | 你连接一个提供商 | 该提供商，受其条款约束 |
| **NeuralGTR 的托管模型** | 对话使用托管的默认模型 | 我们的服务器，在那里得到回答 |

你随时可以在模型选择器中改变主意。

## 故障排除

**帮助 → 故障排除** 中有日志和私密的错误报告。请参阅[故障排除](/troubleshooting)。
