---
title: Websuche
description: Wie NeuralGTR im Web nach Antworten sucht, seine Quellen angibt, eingefügte Links liest, und wie du deinen eigenen Suchdienst nutzt.
section: features
order: 0
reviewed: 2026-12-10
sources: docs/product/search.md
translated: 5e4099ed1454ae76
---

NeuralGTR kann im Web suchen, wenn eine Frage aktuelle Fakten braucht, und zeigt die Quellen, die es genutzt hat, damit du sie prüfen kannst.

## Automatisch oder immer

- **Automatisch** (Standard): Das Modell entscheidet bei jeder Nachricht, ob es sucht, und sucht selbstständig. Bei Nachrichten, die eindeutig frische Fakten brauchen, etwa die „neuesten“ Nachrichten oder ein aktuelles Jahr, wird bei jedem Modell zuerst gesucht.
- **Immer**: Der Globus-Knopf im Nachrichtenfeld sucht bei jeder Nachricht, bis du ihn ausschaltest.

Um die automatische Suche zu stoppen, schalte **Automatische Websuche** in den Einstellungen aus.

## Quellen

Antworten, die das Web nutzen, geben ihre Quellen mit Nummern an, etwa [1]. Jede Nummer verlinkt auf die Seite, von der sie stammt. NeuralGTR prüft außerdem Zahlen und Namen in der Antwort gegen die angegebenen Quellen.

## Eingefügte Links

Füge einen Link in deine Nachricht ein, und NeuralGTR liest diese Seite, bevor es antwortet. So kannst du nach einem Artikel, einem Dokument oder einer Produktseite fragen.

## In der Desktop-App

Die Websuche funktioniert, ohne dass du etwas einrichten musst. Die Suchbegriffe gehen an den Suchserver von NeuralGTR, nie der Rest des Chats, auch wenn ein lokales Modell antwortet; die gefundenen Seiten öffnet die App selbst. Die Quellen unter einer Antwort sagen, wann unser Server genutzt wurde. Wenn du uns gar nichts schicken willst, wähle unten deine eigene Suchmaschine oder schalte **Automatische Websuche** aus.

## Dein eigener Suchdienst

Du kannst deinen eigenen Schlüssel für eine Such-API nutzen (Exa, Tavily, Firecrawl, Parallel, Brave Search, Serper, Jina, Linkup, Perplexity oder Kagi) oder die Adresse deines eigenen SearXNG-Servers. Deine Sucheinstellungen bleiben in deinem Browser.
