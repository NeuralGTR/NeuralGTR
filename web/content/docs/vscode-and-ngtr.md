---
title: ngtr and VS Code
description: Use NeuralGTR Code in a terminal with ngtr, and open it beside your editor in VS Code, Cursor or VSCodium with the open file already attached.
section: apps
order: 30
reviewed: 2026-11-30
sources: docs/product/desktop.md#ngtr, docs/product/vscode.md
---

`ngtr` is [NeuralGTR Code](/code) in a terminal: the same agent, tools and safety rules as in the desktop app, in the folder you start it in. The VS Code extension opens it beside your editor.

## Availability

`ngtr` comes with the desktop app, or installs on its own with `npm install -g @neuralgtr/ngtr` or `brew install neuralgtr/tap/ngtr`. It needs Node.js 22 or later. The VS Code extension is coming soon; until then, developers can build it from the [source code](https://github.com/NeuralGTR/NeuralGTR).

## Using ngtr

```bash
ngtr                                 # talk to the agent in this folder
ngtr -p "fix the failing test"       # one task; the reply is printed, then it exits
ngtr -c                              # go on with the last session in this folder
ngtr stats                           # sessions, tokens and cost in this folder
```

Useful options:

| Option | What it does |
| --- | --- |
| `--model <id>` | The model to use. |
| `--mode <mode>` | `ask` (default), `auto-edit`, `full-auto` or `plan`. See [Permissions and the sandbox](/code-permissions). |
| `--sandbox` | Run commands in the sandbox. |
| `--standalone` | No NeuralGTR server: use the provider keys in your environment. |
| `--file <path>` | Attach a file to the first message. |

`ngtr -p "…" --output-format json` prints one JSON result at the end, for scripts and CI.

## In VS Code

Press **Cmd+Alt+G** (**Ctrl+Alt+G** on Windows and Linux), or run **NeuralGTR: Open ngtr with this file** from the Command Palette. `ngtr` opens in a terminal beside the editor, in your project's folder, with the open file or the lines you selected already in the message box.

It needs VS Code 1.146 or later. Editors built on VS Code, such as Cursor, VSCodium and Windsurf, work the same way.
