---
title: "Voix"
description: "Dictez vos messages avec le bouton du micro, ou parlez à tour de rôle avec le mode vocal. Où va votre audio selon le moteur vocal."
section: features
order: 20
reviewed: 2026-12-27
sources: docs/product/desktop-core.md, docs/product/web.md#voice-input, docs/product/web.md#voice-mode, docs/product/web.md#privacy-of-speech-features
translated: ded0e917976a6d64
---

Vous pouvez parler au lieu de taper : le bouton du micro transforme la parole en texte dans la zone de message, et le mode vocal vous permet d’avoir une conversation orale.

## Mode vocal

Appuyez sur le bouton en forme d’onde dans la zone de message (il apparaît quand la zone est vide). Parlez naturellement : il remarque quand vous avez fini et répond à voix haute. Parlez par-dessus pour l’interrompre, ou touchez le cercle ; **Terminer** arrête le mode vocal. Dans un navigateur, il télécharge la première fois une voix naturelle, qui y tourne ensuite.

L’application de bureau a besoin, sur votre ordinateur, de quelque chose qui sache transcrire la parole : téléchargez un modèle de transcription dans **Paramètres → Modèles → Sur cet ordinateur**, ou faites tourner un serveur Whisper. Elle répond avec le modèle vocal que vous y avez choisi, ou avec la voix de votre ordinateur. Sous Linux, c’est eSpeak NG, s’il est installé.

## Où va votre audio

NeuralGTR utilise le moteur vocal le plus privé possible :

| Moteur | Quand | Où va l’audio |
| --- | --- | --- |
| Un modèle de transcription ou Whisper sur cet ordinateur | dans l’application de bureau, et quand vous faites tourner NeuralGTR vous-même avec un serveur Whisper | il reste sur cet ordinateur |
| Whisper dans votre navigateur | dans les navigateurs sans reconnaissance vocale | nulle part : il tourne sur votre appareil |
| La reconnaissance vocale de votre navigateur | sinon | le service vocal de l’éditeur de votre navigateur (Google dans Chrome, Apple dans Safari) |

Les réponses parlées du mode vocal et la détection de la parole tournent dans votre navigateur ou, dans l’application de bureau, sur votre ordinateur : le texte des réponses n’est donc jamais envoyé ailleurs pour être lu à voix haute. Le micro n’enregistre qu’après que vous avez appuyé dessus.
