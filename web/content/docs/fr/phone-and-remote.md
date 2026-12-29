---
title: "Code sur votre téléphone et d’autres navigateurs"
description: "Associez votre téléphone ou un autre navigateur à l’application de bureau pour suivre, répondre et orienter les sessions NeuralGTR Code loin de votre bureau, avec un chiffrement de bout en bout."
section: code
order: 30
reviewed: 2026-11-30
sources: docs/product/phone.md, docs/product/remote.md
translated: 1d40cd0f74970130
---

Vous pouvez suivre une session NeuralGTR Code depuis votre téléphone, ou piloter Code sur votre ordinateur depuis un navigateur ailleurs. La connexion passe par un relais, chiffrée de bout en bout : le relais transmet les messages mais ne peut pas les lire. Pour discuter avec les modèles locaux de votre ordinateur depuis votre téléphone, voir [Local Anywhere](/local-anywhere).

## Niveaux d’accès

Chaque téléphone ou navigateur associé reçoit l’un des trois :

| Niveau | Il peut |
| --- | --- |
| **Suivi uniquement** | suivre les sessions |
| **Répondre et orienter** | aussi répondre aux questions de l’agent et envoyer des messages à une session en cours |
| **Contrôle total** | aussi démarrer des sessions et travailler dans tout l’espace de travail Code |

Vous pouvez changer le niveau d’un appareil, ou le retirer, à tout moment. Votre ordinateur vérifie lui-même chaque requête d’un appareil associé.

## Associer un téléphone

Dans l’application de bureau, ouvrez **Paramètres → Code → Téléphones et navigateurs**, saisissez l’adresse du relais, choisissez le niveau d’accès et scannez le code QR avec votre téléphone. Le téléphone reçoit une page, pas une application, et peut afficher des notifications quand une session a besoin de vous.

## Utiliser Code depuis un autre navigateur

Avec les deux connectés au même compte :

1. Dans l’application de bureau, activez **Se connecter via votre compte** dans **Paramètres → Code → Téléphones et navigateurs**.
2. Dans le navigateur, ouvrez **Code**, appuyez sur **Code à distance** et choisissez votre ordinateur.
3. Votre ordinateur demande dans sa propre boîte de dialogue, avec un code à six chiffres que le navigateur affiche aussi. Choisissez le niveau d’accès, ou **Ne pas autoriser**.

Votre code et vos fichiers restent sur votre ordinateur ; le navigateur ne fait que montrer ce que fait la session.
