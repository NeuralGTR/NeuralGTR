---
title: Code auf dem Handy und in anderen Browsern
description: Kopple dein Handy oder einen anderen Browser mit der Desktop-App, um NeuralGTR-Code-Sitzungen unterwegs zu verfolgen, zu beantworten und zu steuern, Ende-zu-Ende-verschlüsselt.
section: code
order: 30
reviewed: 2026-11-30
sources: docs/product/phone.md, docs/product/remote.md
translated: 1d40cd0f74970130
---

Du kannst eine NeuralGTR-Code-Sitzung auf deinem Handy verfolgen oder Code auf deinem Computer aus einem anderen Browser steuern. Die Verbindung läuft über ein Relay, Ende-zu-Ende-verschlüsselt: Das Relay reicht Nachrichten weiter, kann sie aber nicht lesen. Wie du vom Handy aus mit den lokalen Modellen deines Computers chattest, steht unter [Local Anywhere](/local-anywhere).

## Zugriffsstufen

Jedes gekoppelte Handy und jeder gekoppelte Browser bekommt eine von drei Stufen:

| Stufe | Es darf |
| --- | --- |
| **Nur zusehen** | Sitzungen verfolgen |
| **Antworten und steuern** | außerdem die Fragen des Agenten beantworten und Nachrichten an eine laufende Sitzung schicken |
| **Volle Kontrolle** | außerdem Sitzungen starten und im ganzen Code-Arbeitsbereich arbeiten |

Du kannst die Stufe eines Geräts jederzeit ändern oder es entfernen. Dein Computer prüft jede Anfrage eines gekoppelten Geräts selbst.

## Ein Handy koppeln

Öffne in der Desktop-App **Einstellungen → Code → Handys und Browser**, gib die Relay-Adresse ein, wähle die Zugriffsstufe und scanne den QR-Code mit deinem Handy. Das Handy bekommt eine Webseite, keine App, und kann Benachrichtigungen zeigen, wenn eine Sitzung dich braucht.

## Code aus einem anderen Browser nutzen

Wenn beide mit demselben Konto angemeldet sind:

1. Schalte in der Desktop-App **Über dein Konto verbinden** unter **Einstellungen → Code → Handys und Browser** ein.
2. Öffne im Browser **Code**, drück **Code aus der Ferne** und wähle deinen Computer.
3. Dein Computer fragt in einem eigenen Dialog und zeigt einen sechsstelligen Code, den auch der Browser anzeigt. Wähle die Zugriffsstufe oder **Nicht erlauben**.

Dein Code und deine Dateien bleiben auf deinem Computer; der Browser zeigt nur, was die Sitzung tut.
