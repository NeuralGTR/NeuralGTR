---
title: 常见问题
description: 关于 NeuralGTR 的常见问题解答：价格、账号、隐私、支持哪些模型，以及自行运行。
section: help
order: 10
reviewed: 2026-11-30
sources: docs/product/direction.md, docs/product/providers.md, docs/product/accounts.md
translated: 0f097fda18606b93
---

## NeuralGTR 免费吗？

是的。没有付费套餐。托管模型有使用额度，以便托管成本保持可承受；本地模型和你自己的提供商密钥没有额度限制。使用你自己的密钥时，你直接向提供商付费。

## 我需要账号吗？

不需要。访客可以对话，他们的对话保留在自己的浏览器中。账号会带来同步、分享和定时对话（[账号与同步](/accounts-and-sync)）。

## 你们会用我的对话训练模型吗？

不会。我们不用你的对话进行训练，消息文本也不会写入我们的服务器日志（[隐私](/privacy)）。

## 你们能读取我的对话吗？

你同步的数据用你自己的密钥加密，但这是服务器端加密：我们的服务器可以解密数据以便发回给你，并且在把每条消息传给托管模型时能看到它。如果想要任何服务器都看不到的对话，请在私密对话中使用[本地模型](/local-models)。

## 我可以使用哪些模型？

在你自己电脑上运行的模型，你自己的 OpenAI、Anthropic、Gemini、DeepSeek、xAI、Mistral、Groq、OpenRouter 等提供商的密钥，任何兼容 OpenAI 的服务器，以及我们托管的开放模型（[选择模型](/choosing-a-model)）。

## 可以离线使用吗？

在桌面应用中使用本地模型时可以。网页搜索和托管模型需要联网。

## 它是开源的吗？

是的，采用 GNU AGPL v3.0 许可证。代码在 [GitHub](https://github.com/NeuralGTR/NeuralGTR) 上。

## 我可以自己托管吗？

可以。整个应用都可以自托管，包括模型。运行方法请参阅[源代码](https://github.com/NeuralGTR/NeuralGTR)。

## 我在哪里提问？

在 GitHub 的 [Discussions](https://github.com/NeuralGTR/NeuralGTR/discussions) 中：**Q&A** 用于提问，**Ideas** 用于提建议。请先在那里搜索，也许已经有人问过了。

## 我在哪里报告问题？

在 [GitHub](https://github.com/NeuralGTR/NeuralGTR/issues) 上提交 issue。如果是安全问题，请按照仓库的安全政策私下报告。可附上的错误报告请参阅[故障排除](/troubleshooting)。
