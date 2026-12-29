---
title: Frequently asked questions
description: Answers to common questions about NeuralGTR: the price, accounts, privacy, which models it works with, and running it yourself.
section: help
order: 10
reviewed: 2026-11-30
sources: docs/product/direction.md, docs/product/providers.md, docs/product/accounts.md
---

## Is NeuralGTR free?

Yes. There is no paid plan. The hosted models have a usage allowance so hosting stays affordable; local models and your own provider keys have none. With your own key, you pay your provider directly.

## Do I need an account?

No. Guests can chat, and their chats stay in their browser. An account adds sync, sharing and scheduled chats ([Accounts and sync](/accounts-and-sync)).

## Do you train on my chats?

No. We don't train on your chats, and message text isn't written to our server logs ([Privacy](/privacy)).

## Can you read my chats?

Your synced data is encrypted with your own key, but it's server-side encryption: our server can decrypt it to send it back to you, and it sees each message while passing it to a hosted model. For chats no server ever sees, use a [local model](/local-models) in a private chat.

## Which models can I use?

Models running on your own computer, your own key for OpenAI, Anthropic, Gemini, DeepSeek, xAI, Mistral, Groq, OpenRouter and others, any OpenAI-compatible server, and the open models we host ([Choosing a model](/choosing-a-model)).

## Does it work offline?

In the desktop app, with a local model, yes. Web search and hosted models need the internet.

## Is it open source?

Yes, under the GNU AGPL v3.0. The code is on [GitHub](https://github.com/NeuralGTR/NeuralGTR).

## Can I host it myself?

Yes. The whole app can be self-hosted, models included. See the [source code](https://github.com/NeuralGTR/NeuralGTR) for how to run it.

## Where do I ask a question?

In [Discussions](https://github.com/NeuralGTR/NeuralGTR/discussions) on GitHub: **Q&A** for questions and **Ideas** for suggestions. Search there first, someone may have asked already.

## Where do I report a problem?

Open an issue on [GitHub](https://github.com/NeuralGTR/NeuralGTR/issues). For a security problem, follow the repository's security policy and report it privately. See [Troubleshooting](/troubleshooting) for a bug report you can attach.
