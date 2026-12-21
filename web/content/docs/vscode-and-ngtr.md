---
title: ngtr and VS Code
description: Chat and code in a terminal with ngtr, sign in to your account, add your own models, and open it beside VS Code, Cursor or VSCodium.
section: apps
order: 30
reviewed: 2026-12-07
sources: docs/product/code.md#ngtr, docs/product/vscode.md
---

`ngtr` is [NeuralGTR Code](/code) in a terminal: the same agent, tools and safety rules as in the desktop app, in the folder you start it in. It also does plain chats with `ngtr chat`. The VS Code extension opens it beside your editor.

## Availability

`ngtr` comes with the desktop app, or installs on its own with `npm install -g @neuralgtr/ngtr` or `brew install neuralgtr/tap/ngtr`. It needs Node.js 22 or later. The VS Code extension is coming soon; until then, developers can build it from the [source code](https://github.com/NeuralGTR/NeuralGTR).

## Using ngtr

```bash
ngtr                                 # talk to the agent in this folder
ngtr -p "fix the failing test"       # one task; the reply is printed, then it exits
ngtr -c                              # go on with the last session in this folder
ngtr stats                           # sessions, tokens and cost in this folder
ngtr chat                            # a plain chat with a model (ngtr chat -p "…" for one question)
git diff | ngtr chat "review this"   # piped input goes with the question
```

## Your account and your own models

Out of the box, `ngtr` uses neuralgtr.com as a guest, like the browser app. `ngtr login` signs it in to your account in your browser, so it uses your account's models, keys and allowance; `ngtr logout` signs it out. Its session can chat and code, but it can't change your account.

`ngtr models add` adds models of your own. `ngtr` calls them straight from your computer, so their keys never leave it, and a model server on your computer works too:

```bash
ngtr models add anthropic                         # asks for your key without showing it
ngtr models add http://127.0.0.1:11434/v1 --name ollama
ngtr models                                       # every model ngtr can use
```

Useful options:

| Option | What it does |
| --- | --- |
| `--model <id>` | The model to use. |
| `--mode <mode>` | `ask` (default), `auto-edit`, `full-auto` or `plan`. See [Permissions and the sandbox](/code-permissions). |
| `--sandbox` | Run commands in the sandbox. |
| `--server <url>` | Another NeuralGTR server, such as one you host. |
| `--standalone` | No NeuralGTR server: use the provider keys in your environment. |
| `--file <path>` | Attach a file to the first message. |
| `--language <id>` | The language `ngtr` speaks, for this run. `/language` inside `ngtr` changes it for good. |

`ngtr -p "…" --output-format json` prints one JSON result at the end, for scripts and CI.

## In VS Code

Press **Cmd+Alt+G** (**Ctrl+Alt+G** on Windows and Linux), or run **NeuralGTR: Open ngtr with this file** from the Command Palette. `ngtr` opens in a terminal beside the editor, in your project's folder, with the open file or the lines you selected already in the message box.

It needs VS Code 1.146 or later. Editors built on VS Code, such as Cursor, VSCodium and Windsurf, work the same way.
