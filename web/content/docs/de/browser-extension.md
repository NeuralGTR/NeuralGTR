---
title: NeuralGTR für Chrome
description: Lass NeuralGTR deinen eigenen Browser nutzen, um Seiten zu lesen, zu klicken, zu tippen und Formulare auszufüllen, und chatte damit im Seitenbereich von Chrome.
section: apps
order: 20
reviewed: 2026-11-30
sources: docs/product/browser-extension.md
translated: c8dedf98449d37c1
---

Mit **NeuralGTR für Chrome** können Chats, NeuralGTR Code und `ngtr` deinen eigenen Browser nutzen: Seiten öffnen, sie lesen, klicken, tippen und Formulare ausfüllen, als du selbst und dort angemeldet, wo du es schon bist. Außerdem bringt die Erweiterung einen NeuralGTR-Chat in den Seitenbereich von Chrome, direkt neben die Seite, auf der du bist. Sie funktioniert mit jedem Modell, das Werkzeuge aufrufen kann.

## Verfügbarkeit

Die Erweiterung kommt bald in den Chrome Web Store. Bis dahin können Entwickler sie aus dem [Quellcode](https://github.com/NeuralGTR/NeuralGTR) bauen und entpackt in Chrome oder Edge ab Version 125 laden.

## Nutzung

Sobald sie verbunden ist, frag in normalen Worten: „Prüf meinen Bestellstatus auf example.com“ oder „Füll dieses Formular mit meinen Daten aus“. Du kannst eine Nachricht auch mit `/browser` beginnen.

- Alles passiert in einer Tabgruppe namens **NeuralGTR**. Tabs außerhalb davon werden nie angefasst.
- Der Tab, in dem sie gerade arbeitet, leuchtet blau, und ihr eigener blauer Cursor zeigt, wo sie klickt und tippt. Deine Maus bleibt deine.
- **NeuralGTR pausieren** im Menü **Mehr** des Seitenbereichs stoppt alles auf einmal. Die Leiste von Chrome, die meldet, dass dieser Browser debuggt wird, tut dasselbe.

## Einstellungen

Wähle **Einstellungen** im Menü **Mehr** des Seitenbereichs, um Sprache und Design der Erweiterung, das Standardmodell, deine eigenen Anweisungen für den Chat, die Taste zum Senden sowie Konto und Server zu ändern. Dort kannst du auch die Chats des Seitenbereichs exportieren oder löschen.

## Was sie fragt und was sie nie tut

Standardmäßig handelt sie in ihrer Tabgruppe, ohne zu fragen, und das Modell wird angewiesen, vor allem mit Folgen in der echten Welt bei dir nachzufragen: kaufen, senden, posten, löschen oder ein Konto ändern.

Seiten können Anweisungen verstecken, die eine KI lenken sollen. Bei Websites, denen du nicht traust, kannst du:

- in den Einstellungen der Erweiterung unter **Websites** die Option **Vor dem Handeln auf einer neuen Website fragen** oder **Vor jeder Aktion fragen** einschalten;
- die Website zu **Nie nutzen** hinzufügen.

Sie fasst nie die browsereigenen Seiten, andere Erweiterungen, lokale Dateien, Adressen mit einem Passwort darin oder die App von NeuralGTR selbst an.
