---
title: "Confidentialité"
description: "Ce que NeuralGTR fait de vos conversations : où elles sont conservées, où elles vont selon le type de modèle, ce qui est chiffré, et ce que nous ne faisons jamais."
section: privacy
order: 0
reviewed: 2026-12-10
sources: docs/product/direction.md, docs/product/sync.md, docs/product/providers.md
translated: 247a84c5bda56670
---

NeuralGTR est privé par défaut. Cette page dit clairement ce qu’il advient de vos conversations, limites comprises.

## Où vont vos conversations

Cela dépend du modèle choisi, et le bouton du modèle indique toujours lequel :

| Modèle | Où va une conversation |
| --- | --- |
| **Sur cet ordinateur** (application de bureau) | Nulle part. Elle ne quitte jamais votre ordinateur. S’il cherche sur le Web, les mots de la recherche vont au moteur de recherche ([Recherche Web](/web-search#in-the-desktop-app)). |
| **Votre ordinateur, depuis votre téléphone** ([Local Anywhere](/local-anywhere)) | Vers votre ordinateur, chiffrée de bout en bout. Notre relais la transmet et ne peut pas la lire. |
| **Votre propre fournisseur** | Directement chez cette entreprise, avec votre clé. Sa propre politique de données s’applique. |
| **Modèles ouverts hébergés** | Sur nos serveurs, où le modèle y répond. Ils tournent sur des serveurs que nous contrôlons, et non via le service d’IA d’une autre entreprise. |

## Nos promesses

- **Aucun compte nécessaire.** Les invités discutent sans compte, et leurs conversations restent dans leur navigateur.
- **Nous n’entraînons rien sur vos conversations.**
- **Le texte des messages n’est pas écrit dans les journaux de nos serveurs.**
- **Les données synchronisées sont chiffrées** avec une clé qui vous est propre quand vous vous connectez.
- **Les conversations privées ne quittent jamais votre appareil**, pas même pour la synchronisation.
- **Le code est open source** (AGPL-3.0), et vous pouvez héberger toute l’application vous-même, modèles compris.

## Ce que le chiffrement fait et ne fait pas

Vos conversations, souvenirs et paramètres synchronisés sont chiffrés sur notre serveur avec votre propre clé, ce qui les protège si la base de données ou une sauvegarde est lue. C’est un chiffrement côté serveur : le serveur en fonctionnement peut les déchiffrer pour vous les renvoyer, et il voit chaque message quand il le transmet au modèle. Si vous voulez une conversation qui n’atteint jamais aucun serveur, utilisez un [modèle local](/local-models) dans une conversation privée.

## Vos propres clés

Les clés de fournisseur sont des secrets : conservées dans votre navigateur, ou chiffrées dans votre compte, jamais écrites dans les journaux et jamais renvoyées à votre navigateur après l’enregistrement. Voir [Apportez votre propre fournisseur](/providers#where-your-key-is-kept).

## Voix

Le moteur vocal qui entend votre voix dépend de votre navigateur et de votre configuration. Voir [Voix](/voice#where-your-audio-goes).
