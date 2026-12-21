---
title: Datenschutz
description: Was NeuralGTR mit deinen Chats macht: wo sie gespeichert werden, wohin sie bei jeder Art von Modell gehen, was verschlüsselt ist und was wir nie tun.
section: privacy
order: 0
reviewed: 2026-12-10
sources: docs/product/direction.md, docs/product/sync.md, docs/product/providers.md
translated: 247a84c5bda56670
---

NeuralGTR ist von Haus aus privat. Diese Seite sagt klar, was mit deinen Chats passiert, auch wo die Grenzen liegen.

## Wohin deine Chats gehen

Das hängt vom gewählten Modell ab, und der Modell-Knopf zeigt immer, welches es ist:

| Modell | Wohin ein Chat geht |
| --- | --- |
| **Auf diesem Computer** (Desktop-App) | Nirgendwohin. Er verlässt deinen Computer nie. Wenn im Web gesucht wird, gehen die Suchbegriffe an die Suchmaschine ([Websuche](/web-search#in-the-desktop-app)). |
| **Dein Computer, vom Handy aus** ([Local Anywhere](/local-anywhere)) | An deinen Computer, Ende-zu-Ende-verschlüsselt. Unser Relay reicht ihn weiter und kann ihn nicht lesen. |
| **Dein eigener Anbieter** | Direkt an dieses Unternehmen, mit deinem Schlüssel. Es gilt dessen eigene Datenrichtlinie. |
| **Gehostete offene Modelle** | Auf unsere Server, wo das Modell ihn beantwortet. Sie laufen auf Servern, die wir kontrollieren, nicht über den KI-Dienst eines anderen Unternehmens. |

## Was wir versprechen

- **Kein Konto nötig.** Gäste chatten ohne Konto, und ihre Chats bleiben in ihrem Browser.
- **Wir trainieren nicht mit deinen Chats.**
- **Nachrichtentexte werden nicht in unsere Serverprotokolle geschrieben.**
- **Synchronisierte Daten sind verschlüsselt**, mit einem eigenen Schlüssel, sobald du dich anmeldest.
- **Private Chats verlassen dein Gerät nie**, nicht einmal zur Synchronisierung.
- **Der Code ist Open Source** (AGPL-3.0), und du kannst die ganze App selbst hosten, Modelle eingeschlossen.

## Was Verschlüsselung leistet und was nicht

Deine synchronisierten Chats, Erinnerungen und Einstellungen sind auf unserem Server mit deinem eigenen Schlüssel verschlüsselt. Das schützt sie, falls die Datenbank oder ein Backup gelesen wird. Es ist eine serverseitige Verschlüsselung: Der laufende Server kann sie entschlüsseln, um sie dir zurückzuschicken, und er sieht jede Nachricht, während er sie an das Modell weitergibt. Wenn du einen Chat willst, der nie einen Server erreicht, nutze ein [lokales Modell](/local-models) in einem privaten Chat.

## Deine eigenen Schlüssel

Anbieter-Schlüssel sind Geheimnisse: Sie bleiben in deinem Browser oder werden verschlüsselt in deinem Konto gespeichert, werden nie protokolliert und nach dem Speichern nie an deinen Browser zurückgeschickt. Siehe [Eigenen Anbieter nutzen](/providers#where-your-key-is-kept).

## Stimme

Welche Spracherkennung deine Stimme hört, hängt von deinem Browser und deiner Einrichtung ab. Siehe [Stimme](/voice#where-your-audio-goes).
