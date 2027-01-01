---
title: "Dépannage"
description: "Réglez les problèmes courants de NeuralGTR : premières réponses lentes, fournisseur qui ne se connecte pas, modèles locaux qui ne démarrent pas, et comment faire un rapport de bogue privé."
section: help
order: 0
reviewed: 2026-12-27
sources: docs/operations/troubleshooting.md, docs/product/web.md#waiting, docs/product/providers.md
translated: 1417d714e640d6b5
---

La plupart des problèmes se règlent vite. Si le vôtre n’est pas ici, un rapport de bogue nous aide à le trouver.

## La première réponse met du temps

Les modèles hébergés s’éteignent quand personne ne les utilise. Après un moment d’inactivité, le premier message attend qu’un modèle démarre, et la conversation affiche **Démarrage du GPU…**. Les réponses suivantes sont rapides. Avec votre propre fournisseur, la conversation affiche plutôt **En attente de** suivi du fournisseur ; consultez la page d’état du fournisseur si cela dure.

## Un fournisseur ne se connecte pas

- Appuyez sur **Tester la connexion** dans **Paramètres → Modèles** pour voir l’erreur renvoyée par le fournisseur.
- Vérifiez que la clé est valide et qu’il vous reste du crédit chez le fournisseur.
- Pour un serveur local comme Ollama, vérifiez qu’il tourne, et utilisez l’application de bureau : l’application Web hébergée ne peut pas joindre votre ordinateur.

## « Vous avez atteint la limite »

Les modèles hébergés ont un quota d’utilisation. Le message indique quand il se libère. Vos propres clés de fournisseur et les modèles locaux n’ont pas de quota ([Modèles hébergés](/hosted-models#the-usage-allowance)).

## Un modèle local ne démarre pas

L’application de bureau apporte son propre llama.cpp, il n’y a donc rien à installer. Si l’application indique que llama-server est manquant, réinstallez-la depuis la [page de téléchargement](/desktop-app). Si un modèle est marqué **Risque de ne pas tenir**, essayez-en un plus petit ([Modèles locaux](/local-models#will-it-fit)).

## Une vidéo MP4 ne se lit pas sous Linux

Le navigateur intégré lit les vidéos MP4 avec le FFmpeg installé sur votre ordinateur. Installez-le, puis redémarrez l’application :

- **Ubuntu et Debian :** `sudo apt install ffmpeg`
- **Fedora :** son propre FFmpeg ne contient pas H.264, utilisé par la plupart des vidéos MP4. Activez [RPM Fusion](https://rpmfusion.org/Configuration), puis `sudo dnf install libavcodec-freeworld`
- **openSUSE :** FFmpeg du dépôt [Packman](https://en.opensuse.org/Additional_package_repositories)
- **Arch :** `sudo pacman -S ffmpeg`

## Derrière un réseau d’entreprise

Des erreurs comme `unable to get local issuer certificate` signifient qu’un proxy ou un certificat d’entreprise se trouve sur le chemin. L’application de bureau et `ngtr` peuvent utiliser le proxy et les certificats de votre réseau.

## Journaux et rapports de bogue

| | Application de bureau | `ngtr` |
| --- | --- | --- |
| Journaux | **Aide → Dépannage → Afficher les journaux** | `ngtr debug logs` |
| Rapport de bogue | **Aide → Dépannage → Enregistrer un rapport de bogue…** | `ngtr debug report` |

Les journaux ne contiennent que les erreurs et les avertissements, jamais ce que vous ou le modèle avez écrit, et jamais de clés. Un rapport de bogue est un fichier enregistré sur votre ordinateur, jamais envoyé. Il exclut vos conversations, fichiers et clés, et masque votre nom d’utilisateur, vos adresses e-mail et vos jetons. Relisez-le avant de le joindre à une issue.
