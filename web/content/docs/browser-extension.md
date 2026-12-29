---
title: NeuralGTR for Chrome
description: Let NeuralGTR use your own browser to read pages, click, type and fill in forms, and chat with it in Chrome's side panel.
section: apps
order: 20
reviewed: 2026-11-30
sources: docs/product/browser-extension.md
---

**NeuralGTR for Chrome** lets chats, NeuralGTR Code and `ngtr` use your own browser: open pages, read them, click, type and fill in forms, as you, signed in where you already are. It also adds a NeuralGTR chat to Chrome's side panel, next to the page you're on. It works with any model that can call tools.

## Availability

The extension is coming soon to the Chrome Web Store. Until then, developers can build it from the [source code](https://github.com/NeuralGTR/NeuralGTR) and load it unpacked in Chrome or Edge 125 or later.

## Using it

Once it's connected, ask in plain words: "check my order status on example.com" or "fill in this form with my details". You can also start a message with `/browser`.

- Everything happens in a tab group named **NeuralGTR**. Tabs outside it are never touched.
- The tab it's working in glows blue, and its own blue cursor shows where it clicks and types. Your mouse stays yours.
- **Pause NeuralGTR** in the side panel's **More** menu stops everything at once. Chrome's "is debugging this browser" bar does the same.

## Settings

Choose **Settings** in the side panel's **More** menu to change the extension's language and theme, the default model, your own instructions for its chat, which key sends a message, and your account and server. You can also export or delete the side panel's chats there.

## What it asks and what it never does

By default it acts in its tab group without asking, and the model is told to check with you before anything with real-world effects: buying, sending, posting, deleting or changing an account.

Pages can hide instructions meant to steer an AI. For sites you're wary of, you can:

- turn on **Ask before acting on a new site** or **Ask before every action** in the extension's settings, under **Sites**;
- add the site to **Never use**.

It never touches the browser's own pages, other extensions, local files, addresses with a password in them, or NeuralGTR's own app.
