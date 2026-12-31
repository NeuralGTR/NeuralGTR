---
title: "Faire tourner des modèles d’IA sur votre propre ordinateur"
description: "Téléchargez un modèle ouvert et faites-le tourner dans l’application de bureau, pour que vos conversations restent sur votre ordinateur. Quelle taille choisir et comment le lancer."
section: models
order: 0
reviewed: 2026-12-22
sources: docs/product/local-models.md, docs/product/local-models.md#a-local-api-for-other-apps, docs/product/providers.md
translated: 7356d32bb3882b42
---

Avec un modèle local, NeuralGTR répond sur votre propre ordinateur : vos conversations ne le quittent jamais, et tout fonctionne hors ligne. L’[application de bureau](/desktop-app) télécharge et fait tourner les modèles pour vous avec llama.cpp.

## Obtenir un modèle

Ouvrez **Paramètres → Modèles → Sur cet ordinateur**. De haut en bas :

- **Cet ordinateur** : sa mémoire, sa carte graphique et son espace disque libre. Chaque taille indiquée sur la page est évaluée par rapport à eux.
- **Vos modèles** : les modèles que vous avez téléchargés ou ajoutés, avec **Démarrer**, **Arrêter** et la suppression.
- **Déjà sur cet ordinateur** : les modèles téléchargés par Ollama ou LM Studio. **Utiliser** en ajoute un sans deuxième copie.
- **Recommandés pour cet ordinateur** : quelques bons modèles ouverts, chacun affiché à la taille que votre ordinateur obtiendrait, avec la mémoire nécessaire. Ceux qui tiennent sont marqués **Recommandé**. **Obtenir** le télécharge et le démarre.
- **Trouver un modèle** : cherchez sur Hugging Face n’importe quel modèle de conversation au format GGUF, y compris les fine-tunes de la communauté. **Tailles** liste toutes les versions d’un modèle.
- **Ajouter depuis un fichier ou un lien** : choisissez un fichier `.gguf` sur le disque, ou collez un lien Hugging Face vers l’un d’eux.

NeuralGTR n’héberge ni ne modifie ces modèles. Vérifiez la licence de chaque modèle sur sa page.

## Est-ce qu’il tiendra ?

Un modèle a besoin de mémoire pour son fichier et pour la conversation qu’il lit. En règle générale :

| Ordinateur | Un modèle tient dans environ |
| --- | --- |
| Mac avec puce Apple | 60 % de la mémoire (70 % au-delà de 36 Go) |
| PC avec carte graphique | 90 % de la mémoire de la carte |
| Sans carte graphique | 60 % de la mémoire |

Un modèle trop gros n’est jamais bloqué : il est marqué **Peut être lent** ou **Risque de ne pas tenir**, avec la mémoire dont il a besoin. NeuralGTR choisit la meilleure version (quantification) qui tient, et lui donne la conversation la plus longue que votre mémoire permet.

## L’utiliser

Vos modèles apparaissent en premier dans le sélecteur de modèles sous la forme **Ce Mac : nom** (ou **Cet ordinateur : nom**). Choisissez-en un et envoyez un message : il se charge tout seul, et se décharge après 30 minutes sans utilisation. **Décharger les modèles inutilisés** modifie ce délai. Plusieurs peuvent être chargés en même temps tant que la mémoire suffit. Pendant qu’un modèle tourne, l’en-tête de la conversation affiche **1 modèle en cours d’exécution**, avec **Arrêter** et **Tout arrêter**. Les modèles s’arrêtent quand vous quittez l’application.

Les modèles sont enregistrés dans le dossier propre à l’application. Pour les garder ailleurs, par exemple sur un disque plus grand, utilisez **Dossier des modèles** → **Modifier** dans **Paramètres → Modèles locaux**. Les nouveaux téléchargements y sont enregistrés. Les modèles que vous avez déjà restent où ils sont et continuent de fonctionner.

