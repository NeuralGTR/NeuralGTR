---
title: 故障排除
description: 解决 NeuralGTR 的常见问题：第一次回复慢、提供商连不上、本地模型无法启动，以及如何生成私密的错误报告。
section: help
order: 0
reviewed: 2026-12-27
sources: docs/operations/troubleshooting.md, docs/product/web.md#waiting, docs/product/providers.md
translated: 1417d714e640d6b5
---

大多数问题都有快速的解决办法。如果你的问题不在这里，一份错误报告能帮我们找到它。

## 第一次回复需要一段时间

托管模型在无人使用时会关闭。空闲一段时间后，第一条消息需要等待一个模型启动，对话中会显示 **正在启动 GPU…**。之后的回复会很快。使用你自己的提供商时，对话会显示正在等待该提供商；如果持续很久，请查看提供商的状态页面。

## 提供商连不上

- 在 **设置 → 模型** 中点击 **测试连接**，查看提供商自己返回的错误。
- 检查密钥是否有效，以及在提供商那里是否还有余额。
- 对于 Ollama 等本地服务器，检查它是否正在运行，并使用桌面应用：托管的网页应用无法访问你的电脑。

## “你已达到上限”

托管模型有用量额度。提示信息会说明何时恢复。你自己的提供商密钥和本地模型没有额度限制（[托管模型](/hosted-models#the-usage-allowance)）。

## 本地模型无法启动

桌面应用自带 llama.cpp，无需安装任何东西。如果应用提示缺少 llama-server，请从[下载页面](/desktop-app)重新安装应用。如果某个模型标为 **可能装不下**，请换一个更小的（[本地模型](/local-models#will-it-fit)）。

## MP4 视频在 Linux 上无法播放

内置浏览器使用你电脑上安装的 FFmpeg 播放 MP4 视频。安装后请重启应用：

- **Ubuntu 和 Debian：** `sudo apt install ffmpeg`
- **Fedora：** 自带的 FFmpeg 不含大多数 MP4 视频使用的 H.264。先启用 [RPM Fusion](https://rpmfusion.org/Configuration)，再运行 `sudo dnf install libavcodec-freeworld`
- **openSUSE：** [Packman](https://en.opensuse.org/Additional_package_repositories) 软件源中的 FFmpeg
- **Arch：** `sudo pacman -S ffmpeg`

## 在公司网络中

出现 `unable to get local issuer certificate` 之类的错误，意味着有代理或公司证书挡在中间。桌面应用和 `ngtr` 可以使用你所在网络的代理和证书。

## 日志和错误报告

| | 桌面应用 | `ngtr` |
| --- | --- | --- |
| 日志 | **帮助 → 故障排除 → 显示日志** | `ngtr debug logs` |
| 错误报告 | **帮助 → 故障排除 → 保存错误报告…** | `ngtr debug report` |

日志只包含错误和警告，从不包含你或模型写的内容，也从不包含密钥。错误报告是保存在你电脑上的文件，从不上传。它不包含你的对话、文件和密钥，并隐藏你的用户名、电子邮件地址和令牌。把它附加到 issue 之前，请先读一遍。
