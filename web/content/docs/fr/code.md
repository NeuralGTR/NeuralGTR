---
title: "NeuralGTR Code"
description: "Un agent de code qui travaille dans un dossier de votre ordinateur : il lit, modifie, lance des commandes et des tests, montre chaque changement en diff, et marche avec tout modèle."
section: code
order: 0
reviewed: 2026-11-30
sources: docs/product/code.md
translated: 19bc85961e9cc097
---

**NeuralGTR Code** est un agent de code intégré à l’[application de bureau](/desktop-app). Donnez-lui une tâche dans un dossier de votre ordinateur : il lit le code, modifie des fichiers, lance des commandes et des tests, et vous montre chaque changement. Il fonctionne avec tout modèle capable d’appeler des outils : un modèle local, votre propre fournisseur ou un modèle hébergé. Il existe aussi dans un terminal, sous le nom [ngtr](/vscode-and-ngtr).

## Démarrer une session

1. Ouvrez **Code** dans la barre latérale (**Cmd+Shift+C**).
2. **Ouvrir un dossier…** choisit un projet, ou **Commencer sans dossier** en crée un nouveau.
3. Décrivez la tâche, choisissez un modèle et un mode, puis envoyez.

La ligne sous la zone de message indique où va la tâche, comme dans les conversations. Avec un modèle local, votre code ne quitte jamais votre ordinateur.

## Modes

| Mode | Ce qu’il fait sans demander |
| --- | --- |
| **Demander d’abord** (par défaut) | Il lit. Les modifications et les commandes sont demandées. |
| **Modification auto** | Il lit, modifie et lance des commandes. Les suppressions sont demandées. |
| **Tout automatique** | Tout, sauf les commits et l’accès à l’ordinateur. |
| **Plan** | Il ne fait que lire, puis termine par un plan à approuver avec **Approuver et démarrer**. |

Quand il demande, vous pouvez choisir **Autoriser** une fois, **Toujours autoriser** (une commande pour ce projet, ou toutes les modifications pour la session) ou **Refuser**. Détails dans [Autorisations et bac à sable](/code-permissions).

## Pendant qu’il travaille

- Chaque modification s’affiche sous forme de diff, et chaque commande montre sa sortie.
- Envoyez un message pendant qu’il travaille pour l’orienter ; il le lit entre deux étapes.
- Plusieurs sessions peuvent tourner en même temps sur un projet. La barre latérale indique ce que fait chacune.

## Vérifier, annuler et commiter

- **Modifications**, dans l’inspecteur, montre chaque fichier modifié par la session.
- **Revenir en arrière**, sous n’importe quel message, revient à l’état d’avant ce message ; **Annuler toutes les modifications de cette session** revient au début.
- **Tout commiter** crée un commit avec votre message. L’agent ne commite jamais de lui-même, et ne pousse jamais sur votre branche par défaut.

## Instructions du projet

Placez dans votre projet un fichier `AGENTS.md` qui explique comment le compiler, le tester et travailler dessus. Code le lit avant toute chose à chaque session.