**Réponses plus rapides** est activé pour chaque modèle : il écrit plusieurs mots à la fois quand c’est possible, avec les mêmes réponses. Ce sont les modifications d’un texte qui y gagnent le plus.

**Mesurer la vitesse**, sous un modèle, mesure à quelle vitesse il lit une requête et écrit une réponse sur cet ordinateur, en tokens par seconde, pour comparer les tailles et les réglages.

## Votre propre version d’un modèle

Sous **Vos modèles**, **Créer votre modèle** donne à un modèle de cet ordinateur un nom, vos instructions et, si vous le souhaitez, ses propres réglages et un adaptateur (un fichier LoRA en GGUF). Il apparaît dans le sélecteur de modèles et l’API locale comme les autres, et n’utilise pas plus de mémoire sans adaptateur. **Enregistrer pour partager** le met dans un fichier pour quelqu’un d’autre ; il lui faut le même modèle de base, que l’app propose de télécharger.

## Voix, transcription et décisions

Certains modèles ne discutent pas : ils lisent un texte à voix haute, transcrivent des enregistrements ou choisissent une réponse en indiquant leur certitude. **Voix, transcription et décisions**, dans les mêmes réglages, en propose de bons. **Essayer** sous un tel modèle permet de l’utiliser tout de suite, et un interrupteur en fait la voix ou la saisie vocale de toute l’app : vos enregistrements restent sur cet ordinateur.

## MLX sur Mac

Sur un Mac avec puce Apple, vous pouvez aussi obtenir des modèles au format MLX : basculez **Trouver un modèle** sur **MLX**. Le premier installe le moteur MLX, environ 450 Mo. Le format habituel (GGUF) est aussi rapide, voire plus, dans la plupart des cas.

Avec MLX, **Garder les conversations sur le disque** (désactivé au départ) conserve ce que le modèle a lu, pour qu’un long chat reprenne plus vite après son déchargement. Vos messages font partie de ces fichiers ; les chats privés ne sont jamais gardés, et **Effacer** les supprime tous.

## La recherche Web avec un modèle local

Le modèle et votre conversation restent sur votre ordinateur. S’il cherche sur le Web, les mots de la recherche vont au serveur de recherche de NeuralGTR, ou au moteur de recherche de votre choix ([Recherche Web](/web-search#in-the-desktop-app)).

## Vous utilisez déjà Ollama ou LM Studio ?

Leurs modèles apparaissent sous **Déjà sur cet ordinateur**. Pour discuter plutôt via l’application en cours d’exécution, connectez-la comme fournisseur personnalisé : voir [Apportez votre propre fournisseur](/providers#local-servers).

## Les utiliser dans votre éditeur ou d’autres outils

**API locale pour d’autres applications** se trouve dans **Paramètres → Modèles → Sur cet ordinateur**. Quand elle est activée, vos modèles locaux répondent aux autres programmes de cet ordinateur sur `http://127.0.0.1:11800/v1`, au format OpenAI ou Anthropic, avec une clé que l’application affiche. Copiez le bloc correspondant à votre outil (`OPENAI_BASE_URL` et `OPENAI_API_KEY`, ou `ANTHROPIC_BASE_URL` et `ANTHROPIC_API_KEY`) et utilisez l’identifiant d’un modèle de **Vos modèles** comme nom de modèle. Une requête charge le modèle qu’elle nomme.

Elle est activée dès le départ depuis la version 0.8.0 ; avant, c’est à vous de l’activer. Elle n’écoute que sur cet ordinateur, et refuse les pages Web sauf celles que vous listez. Toute personne qui a la clé peut utiliser vos modèles depuis cet ordinateur ; **Nouvelle clé** la remplace.

## Limites actuelles

- Les téléchargements viennent uniquement de Hugging Face, un à la fois.
- Avec le moteur MLX, les modèles ne font que discuter : pas de voix, de transcription ni d’adaptateur.

## Depuis votre téléphone

[Local Anywhere](/local-anywhere) permet à votre téléphone ou à n’importe quel navigateur de discuter avec les modèles de cet ordinateur.
