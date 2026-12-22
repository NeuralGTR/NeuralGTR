---
title: "L’application de bureau"
description: "NeuralGTR Desktop pour macOS, Windows et Linux : modèles locaux, NeuralGTR Code, accès à l’ordinateur et contrôle de l’écran. Disponibilité et premier lancement."
section: apps
order: 10
reviewed: 2026-12-22
sources: docs/product/desktop.md
translated: 115837126d54e671
---

NeuralGTR Desktop est la façon principale d’utiliser NeuralGTR : tout l’espace de travail sous forme d’application sur votre ordinateur, plus ce qu’un navigateur ne sait pas faire.

## Disponibilité

Téléchargez-la pour macOS (13 ou plus récent), Windows (10 ou plus récent) et Linux depuis la [page de téléchargement](https://neuralgtr.com/download). Sur Mac, vous pouvez aussi l’installer avec Homebrew : `brew install --cask neuralgtr/tap/neuralgtr`.

L’application se tient à jour toute seule. Sous macOS et Windows, elle télécharge une nouvelle version en arrière-plan et demande avant de redémarrer, pour que rien de ce qui tourne ne soit interrompu. Sous Linux, elle vous prévient quand une nouvelle version est sortie et ouvre son téléchargement ; installez-la par-dessus l’ancienne, vos conversations et vos paramètres sont conservés. **Rechercher des mises à jour…** dans le menu de l’application vérifie tout de suite. Le programme d’installation Windows n’est pas encore signé, Windows peut donc vous avertir la première fois : choisissez **Informations complémentaires → Exécuter quand même**.

## Ce qu’elle ajoute à l’application Web

- **[Modèles locaux](/local-models)** : téléchargez un modèle et faites-le tourner sur votre ordinateur, pour que les conversations ne le quittent jamais.
- **[NeuralGTR Code](/code)** : un agent de code qui travaille dans un dossier de votre ordinateur.
- **[Accès à l’ordinateur et contrôle de l’écran](/computer-access)** : le modèle peut lancer des commandes, lire et écrire des fichiers, et utiliser vos applications, avec votre accord.
- **[Votre téléphone et d’autres navigateurs](/phone-and-remote)** : suivez et orientez les sessions Code loin de votre bureau.
- **Un navigateur intégré** : ouvrez n’importe quel site à côté de votre session Code, avec des onglets et des connexions enregistrées, et laissez l’agent utiliser un site une fois que vous l’avez autorisé. Ses options sont dans **Réglages → Navigateur**.
- **Onglets et fenêtres pour Code** : gardez plusieurs sessions ouvertes en onglets, ou déplacez-en une dans sa propre fenêtre.
- **Aperçu des fichiers** : PDF, Word, Excel, PowerPoint, images et texte s’ouvrent dans l’app.
- **Votre apparence et vos raccourcis** : choisissez un thème dans **Réglages → Apparence** et modifiez les raccourcis dans **Réglages → Raccourcis clavier**.
- Aucun compte nécessaire : l’application tourne entièrement sur votre ordinateur. Se connecter est facultatif et ajoute les fournisseurs et la synchronisation de votre compte.

## Premier lancement

À la première ouverture, l’application demande **Où vos conversations doivent-elles s’exécuter ?**

| Choix | Ce qui se passe | Où vont les messages |
| --- | --- | --- |
| **Sur cet ordinateur** (recommandé) | Un modèle recommandé pour votre ordinateur se télécharge et démarre en un clic | Nulle part : ils restent sur votre ordinateur |
| **Avec votre propre clé d’API** | Vous connectez un fournisseur | Chez ce fournisseur, selon ses conditions |
| **Les modèles hébergés de NeuralGTR** | Les conversations utilisent le modèle hébergé par défaut | Sur nos serveurs, pour obtenir la réponse |

Vous pouvez changer d’avis à tout moment dans le sélecteur de modèles.

## Dépannage

**Aide → Dépannage** contient les journaux et un rapport de bogue privé. Voir [Dépannage](/troubleshooting).
