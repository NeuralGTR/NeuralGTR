---
title: "Connaissances"
description: "Des collections de vos fichiers, dossiers et liens où NeuralGTR cherche dans une conversation ou un projet : où elles sont gardées et comment en partager une en fichier."
section: features
order: 5
reviewed: 2026-12-10
sources: docs/product/web.md#knowledge-bases, docs/product/sync.md#knowledge-bases
translated: ff48655fb97b535a
---

Une collection est un ensemble nommé de vos propres documents, comme des contrats, des notes de cours ou le manuel d’un produit. Ajoutez les documents une fois, et n’importe quelle conversation peut y chercher.

## Créer une collection

Ouvrez **Paramètres → Connaissances**, nommez une nouvelle collection et ajoutez-y :

- **Des fichiers** : texte, code, PDF, Word, Excel et fichiers zip.
- **Un dossier** : tout ce qu’il contient de lisible.
- **Un lien** : la page telle qu’elle est maintenant. Utilisez le bouton d’actualisation pour la relire plus tard.

Les PDF numérisés n’ont pas de texte à lire, ils ne sont donc pas encore consultables par la recherche. Dans une conversation, joignez-en un à un modèle marqué **Images** et il lira les pages.

## L’utiliser

- **Dans une conversation** : le bouton **+** de la zone de message → **Connaissances**, puis cochez les collections.
- **Dans un projet** : cochez-les dans les paramètres du projet. Chaque conversation du projet y cherche.

Pour chaque message, NeuralGTR trouve les passages qui correspondent à votre question et les donne au modèle, avec le nom du document. **2 de vos documents lus**, au-dessus d’une réponse, s’ouvre pour montrer lesquels. Cela fonctionne avec tous les modèles, y compris les modèles locaux.

## Où vos documents sont conservés

Sur cet appareil, sauf si vous activez **Conserver dans mon compte** pour une collection. Son texte est alors stocké chiffré dans votre compte et arrive sur vos autres appareils ([Comptes et synchronisation](/accounts-and-sync)).

Les passages trouvés pour un message vont au modèle qui y répond, comme le message lui-même. Avec un [modèle local](/local-models), ils restent sur votre ordinateur.

## En donner une à quelqu’un d’autre

**Exporter** enregistre une collection avec tout son texte dans un seul fichier. L’autre personne l’ouvre avec **Ajouter depuis un fichier** dans ses propres **Paramètres → Connaissances**. N’exportez pas de documents qu’elle ne devrait pas lire.
