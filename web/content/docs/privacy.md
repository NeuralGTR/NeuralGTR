---
title: Privacy
description: What NeuralGTR does with your chats: where they're kept, where they go for each kind of model, what's encrypted, and what we never do.
section: privacy
order: 0
reviewed: 2026-12-10
sources: docs/product/direction.md, docs/product/sync.md, docs/product/providers.md
---

NeuralGTR is private by default. This page says plainly what happens to your chats, including the limits.

## Where your chats go

It depends on the model you pick, and the model button always shows which:

| Model | Where a chat goes |
| --- | --- |
| **On this computer** (desktop app) | Nowhere. It never leaves your computer. If it searches the web, the search words go to the search engine ([Web search](/web-search#in-the-desktop-app)). |
| **Your computer, from your phone** ([Local Anywhere](/local-anywhere)) | To your computer, end-to-end encrypted. Our relay passes it along and can't read it. |
| **Your own provider** | Straight to that company with your key. Its own data policy applies. |
| **Hosted open models** | Our servers, where the model answers it. They run on servers we control, not through another company's AI service. |

## What we promise

- **No account needed.** Guests chat without one, and their chats stay in their browser.
- **We don't train on your chats.**
- **Message text isn't written to our server logs.**
- **Synced data is encrypted** with a key of your own when you sign in.
- **Private chats never leave your device**, not even for sync.
- **The code is open source** (AGPL-3.0), and you can host the whole app yourself, models included.

## What encryption does and doesn't do

Your synced chats, memories and settings are encrypted on our server with your own key, which protects them if the database or a backup is read. It's server-side encryption: the running server can decrypt them to send them back to you, and it sees each message while it passes it to the model. If you want a chat that never reaches any server, use a [local model](/local-models) in a private chat.

## Your own keys

Provider keys are secrets: kept in your browser, or encrypted in your account, never logged and never sent back to your browser after saving. See [Bring your own provider](/providers#where-your-key-is-kept).

## Voice

Which speech engine hears your voice depends on your browser and setup. See [Voice](/voice#where-your-audio-goes).
