---
title: 使用你自己的提供商
description: 连接你自己的 OpenAI、Anthropic、Gemini、OpenRouter 等 API 密钥，或任何兼容 OpenAI 的服务器（如 Ollama），并在 NeuralGTR 的所有功能中使用。
section: models
order: 10
reviewed: 2026-11-30
sources: docs/product/providers.md
translated: 2a793c3b1b876194
---

你可以用自己的 AI 提供商密钥使用 NeuralGTR，也可以连接任何支持 OpenAI API 的服务器。所有功能都能配合使用：网页搜索、记忆、文件、可视化回答、语音和 Code。

## 连接提供商

1. 打开 **设置 → 模型**，或在模型选择器中选择连接你自己的 API 密钥。
2. 选择一个提供商并粘贴你的 API 密钥。
3. 点击 **测试连接** 来检查密钥并查看它的模型，然后保存。

它的模型会出现在选择器的 **你自己的模型** 下，归在该连接的分组里。

## 支持的提供商

40 多个提供商有现成的条目，其中包括 OpenAI、Anthropic、Google Gemini、DeepSeek、xAI、Mistral、Groq、Cerebras、Together AI、Fireworks AI、OpenRouter、Hugging Face、NVIDIA、DeepInfra、Moonshot (Kimi)、Alibaba Cloud (Qwen)、Z.ai、Cohere、Azure AI Foundry 和 Vercel AI Gateway，以及 Ollama、LM Studio、vLLM、llama.cpp、LiteLLM 和 Jan 等本地服务器。在提供商搜索框中输入即可查找。**自定义服务器** 可接入任何其他兼容 OpenAI 的服务器。

在 **高级** 中，你可以限制显示哪些模型，并添加额外的请求头（每行一个 `Name: value`），例如组织 ID。

**使用列表中没有的模型：** 在选择器的输入框中输入它的 ID，然后选择用你的连接 **使用 …**。

不提供用聊天订阅代替 API 密钥登录：这些提供商只允许在它们自己的应用中这样做。

## 你的密钥保存在哪里

你可以为每个连接选择：

- **此设备**：密钥留在你的浏览器中。它随每个请求一起发送，只用于该请求；服务器从不保存它。
- **账号**（已登录）：密钥在服务器上用你自己的密钥加密。它从不发回浏览器；你只能看到它的最后四个字符。

你可以随时删除密钥。

## 你的对话发往哪里

与你自己的模型的对话会用你的密钥直接发往该提供商，并适用该提供商自己的数据政策。NeuralGTR 的隐私承诺涵盖应用和我们托管的模型，不涵盖外部提供商的行为。模型按钮始终显示提供商的名称，NeuralGTR 从不替你选择外部模型。

使用你自己密钥的对话不计入托管模型的用量额度。

## 本地服务器

要使用 Ollama 或 LM Studio，请添加一个带有其地址的 **自定义服务器** 连接，例如 Ollama 用 `http://localhost:11434/v1`。本地地址可在桌面应用中使用，也可在你自己运行 NeuralGTR 时使用；托管的网页应用无法访问你的电脑。在桌面应用中，你还可以[直接运行模型](/local-models)。
