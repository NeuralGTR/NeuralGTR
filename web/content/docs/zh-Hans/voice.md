---
title: 语音
description: 用麦克风按钮口述消息，或在语音模式中来回对话。每种语音引擎会把你的音频发往哪里。
section: features
order: 20
reviewed: 2026-11-30
sources: docs/product/web.md#voice-input, docs/product/web.md#voice-mode, docs/product/web.md#privacy-of-speech-features
translated: 496898430b4a996e
---

你可以用说话代替打字：麦克风按钮会把语音转成消息框里的文字，语音模式则让你进行口头对话。

## 语音模式

按下消息框中的声波按钮（消息框为空时显示）。自然地说话：它会察觉你何时说完，并大声回答。说话即可打断它，或者点击圆圈；**结束** 会停止语音模式。第一次使用时，它会下载一个自然的声音，之后在你的浏览器中运行。

## 你的音频去了哪里

NeuralGTR 会使用它能用的最私密的语音引擎：

| 引擎 | 何时使用 | 音频去向 |
| --- | --- | --- |
| 这台电脑上的 Whisper | 当你自己运行 NeuralGTR 并配有 Whisper 服务器时 | 留在那台电脑上 |
| 浏览器中的 Whisper | 在桌面应用中，以及没有语音识别的浏览器中 | 哪里也不去：它在你的设备上运行 |
| 浏览器自带的语音识别 | 其他情况 | 你的浏览器厂商的语音服务（Chrome 中为 Google，Safari 中为 Apple） |

语音模式的语音回答和语音检测始终在你的浏览器中运行，因此回答的文字永远不会为了朗读而发送到任何地方。麦克风只有在你按下后才会录音。
