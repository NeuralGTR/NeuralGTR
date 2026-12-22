---
title: The desktop app
description: NeuralGTR Desktop for macOS, Windows and Linux: local models, NeuralGTR Code, computer access and screen control. Availability and first run.
section: apps
order: 10
reviewed: 2026-12-22
sources: docs/product/desktop.md
---

NeuralGTR Desktop is the main way to use NeuralGTR: the whole workspace as an app on your computer, plus the things a browser can't do.

## Availability

Download it for macOS (13 or later), Windows (10 or later) and Linux from the [download page](https://neuralgtr.com/download). On a Mac you can also install it with Homebrew: `brew install --cask neuralgtr/tap/neuralgtr`.

The app keeps itself up to date. On macOS and Windows it downloads a new version in the background and asks before restarting, so nothing you have running is cut off. On Linux it tells you when a new version is out and opens its download; install it over the old one and your chats and settings stay. **Check for Updates…** in the app menu checks now. The Windows installer isn't code-signed yet, so Windows may warn you the first time: choose **More info → Run anyway**.

## What it adds to the web app

- **[Local models](/local-models)**: download a model and run it on your computer, so chats never leave it.
- **[NeuralGTR Code](/code)**: a coding agent that works in a folder on your computer.
- **[Computer access and screen control](/computer-access)**: the model can run commands, read and write files, and use your apps, with your OK.
- **[Your phone and other browsers](/phone-and-remote)**: follow and steer Code sessions away from your desk.
- **A built-in browser**: open any website beside your Code session, with tabs and saved sign-ins, and let the agent use a site after you allow it. Its options are in **Settings → Browser**.
- **Tabs and windows for Code**: keep several sessions open as tabs, or move one to its own window.
- **File previews**: PDF, Word, Excel, PowerPoint, pictures and text open inside the app.
- **Your own look and keys**: pick a theme in **Settings → Appearance** and change shortcuts in **Settings → Keyboard shortcuts**.
- No account needed: the app runs entirely on your computer. Signing in is optional and adds your account's providers and sync.

## First run

The first time it opens, the app asks **Where should your chats run?**

| Choice | What happens | Where messages go |
| --- | --- | --- |
| **On this computer** (recommended) | A model recommended for your computer downloads and starts in one click | Nowhere: they stay on your computer |
| **With your own API key** | You connect a provider | That provider, under its terms |
| **NeuralGTR's hosted models** | Chats use the hosted default | Our servers, to be answered |

You can change your mind any time in the model picker.

## Troubleshooting

**Help → Troubleshooting** has the logs and a private bug report. See [Troubleshooting](/troubleshooting).
