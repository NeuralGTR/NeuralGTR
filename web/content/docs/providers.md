---
title: Bring your own provider
description: Connect your own API key for OpenAI, Anthropic, Gemini, OpenRouter and more, or any OpenAI-compatible server such as Ollama, and use it with every NeuralGTR feature.
section: models
order: 10
reviewed: 2026-11-30
sources: docs/product/providers.md
---

You can use NeuralGTR with your own key for an AI provider, or with any server that speaks the OpenAI API. Every feature works with them: web search, memory, files, visual answers, voice and Code.

## Connect a provider

1. Open **Settings → Models**, or **Connect your own API key** in the model picker.
2. Pick a provider and paste your API key.
3. Press **Test connection** to check it and see its models, then save.

Its models appear in the picker under **Your own models**, in a group for that connection.

## Supported providers

Over 40 providers have a ready-made entry, among them OpenAI, Anthropic, Google Gemini, DeepSeek, xAI, Mistral, Groq, Cerebras, Together AI, Fireworks AI, OpenRouter, Hugging Face, NVIDIA, DeepInfra, Moonshot (Kimi), Alibaba Cloud (Qwen), Z.ai, Cohere, Azure AI Foundry and Vercel AI Gateway, and local servers such as Ollama, LM Studio, vLLM, llama.cpp, LiteLLM and Jan. Type in **Search providers** to find one. **Custom** takes any other OpenAI-compatible server.

Under **Advanced** you can limit which models are shown and add extra headers (one `Name: value` per line), such as an organization id.

**Use a model the list doesn't show:** type its id in the picker's box and pick **Use … with** your connection.

Signing in with a chat subscription instead of an API key isn't offered: those providers only allow it in their own apps.

## Where your key is kept

You choose per connection:

- **This device**: the key stays in your browser. It's sent along with each request and used for that request only; the server never stores it.
- **Account** (signed in): the key is encrypted with your own key on the server. It's never sent back to the browser; you see only its last four characters.

You can remove a key at any time.

## Where your chats go

A chat with one of your models goes straight to that provider with your key, and the provider's own data policy applies. NeuralGTR's privacy promises cover the app and the models we host, not what an outside provider does. The model button always shows the provider's name, and NeuralGTR never picks an outside model for you.

Chats with your own key don't count against the hosted models' allowance.

## Local servers

To use Ollama or LM Studio, add a **Custom** connection with its address, for example `http://localhost:11434/v1` for Ollama. Local addresses work in the desktop app and when you run NeuralGTR yourself; the hosted web app can't reach your computer. In the desktop app you can also [run models directly](/local-models).
