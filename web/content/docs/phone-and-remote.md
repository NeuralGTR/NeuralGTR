---
title: Code on your phone and other browsers
description: Pair your phone or another browser with the desktop app to follow, answer and steer NeuralGTR Code sessions away from your desk, end-to-end encrypted.
section: code
order: 30
reviewed: 2026-11-30
sources: docs/product/phone.md, docs/product/remote.md
---

You can follow a NeuralGTR Code session from your phone, or drive Code on your computer from a browser elsewhere. The connection goes through a relay, end-to-end encrypted: the relay passes messages along but can't read them. To chat with your computer's local models from your phone, see [Local Anywhere](/local-anywhere).

## Access levels

Each paired phone or browser gets one of three:

| Level | It may |
| --- | --- |
| **Watch only** | follow sessions |
| **Answer and steer** | also answer the agent's questions and send messages to a running session |
| **Full control** | also start sessions and work in the full Code workspace |

You can change a device's level, or remove it, at any time. Your computer checks every request from a paired device itself.

## Pair a phone

In the desktop app, open **Settings → Code → Phones and browsers**, type the relay address, choose the access level, and scan the QR code with your phone. The phone gets a page, not an app, and can show notifications when a session needs you.

## Use Code from another browser

With both signed in to the same account:

1. In the desktop app, turn on **Connect through your account** in **Settings → Code → Phones and browsers**.
2. In the browser, open **Code**, press **Code Remotely** and pick your computer.
3. Your computer asks in its own dialog, showing a six-digit code the browser shows too. Choose the access level, or **Don't allow**.

Your code and files stay on your computer; the browser only shows what the session does.
