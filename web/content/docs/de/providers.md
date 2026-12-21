---
title: Eigenen Anbieter nutzen
description: Verbinde deinen eigenen API-Schlüssel für OpenAI, Anthropic, Gemini, OpenRouter und mehr oder einen OpenAI-kompatiblen Server wie Ollama, mit jeder Funktion von NeuralGTR.
section: models
order: 10
reviewed: 2026-11-30
sources: docs/product/providers.md
translated: 2a793c3b1b876194
---

Du kannst NeuralGTR mit deinem eigenen Schlüssel für einen KI-Anbieter nutzen oder mit jedem Server, der die OpenAI-API spricht. Jede Funktion klappt damit: Websuche, Gedächtnis, Dateien, visuelle Antworten, Stimme und Code.

## Einen Anbieter verbinden

1. Öffne **Einstellungen → Modelle** oder in der Modellauswahl den Eintrag zum Verbinden deines eigenen API-Schlüssels.
2. Wähle einen Anbieter und füge deinen API-Schlüssel ein.
3. Drück **Verbindung testen**, um ihn zu prüfen und seine Modelle zu sehen, und speichere dann.

Seine Modelle erscheinen in der Auswahl unter **Deine eigenen Modelle**, in einer Gruppe für diese Verbindung.

## Unterstützte Anbieter

Über 40 Anbieter haben einen fertigen Eintrag, darunter OpenAI, Anthropic, Google Gemini, DeepSeek, xAI, Mistral, Groq, Cerebras, Together AI, Fireworks AI, OpenRouter, Hugging Face, NVIDIA, DeepInfra, Moonshot (Kimi), Alibaba Cloud (Qwen), Z.ai, Cohere, Azure AI Foundry und Vercel AI Gateway, außerdem lokale Server wie Ollama, LM Studio, vLLM, llama.cpp, LiteLLM und Jan. Tipp in die Anbietersuche, um einen zu finden. **Eigener Server** nimmt jeden anderen OpenAI-kompatiblen Server.

Unter **Erweitert** kannst du festlegen, welche Modelle angezeigt werden, und zusätzliche Header hinzufügen (eine Zeile `Name: value` pro Header), etwa eine Organisations-ID.

**Ein Modell nutzen, das die Liste nicht zeigt:** Tipp seine ID ins Feld der Auswahl und wähle **… verwenden mit** deiner Verbindung.

Die Anmeldung mit einem Chat-Abo statt eines API-Schlüssels gibt es nicht: Diese Anbieter erlauben das nur in ihren eigenen Apps.

## Wo dein Schlüssel gespeichert wird

Das wählst du pro Verbindung:

- **Dieses Gerät**: Der Schlüssel bleibt in deinem Browser. Er wird mit jeder Anfrage mitgeschickt und nur für diese Anfrage genutzt; der Server speichert ihn nie.
- **Konto** (angemeldet): Der Schlüssel wird auf dem Server mit deinem eigenen Schlüssel verschlüsselt. Er wird nie an den Browser zurückgeschickt; du siehst nur seine letzten vier Zeichen.

Du kannst einen Schlüssel jederzeit entfernen.

## Wohin deine Chats gehen

Ein Chat mit einem deiner Modelle geht direkt an diesen Anbieter, mit deinem Schlüssel, und es gilt dessen eigene Datenrichtlinie. Die Datenschutzversprechen von NeuralGTR betreffen die App und die Modelle, die wir hosten, nicht das, was ein externer Anbieter tut. Der Modell-Knopf zeigt immer den Namen des Anbieters, und NeuralGTR wählt nie von sich aus ein externes Modell für dich.

Chats mit deinem eigenen Schlüssel zählen nicht zum Kontingent der gehosteten Modelle.

## Lokale Server

Um Ollama oder LM Studio zu nutzen, füge eine Verbindung **Eigener Server** mit seiner Adresse hinzu, zum Beispiel `http://localhost:11434/v1` für Ollama. Lokale Adressen funktionieren in der Desktop-App und wenn du NeuralGTR selbst betreibst; die gehostete Web-App kann deinen Computer nicht erreichen. In der Desktop-App kannst du Modelle auch [direkt ausführen](/local-models).
