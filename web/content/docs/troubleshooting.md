---
title: Troubleshooting
description: Fix common NeuralGTR problems: slow first replies, a provider that won't connect, local models that don't start, and how to make a private bug report.
section: help
order: 0
reviewed: 2026-12-27
sources: docs/operations/troubleshooting.md, docs/product/web.md#waiting, docs/product/providers.md
---

Most problems have a quick fix. If yours isn't here, a bug report helps us find it.

## The first reply takes a while

Hosted models shut down when no one uses them. After a quiet spell, the first message waits while one starts, and the chat says **Starting the GPU…**. Later replies are quick. With your own provider, the chat says **Waiting for** the provider instead; check the provider's status page if it lasts.

## A provider won't connect

- Press **Test connection** in **Settings → Models** to see the provider's own error.
- Check that the key is current and has credit with the provider.
- For a local server such as Ollama, check it's running, and use the desktop app: the hosted web app can't reach your computer.

## "You've reached the limit"

The hosted models have a usage allowance. The message says when it frees up. Your own provider keys and local models have no allowance ([Hosted models](/hosted-models#the-usage-allowance)).

## A local model won't start

The desktop app brings its own llama.cpp, so nothing needs installing. If the app says llama-server is missing, reinstall the app from the [download page](/desktop-app). If a model is marked **May not fit**, try a smaller one ([Local models](/local-models#will-it-fit)).

## An MP4 video doesn't play on Linux

The built-in browser plays MP4 videos with the FFmpeg installed on your computer. Install it, then restart the app:

- **Ubuntu and Debian:** `sudo apt install ffmpeg`
- **Fedora:** its own FFmpeg leaves out H.264, which most MP4 videos use. Turn on [RPM Fusion](https://rpmfusion.org/Configuration), then `sudo dnf install libavcodec-freeworld`
- **openSUSE:** FFmpeg from the [Packman](https://en.opensuse.org/Additional_package_repositories) repository
- **Arch:** `sudo pacman -S ffmpeg`

## Behind a company network

Errors such as `unable to get local issuer certificate` mean a proxy or company certificate is in the way. The desktop app and `ngtr` can use your network's proxy and certificates.

## Logs and bug reports

| | Desktop app | `ngtr` |
| --- | --- | --- |
| Logs | **Help → Troubleshooting → Show Logs** | `ngtr debug logs` |
| Bug report | **Help → Troubleshooting → Save Bug Report…** | `ngtr debug report` |

Logs hold only errors and warnings, never what you or the model wrote, and never keys. A bug report is a file saved on your computer, never uploaded. It leaves out your chats, files and keys, and hides your user name, email addresses and tokens. Read it before you attach it to an issue.
