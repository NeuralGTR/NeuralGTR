---
title: Computer access and screen control
description: In the desktop app, let the model run commands, work with files anywhere on your computer and use your apps, with a question before every command.
section: code
order: 20
reviewed: 2026-11-30
sources: docs/product/desktop.md#computer-access, docs/product/desktop.md#screen-control
---

In the [desktop app](/desktop-app), chats and Code can reach beyond the project folder when you ask: install a tool, read a file in Downloads, or click through an app for you. Neither works on the web or in shared chats.

## Computer access

The model can run a terminal command, read and write files anywhere on your computer, open a link in your browser, use the clipboard and take a screenshot.

**Every call is asked** in a dialog from the app itself, showing exactly what will run or which file. There is no "always allow" for commands or writes. Your private folders, such as `~/.ssh`, need an extra tick for that one command.

To turn it off:

| Where | How |
| --- | --- |
| A Code session | **Inspector → Overview → Project → Computer** |
| Chats | **Settings → Chat → Computer access** |

## Screen control

With screen control, the model takes a screenshot and then clicks, types, scrolls and presses keys in your apps, on macOS, Windows and Linux.

- The first time, the app asks once whether to allow it. After that, your request is the go-ahead.
- Turn on **Ask before using each app** to be asked for every app. On Linux with Wayland, every action is asked.
- It never acts in NeuralGTR's own windows or in password managers, and only looks at terminals and system settings.
- While it works, a bar lets you **Pause** or **Stop** it at any time.

**Settings → Tools → Screen control** turns it off or on.
