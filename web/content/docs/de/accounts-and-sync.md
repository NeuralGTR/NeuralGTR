---
title: Konten und Synchronisierung
description: Ein optionales NeuralGTR-Konto synchronisiert deine Chats, Erinnerungen und Einstellungen verschlüsselt zwischen Geräten und bringt Passkeys, Teilen und geplante Chats dazu.
section: privacy
order: 10
reviewed: 2026-11-30
sources: docs/product/accounts.md, docs/product/sync.md
translated: a4bf75a3a48536f8
---

Zum Chatten brauchst du nie ein Konto. Wenn du dich anmeldest, kommen ein paar Dinge dazu, die einen festen Ort für deine Daten brauchen.

## Was ein Konto dazubringt

- **Synchronisierung**: deine Chats, Projekte, Erinnerungen und Einstellungen auf jedem Gerät, auf dem du dich anmeldest.
- **Deine Anbieter-Schlüssel** verschlüsselt in deinem Konto statt nur in einem Browser ([Eigenen Anbieter nutzen](/providers)).
- **Geteilte Chats** mit anderen Menschen ([Geteilte Chats und Gruppenchats](/sharing)).
- **Geplante Chats**, die zu einer Zeit laufen, die du wählst.

Alles davon hat einen Schalter unter **Einstellungen → Deine Daten**, im Browser und in der Desktop-App. So schaltest du aus, was du auf diesem Gerät nicht möchtest.

## Was synchronisiert wird

Gespeicherte Chats (mit ihren Anhängen), Projekte, Erinnerungen und Einstellungen. Dein Standort bleibt auf jedem Gerät, und **private Chats werden nie synchronisiert**.

Jedes Konto hat einen eigenen Schlüssel. Synchronisierte Daten werden damit auf unserem Server verschlüsselt, sodass eine Kopie der Datenbank oder ein Backup nicht gelesen werden kann. Es ist eine serverseitige Verschlüsselung: Der laufende Server kann die Daten lesen, um sie dir zurückzuschicken. Siehe [Datenschutz](/privacy#what-encryption-does-and-doesnt-do).

Wenn du dich abmeldest, werden die Kopien im Browser entfernt (nach einer letzten Synchronisierung), damit die nächste Person an diesem Computer sie nicht sieht. Hast du die Synchronisierung dort ausgeschaltet, bleiben nie synchronisierte Chats erhalten.

## Dein Konto schützen

Unter **Konto**:

- **Passkeys**: Melde dich mit Fingerabdruck, Gesicht oder Geräte-PIN an statt mit einem Passwort.
- **Zwei-Schritt-Anmeldung** mit einer Authenticator-App, mit Wiederherstellungscodes.
- **Geräte**: jeder Ort, an dem du angemeldet bist, jeweils mit **Abmelden**.
- **Letzte Aktivität**: Anmeldungen und Änderungen an der Sicherheit. Eine Anmeldung von einer neuen Art von Gerät wird markiert.

Neue Passwörter werden mit bekannten Datenlecks abgeglichen.

## Deine Daten

Beides findest du unter **Einstellungen → Deine Daten**. **Kontodaten exportieren** lädt alles herunter: dein Profil, deine Geräte, deine Nutzung und deine synchronisierten Chats, Projekte, Erinnerungen und Einstellungen. **Konto löschen** löscht alles, auch den Schlüssel des Kontos.
