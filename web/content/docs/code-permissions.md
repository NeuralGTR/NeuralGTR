---
title: Permissions and the sandbox
description: What NeuralGTR Code may do without asking, permission rules, and the optional sandbox that keeps commands inside your project folder.
section: code
order: 10
reviewed: 2026-11-30
sources: docs/product/desktop.md#permissions, docs/product/desktop.md#turning-the-sandbox-on-or-off, docs/product/desktop.md#permission-rules
---

NeuralGTR Code runs on your computer, so you decide what it may do. Three things work together: the session's mode, your permission rules, and the sandbox.

## Modes

**Ask first** asks before every edit and command; **Auto-edit** and **Full auto** do more on their own; **Plan** only reads. See [Modes](/code#modes). In every mode, commits and [computer access](/computer-access) are always asked.

## Permission rules

**Always allow** on a question saves a rule, such as "allow `npm test` in this project". You can see and edit the rules, allow or deny, for each project and for yourself. When rules disagree, the last match wins: the project's rules, then yours, then your team's.

## The sandbox

The sandbox is off by default: commands run as you, like in your own terminal, so things like signed commits and `git push` over SSH work. Turn it on per project with **Sandbox for commands** in the project's menu, or the **Sandbox** switch in the Inspector.

| | Sandbox off (default) | Sandbox on |
| --- | --- | --- |
| Where commands run | as you | limited to the project and temporary folders |
| Your keys (`~/.ssh`, keychains) | readable | unreadable |
| Network | on | the project's **Network** switch |

It works on macOS, Linux (with bubblewrap) and Windows. Turning it off again asks in the app's own dialog, so the agent can't do it on its own.

## Code you don't trust

Files and web pages can hide instructions meant to steer an AI. With the sandbox off, **Auto-edit** and **Full auto** run any command without asking, so such an instruction could run one as you. For code you don't trust, use **Ask first** or turn the sandbox on.

Commands never get the app's or your providers' keys, either way.
