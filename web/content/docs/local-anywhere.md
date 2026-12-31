---
title: Use your computer's models from your phone
description: Local Anywhere lets your phone or any browser chat with the AI models on your own computer, end-to-end encrypted, with nothing to install on the phone.
section: models
order: 1
reviewed: 2026-12-10
sources: docs/product/local-anywhere.md
---

With **Local Anywhere**, your computer runs the model and you chat from your phone, a tablet or another computer's browser. It needs version 0.2.0 or newer of the [desktop app](/desktop-app). If you don't see the setting, update the app.

## Connect a phone

1. In the desktop app, open **Settings → Models → On this computer** and get a [local model](/local-models).
2. On the same page, **Local Anywhere** is on from the start since version 0.8.0. In an older version, turn it on. Nobody gets in before you connect or allow a device.
3. Press **Connect a phone or browser** and scan the code with your phone's camera.
4. On the phone, tap **Start chatting**. Your computer's models are in the model menu.

Signed in to the same account on both? Skip the code: open **Settings → Models → Your computers** in the browser, press **Connect**, and allow it on the computer when both show the same six digits.

## Keep it reachable

The computer must be awake with NeuralGTR open; its window can be closed. Turn on **Keep this computer awake** to reach it at any time. Closing a laptop's lid still puts it to sleep.

If you lock your phone during a reply, the computer finishes it and you read on when you come back.

## What a connected device can do

It can chat with the local models on that computer, and nothing else: no files, no Code sessions, no API keys. Remove a device at any time under **Connected devices**.

Messages between the two are end-to-end encrypted. They pass through our relay, which can't read them; it sees when the two are connected and how much they send. Chats are then saved like any other chat in that browser, so they sync if you're signed in. Use a **Private** chat to keep one out of sync.

## Good to know

- Files and knowledge bases are searched by words, not by meaning, so their text isn't sent to a server for it.
- Scheduled chats can't use these models.
- Up to 10 devices can be connected to a computer.
