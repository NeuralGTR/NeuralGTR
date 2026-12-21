---
title: "Choisir un modèle"
description: "Comment fonctionne le sélecteur de modèles : modèles locaux, vos propres fournisseurs et modèles ouverts hébergés, ce que vous dit chaque ligne, et lequel choisir."
section: start
order: 10
reviewed: 2026-12-10
sources: docs/product/web.md#model-picker, docs/product/web.md#model-presets, docs/product/web.md#try-with-another-model, docs/product/web.md#hosted-open-models
translated: 19bd5c76e7472089
---

Chaque conversation dans NeuralGTR utilise un modèle de votre choix. Le sélecteur les montre tous au même endroit et indique où va chaque conversation.

## Ouvrir le sélecteur

Cliquez sur le bouton du modèle sous la zone de message. Sur un téléphone, touchez le titre en haut de la conversation. Tapez dans le champ du sélecteur pour filtrer la liste.

## Les trois groupes

- **Sur cet ordinateur** (application de bureau) : des modèles qui tournent sur votre propre ordinateur. Privés et hors ligne : rien ne quitte l’ordinateur. En dessous, vous pouvez démarrer un modèle téléchargé ou en obtenir un recommandé pour votre ordinateur. Voir [Modèles locaux](/local-models).
- **Vos propres modèles** : les modèles des fournisseurs que vous avez connectés avec votre propre clé, un groupe par connexion. Les conversations avec ces modèles vont directement à l’entreprise concernée, selon ses conditions. Voir [Apportez votre propre fournisseur](/providers).
- **Modèles ouverts hébergés** : des modèles ouverts créés par d’autres, que NeuralGTR fait tourner sur ses propres serveurs. Voir [Modèles hébergés](/hosted-models).

## Préréglages

Un préréglage est un modèle enregistré avec un nom, ses propres instructions, options et bases de connaissances, comme un « Coach d’écriture » qui répond toujours en tenant compte de votre guide de style. Créez-en un dans **Paramètres → Modèles → Préréglages**. Les préréglages apparaissent en premier dans le sélecteur, sous **Vos préréglages**, et le bouton du modèle affiche le nom du préréglage tant qu’il est choisi. Choisir un modèle simple quitte le préréglage.

## Essayer un autre modèle pour une réponse

Sous la dernière réponse, à côté de **Régénérer**, cliquez sur **Essayer avec un autre modèle** et choisissez-en un. Il répond à la même question, et les flèches ‹ 1/2 › passent d’une réponse à l’autre, chacune avec le nom du modèle qui l’a écrite. Le modèle choisi reçoit la conversation : vérifiez donc dans la liste où il tourne. Votre conversation garde le modèle qu’elle avait. Les conversations partagées n’ont pas ce bouton.

## Lire une ligne

Chaque modèle affiche :

1. Son nom et son créateur, avec une étiquette **Idéal pour** quand il se classe en tête pour la conversation, le code ou les images.
2. Une ligne sur ce qu’il fait bien.
3. Une courte ligne de caractéristiques : **Images** s’il sait lire des images, **Vidéo** s’il sait regarder des vidéos, **Rapide** pour les modèles qui écrivent vite, et la taille de sa fenêtre de contexte.

## Lequel choisir ?

| Si vous voulez | Choisissez |
| --- | --- |
| Des conversations qui ne quittent jamais votre ordinateur | un modèle **Sur cet ordinateur** |
| Les modèles de pointe les plus récents | **Vos propres modèles** avec une clé de fournisseur |
| Quelque chose de gratuit qui marche tout de suite | le modèle hébergé par défaut |
| Du code | un modèle marqué **Idéal pour le code** |

Le modèle que vous choisissez reste choisi pour vos prochaines conversations. NeuralGTR ne vous fait jamais passer de lui-même au modèle d’une autre entreprise : une conversation ne va à un fournisseur externe qu’après que vous avez choisi l’un de ses modèles.
