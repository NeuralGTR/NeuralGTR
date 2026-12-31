---
title: KI-Modelle auf deinem eigenen Computer ausführen
description: Lade ein offenes Modell herunter und führe es lokal in der NeuralGTR-Desktop-App aus, damit deine Chats deinen Computer nie verlassen. Welche Größe passt und wie du eins startest.
section: models
order: 0
reviewed: 2026-12-22
sources: docs/product/local-models.md, docs/product/local-models.md#a-local-api-for-other-apps, docs/product/providers.md
translated: 7356d32bb3882b42
---

Mit einem lokalen Modell antwortet NeuralGTR auf deinem eigenen Computer: Deine Chats verlassen ihn nie, und es funktioniert offline. Die [Desktop-App](/desktop-app) lädt Modelle für dich herunter und führt sie mit llama.cpp aus.

## Ein Modell holen

Öffne **Einstellungen → Modelle → Auf diesem Computer**. Von oben nach unten:

- **Dieser Computer**: sein Arbeitsspeicher, seine Grafik und der freie Speicherplatz. Jede Größe auf der Seite wird daran gemessen.
- **Deine Modelle**: Modelle, die du heruntergeladen oder hinzugefügt hast, mit **Starten**, **Stoppen** und Entfernen.
- **Schon auf diesem Computer**: Modelle, die Ollama oder LM Studio heruntergeladen haben. **Verwenden** fügt eins hinzu, ohne eine zweite Kopie anzulegen.
- **Empfohlen für diesen Computer**: ein paar gute offene Modelle, jeweils in der Größe, die dein Computer bekäme, mit dem Speicher, den sie brauchen. Passende sind als **Empfohlen** markiert. **Holen** lädt eins herunter und startet es.
- **Ein Modell finden**: Durchsuche Hugging Face nach jedem Chat-Modell im GGUF-Format, Community-Fine-Tunes eingeschlossen. **Größen** listet jede Version eines Modells.
- **Aus einer Datei oder einem Link hinzufügen**: Wähle eine `.gguf`-Datei auf der Festplatte oder füge einen Hugging-Face-Link zu einer ein.

NeuralGTR hostet diese Modelle nicht und verändert sie nicht. Prüfe die Lizenz jedes Modells auf seiner Seite.

## Passt es?

Ein Modell braucht Speicher für seine Datei und für den Chat, den es liest. Als Faustregel:

| Computer | Ein Modell passt in etwa |
| --- | --- |
| Mac mit Apple-Chip | 60 % des Arbeitsspeichers (70 % über 36 GB) |
| PC mit Grafikkarte | 90 % des Speichers der Karte |
| Ohne Grafikkarte | 60 % des Arbeitsspeichers |

Ein zu großes Modell wird nie gesperrt: Es wird als **Evtl. langsam** oder **Passt evtl. nicht** markiert, mit der Angabe, wie viel es braucht. NeuralGTR wählt die beste Version (Quantisierung), die passt, und gibt ihr den längsten Chat, den dein Speicher erlaubt.

## Es nutzen

Deine Modelle stehen in der Modellauswahl ganz oben als **Dieser Mac: Name** (oder **Dieser Computer: Name**). Wähle eins und schick eine Nachricht: Es lädt von selbst und wird nach 30 Minuten ohne Nutzung wieder entladen. **Ungenutzte Modelle entladen** ändert die Zeit. Mehrere können gleichzeitig geladen sein, solange der Speicher reicht. Während ein Modell läuft, zeigt die Kopfzeile des Chats **1 Modell läuft**, mit **Stoppen** und **Alle stoppen**. Modelle stoppen, wenn du die App beendest.

Modelle werden im eigenen Ordner der App gespeichert. Um sie woanders abzulegen, etwa auf einer größeren Festplatte, nutze **Modellordner** → **Ändern** unter **Einstellungen → Lokale Modelle**. Neue Downloads landen dort. Modelle, die du schon hast, bleiben, wo sie sind, und funktionieren weiter.

**Schnellere Antworten** ist für jedes Modell eingeschaltet: Wo es geht, schreibt es mehrere Wörter auf einmal, mit denselben Antworten. Am meisten bringt es bei Änderungen an einem Text.

