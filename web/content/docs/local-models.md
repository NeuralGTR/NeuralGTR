---
title: Run AI models on your own computer
description: Download an open model and run it locally in the NeuralGTR desktop app, so your chats never leave your computer. Which size fits, and how to start one.
section: models
order: 0
reviewed: 2026-12-22
sources: docs/product/local-models.md, docs/product/local-models.md#a-local-api-for-other-apps, docs/product/providers.md
---

With a local model, NeuralGTR answers on your own computer: your chats never leave it, and it works offline. The [desktop app](/desktop-app) downloads and runs models for you with llama.cpp.

## Get a model

Open **Settings → Models → On this computer**. From top to bottom:

- **This computer**: its memory, graphics and free disk space. Every size on the page is judged against them.
- **Your models**: models you downloaded or added, with **Start**, **Stop** and remove.
- **Already on this computer**: models Ollama or LM Studio downloaded. **Use** adds one without a second copy.
- **Recommended for this computer**: a few good open models, each shown at the size your computer would get, with the memory it needs. Ones that fit are marked **Recommended**. **Get** downloads it and starts it.
- **Find a model**: search Hugging Face for any chat model in GGUF format, community fine-tunes included. **Sizes** lists every version of a model.
- **Add from a file or a link**: pick a `.gguf` file on disk, or paste a Hugging Face link to one.

NeuralGTR doesn't host or change these models. Check each model's license on its page.

## Will it fit?

A model needs memory for its file and for the chat it reads. As a rule of thumb:

| Computer | A model fits in about |
| --- | --- |
| Mac with Apple silicon | 60% of memory (70% above 36 GB) |
| PC with a graphics card | 90% of the card's memory |
| No graphics card | 60% of memory |

A model that's too big is never blocked: it's marked **May be slow** or **May not fit**, with how much it needs. NeuralGTR chooses the best version (quantization) that fits, and gives it the longest chat your memory allows.

## Use it

Your models appear first in the model picker as **This Mac: name** (or **This computer: name**). Pick one and send a message: it loads by itself, and unloads after 30 minutes without use. **Unload unused models** changes the time. Several can be loaded at once while memory lasts. While a model runs, the chat header shows **1 model running**, with **Stop** and **Stop all**. Models stop when you quit the app.

Models are saved in the app's own folder. To keep them somewhere else, for example on a bigger disk, use **Models folder** → **Change** in **Settings → Local models**. New downloads go there. Models you already have stay where they are and keep working.

**Faster replies** is on for each model: it writes several words at a time where it can, with the same answers. Edits to a text gain most.

**Check speed** under a model measures how fast it reads a prompt and writes an answer on this computer, in tokens a second, so you can compare sizes and settings.

## Your own version of a model

Under **Your models**, **Create your own model** gives a model on this computer a name, instructions of yours and, if you like, its own settings and an adapter (a LoRA file in GGUF). It shows up in the model picker and the local API like any other, and uses no extra memory without an adapter. **Save to share** puts it in one file for someone else; they need the same base model, and the app offers to download it.

## Speech, transcription and decisions

Some models don't chat: they read text aloud, write down recordings, or pick an answer with how sure they are. **Speech, transcription and decisions** in the same settings lists good ones to get. **Try it** under such a model lets you use it at once, and a switch makes it the voice or the voice input of the whole app, so your recordings stay on this computer.

## MLX on a Mac

On a Mac with Apple silicon you can also get models in MLX's format: switch **Find a model** to **MLX**. The first one installs the MLX engine, about 450 MB. The normal format (GGUF) is as fast or faster for most uses.

With MLX, **Remember conversations on disk** (off at first) keeps what the model has read, so a long chat goes on faster after the model was unloaded. Your messages are part of those files; private chats are never kept, and **Clear** deletes them all.

## Web search with a local model

The model and your chat stay on your computer. If it searches the web, the search words go to NeuralGTR's search server, or to the search engine you choose ([Web search](/web-search#in-the-desktop-app)).

## Already use Ollama or LM Studio?

Its models show up under **Already on this computer**. To chat through the running app instead, connect it as a custom provider: see [Bring your own provider](/providers#local-servers).

## Use them in your editor or other tools

**Local API for other apps** is in **Settings → Models → On this computer**. With it on, your local models answer other programs on this computer at `http://127.0.0.1:11800/v1`, in the OpenAI or Anthropic format, with a key the app shows. Copy the block for your tool (`OPENAI_BASE_URL` and `OPENAI_API_KEY`, or `ANTHROPIC_BASE_URL` and `ANTHROPIC_API_KEY`) and use a model's id from **Your models** as the model name. A request loads the model it names.

It is on from the start since version 0.8.0; before that you turn it on yourself. It listens only on this computer, and refuses web pages unless you list them. Anyone with the key can use your models from this computer; **New key** replaces it.

## Current limits

- Downloads come only from Hugging Face, one at a time.
- On the MLX engine, models only chat: no speech, transcription or adapters.

## From your phone

[Local Anywhere](/local-anywhere) lets your phone or any browser chat with the models on this computer.
