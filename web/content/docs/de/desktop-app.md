---
title: Die Desktop-App
description: "NeuralGTR Desktop für macOS, Windows und Linux: lokale Modelle, NeuralGTR Code, Computerzugriff und Bildschirmsteuerung. Verfügbarkeit und erster Start."
section: apps
order: 10
reviewed: 2026-12-29
sources: docs/product/desktop-core.md
translated: 07cba5d31e1c9bca
---

NeuralGTR Desktop ist der wichtigste Weg, NeuralGTR zu nutzen: der ganze Arbeitsbereich als App auf deinem Computer, plus das, was ein Browser nicht kann.

## Verfügbarkeit

Lade sie auf der [Download-Seite](https://neuralgtr.com/download) herunter. Sie läuft auf Intel-, AMD- und Arm-Prozessoren. Auf einem Mac kannst du sie auch mit Homebrew installieren: `brew install --cask neuralgtr/tap/neuralgtr`. Unter Windows geht das mit winget: `winget install NeuralGTR.NeuralGTR`.

| System | Braucht | Datei |
| --- | --- | --- |
| Mac | macOS 13.5 oder neuer | `.dmg`, eine für Apple Silicon und eine für Intel |
| Windows | Windows 10 (Version 1809) oder neuer | Installationsprogramm |
| Linux | Ubuntu 22.04, Debian 12, Fedora 36 oder neuer; auf Arm Ubuntu 24.04, Debian 13, Fedora 40 oder neuer | `.deb`, `.rpm`, AppImage, `.tar.xz`, Flatpak, Snap oder ein Rezept für Arch |

Das Windows-Installationsprogramm ist noch nicht signiert, deshalb warnt Windows dich beim ersten Mal vielleicht: Wähle **Weitere Informationen → Trotzdem ausführen**. Ist unter Windows 11 die **intelligente App-Steuerung** (Smart App Control) eingeschaltet, kann sie das Installationsprogramm blockieren, und Windows kennt keine Ausnahme für eine einzelne App. Die Download-Seite zeigt den SHA-256 der Datei, damit du prüfen kannst, ob du die richtige hast.

Das Flatpak sowie unter Ubuntu 24.04 oder neuer das AppImage und die `.tar.xz` fragen nach deinem Passwort, um den integrierten Browser einzurichten, und noch einmal, wenn ein Update eine neue Version davon bringt. Bis dahin öffnen sich Websites in deinem eigenen Browser.

## Updates

- **Mac, Windows und AppImage:** Die App lädt eine neue Version im Hintergrund herunter und setzt sie ein, wenn du sie schließt, oder sofort, wenn du **Jetzt neu starten** wählst. Nichts, was gerade läuft, wird ohne Nachfrage abgebrochen.
- **`.deb` und `.rpm`:** Neue Versionen kommen mit den Updates deines Systems. Die Installation des Pakets fügt dafür unser Paket-Repository hinzu.
- **`.tar.xz`, Flatpak, Snap und Arch:** Die App sagt dir, wenn eine neue Version da ist, und du installierst sie über die alte.

Ein AppImage oder die `.tar.xz` fügt deinem System von sich aus nichts hinzu. **Einstellungen → Allgemein → Im App-Menü anzeigen** nimmt NeuralGTR dort auf und lässt es seine Links öffnen.

Eine neue Version erreicht alle innerhalb von etwa einer Woche. **Nach Updates suchen…** im App-Menü (unter Windows und Linux im Menü **Datei**) holt sie sofort.

## Was sie zur Web-App dazubringt

- **[Lokale Modelle](/local-models)**: Lade ein Modell herunter und führe es auf deinem Computer aus, damit Chats ihn nie verlassen.
- **[NeuralGTR Code](/code)**: ein Coding-Agent, der in einem Ordner auf deinem Computer arbeitet.
- **[Computerzugriff und Bildschirmsteuerung](/computer-access)**: Das Modell kann Befehle ausführen, Dateien lesen und schreiben und deine Apps bedienen, mit deinem Okay.
- **[Dein Handy und andere Browser](/phone-and-remote)**: Code-Sitzungen verfolgen und lenken, auch wenn du nicht am Schreibtisch bist.
- **Ein eingebauter Browser**: Öffne jede Website neben deiner Code-Sitzung, mit Tabs und gespeicherten Anmeldungen, und lass den Agenten eine Website nutzen, nachdem du es erlaubt hast. Die Optionen stehen unter **Einstellungen → Browser**. Videos, die eine Website nur als MP4 anbietet, laufen auf Macs mit Intel-Prozessor noch nicht.
- **Tabs und Fenster für Code**: Halte mehrere Sitzungen als Tabs offen oder verschiebe eine in ein eigenes Fenster.
- **Dateivorschau**: PDF, Word, Excel, PowerPoint, Bilder und Text öffnen sich in der App.
- **Da, wenn du dich am Computer anmeldest**: **Einstellungen → Allgemein → Beim Anmelden starten** öffnet die App für dich. Es ist aus, bis du es einschaltest.
- **Dein Aussehen und deine Tasten**: Wähle ein Design unter **Einstellungen → Darstellung** und ändere Tastenkürzel unter **Einstellungen → Tastenkürzel**.
- Kein Konto nötig: Die App läuft komplett auf deinem Computer. Anmelden ist optional und bringt die Anbieter und die Synchronisierung deines Kontos dazu.

## Erster Start

Beim ersten Öffnen richtest du die App in wenigen kurzen Schritten ein:

1. **Wie sie aussieht:** System, hell, dunkel oder ein Farbthema.
2. **Mit oder ohne Konto:** Du brauchst keins. Es hält deine Chats auf allen deinen Geräten gleich, mit einer Kopie, falls dieser Computer verloren geht, und bringt geplante und geteilte Chats dazu. Was darin gespeichert werden darf, wählst du vor dem Anmelden.
3. **Was eingeschaltet ist** (seit Version 0.8.0): Local Anywhere, die lokale API für andere Apps, das Gedächtnis, die automatische Websuche, der Computerzugriff und die Nutzungsstatistik, jeweils mit einem Schalter.
4. **Wo deine Chats laufen:**

| Auswahl | Was passiert | Wohin Nachrichten gehen |
| --- | --- | --- |
| **Auf diesem Computer** (empfohlen) | Ein Modell, das für deinen Computer empfohlen wird, wird mit einem Klick heruntergeladen und gestartet | Nirgendwohin: Sie bleiben auf deinem Computer |
| **Mit deinem eigenen API-Schlüssel** | Du verbindest einen Anbieter | Zu diesem Anbieter, zu dessen Bedingungen |
| **Die gehosteten Modelle von NeuralGTR** | Chats nutzen das gehostete Standardmodell | Auf unsere Server, um dort beantwortet zu werden |

Du kannst dich jederzeit umentscheiden: beim Modell in der Modellauswahl, beim Rest in den **Einstellungen**.

## Unter Linux mit Wayland

Die App läuft über XWayland, das die meisten Desktops haben. Ohne XWayland zeigt der integrierte Browser Diagramme, HTML-Vorschauen und Python in Chats, sobald er eingerichtet ist. Auf einem Bildschirm mit einer Skalierung wie 125 % kann Text etwas unscharf aussehen.

## Fehlerbehebung

**Hilfe → Fehlerbehebung** enthält die Protokolle und einen privaten Fehlerbericht. Siehe [Fehlerbehebung](/troubleshooting).
