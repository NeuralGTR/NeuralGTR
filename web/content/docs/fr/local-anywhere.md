---
title: "Utiliser les modèles de votre ordinateur depuis votre téléphone"
description: "Local Anywhere permet à votre téléphone ou à tout navigateur de discuter avec les modèles d’IA de votre ordinateur, chiffré de bout en bout, sans rien installer sur le téléphone."
section: models
order: 1
reviewed: 2026-12-10
sources: docs/product/local-anywhere.md
translated: adbecf365748d9cb
---

Avec **Local Anywhere**, votre ordinateur fait tourner le modèle et vous discutez depuis votre téléphone, une tablette ou le navigateur d’un autre ordinateur. Il faut la version 0.2.0 ou plus récente de l’[application de bureau](/desktop-app). Si vous ne voyez pas le réglage, mettez l’application à jour.

## Connecter un téléphone

1. Dans l’application de bureau, ouvrez **Paramètres → Modèles → Sur cet ordinateur** et obtenez un [modèle local](/local-models).
2. Sur la même page, **Local Anywhere** est activé dès le départ depuis la version 0.8.0. Dans une version plus ancienne, activez-le. Personne n’entre avant que vous ne connectiez ou n’autorisiez un appareil.
3. Appuyez sur **Connecter un téléphone ou un navigateur** et scannez le code avec l’appareil photo de votre téléphone.
4. Sur le téléphone, touchez **Commencer à discuter**. Les modèles de votre ordinateur sont dans le menu des modèles.

Connecté au même compte sur les deux ? Pas besoin du code : ouvrez **Paramètres → Modèles → Vos ordinateurs** dans le navigateur, appuyez sur **Connecter**, et autorisez-le sur l’ordinateur quand les deux affichent les mêmes six chiffres.

## Le garder joignable

L’ordinateur doit être allumé et éveillé avec NeuralGTR ouvert ; sa fenêtre peut être fermée. Activez **Empêcher la mise en veille de cet ordinateur** pour le joindre à tout moment. Fermer l’écran d’un portable le met quand même en veille.

Si vous verrouillez votre téléphone pendant une réponse, l’ordinateur la termine et vous reprenez la lecture à votre retour.

## Ce qu’un appareil connecté peut faire

Il peut discuter avec les modèles locaux de cet ordinateur, et rien d’autre : pas de fichiers, pas de sessions Code, pas de clés d’API. Retirez un appareil à tout moment sous **Appareils connectés**.

Les messages entre les deux sont chiffrés de bout en bout. Ils passent par notre relais, qui ne peut pas les lire ; il voit quand les deux sont connectés et quel volume ils échangent. Les conversations sont ensuite enregistrées comme n’importe quelle autre conversation dans ce navigateur, elles sont donc synchronisées si vous êtes connecté. Utilisez une conversation **Privée** pour en garder une hors de la synchronisation.

## Bon à savoir

- Dans les fichiers et les bases de connaissances, la recherche porte sur les mots, pas sur le sens, pour que leur texte ne soit pas envoyé à un serveur pour cela.
- Les conversations planifiées ne peuvent pas utiliser ces modèles.
- Jusqu’à 10 appareils peuvent être connectés à un ordinateur.
