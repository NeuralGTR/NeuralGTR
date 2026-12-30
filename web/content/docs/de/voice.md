---
title: Stimme
description: Diktiere Nachrichten mit dem Mikrofon-Knopf oder unterhalte dich im Sprachmodus. Wohin dein Audio bei jeder Spracherkennung geht.
section: features
order: 20
reviewed: 2026-12-27
sources: docs/product/desktop-core.md, docs/product/web.md#voice-input, docs/product/web.md#voice-mode, docs/product/web.md#privacy-of-speech-features
translated: ded0e917976a6d64
---

Du kannst sprechen statt tippen: Der Mikrofon-Knopf macht aus Sprache Text im Nachrichtenfeld, und mit dem Sprachmodus führst du ein gesprochenes Gespräch.

## Sprachmodus

Drück den Wellenform-Knopf im Nachrichtenfeld (er erscheint, solange das Feld leer ist). Sprich ganz normal: Er merkt, wann du fertig bist, und antwortet laut. Sprich dazwischen, um ihn zu unterbrechen, oder tipp auf den Kreis; **Beenden** stoppt den Sprachmodus. In einem Browser lädt er beim ersten Mal eine natürliche Stimme herunter, die danach dort läuft.

Die Desktop-App braucht etwas auf deinem Computer, das Sprache aufschreiben kann: Hol dir unter **Einstellungen → Modelle → Auf diesem Computer** ein Transkriptionsmodell oder betreibe einen Whisper-Server. Sie antwortet mit dem Sprachmodell, das du dort gewählt hast, oder mit der eigenen Stimme deines Computers. Unter Linux ist das eSpeak NG, wenn es installiert ist.

## Wohin dein Audio geht

NeuralGTR nutzt die privateste Spracherkennung, die verfügbar ist:

| Erkennung | Wann | Wohin das Audio geht |
| --- | --- | --- |
| Ein Transkriptionsmodell oder Whisper auf diesem Computer | in der Desktop-App und wenn du NeuralGTR selbst mit einem Whisper-Server betreibst | bleibt auf diesem Computer |
| Whisper in deinem Browser | in Browsern ohne Spracherkennung | nirgendwohin: es läuft auf deinem Gerät |
| Die Spracherkennung deines Browsers | sonst | zum Sprachdienst deines Browser-Herstellers (Google in Chrome, Apple in Safari) |

Die gesprochenen Antworten und die Spracherkennung des Sprachmodus laufen in deinem Browser oder, in der Desktop-App, auf deinem Computer, der Text der Antworten wird also nie zum Vorlesen irgendwohin geschickt. Das Mikrofon nimmt erst auf, wenn du es drückst.
