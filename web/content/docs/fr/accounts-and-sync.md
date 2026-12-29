---
title: "Comptes et synchronisation"
description: "Un compte NeuralGTR facultatif synchronise vos conversations, souvenirs et paramètres entre vos appareils, chiffrés, et ajoute les clés d’accès, le partage et les conversations planifiées."
section: privacy
order: 10
reviewed: 2026-11-30
sources: docs/product/accounts.md, docs/product/sync.md
translated: a4bf75a3a48536f8
---

Vous n’avez jamais besoin d’un compte pour discuter. Se connecter ajoute quelques fonctions qui ont besoin d’un endroit unique où garder vos données.

## Ce qu’un compte ajoute

- **Synchronisation** : vos conversations, projets, souvenirs et paramètres sur chaque appareil où vous vous connectez.
- **Vos clés de fournisseur** dans votre compte, chiffrées, plutôt que dans un seul navigateur ([Apportez votre propre fournisseur](/providers)).
- **Conversations partagées** avec d’autres personnes ([Conversations partagées et de groupe](/sharing)).
- **Conversations planifiées** qui s’exécutent à l’heure de votre choix.

Chacune de ces fonctions a un interrupteur dans **Paramètres → Vos données**, dans le navigateur comme dans l’application de bureau : désactivez ce que vous ne voulez pas sur cet appareil.

## Ce qui est synchronisé

Les conversations enregistrées (avec leurs pièces jointes), les projets, les souvenirs et les paramètres. Votre position reste sur chaque appareil, et **les conversations privées ne sont jamais synchronisées**.

Chaque compte a sa propre clé de chiffrement. Les données synchronisées sont chiffrées avec elle sur notre serveur, si bien qu’une copie de la base de données ou une sauvegarde ne peut pas être lue. C’est un chiffrement côté serveur : le serveur en fonctionnement peut donc les lire pour vous les renvoyer. Voir [Confidentialité](/privacy#what-encryption-does-and-doesnt-do).

Quand vous vous déconnectez, les copies du navigateur sont supprimées (après une dernière synchronisation), pour que la personne suivante sur cet ordinateur ne les voie pas. Si vous y aviez désactivé la synchronisation, les conversations jamais synchronisées restent.

## Protéger votre compte

Dans **Compte** :

- **Clés d’accès** : connectez-vous avec votre empreinte, votre visage ou le code PIN de l’appareil plutôt qu’avec un mot de passe.
- **Vérification en deux étapes** avec une application d’authentification, avec des codes de récupération.
- **Appareils** : chaque endroit où vous êtes connecté, chacun avec **Se déconnecter**.
- **Activité récente** : les connexions et les changements de sécurité. Une connexion depuis un nouveau type d’appareil est signalée.

Les nouveaux mots de passe sont vérifiés par rapport aux fuites de données connues.

## Vos données

Les deux se trouvent dans **Paramètres → Vos données**. **Exporter les données du compte** télécharge tout : votre profil, vos appareils, votre utilisation et vos conversations, projets, souvenirs et paramètres synchronisés. **Supprimer le compte** supprime tout, y compris sa clé de chiffrement.
