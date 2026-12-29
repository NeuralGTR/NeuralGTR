---
title: "NeuralGTR for Chrome"
description: "Laissez NeuralGTR utiliser votre propre navigateur pour lire des pages, cliquer, saisir du texte et remplir des formulaires, et discutez avec lui dans le panneau latéral de Chrome."
section: apps
order: 20
reviewed: 2026-11-30
sources: docs/product/browser-extension.md
translated: c8dedf98449d37c1
---

**NeuralGTR for Chrome** permet aux conversations, à NeuralGTR Code et à `ngtr` d’utiliser votre propre navigateur : ouvrir des pages, les lire, cliquer, saisir du texte et remplir des formulaires, en votre nom, connecté là où vous l’êtes déjà. Elle ajoute aussi une conversation NeuralGTR dans le panneau latéral de Chrome, à côté de la page que vous consultez. Elle fonctionne avec tout modèle capable d’appeler des outils.

## Disponibilité

L’extension arrive bientôt sur le Chrome Web Store. D’ici là, les développeurs peuvent la compiler depuis le [code source](https://github.com/NeuralGTR/NeuralGTR) et la charger non empaquetée dans Chrome ou Edge 125 ou plus récent.

## L’utiliser

Une fois connectée, demandez simplement : « vérifie l’état de ma commande sur example.com » ou « remplis ce formulaire avec mes informations ». Vous pouvez aussi commencer un message par `/browser`.

- Tout se passe dans un groupe d’onglets nommé **NeuralGTR**. Les onglets en dehors ne sont jamais touchés.
- L’onglet où elle travaille s’illumine en bleu, et son propre curseur bleu montre où elle clique et saisit. Votre souris reste la vôtre.
- **Mettre NeuralGTR en pause**, dans le menu **Plus** du panneau latéral, arrête tout d’un coup. La barre de Chrome indiquant que l’extension débogue ce navigateur fait de même.

## Paramètres

Choisissez **Paramètres** dans le menu **Plus** du panneau latéral pour changer la langue et le thème de l’extension, le modèle par défaut, vos propres instructions pour la conversation, la touche qui envoie un message, ainsi que votre compte et votre serveur. Vous pouvez aussi y exporter ou supprimer les conversations du panneau latéral.

## Ce qu’elle demande et ce qu’elle ne fait jamais

Par défaut, elle agit dans son groupe d’onglets sans demander, et le modèle a pour consigne de vérifier avec vous avant toute action aux effets réels : acheter, envoyer, publier, supprimer ou modifier un compte.

Des pages peuvent cacher des instructions destinées à piloter une IA. Pour les sites dont vous vous méfiez, vous pouvez :

- activer **Demander avant d’agir sur un nouveau site** ou **Demander avant chaque action** dans les paramètres de l’extension, sous **Sites** ;
- ajouter le site à **Ne jamais utiliser**.

Elle ne touche jamais aux pages propres du navigateur, aux autres extensions, aux fichiers locaux, aux adresses qui contiennent un mot de passe, ni à l’application NeuralGTR elle-même.
