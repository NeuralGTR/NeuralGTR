---
title: Berechtigungen und die Sandbox
description: Was NeuralGTR Code ohne Nachfrage tun darf, Berechtigungsregeln und die optionale Sandbox, die Befehle in deinem Projektordner hält.
section: code
order: 10
reviewed: 2026-11-30
sources: docs/product/code.md#permissions, docs/product/code.md#turning-the-sandbox-on-or-off, docs/product/code.md#permission-rules
translated: 8c39d0250efecb46
---

NeuralGTR Code läuft auf deinem Computer, also entscheidest du, was es tun darf. Drei Dinge wirken zusammen: der Modus der Sitzung, deine Berechtigungsregeln und die Sandbox.

## Modi

**Erst fragen** fragt vor jeder Änderung und jedem Befehl; **Automatisch bearbeiten** und **Vollautomatisch** tun mehr von selbst; **Plan** liest nur. Siehe [Modi](/code#modes). In jedem Modus werden Commits und [Computerzugriff](/computer-access) immer erfragt.

## Berechtigungsregeln

**Immer erlauben** bei einer Frage speichert eine Regel, etwa „`npm test` in diesem Projekt erlauben“. Du kannst die Regeln für jedes Projekt und für dich selbst ansehen und bearbeiten, erlauben oder verbieten. Wenn sich Regeln widersprechen, gilt der letzte Treffer: die Regeln des Projekts, dann deine, dann die deines Teams.

## Die Sandbox

Die Sandbox ist standardmäßig aus: Befehle laufen als du, wie in deinem eigenen Terminal, sodass etwa signierte Commits und `git push` über SSH funktionieren. Schalte sie pro Projekt mit **Sandbox für Befehle** im Menü des Projekts ein, oder mit dem Schalter **Sandbox** im Inspektor.

| | Sandbox aus (Standard) | Sandbox an |
| --- | --- | --- |
| Wo Befehle laufen | als du | beschränkt auf das Projekt und temporäre Ordner |
| Deine Schlüssel (`~/.ssh`, Schlüsselbunde) | lesbar | nicht lesbar |
| Netzwerk | an | der Schalter **Netzwerk** des Projekts |

Sie funktioniert unter macOS, Linux (mit bubblewrap) und Windows. Wenn du sie wieder ausschaltest, fragt die App in ihrem eigenen Dialog, damit der Agent das nicht allein tun kann.

## Code, dem du nicht traust

Dateien und Webseiten können Anweisungen verstecken, die eine KI lenken sollen. Bei ausgeschalteter Sandbox führen **Automatisch bearbeiten** und **Vollautomatisch** jeden Befehl ohne Nachfrage aus, also könnte eine solche Anweisung einen Befehl als du ausführen. Für Code, dem du nicht traust, nimm **Erst fragen** oder schalte die Sandbox ein.

Befehle bekommen so oder so nie die Schlüssel der App oder deiner Anbieter.
