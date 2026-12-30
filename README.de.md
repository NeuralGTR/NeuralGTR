<h1 align="center">NeuralGTR</h1>

<p align="center">
  <b>Eine Open-Source-KI-App, die für dich chattet, programmiert, im Web sucht und deinen Computer bedient.</b><br>
  Starte eine Programmieraufgabe am Schreibtisch und verfolge und genehmige sie dann auf deinem Handy.
</p>

<p align="center">
  <a href="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="Lizenz: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh-Hans.md">简体中文</a></p>

<p align="center">
  <a href="https://neuralgtr.com/download">Download</a> ·
  <a href="#funktionen">Funktionen</a> ·
  <a href="#schnellstart">Schnellstart</a> ·
  <a href="docs/README.md">Dokumentation</a> ·
  <a href="CONTRIBUTING.md">Mitmachen</a>
</p>

<p align="center">
  <img alt="NeuralGTR Desktop im Einsatz: ein Diagramm von einem Modell auf diesem Computer, die Modellauswahl, eine Antwort aus der Websuche mit Quellen, Code repariert zwei fehlschlagende Tests, und Einstellungen → Modelle" src="docs/images/demo.gif" width="100%">
</p>

**NeuralGTR** funktioniert mit jedem Modell: einem, das auf deinem eigenen Computer läuft, deinem eigenen Schlüssel für einen Anbieter oder
einen OpenAI-kompatiblen Server, oder einem gehosteten Modell. Es ist kostenlos, standardmäßig privat und braucht kein Konto.
→ [Produktausrichtung](docs/product/direction.md)

## Funktionen

