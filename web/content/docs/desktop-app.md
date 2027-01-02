---
title: The desktop app
description: NeuralGTR Desktop for macOS, Windows and Linux: local models, NeuralGTR Code, computer access and screen control. Availability and first run.
section: apps
order: 10
reviewed: 2026-12-29
sources: docs/product/desktop-core.md
---

NeuralGTR Desktop is the main way to use NeuralGTR: the whole workspace as an app on your computer, plus the things a browser can't do.

## Availability

Download it from the [download page](https://neuralgtr.com/download). It runs on Intel, AMD and Arm processors. On a Mac you can also install it with Homebrew: `brew install --cask neuralgtr/tap/neuralgtr`. On Windows, winget does the same: `winget install NeuralGTR.NeuralGTR`.

| System | Needs | File |
| --- | --- | --- |
| Mac | macOS 13.5 or later | `.dmg`, one for Apple silicon and one for Intel |
| Windows | Windows 10 (version 1809) or later | installer |
| Linux | Ubuntu 22.04, Debian 12, Fedora 36 or newer; on Arm, Ubuntu 24.04, Debian 13, Fedora 40 or newer | `.deb`, `.rpm`, AppImage, `.tar.xz`, Flatpak, Snap or a recipe for Arch |

The Windows installer isn't signed yet, so Windows may warn you the first time: choose **More info → Run anyway**. If **Smart App Control** is on in Windows 11, it can block the installer, and Windows has no exception for a single app. The download page shows the file's SHA-256, so you can check that you have the right one.

The Flatpak, and on Ubuntu 24.04 or newer the AppImage and the `.tar.xz`, ask for your password to set up the built-in browser, and again when an update brings a new version of it. Until then, websites open in your own browser.

## Updates

- **Mac, Windows and AppImage:** the app downloads a new version in the background and puts it in place when you close it, or at once when you choose **Restart Now**. Nothing you have running is cut off without asking.
- **`.deb` and `.rpm`:** new versions come with your system's own updates. Installing the package adds our package repository for that.
- **`.tar.xz`, Flatpak, Snap and Arch:** the app tells you when a new version is out, and you install it over the one you have.

An AppImage or the `.tar.xz` adds nothing to your system by itself. **Settings → General → Show in the apps menu** puts NeuralGTR there and lets it open its links.

A new version reaches everyone over about a week. **Check for Updates…** in the app menu (in the **File** menu on Windows and Linux) gets it now.

## What it adds to the web app

- **[Local models](/local-models)**: download a model and run it on your computer, so chats never leave it.
- **[NeuralGTR Code](/code)**: a coding agent that works in a folder on your computer.
- **[Computer access and screen control](/computer-access)**: the model can run commands, read and write files, and use your apps, with your OK.
- **[Your phone and other browsers](/phone-and-remote)**: follow and steer Code sessions away from your desk.
- **A built-in browser**: open any website beside your Code session, with tabs and saved sign-ins, and let the agent use a site after you allow it. Its options are in **Settings → Browser**. Videos that a website offers only as MP4 don't play yet on Macs with an Intel processor.
- **Tabs and windows for Code**: keep several sessions open as tabs, or move one to its own window.
- **File previews**: PDF, Word, Excel, PowerPoint, pictures and text open inside the app.
- **There when you sign in to your computer**: **Settings → General → Start at login** opens the app for you. It's off until you turn it on.
- **Your own look and keys**: pick a theme in **Settings → Appearance** and change shortcuts in **Settings → Keyboard shortcuts**.
- No account needed: the app runs entirely on your computer. Signing in is optional and adds your account's providers and sync.

## First run

The first time it opens, the app sets itself up in a few short steps:

1. **How it looks:** system, light, dark or a color theme.
2. **An account, or none:** you don't need one. It keeps your chats the same on all your devices, with a copy if this computer is lost, and adds scheduled and shared chats. You choose what may be saved to it before you sign in.
3. **What's switched on** (since version 0.8.0): Local Anywhere, the local API for other apps, memory, automatic web search, computer access and usage statistics, each with its switch.
4. **Where your chats run:**

| Choice | What happens | Where messages go |
| --- | --- | --- |
| **On this computer** (recommended) | A model recommended for your computer downloads and starts in one click | Nowhere: they stay on your computer |
| **With your own API key** | You connect a provider | That provider, under its terms |
| **NeuralGTR's hosted models** | Chats use the hosted default | Our servers, to be answered |

You can change your mind any time: the model in the model picker, the rest in **Settings**.

## On Linux with Wayland

The app runs through XWayland, which most desktops have. Without it, diagrams, HTML previews and Python in chats are shown by the built-in browser, once that is set up. On a screen with a scale like 125%, text can look a little blurred.

## Troubleshooting

**Help → Troubleshooting** has the logs and a private bug report. See [Troubleshooting](/troubleshooting).
