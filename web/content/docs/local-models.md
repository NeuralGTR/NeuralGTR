---
title: Run AI models on your own computer
description: Download an open model and run it locally in the NeuralGTR desktop app, so your chats never leave your computer. Which size fits, and how to start one.
section: models
order: 0
reviewed: 2026-11-30
sources: docs/product/desktop.md#local-models, docs/product/providers.md
---

With a local model, NeuralGTR answers on your own computer: your chats never leave it, and it works offline. The [desktop app](/desktop-app) downloads and runs models for you with llama.cpp.

## Get a model

Open **Settings → Models → On this computer**. From top to bottom:

- **This computer**: its memory, graphics and free disk space. Every size on the page is judged against them.
- **Your models**: models you downloaded or added, with **Start**, **Stop** and remove.
- **Recommended for this computer**: a few good open models, each shown at the size your computer would get. Ones that fit are marked **Recommended**. **Get** downloads it and starts it.
- **Find a model**: search Hugging Face for any chat model in GGUF format, community fine-tunes included. **Sizes** lists every version of a model.
- **Add from a file or a link**: pick a `.gguf` file on disk, or paste a Hugging Face link to one.

NeuralGTR doesn't host or change these models. Check each model's license on its page.

## Will it fit?

A model needs about its file size plus 10%, and another 1.5 GB to run. As a rule of thumb:

| Computer | A model fits in about |
| --- | --- |
| Mac with Apple silicon | 60% of memory (70% above 36 GB) |
| PC with a graphics card | 90% of the card's memory |
| No graphics card | 60% of memory |

A model that's too big is never blocked: it's marked **May be slow** or **May not fit**, with how much it needs. When you pick a model, NeuralGTR chooses the best version (quantization) that fits.

## Use it

A running model appears first in the model picker as **This Mac: name** (or **This computer: name**) and is the default for new chats. While a model runs, the chat header shows **1 model running**, with **Stop** and **Stop all**. Models stop when you quit the app.

## Already use Ollama or LM Studio?

Connect it as a custom provider: see [Bring your own provider](/providers#local-servers).

## Current limits

- Running a model needs llama.cpp's `llama-server`: Homebrew's on macOS, or one in `/usr/local/bin` or `/usr/bin` on Linux. Windows can find and download models, but can't run them yet.
- Downloads come only from Hugging Face, one at a time.
