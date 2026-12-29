---
title: "Recherche Web"
description: "Comment NeuralGTR cherche sur le Web pour répondre, cite ses sources, lit les liens que vous collez, et comment utiliser votre propre service de recherche."
section: features
order: 0
reviewed: 2026-12-10
sources: docs/product/search.md
translated: 5e4099ed1454ae76
---

NeuralGTR peut chercher sur le Web quand une question demande des informations à jour, et montre les sources utilisées pour que vous puissiez les vérifier.

## Automatique ou toujours

- **Automatique** (par défaut) : le modèle décide pour chaque message s’il faut chercher, et cherche de lui-même. Les messages qui ont clairement besoin d’informations récentes, comme les « dernières » actualités ou une année récente, sont recherchés en premier, quel que soit le modèle.
- **Toujours** : le bouton en forme de globe dans la zone de message lance une recherche pour chaque message jusqu’à ce que vous le désactiviez.

Pour arrêter la recherche automatique, désactivez **Recherche Web automatique** dans les paramètres.

## Sources

Les réponses qui utilisent le Web citent leurs sources avec des numéros, comme [1]. Chaque numéro renvoie à la page d’où vient l’information. NeuralGTR vérifie aussi les chiffres et les noms de la réponse par rapport aux sources citées.

## Les liens que vous collez

Collez un lien dans votre message et NeuralGTR lit cette page avant de répondre : vous pouvez ainsi poser des questions sur un article, un document ou une page produit.

## Dans l’application de bureau

La recherche Web fonctionne sans rien configurer. Les mots de la recherche vont au serveur de recherche de NeuralGTR, jamais le reste de la conversation, y compris quand un modèle local répond ; l’application ouvre elle-même les pages qu’elle trouve. Les sources sous une réponse indiquent quand notre serveur a été utilisé. Pour ne rien nous envoyer, choisissez votre propre moteur de recherche ci-dessous, ou désactivez **Recherche Web automatique**.

## Votre propre service de recherche

Vous pouvez utiliser votre propre clé pour une API de recherche (Exa, Tavily, Firecrawl, Parallel, Brave Search, Serper, Jina, Linkup, Perplexity ou Kagi) ou l’adresse de votre propre serveur SearXNG. Vos paramètres de recherche sont conservés dans votre navigateur.
