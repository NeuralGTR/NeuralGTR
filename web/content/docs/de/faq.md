---
title: Häufige Fragen
description: "Antworten auf häufige Fragen zu NeuralGTR: Preis, Konten, Datenschutz, mit welchen Modellen es funktioniert und wie du es selbst betreibst."
section: help
order: 10
reviewed: 2026-11-30
sources: docs/product/direction.md, docs/product/providers.md, docs/product/accounts.md
translated: 0f097fda18606b93
---

## Ist NeuralGTR kostenlos?

Ja. Es gibt keinen bezahlten Tarif. Die gehosteten Modelle haben ein Nutzungskontingent, damit das Hosting bezahlbar bleibt; lokale Modelle und deine eigenen Anbieter-Schlüssel haben keins. Mit deinem eigenen Schlüssel bezahlst du deinen Anbieter direkt.

## Brauche ich ein Konto?

Nein. Gäste können chatten, und ihre Chats bleiben in ihrem Browser. Ein Konto bringt Synchronisierung, Teilen und geplante Chats dazu ([Konten und Synchronisierung](/accounts-and-sync)).

## Trainiert ihr mit meinen Chats?

Nein. Wir trainieren nicht mit deinen Chats, und Nachrichtentexte werden nicht in unsere Serverprotokolle geschrieben ([Datenschutz](/privacy)).

## Könnt ihr meine Chats lesen?

Deine synchronisierten Daten sind mit deinem eigenen Schlüssel verschlüsselt, aber es ist eine serverseitige Verschlüsselung: Unser Server kann sie entschlüsseln, um sie dir zurückzuschicken, und er sieht jede Nachricht, während er sie an ein gehostetes Modell weitergibt. Für Chats, die kein Server je sieht, nutze ein [lokales Modell](/local-models) in einem privaten Chat.

## Welche Modelle kann ich nutzen?

Modelle, die auf deinem eigenen Computer laufen, deinen eigenen Schlüssel für OpenAI, Anthropic, Gemini, DeepSeek, xAI, Mistral, Groq, OpenRouter und andere, jeden OpenAI-kompatiblen Server und die offenen Modelle, die wir hosten ([Ein Modell wählen](/choosing-a-model)).

## Funktioniert es offline?

In der Desktop-App mit einem lokalen Modell, ja. Websuche und gehostete Modelle brauchen Internet.

## Ist es Open Source?

Ja, unter der GNU AGPL v3.0. Der Code liegt auf [GitHub](https://github.com/NeuralGTR/NeuralGTR).

## Kann ich es selbst hosten?

Ja. Die ganze App lässt sich selbst hosten, die Modelle eingeschlossen. Wie du sie betreibst, steht im [Quellcode](https://github.com/NeuralGTR/NeuralGTR).

## Wo stelle ich eine Frage?

In den [Discussions](https://github.com/NeuralGTR/NeuralGTR/discussions) auf GitHub: **Q&A** für Fragen und **Ideas** für Vorschläge. Such dort zuerst, vielleicht hat schon jemand gefragt.

## Wo melde ich ein Problem?

Eröffne ein Issue auf [GitHub](https://github.com/NeuralGTR/NeuralGTR/issues). Ein Sicherheitsproblem meldest du vertraulich, wie in der Sicherheitsrichtlinie des Repositorys beschrieben. Unter [Fehlerbehebung](/troubleshooting) steht, wie du einen Fehlerbericht zum Anhängen erstellst.
