---
title: "Accès à l’ordinateur et contrôle de l’écran"
description: "Dans l’application de bureau, laissez le modèle lancer des commandes, travailler avec des fichiers partout sur votre ordinateur et utiliser vos applications, avec une question avant chaque commande."
section: code
order: 20
reviewed: 2026-11-30
sources: docs/product/code.md#computer-access, docs/product/code.md#screen-control
translated: 6df93a82efbdb9cb
---

Dans l’[application de bureau](/desktop-app), les conversations et Code peuvent aller au-delà du dossier du projet quand vous le demandez : installer un outil, lire un fichier dans Téléchargements, ou parcourir une application pour vous. Ni l’un ni l’autre ne fonctionne sur le Web ou dans les conversations partagées.

## Accès à l’ordinateur

Le modèle peut lancer une commande dans un terminal, lire et écrire des fichiers partout sur votre ordinateur, ouvrir un lien dans votre navigateur, utiliser le presse-papiers et faire une capture d’écran.

**Chaque appel est demandé** dans une boîte de dialogue de l’application elle-même, qui montre exactement ce qui va s’exécuter ou quel fichier est concerné. Il n’y a pas de « toujours autoriser » pour les commandes ou les écritures. Vos dossiers privés, comme `~/.ssh`, demandent une case à cocher en plus pour la commande concernée.

Pour le désactiver :

| Où | Comment |
| --- | --- |
| Une session Code | **Inspecteur → Vue d’ensemble → Projet → Ordinateur** |
| Les conversations | **Paramètres → Conversation → Accès à l’ordinateur** |

## Contrôle de l’écran

Avec le contrôle de l’écran, le modèle fait une capture d’écran, puis clique, saisit du texte, fait défiler et appuie sur des touches dans vos applications, sous macOS, Windows et Linux.

- La première fois, l’application demande une seule fois si vous l’autorisez. Ensuite, votre demande vaut feu vert.
- Activez **Demander avant d’utiliser chaque application** pour être consulté pour chaque application. Sous Linux avec Wayland, chaque action est demandée.
- Il n’agit jamais dans les fenêtres de NeuralGTR ni dans les gestionnaires de mots de passe, et se contente de regarder les terminaux et les réglages du système.
- Pendant qu’il travaille, une barre vous permet de le mettre en **Pause** ou de l’**Arrêter** à tout moment.

**Paramètres → Outils → Contrôle de l’écran** le désactive ou l’active.
