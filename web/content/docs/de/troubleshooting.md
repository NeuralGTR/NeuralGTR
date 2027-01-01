---
title: Fehlerbehebung
description: Häufige Probleme mit NeuralGTR lösen: langsame erste Antworten, ein Anbieter, der sich nicht verbindet, lokale Modelle, die nicht starten, und wie du einen privaten Fehlerbericht erstellst.
section: help
order: 0
reviewed: 2026-12-27
sources: docs/operations/troubleshooting.md, docs/product/web.md#waiting, docs/product/providers.md
translated: 1417d714e640d6b5
---

Für die meisten Probleme gibt es eine schnelle Lösung. Wenn deins nicht dabei ist, hilft uns ein Fehlerbericht, es zu finden.

## Die erste Antwort dauert

Gehostete Modelle fahren herunter, wenn niemand sie nutzt. Nach einer ruhigen Phase wartet die erste Nachricht, bis eins startet, und der Chat zeigt **GPU wird gestartet…**. Spätere Antworten kommen schnell. Bei deinem eigenen Anbieter zeigt der Chat stattdessen, dass er auf den Anbieter wartet; wenn das lange dauert, sieh auf der Statusseite des Anbieters nach.

## Ein Anbieter verbindet sich nicht

- Drück **Verbindung testen** unter **Einstellungen → Modelle**, um den Fehler des Anbieters selbst zu sehen.
- Prüfe, ob der Schlüssel gültig ist und beim Anbieter Guthaben hat.
- Bei einem lokalen Server wie Ollama prüfe, ob er läuft, und nutze die Desktop-App: Die gehostete Web-App kann deinen Computer nicht erreichen.

## „Du hast das Limit erreicht“

Die gehosteten Modelle haben ein Nutzungskontingent. Die Meldung sagt, wann es wieder frei wird. Deine eigenen Anbieter-Schlüssel und lokale Modelle haben kein Kontingent ([Gehostete Modelle](/hosted-models#the-usage-allowance)).

## Ein lokales Modell startet nicht

Die Desktop-App bringt ihr eigenes llama.cpp mit, es muss also nichts installiert werden. Wenn die App meldet, dass llama-server fehlt, installiere die App neu über die [Download-Seite](/desktop-app). Wenn ein Modell als **Passt evtl. nicht** markiert ist, probier ein kleineres ([Lokale Modelle](/local-models#will-it-fit)).

## Ein MP4-Video läuft unter Linux nicht

Der eingebaute Browser spielt MP4-Videos mit dem FFmpeg ab, das auf deinem Computer installiert ist. Installiere es und starte die App dann neu:

- **Ubuntu und Debian:** `sudo apt install ffmpeg`
- **Fedora:** Dem eigenen FFmpeg fehlt H.264, das die meisten MP4-Videos verwenden. Aktiviere [RPM Fusion](https://rpmfusion.org/Configuration), dann `sudo dnf install libavcodec-freeworld`
- **openSUSE:** FFmpeg aus dem [Packman](https://en.opensuse.org/Additional_package_repositories)-Repository
- **Arch:** `sudo pacman -S ffmpeg`

## In einem Firmennetzwerk

Fehler wie `unable to get local issuer certificate` bedeuten, dass ein Proxy oder ein Firmenzertifikat im Weg ist. Die Desktop-App und `ngtr` können den Proxy und die Zertifikate deines Netzwerks nutzen.

## Protokolle und Fehlerberichte

| | Desktop-App | `ngtr` |
| --- | --- | --- |
| Protokolle | **Hilfe → Fehlerbehebung → Protokolle anzeigen** | `ngtr debug logs` |
| Fehlerbericht | **Hilfe → Fehlerbehebung → Fehlerbericht speichern…** | `ngtr debug report` |

Protokolle enthalten nur Fehler und Warnungen, nie das, was du oder das Modell geschrieben habt, und nie Schlüssel. Ein Fehlerbericht ist eine Datei, die auf deinem Computer gespeichert und nie hochgeladen wird. Er lässt deine Chats, Dateien und Schlüssel weg und verbirgt deinen Benutzernamen, E-Mail-Adressen und Tokens. Lies ihn, bevor du ihn an ein Issue anhängst.
