---
title: "L’application de bureau"
description: "NeuralGTR Desktop pour macOS, Windows et Linux : modèles locaux, NeuralGTR Code, accès à l’ordinateur et contrôle de l’écran. Disponibilité et premier lancement."
section: apps
order: 10
reviewed: 2026-12-29
sources: docs/product/desktop-core.md
translated: 07cba5d31e1c9bca
---

NeuralGTR Desktop est la façon principale d’utiliser NeuralGTR : tout l’espace de travail sous forme d’application sur votre ordinateur, plus ce qu’un navigateur ne sait pas faire.

## Disponibilité

Téléchargez-la depuis la [page de téléchargement](https://neuralgtr.com/download). Elle fonctionne sur les processeurs Intel, AMD et Arm. Sur Mac, vous pouvez aussi l’installer avec Homebrew : `brew install --cask neuralgtr/tap/neuralgtr`. Sous Windows, vous pouvez le faire avec winget : `winget install NeuralGTR.NeuralGTR`.

| Système | Nécessite | Fichier |
| --- | --- | --- |
| Mac | macOS 13.5 ou plus récent | `.dmg`, un pour Apple silicon et un pour Intel |
| Windows | Windows 10 (version 1809) ou plus récent | programme d’installation |
| Linux | Ubuntu 22.04, Debian 12, Fedora 36 ou plus récent ; sur Arm, Ubuntu 24.04, Debian 13, Fedora 40 ou plus récent | `.deb`, `.rpm`, AppImage, `.tar.xz`, Flatpak, Snap ou une recette pour Arch |

Le programme d’installation Windows n’est pas encore signé, Windows peut donc vous avertir la première fois : choisissez **Informations complémentaires → Exécuter quand même**. Si le **Contrôle intelligent des applications** (Smart App Control) est activé dans Windows 11, il peut bloquer le programme d’installation, et Windows ne permet pas d’exception pour une seule application. La page de téléchargement affiche le SHA-256 du fichier, pour vérifier que vous avez le bon.

Le Flatpak et, sous Ubuntu 24.04 ou plus récent, l’AppImage et le `.tar.xz` demandent votre mot de passe pour configurer le navigateur intégré, puis de nouveau quand une mise à jour en apporte une nouvelle version. D’ici là, les sites web s’ouvrent dans votre propre navigateur.

## Mises à jour

- **Mac, Windows et AppImage :** l’application télécharge une nouvelle version en arrière-plan et l’installe quand vous la fermez, ou tout de suite si vous choisissez **Redémarrer maintenant**. Rien de ce qui tourne n’est interrompu sans vous demander.
- **`.deb` et `.rpm` :** les nouvelles versions arrivent avec les mises à jour de votre système. Installer le paquet ajoute notre dépôt pour cela.
- **`.tar.xz`, Flatpak, Snap et Arch :** l’application vous signale une nouvelle version, et vous l’installez par-dessus celle que vous avez.

Une AppImage ou le `.tar.xz` n’ajoute rien à votre système de lui-même. **Paramètres → Général → Afficher dans le menu des applications** y place NeuralGTR et lui permet d’ouvrir ses liens.

Une nouvelle version atteint tout le monde en une semaine environ. **Rechercher des mises à jour…** dans le menu de l’application (dans le menu **Fichier** sous Windows et Linux) l’obtient tout de suite.

## Ce qu’elle ajoute à l’application Web

- **[Modèles locaux](/local-models)** : téléchargez un modèle et faites-le tourner sur votre ordinateur, pour que les conversations ne le quittent jamais.
- **[NeuralGTR Code](/code)** : un agent de code qui travaille dans un dossier de votre ordinateur.
- **[Accès à l’ordinateur et contrôle de l’écran](/computer-access)** : le modèle peut lancer des commandes, lire et écrire des fichiers, et utiliser vos applications, avec votre accord.
- **[Votre téléphone et d’autres navigateurs](/phone-and-remote)** : suivez et orientez les sessions Code loin de votre bureau.
- **Un navigateur intégré** : ouvrez n’importe quel site à côté de votre session Code, avec des onglets et des connexions enregistrées, et laissez l’agent utiliser un site une fois que vous l’avez autorisé. Ses options sont dans **Réglages → Navigateur**. Les vidéos qu’un site ne propose qu’en MP4 ne sont pas encore lues sur les Mac avec un processeur Intel.
- **Onglets et fenêtres pour Code** : gardez plusieurs sessions ouvertes en onglets, ou déplacez-en une dans sa propre fenêtre.
- **Aperçu des fichiers** : PDF, Word, Excel, PowerPoint, images et texte s’ouvrent dans l’app.
- **Là quand vous ouvrez votre session** : **Paramètres → Général → Lancer à l’ouverture de session** ouvre l’application pour vous. C’est désactivé tant que vous ne l’activez pas.
- **Votre apparence et vos raccourcis** : choisissez un thème dans **Paramètres → Apparence** et modifiez les raccourcis dans **Paramètres → Raccourcis clavier**.
- Aucun compte nécessaire : l’application tourne entièrement sur votre ordinateur. Se connecter est facultatif et ajoute les fournisseurs et la synchronisation de votre compte.

## Premier lancement

À la première ouverture, l’application se configure en quelques petites étapes :

1. **Son apparence** : système, clair, sombre ou un thème de couleur.
2. **Avec ou sans compte** : vous n’en avez pas besoin. Il garde vos conversations identiques sur tous vos appareils, avec une copie si cet ordinateur est perdu, et ajoute les conversations programmées et partagées. Vous choisissez ce qui peut y être enregistré avant de vous connecter.
3. **Ce qui est activé** (depuis la version 0.8.0) : Local Anywhere, l’API locale pour d’autres applications, la mémoire, la recherche Web automatique, l’accès à l’ordinateur et les statistiques d’utilisation, chacun avec son interrupteur.
4. **Où vos conversations s’exécutent** :

| Choix | Ce qui se passe | Où vont les messages |
| --- | --- | --- |
| **Sur cet ordinateur** (recommandé) | Un modèle recommandé pour votre ordinateur se télécharge et démarre en un clic | Nulle part : ils restent sur votre ordinateur |
| **Avec votre propre clé d’API** | Vous connectez un fournisseur | Chez ce fournisseur, selon ses conditions |
| **Les modèles hébergés de NeuralGTR** | Les conversations utilisent le modèle hébergé par défaut | Sur nos serveurs, pour obtenir la réponse |

Vous pouvez changer d’avis à tout moment : le modèle dans le sélecteur de modèles, le reste dans les **Paramètres**.

## Sous Linux avec Wayland

L’application passe par XWayland, présent sur la plupart des bureaux. Sans lui, les diagrammes, les aperçus HTML et Python dans les conversations sont affichés par le navigateur intégré, une fois celui-ci configuré. Sur un écran avec une échelle comme 125 %, le texte peut paraître un peu flou.

## Dépannage

**Aide → Dépannage** contient les journaux et un rapport de bogue privé. Voir [Dépannage](/troubleshooting).
