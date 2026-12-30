<h1 align="center">NeuralGTR</h1>

<p align="center">
  <b>An open-source AI app that chats, codes, searches the web and uses your computer for you.</b><br>
  Start a coding task at your desk, then follow and approve it from your phone.
</p>

<p align="center">
  <a href="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh-Hans.md">简体中文</a></p>

<p align="center">
  <a href="https://neuralgtr.com/download">Download</a> ·
  <a href="#features">Features</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <img alt="NeuralGTR Desktop in use: a chart from a model on this computer, the model picker, a web search answer with sources, Code fixing two failing tests, and Settings → Models" src="docs/images/demo.gif" width="100%">
</p>

**NeuralGTR** works with any model: one running on your own computer, your own key for a provider or any
OpenAI-compatible server, or a hosted model. It's free, private by default and needs no account.
→ [Product direction](docs/product/direction.md)

## Features

| | |
| --- | --- |
| **Any model** | Local models with llama.cpp, and MLX on Macs (any GGUF from Hugging Face, sized to fit your computer, or the ones Ollama and LM Studio already have; loaded when you use them, and open to your editor through a local API; reading images, speaking and transcribing; your own versions with instructions and adapters; `ngtr launch` starts Claude Code, Codex and other coding tools on them; on a server without the app with `ngtr models serve` or a Docker image), your own keys (OpenAI, Anthropic, Gemini, OpenRouter and 40 more) or any OpenAI-compatible server. → [Local models](docs/product/local-models.md) · [Providers](docs/product/providers.md) |
| **Chat** | Web search with citations, attached files and folders, projects with their own files, instructions and memory (linked to Code folders), knowledge bases of your own documents, model presets, memory across chats, charts and tables in replies, voice mode, skills. → [Web app](docs/product/web.md) · [Search](docs/product/search.md) · [Memory](docs/product/memory.md) |
| **NeuralGTR Code** | A coding agent in a folder on your computer: a map of the project and its own test and build commands from the start, sandboxed commands, diffs and git (blame, conflicts, `gh` for pull requests and CI; history rewrites always asked), plan mode, subagents, MCP, plugins from npm or Git, a real terminal, `@` mentions of files; also `ngtr` in a terminal, inside Zed or JetBrains, served to your browser (`ngtr serve`), and on projects over SSH or in WSL. → [Code](docs/product/code.md) |
| **Connectors** | Notion, Linear, GitHub, Sentry and 40 more apps in one click, or any MCP server; and NeuralGTR as an MCP server for Claude and other AI apps (`ngtr mcp serve`). → [Connectors](docs/product/connectors.md) |
| **Desktop app** | macOS, Windows and Linux, with local models, computer access and screen control (one app in the background, or the whole screen), a built-in browser you share with the agent, session tabs and windows, file previews, themes and shortcuts of your own. A native app, written in Rust. → [Download](https://neuralgtr.com/download) · [Desktop](docs/product/desktop-core.md) |
| **Everywhere else** | Installable web app, a Chrome extension, VS Code, and your phone paired to the desktop: follow Code, or chat with your computer's local models (Local Anywhere), and invite friends or a team to them with a daily limit. → [Extension](docs/product/browser-extension.md) · [VS Code](docs/product/vscode.md) · [Phone](docs/product/phone.md) · [Local Anywhere](docs/product/local-anywhere.md) |
| **Accounts (optional)** | Passkeys, Google sign-in, encrypted sync across devices, shared chats and Code session links, models shared with other accounts (your server or key, with a daily limit per person), scheduled chats, password reset and security alerts by email. → [Accounts](docs/product/accounts.md) · [Sync](docs/product/sync.md) · [Email](docs/product/mail.md) |
| **Hosting** | The whole stack on Modal, with a GPU that scales to zero; an admin console on its own host with first-party usage statistics. → [Hosting](docs/operations/hosting.md) · [Admin](docs/product/admin.md) · [Usage statistics](docs/product/analytics.md) |

## Quickstart

**[Download the desktop app](https://neuralgtr.com/download)** for macOS, Windows or Linux ([coming from the earlier app?](https://docs.neuralgtr.com/moving)), or use NeuralGTR in the browser at
[neuralgtr.com/app](https://neuralgtr.com/app).

To run it from source you need Node.js. Then add a model in **Settings → Models**: your own API key, or a local server such as Ollama or
LM Studio ([Bring your own model](docs/product/providers.md)). The desktop app runs local models and searches the web with no setup.

```bash
cd web && npm install && npm run dev   # the app at http://localhost:3000/app
```

`ngtr`, NeuralGTR Code and chats in a terminal (`ngtr login` for your account, `ngtr models add` for your own models), installs from npm or Homebrew
([ngtr](docs/product/code.md#ngtr)):

```bash
npm install -g @neuralgtr/ngtr
brew install neuralgtr/tap/ngtr
```

<details>
<summary><b>Desktop app, extensions and more commands</b></summary>

```bash
(cd web && npm install) && (cd desktop && npm install && npm run web && npm run build)   # NeuralGTR Desktop, which needs Rust too: first what runs behind its window
cd app && cargo run --release -p ngtr-native -- --node "$(command -v node)" --app-host "$PWD/../desktop/dist/app-host.js" --data "$HOME/ngtr-native"   # then the app
cd desktop && npm run cli && node build/cli/ngtr.cjs    # ngtr in a terminal
cd extension && npm install && npm run build            # Chrome extension: load extension/dist unpacked
cd vscode && npm ci && npm run build                    # VS Code extension
```

Every command, with what it does: [AGENTS.md](AGENTS.md#commands). Optional services (web search,
document search, voice): [Web app](docs/product/web.md).
</details>

## Documentation

| | |
| --- | --- |
| **[The app](docs/README.md#the-app)** | web app, desktop, providers, search, memory, accounts, sync, extensions |
| **[Operations](docs/README.md#operations)** | hosting, services, security |
| **[Project](docs/README.md#project)** | decisions, roadmap |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Bug fixes and issues labelled [`help wanted`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22)
are the most welcome (start with [`good first issue`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22));
talk over other larger work first. Contributors sign the [Contributor License Agreement](CLA.md) once,
on their first pull request. Report security problems privately: [SECURITY.md](SECURITY.md).

### Contributors

Thank you to everyone who has made NeuralGTR better. → [All contributors](https://neuralgtr.com/contributors)

<a href="https://github.com/NeuralGTR/NeuralGTR/graphs/contributors">
  <img alt="The people who have contributed to NeuralGTR" src="https://contrib.rocks/image?repo=NeuralGTR/NeuralGTR&max=100&columns=12">
</a>

<p align="center">
  <a href="https://discord.gg/GC95BDGfcW" title="Discord"><img alt="Discord" src="https://img.shields.io/badge/-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  <a href="https://x.com/neuralgtr" title="X"><img alt="X" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=x&logoColor=white"></a>
  <a href="https://www.instagram.com/neuralgtr" title="Instagram"><img alt="Instagram" src="https://img.shields.io/badge/-E4405F?style=for-the-badge&logo=instagram&logoColor=white"></a>
  <a href="https://www.tiktok.com/@neuralgtr_" title="TikTok"><img alt="TikTok" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=tiktok&logoColor=white"></a>
  <a href="https://www.youtube.com/@neuralgtr" title="YouTube"><img alt="YouTube" src="https://img.shields.io/badge/-FF0000?style=for-the-badge&logo=youtube&logoColor=white"></a>
</p>

## License

Copyright (c) 2026 Cemal Shabinas. [GNU AGPL v3.0](LICENSE) (`AGPL-3.0-only`). The NeuralGTR name and logo
are not covered by the license: forks are welcome under their own name ([trademark policy](TRADEMARKS.md)).
