---
title: NeuralGTR Code
description: A coding agent that works in a folder on your computer: it reads, edits, runs commands and tests, shows every change as a diff, and works with any model.
section: code
order: 0
reviewed: 2026-11-30
sources: docs/product/desktop.md#the-coding-agent
---

**NeuralGTR Code** is a coding agent in the [desktop app](/desktop-app). Give it a task in a folder on your computer and it reads the code, edits files, runs commands and tests, and shows you every change. It works with any model that can call tools: a local one, your own provider, or a hosted one. It's also in a terminal as [ngtr](/vscode-and-ngtr).

## Start a session

1. Open **Code** in the sidebar (**Cmd+Shift+C**).
2. **Open folder…** picks a project, or **Start without a folder** makes a new one.
3. Describe the task, pick a model and a mode, and send it.

The line under the message box says where the task goes, like in chats. With a local model, your code never leaves your computer.

## Modes

| Mode | What it does without asking |
| --- | --- |
| **Ask first** (default) | Reads. Edits and commands are asked. |
| **Auto-edit** | Reads, edits and runs commands. Deletes are asked. |
| **Full auto** | Everything except commits and computer access. |
| **Plan** | Only reads, then ends with a plan for you to approve with **Approve and start**. |

When it asks, you can **Allow** once, **Always allow** (a command for this project, or all edits for the session) or **Decline**. Details in [Permissions and the sandbox](/code-permissions).

## While it works

- Every edit shows as a diff, and every command shows its output.
- Send a message while it works to steer it; it reads it between steps.
- Several sessions can run on one project at once. The sidebar says what each is doing.

## Review, undo and commit

- **Changes** in the Inspector shows every file the session changed.
- **Rewind** under any message goes back to before it; **Undo all changes in this session** goes back to the start.
- **Commit all** commits with your message. The agent never commits on its own, and never pushes to your default branch.

## Project instructions

Put an `AGENTS.md` file in your project with how to build, test and work on it. Code reads it before anything else in every session.
