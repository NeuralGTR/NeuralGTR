---
title: Stimme
description: Diktiere Nachrichten mit dem Mikrofon-Knopf oder unterhalte dich im Sprachmodus. Wohin dein Audio bei jeder Spracherkennung geht.
section: features
order: 20
reviewed: 2026-11-30
sources: docs/product/web.md#voice-input, docs/product/web.md#voice-mode, docs/product/web.md#privacy-of-speech-features
translated: 496898430b4a996e
---

Du kannst sprechen statt tippen: Der Mikrofon-Knopf macht aus Sprache Text im Nachrichtenfeld, und mit dem Sprachmodus führst du ein gesprochenes Gespräch.

## Sprachmodus

Drück den Wellenform-Knopf im Nachrichtenfeld (er erscheint, solange das Feld leer ist). Sprich ganz normal: Er merkt, wann du fertig bist, und antwortet laut. Sprich dazwischen, um ihn zu unterbrechen, oder tipp auf den Kreis; **Beenden** stoppt den Sprachmodus. Beim ersten Mal lädt er eine natürliche Stimme herunter, die danach in deinem Browser läuft.

## Wohin dein Audio geht

NeuralGTR nutzt die privateste Spracherkennung, die verfügbar ist:

| Erkennung | Wann | Wohin das Audio geht |
| --- | --- | --- |
| Whisper auf diesem Computer | wenn du NeuralGTR selbst mit einem Whisper-Server betreibst | bleibt auf diesem Computer |
| Whisper in deinem Browser | in der Desktop-App und in Browsern ohne Spracherkennung | nirgendwohin: es läuft auf deinem Gerät |
| Die Spracherkennung deines Browsers | sonst | zum Sprachdienst deines Browser-Herstellers (Google in Chrome, Apple in Safari) |

Die gesprochenen Antworten und die Spracherkennung des Sprachmodus laufen immer in deinem Browser, der Text der Antworten wird also nie zum Vorlesen irgendwohin geschickt. Das Mikrofon nimmt erst auf, wenn du es drückst.
