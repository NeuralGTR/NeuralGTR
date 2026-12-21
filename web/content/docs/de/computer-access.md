---
title: Computerzugriff und Bildschirmsteuerung
description: Lass das Modell in der Desktop-App Befehle ausführen, mit Dateien überall auf deinem Computer arbeiten und deine Apps bedienen, mit einer Frage vor jedem Befehl.
section: code
order: 20
reviewed: 2026-11-30
sources: docs/product/code.md#computer-access, docs/product/code.md#screen-control
translated: 6df93a82efbdb9cb
---

In der [Desktop-App](/desktop-app) können Chats und Code über den Projektordner hinausgreifen, wenn du darum bittest: ein Tool installieren, eine Datei in Downloads lesen oder sich für dich durch eine App klicken. Beides funktioniert weder im Web noch in geteilten Chats.

## Computerzugriff

Das Modell kann einen Befehl im Terminal ausführen, Dateien überall auf deinem Computer lesen und schreiben, einen Link in deinem Browser öffnen, die Zwischenablage nutzen und einen Screenshot machen.

**Jeder Aufruf wird erfragt**, in einem Dialog der App selbst, der genau zeigt, was ausgeführt wird oder welche Datei betroffen ist. Für Befehle und Schreibzugriffe gibt es kein „Immer erlauben“. Deine privaten Ordner wie `~/.ssh` brauchen für diesen einen Befehl ein zusätzliches Häkchen.

So schaltest du ihn aus:

| Wo | Wie |
| --- | --- |
| Eine Code-Sitzung | **Inspektor → Übersicht → Projekt → Computer** |
| Chats | **Einstellungen → Chat → Computerzugriff** |

## Bildschirmsteuerung

Mit der Bildschirmsteuerung macht das Modell einen Screenshot und klickt, tippt, scrollt und drückt dann Tasten in deinen Apps, unter macOS, Windows und Linux.

- Beim ersten Mal fragt die App einmal, ob du es erlaubst. Danach ist deine Bitte das Startsignal.
- Schalte **Vor jeder App fragen** ein, um für jede App gefragt zu werden. Unter Linux mit Wayland wird jede Aktion erfragt.
- Sie handelt nie in den eigenen Fenstern von NeuralGTR oder in Passwortmanagern und sieht sich Terminals und Systemeinstellungen nur an.
- Während sie arbeitet, kannst du sie über eine Leiste jederzeit **pausieren** oder **stoppen**.

**Einstellungen → Werkzeuge → Bildschirmsteuerung** schaltet sie aus oder ein.