**Geschwindigkeit prüfen** unter einem Modell misst, wie schnell es auf diesem Computer einen Prompt liest und eine Antwort schreibt, in Tokens pro Sekunde, damit du Größen und Einstellungen vergleichen kannst.

## Deine eigene Version eines Modells

Unter **Deine Modelle** gibst du mit **Eigenes Modell erstellen** einem Modell auf diesem Computer einen Namen, eigene Anweisungen und auf Wunsch eigene Einstellungen und einen Adapter (eine LoRA-Datei in GGUF). Es erscheint wie jedes andere in der Modellauswahl und der lokalen API und braucht ohne Adapter keinen zusätzlichen Speicher. **Zum Teilen sichern** packt es in eine Datei für andere; sie brauchen dasselbe Basismodell, und die App bietet an, es zu laden.

## Sprache, Transkription und Entscheidungen

Manche Modelle chatten nicht: Sie lesen Text vor, schreiben Aufnahmen auf oder wählen eine Antwort und sagen, wie sicher sie sind. **Sprache, Transkription und Entscheidungen** in denselben Einstellungen nennt gute Modelle dafür. Mit **Ausprobieren** unter so einem Modell benutzt du es sofort, und ein Schalter macht es zur Stimme oder Spracheingabe der ganzen App, sodass deine Aufnahmen auf diesem Computer bleiben.

## MLX auf dem Mac

Auf einem Mac mit Apple-Chip kannst du Modelle auch im MLX-Format holen: Stell **Ein Modell finden** auf **MLX** um. Beim ersten wird die MLX-Engine installiert, etwa 450 MB. Das normale Format (GGUF) ist für die meisten Zwecke genauso schnell oder schneller.

Mit MLX behält **Unterhaltungen auf der Festplatte merken** (anfangs aus), was das Modell gelesen hat, damit ein langer Chat nach dem Entladen des Modells schneller weitergeht. Deine Nachrichten sind Teil dieser Dateien; private Chats werden nie behalten, und **Löschen** entfernt alles.

## Websuche mit einem lokalen Modell

Das Modell und dein Chat bleiben auf deinem Computer. Wenn im Web gesucht wird, gehen die Suchbegriffe an den Suchserver von NeuralGTR oder an die Suchmaschine, die du wählst ([Websuche](/web-search#in-the-desktop-app)).

## Du nutzt schon Ollama oder LM Studio?

Ihre Modelle erscheinen unter **Schon auf diesem Computer**. Um stattdessen über die laufende App zu chatten, verbinde sie als eigenen Anbieter: siehe [Eigenen Anbieter nutzen](/providers#local-servers).

## In deinem Editor oder anderen Tools nutzen

**Lokale API für andere Apps** findest du unter **Einstellungen → Modelle → Auf diesem Computer**. Ist sie an, antworten deine lokalen Modelle anderen Programmen auf diesem Computer unter `http://127.0.0.1:11800/v1`, im OpenAI- oder Anthropic-Format, mit einem Schlüssel, den die App anzeigt. Kopiere den Block für dein Tool (`OPENAI_BASE_URL` und `OPENAI_API_KEY` oder `ANTHROPIC_BASE_URL` und `ANTHROPIC_API_KEY`) und nimm die ID eines Modells aus **Deine Modelle** als Modellnamen. Eine Anfrage lädt das Modell, das sie nennt.

Seit Version 0.8.0 ist sie von Anfang an eingeschaltet; davor schaltest du sie selbst ein. Sie hört nur auf diesem Computer und lehnt Webseiten ab, solange du sie nicht einträgst. Jeder mit dem Schlüssel kann deine Modelle von diesem Computer aus nutzen; **Neuer Schlüssel** ersetzt ihn.

## Aktuelle Grenzen

- Downloads kommen nur von Hugging Face, einer nach dem anderen.
- Mit der MLX-Engine chatten Modelle nur: keine Sprachausgabe, Transkription oder Adapter.

## Vom Handy aus

Mit [Local Anywhere](/local-anywhere) chattet dein Handy oder jeder Browser mit den Modellen auf diesem Computer.
