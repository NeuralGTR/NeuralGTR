---
title: Ein Modell wählen
description: "So funktioniert die Modellauswahl: lokale Modelle, deine eigenen Anbieter und gehostete offene Modelle, was jede Zeile dir sagt und welches du nimmst."
section: start
order: 10
reviewed: 2026-12-10
sources: docs/product/web.md#model-picker, docs/product/web.md#model-presets, docs/product/web.md#try-with-another-model, docs/product/web.md#hosted-open-models
translated: 19bd5c76e7472089
---

Jeder Chat in NeuralGTR läuft auf einem Modell, das du wählst. Die Auswahl zeigt alle an einem Ort und sagt, wohin jeder Chat geht.

## Die Auswahl öffnen

Klick auf den Modell-Button unter dem Nachrichtenfeld. Auf dem Handy tippst du oben im Chat auf den Titel. Tippe in das Feld der Auswahl, um die Liste zu filtern.

## Die drei Gruppen

- **Auf diesem Computer** (Desktop-App): Modelle, die auf deinem eigenen Computer laufen. Privat und offline: Nichts verlässt den Computer. Darunter kannst du ein heruntergeladenes Modell starten oder dir eins für deinen Computer empfehlen lassen. Siehe [Lokale Modelle](/local-models).
- **Deine eigenen Modelle**: die Modelle der Anbieter, die du mit deinem eigenen Schlüssel verbunden hast, eine Gruppe pro Verbindung. Chats damit gehen direkt an dieses Unternehmen, zu dessen Bedingungen. Siehe [Eigenen Anbieter nutzen](/providers).
- **Gehostete offene Modelle**: offene Modelle von anderen, die NeuralGTR auf eigenen Servern betreibt. Siehe [Gehostete Modelle](/hosted-models).

## Vorlagen

Eine Vorlage ist ein Modell, das mit einem Namen, eigenen Anweisungen, Optionen und Wissenssammlungen gespeichert ist, etwa ein „Schreibcoach“, der immer mit deinem Styleguide im Kopf antwortet. Leg eine unter **Einstellungen → Modelle → Vorlagen** an. Vorlagen stehen in der Auswahl ganz oben unter **Deine Vorlagen**, und der Modell-Button zeigt den Namen der Vorlage, solange sie gewählt ist. Wenn du ein normales Modell wählst, verlässt du die Vorlage.

## Eine Antwort mit einem anderen Modell versuchen

Klick unter der letzten Antwort neben **Neu generieren** auf **Mit einem anderen Modell versuchen** und wähl eins aus. Es beantwortet dieselbe Frage, und mit den Pfeilen ‹ 1/2 › wechselst du zwischen den beiden Antworten, jeweils mit dem Namen des Modells, das sie geschrieben hat. Das gewählte Modell bekommt den Chat, also schau in der Liste nach, wo es läuft. Dein Chat bleibt bei seinem bisherigen Modell. In geteilten Chats gibt es diesen Button nicht.

## Eine Zeile lesen

Jedes Modell zeigt:

1. Seinen Namen und Hersteller, mit einem Hinweis **Am besten für**, wenn es für Chat, Programmieren oder Bilder am besten abschneidet.
2. Eine Zeile dazu, worin es gut ist.
3. Eine kurze Zeile mit Fakten: **Bilder**, wenn es Bilder lesen kann, **Video**, wenn es Videos ansehen kann, **Schnell** für Modelle, die schnell schreiben, und die Größe seines Kontextfensters.

## Welches soll ich nehmen?

| Wenn du willst | Nimm |
| --- | --- |
| Chats, die deinen Computer nie verlassen | ein Modell **Auf diesem Computer** |
| Die neuesten Spitzenmodelle | **Deine eigenen Modelle** mit einem Anbieter-Schlüssel |
| Etwas Kostenloses, das einfach funktioniert | das gehostete Standardmodell |
| Code | ein Modell mit **Am besten zum Programmieren** |

Ein Modell, das du wählst, bleibt für deine nächsten Chats gewählt. NeuralGTR wechselt nie von selbst zum Modell eines anderen Unternehmens: Ein Chat geht nur an einen externen Anbieter, nachdem du eins seiner Modelle gewählt hast.
