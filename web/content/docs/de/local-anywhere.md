---
title: Die Modelle deines Computers vom Handy aus nutzen
description: Mit Local Anywhere chattet dein Handy oder jeder Browser mit den KI-Modellen auf deinem eigenen Computer, Ende-zu-Ende-verschlüsselt und ohne Installation auf dem Handy.
section: models
order: 1
reviewed: 2026-12-10
sources: docs/product/local-anywhere.md
translated: adbecf365748d9cb
---

Mit **Local Anywhere** führt dein Computer das Modell aus, und du chattest von deinem Handy, einem Tablet oder dem Browser eines anderen Computers. Du brauchst dafür Version 0.2.0 oder neuer der [Desktop-App](/desktop-app). Wenn du die Einstellung nicht siehst, aktualisiere die App.

## Ein Handy verbinden

1. Öffne in der Desktop-App **Einstellungen → Modelle → Auf diesem Computer** und hol dir ein [lokales Modell](/local-models).
2. Auf derselben Seite ist **Local Anywhere** seit Version 0.8.0 von Anfang an eingeschaltet. In einer älteren Version schaltest du es ein. Niemand kommt hinein, bevor du ein Gerät verbindest oder erlaubst.
3. Drück **Handy oder Browser verbinden** und scanne den Code mit der Kamera deines Handys.
4. Tippe auf dem Handy auf **Loschatten**. Die Modelle deines Computers stehen im Modellmenü.

Auf beiden mit demselben Konto angemeldet? Dann geht es ohne Code: Öffne im Browser **Einstellungen → Modelle → Deine Computer**, drück **Verbinden** und erlaube es auf dem Computer, wenn beide dieselben sechs Ziffern zeigen.

## Erreichbar bleiben

Der Computer muss wach sein und NeuralGTR geöffnet haben; das Fenster darf geschlossen sein. Schalte **Diesen Computer wach halten** ein, um ihn jederzeit zu erreichen. Wenn du einen Laptop zuklappst, schläft er trotzdem ein.

Sperrst du dein Handy während einer Antwort, schreibt der Computer sie fertig, und du liest weiter, wenn du zurückkommst.

## Was ein verbundenes Gerät kann

Es kann mit den lokalen Modellen dieses Computers chatten, sonst nichts: keine Dateien, keine Code-Sitzungen, keine API-Schlüssel. Unter **Deine verbundenen Geräte** kannst du ein Gerät jederzeit entfernen.

Nachrichten zwischen den beiden sind Ende-zu-Ende-verschlüsselt. Sie laufen über unser Relay, das sie nicht lesen kann; es sieht, wann die beiden verbunden sind und wie viel sie senden. Chats werden dann wie jeder andere Chat in diesem Browser gespeichert, also synchronisiert, wenn du angemeldet bist. Nimm einen **Privat**-Chat, um einen davon aus der Synchronisierung herauszuhalten.

## Gut zu wissen

- Dateien und Wissenssammlungen werden nach Wörtern durchsucht, nicht nach Bedeutung, damit ihr Text dafür nicht an einen Server geht.
- Geplante Chats können diese Modelle nicht nutzen.
- Bis zu 10 Geräte können mit einem Computer verbunden sein.
