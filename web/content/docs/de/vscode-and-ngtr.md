---
title: ngtr und VS Code
description: Chatte und programmiere im Terminal mit ngtr, melde dich bei deinem Konto an, füge eigene Modelle hinzu und öffne es neben VS Code, Cursor oder VSCodium.
section: apps
order: 30
reviewed: 2026-12-07
sources: docs/product/code.md#ngtr, docs/product/vscode.md
translated: 0d85195359362342
---

`ngtr` ist [NeuralGTR Code](/code) im Terminal: derselbe Agent, dieselben Werkzeuge und Sicherheitsregeln wie in der Desktop-App, in dem Ordner, in dem du es startest. Mit `ngtr chat` führt es auch einfache Chats. Die VS-Code-Erweiterung öffnet es neben deinem Editor.

## Verfügbarkeit

`ngtr` kommt mit der Desktop-App oder lässt sich einzeln installieren, mit `npm install -g @neuralgtr/ngtr` oder `brew install neuralgtr/tap/ngtr`. Es braucht Node.js 22 oder neuer. Die VS-Code-Erweiterung kommt bald; bis dahin können Entwickler sie aus dem [Quellcode](https://github.com/NeuralGTR/NeuralGTR) bauen.

## ngtr nutzen

```bash
ngtr                                 # mit dem Agenten in diesem Ordner sprechen
ngtr -p "fix the failing test"       # eine Aufgabe; die Antwort wird ausgegeben, dann beendet es sich
ngtr -c                              # mit der letzten Sitzung in diesem Ordner weitermachen
ngtr stats                           # Sitzungen, Tokens und Kosten in diesem Ordner
ngtr chat                            # ein einfacher Chat mit einem Modell (ngtr chat -p "…" für eine Frage)
git diff | ngtr chat "review this"   # was hineingeleitet wird, geht mit der Frage mit
```

## Dein Konto und deine eigenen Modelle

Von Haus aus nutzt `ngtr` neuralgtr.com als Gast, wie die Browser-App. `ngtr login` meldet es in deinem Browser bei deinem Konto an, damit es die Modelle, Schlüssel und das Kontingent deines Kontos nutzt; `ngtr logout` meldet es ab. Seine Sitzung kann chatten und programmieren, aber dein Konto nicht ändern.

`ngtr models add` fügt eigene Modelle hinzu. `ngtr` ruft sie direkt von deinem Computer aus auf, ihre Schlüssel verlassen ihn also nie, und ein Modellserver auf deinem Computer funktioniert auch:

```bash
ngtr models add anthropic                         # fragt nach deinem Schlüssel, ohne ihn anzuzeigen
ngtr models add http://127.0.0.1:11434/v1 --name ollama
ngtr models                                       # jedes Modell, das ngtr nutzen kann
```

Nützliche Optionen:

| Option | Was sie tut |
| --- | --- |
| `--model <id>` | Das zu nutzende Modell. |
| `--mode <mode>` | `ask` (Standard), `auto-edit`, `full-auto` oder `plan`. Siehe [Berechtigungen und Sandbox](/code-permissions). |
| `--sandbox` | Befehle in der Sandbox ausführen. |
| `--server <url>` | Ein anderer NeuralGTR-Server, etwa einer, den du hostest. |
| `--standalone` | Kein NeuralGTR-Server: die Anbieter-Schlüssel aus deiner Umgebung nutzen. |
| `--file <path>` | Eine Datei an die erste Nachricht anhängen. |
| `--language <id>` | Die Sprache von `ngtr` für diesen Lauf. `/language` in `ngtr` ändert sie dauerhaft. |

`ngtr -p "…" --output-format json` gibt am Ende ein einzelnes JSON-Ergebnis aus, für Skripte und CI.

## In VS Code

Drück **Cmd+Alt+G** (**Ctrl+Alt+G** unter Windows und Linux) oder führe **NeuralGTR: Open ngtr with this file** aus der Befehlspalette aus. `ngtr` öffnet sich in einem Terminal neben dem Editor, im Ordner deines Projekts, mit der geöffneten Datei oder den markierten Zeilen schon im Nachrichtenfeld.

Es braucht VS Code 1.146 oder neuer. Auf VS Code aufbauende Editoren wie Cursor, VSCodium und Windsurf funktionieren genauso.