| | |
| --- | --- |
| **Jedes Modell** | Lokale Modelle mit llama.cpp und auf Macs mit MLX (jedes GGUF von Hugging Face, passend für deinen Computer, oder die, die Ollama und LM Studio schon haben; geladen, wenn du sie nutzt, und über eine lokale API für deinen Editor offen; sie lesen Bilder, sprechen und transkribieren; eigene Versionen mit Anweisungen und Adaptern; `ngtr launch` startet Claude Code, Codex und andere Coding-Tools damit; auf einem Server ohne die App mit `ngtr models serve` oder einem Docker-Image), deine eigenen Schlüssel (OpenAI, Anthropic, Gemini, OpenRouter und 40 weitere) oder jeder OpenAI-kompatible Server. → [Lokale Modelle](docs/product/local-models.md) · [Anbieter](docs/product/providers.md) |
| **Chat** | Websuche mit Quellenangaben, angehängte Dateien und Ordner, Projekte mit eigenen Dateien, Anweisungen und eigenem Gedächtnis (mit Code-Ordnern verknüpft), Wissenssammlungen aus deinen eigenen Dokumenten, Modellvorlagen, ein Gedächtnis über Chats hinweg, Diagramme und Tabellen in Antworten, Sprachmodus, Skills. → [Web-App](docs/product/web.md) · [Suche](docs/product/search.md) · [Gedächtnis](docs/product/memory.md) |
| **NeuralGTR Code** | Ein Coding-Agent in einem Ordner auf deinem Computer: von Anfang an eine Karte des Projekts und seine eigenen Test- und Build-Befehle, Befehle in der Sandbox, Diffs und git (blame, Konflikte, `gh` für Pull-Requests und CI; das Umschreiben der Historie wird immer erfragt), Planmodus, Subagenten, MCP, Plugins von npm oder Git, ein echtes Terminal, `@`-Erwähnungen von Dateien; dazu `ngtr` im Terminal, in Zed oder JetBrains, für deinen Browser (`ngtr serve`) und an Projekten über SSH oder in WSL. → [Code](docs/product/code.md) |
| **Konnektoren** | Notion, Linear, GitHub, Sentry und 40 weitere Apps mit einem Klick, oder jeder MCP-Server; und NeuralGTR selbst als MCP-Server für Claude und andere KI-Apps (`ngtr mcp serve`). → [Konnektoren](docs/product/connectors.md) |
| **Desktop-App** | macOS, Windows und Linux, mit lokalen Modellen, Computerzugriff und Bildschirmsteuerung (eine App im Hintergrund oder der ganze Bildschirm), einem eingebauten Browser, den du mit dem Agenten teilst, Sitzungen in Tabs und Fenstern, Dateivorschau, Designs und eigenen Tastenkürzeln. Eine native App, geschrieben in Rust. → [Download](https://neuralgtr.com/download) · [Desktop](docs/product/desktop-core.md) |
| **Überall sonst** | Installierbare Web-App, eine Chrome-Erweiterung, VS Code und dein Handy, gekoppelt mit dem Desktop: Code verfolgen oder mit den lokalen Modellen deines Computers chatten (Local Anywhere), und Freunde oder ein Team mit einem Tageslimit dazu einladen. → [Erweiterung](docs/product/browser-extension.md) · [VS Code](docs/product/vscode.md) · [Handy](docs/product/phone.md) · [Local Anywhere](docs/product/local-anywhere.md) |
| **Konten (optional)** | Passkeys, Anmeldung mit Google, verschlüsselte Synchronisierung zwischen Geräten, geteilte Chats und Links zu Code-Sitzungen, Modelle, die du mit anderen Konten teilst (dein Server oder Schlüssel, mit einem Tageslimit pro Person), geplante Chats, Passwort zurücksetzen und Sicherheitswarnungen per E-Mail. → [Konten](docs/product/accounts.md) · [Synchronisierung](docs/product/sync.md) · [E-Mail](docs/product/mail.md) |
| **Hosting** | Alles auf Modal, mit einer GPU, die auf null herunterskaliert; eine Admin-Konsole auf einem eigenen Host mit eigener Nutzungsstatistik. → [Hosting](docs/operations/hosting.md) · [Admin](docs/product/admin.md) · [Nutzungsstatistik](docs/product/analytics.md) |

## Schnellstart

**[Lade die Desktop-App herunter](https://neuralgtr.com/download)** für macOS, Windows oder Linux ([kommst du von der früheren App?](https://docs.neuralgtr.com/moving)), oder nutze NeuralGTR im Browser unter
[neuralgtr.com/app](https://neuralgtr.com/app).

Um es aus dem Quellcode zu starten, brauchst du Node.js. Füge dann unter **Einstellungen → Modelle** ein Modell hinzu: deinen eigenen API-Schlüssel oder
einen lokalen Server wie Ollama oder LM Studio ([Eigenes Modell mitbringen](docs/product/providers.md)). Die Desktop-App führt lokale Modelle aus und
sucht im Web, ohne dass du etwas einrichten musst.

```bash
cd web && npm install && npm run dev   # the app at http://localhost:3000/app
```

`ngtr`, also NeuralGTR Code und Chats im Terminal (`ngtr login` für dein Konto, `ngtr models add` für deine eigenen Modelle), installierst du über npm
oder Homebrew ([ngtr](docs/product/code.md#ngtr)):

```bash
npm install -g @neuralgtr/ngtr
brew install neuralgtr/tap/ngtr
```

<details>
<summary><b>Desktop-App, Erweiterungen und weitere Befehle</b></summary>

```bash
(cd web && npm install) && (cd desktop && npm install && npm run web && npm run build)   # NeuralGTR Desktop, braucht auch Rust: zuerst, was hinter dem Fenster läuft
cd app && cargo run --release -p ngtr-native -- --node "$(command -v node)" --app-host "$PWD/../desktop/dist/app-host.js" --data "$HOME/ngtr-native"   # dann die App
cd desktop && npm run cli && node build/cli/ngtr.cjs    # ngtr in a terminal
cd extension && npm install && npm run build            # Chrome extension: load extension/dist unpacked
cd vscode && npm ci && npm run build                    # VS Code extension
```

Alle Befehle mit Erklärung: [AGENTS.md](AGENTS.md#commands). Optionale Dienste (Websuche,
Dokumentsuche, Sprache): [Web-App](docs/product/web.md).
</details>

## Dokumentation

| | |
| --- | --- |
| **[Die App](docs/README.md#the-app)** | Web-App, Desktop, Anbieter, Suche, Gedächtnis, Konten, Synchronisierung, Erweiterungen |
| **[Betrieb](docs/README.md#operations)** | Hosting, Dienste, Sicherheit |
| **[Projekt](docs/README.md#project)** | Entscheidungen, Roadmap |

## Mitmachen

Siehe [CONTRIBUTING.md](CONTRIBUTING.md). Am willkommensten sind Fehlerbehebungen und Issues mit dem Label [`help wanted`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22)
(fang mit [`good first issue`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) an);
größere Vorhaben besprich bitte vorher. Wer beiträgt, unterschreibt einmal die [Contributor License Agreement](CLA.md),
beim ersten Pull-Request. Sicherheitsprobleme meldest du bitte vertraulich: [SECURITY.md](SECURITY.md).

### Mitwirkende

Danke an alle, die NeuralGTR besser gemacht haben. → [Alle Mitwirkenden](https://neuralgtr.com/contributors)

<a href="https://github.com/NeuralGTR/NeuralGTR/graphs/contributors">
  <img alt="Die Menschen, die zu NeuralGTR beigetragen haben" src="https://contrib.rocks/image?repo=NeuralGTR/NeuralGTR&max=100&columns=12">
</a>

<p align="center">
  <a href="https://discord.gg/GC95BDGfcW" title="Discord"><img alt="Discord" src="https://img.shields.io/badge/-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  <a href="https://x.com/neuralgtr" title="X"><img alt="X" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=x&logoColor=white"></a>
  <a href="https://www.instagram.com/neuralgtr" title="Instagram"><img alt="Instagram" src="https://img.shields.io/badge/-E4405F?style=for-the-badge&logo=instagram&logoColor=white"></a>
  <a href="https://www.tiktok.com/@neuralgtr_" title="TikTok"><img alt="TikTok" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=tiktok&logoColor=white"></a>
  <a href="https://www.youtube.com/@neuralgtr" title="YouTube"><img alt="YouTube" src="https://img.shields.io/badge/-FF0000?style=for-the-badge&logo=youtube&logoColor=white"></a>
</p>

## Lizenz

Copyright (c) 2026 Cemal Shabinas. [GNU AGPL v3.0](LICENSE) (`AGPL-3.0-only`). Name und Logo von NeuralGTR
fallen nicht unter die Lizenz: Forks sind unter eigenem Namen willkommen ([Markenrichtlinie](TRADEMARKS.md)).
