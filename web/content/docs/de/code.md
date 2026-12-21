---
title: NeuralGTR Code
description: "Ein Coding-Agent, der in einem Ordner auf deinem Computer arbeitet: Er liest, bearbeitet, führt Befehle und Tests aus, zeigt jede Änderung als Diff und funktioniert mit jedem Modell."
section: code
order: 0
reviewed: 2026-11-30
sources: docs/product/code.md
translated: 19bc85961e9cc097
---

**NeuralGTR Code** ist ein Coding-Agent in der [Desktop-App](/desktop-app). Gib ihm eine Aufgabe in einem Ordner auf deinem Computer, und er liest den Code, bearbeitet Dateien, führt Befehle und Tests aus und zeigt dir jede Änderung. Er funktioniert mit jedem Modell, das Werkzeuge aufrufen kann: einem lokalen, deinem eigenen Anbieter oder einem gehosteten. Im Terminal gibt es ihn auch, als [ngtr](/vscode-and-ngtr).

## Eine Sitzung starten

1. Öffne **Code** in der Seitenleiste (**Cmd+Shift+C**).
2. **Ordner öffnen…** wählt ein Projekt, **Ohne Ordner starten** legt ein neues an.
3. Beschreib die Aufgabe, wähl ein Modell und einen Modus und schick sie ab.

Die Zeile unter dem Nachrichtenfeld sagt, wohin die Aufgabe geht, wie bei Chats. Mit einem lokalen Modell verlässt dein Code nie deinen Computer.

## Modi

| Modus | Was er ohne Nachfrage tut |
| --- | --- |
| **Erst fragen** (Standard) | Lesen. Änderungen und Befehle werden erfragt. |
| **Automatisch bearbeiten** | Lesen, bearbeiten und Befehle ausführen. Löschen wird erfragt. |
| **Vollautomatisch** | Alles außer Commits und Computerzugriff. |
| **Plan** | Liest nur und endet mit einem Plan, den du mit **Freigeben und starten** genehmigst. |

Wenn er fragt, kannst du einmal **Erlauben**, **Immer erlauben** (einen Befehl für dieses Projekt oder alle Änderungen für die Sitzung) oder **Ablehnen**. Details unter [Berechtigungen und die Sandbox](/code-permissions).

## Während er arbeitet

- Jede Änderung erscheint als Diff, und jeder Befehl zeigt seine Ausgabe.
- Schick eine Nachricht, während er arbeitet, um ihn zu lenken; er liest sie zwischen den Schritten.
- Mehrere Sitzungen können gleichzeitig an einem Projekt laufen. Die Seitenleiste zeigt, was jede gerade tut.

## Prüfen, rückgängig machen und committen

- **Änderungen** im Inspektor zeigt jede Datei, die die Sitzung geändert hat.
- **Zurückspulen** unter jeder Nachricht geht zu dem Stand vor ihr zurück; **Alle Änderungen dieser Sitzung rückgängig machen** geht zurück zum Anfang.
- **Alles committen** committet mit deiner Nachricht. Der Agent committet nie von selbst und pusht nie auf deinen Standard-Branch.

## Anweisungen für das Projekt

Leg eine Datei `AGENTS.md` in dein Projekt, die beschreibt, wie man es baut, testet und daran arbeitet. Code liest sie in jeder Sitzung vor allem anderen.
