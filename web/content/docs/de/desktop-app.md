---
title: Die Desktop-App
description: "NeuralGTR Desktop für macOS, Windows und Linux: lokale Modelle, NeuralGTR Code, Computerzugriff und Bildschirmsteuerung. Verfügbarkeit und erster Start."
section: apps
order: 10
reviewed: 2026-12-22
sources: docs/product/desktop.md
translated: 115837126d54e671
---

NeuralGTR Desktop ist der wichtigste Weg, NeuralGTR zu nutzen: der ganze Arbeitsbereich als App auf deinem Computer, plus das, was ein Browser nicht kann.

## Verfügbarkeit

Lade sie für macOS (ab 13), Windows (ab 10) und Linux auf der [Download-Seite](https://neuralgtr.com/download) herunter. Auf einem Mac kannst du sie auch mit Homebrew installieren: `brew install --cask neuralgtr/tap/neuralgtr`.

Die App hält sich selbst aktuell. Unter macOS und Windows lädt sie eine neue Version im Hintergrund herunter und fragt vor dem Neustart, damit nichts, was gerade läuft, abgebrochen wird. Unter Linux sagt sie dir, wenn eine neue Version da ist, und öffnet deren Download; installiere sie über die alte, und deine Chats und Einstellungen bleiben erhalten. **Nach Updates suchen…** im App-Menü prüft sofort. Der Windows-Installer ist noch nicht codesigniert, deshalb warnt Windows dich beim ersten Mal vielleicht: Wähle **Weitere Informationen → Trotzdem ausführen**.

## Was sie zur Web-App dazubringt

- **[Lokale Modelle](/local-models)**: Lade ein Modell herunter und führe es auf deinem Computer aus, damit Chats ihn nie verlassen.
- **[NeuralGTR Code](/code)**: ein Coding-Agent, der in einem Ordner auf deinem Computer arbeitet.
- **[Computerzugriff und Bildschirmsteuerung](/computer-access)**: Das Modell kann Befehle ausführen, Dateien lesen und schreiben und deine Apps bedienen, mit deinem Okay.
- **[Dein Handy und andere Browser](/phone-and-remote)**: Code-Sitzungen verfolgen und lenken, auch wenn du nicht am Schreibtisch bist.
- **Ein eingebauter Browser**: Öffne jede Website neben deiner Code-Sitzung, mit Tabs und gespeicherten Anmeldungen, und lass den Agenten eine Website nutzen, nachdem du es erlaubt hast. Die Optionen stehen unter **Einstellungen → Browser**.
- **Tabs und Fenster für Code**: Halte mehrere Sitzungen als Tabs offen oder verschiebe eine in ein eigenes Fenster.
- **Dateivorschau**: PDF, Word, Excel, PowerPoint, Bilder und Text öffnen sich in der App.
- **Dein Aussehen und deine Tasten**: Wähle ein Design unter **Einstellungen → Darstellung** und ändere Tastenkürzel unter **Einstellungen → Tastenkürzel**.
- Kein Konto nötig: Die App läuft komplett auf deinem Computer. Anmelden ist optional und bringt die Anbieter und die Synchronisierung deines Kontos dazu.

## Erster Start

Beim ersten Öffnen fragt die App **Wo sollen deine Chats laufen?**

| Auswahl | Was passiert | Wohin Nachrichten gehen |
| --- | --- | --- |
| **Auf diesem Computer** (empfohlen) | Ein Modell, das für deinen Computer empfohlen wird, wird mit einem Klick heruntergeladen und gestartet | Nirgendwohin: Sie bleiben auf deinem Computer |
| **Mit deinem eigenen API-Schlüssel** | Du verbindest einen Anbieter | Zu diesem Anbieter, zu dessen Bedingungen |
| **Die gehosteten Modelle von NeuralGTR** | Chats nutzen das gehostete Standardmodell | Auf unsere Server, um dort beantwortet zu werden |

Du kannst dich jederzeit in der Modellauswahl umentscheiden.

## Fehlerbehebung

**Hilfe → Fehlerbehebung** enthält die Protokolle und einen privaten Fehlerbericht. Siehe [Fehlerbehebung](/troubleshooting).
