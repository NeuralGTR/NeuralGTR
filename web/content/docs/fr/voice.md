---
title: "Voix"
description: "Dictez vos messages avec le bouton du micro, ou parlez à tour de rôle avec le mode vocal. Où va votre audio selon le moteur vocal."
section: features
order: 20
reviewed: 2026-11-30
sources: docs/product/web.md#voice-input, docs/product/web.md#voice-mode, docs/product/web.md#privacy-of-speech-features
translated: 496898430b4a996e
---

Vous pouvez parler au lieu de taper : le bouton du micro transforme la parole en texte dans la zone de message, et le mode vocal vous permet d’avoir une conversation orale.

## Mode vocal

Appuyez sur le bouton en forme d’onde dans la zone de message (il apparaît quand la zone est vide). Parlez naturellement : il remarque quand vous avez fini et répond à voix haute. Parlez par-dessus pour l’interrompre, ou touchez le cercle ; **Terminer** arrête le mode vocal. La première fois, il télécharge une voix naturelle qui tourne ensuite dans votre navigateur.

## Où va votre audio

NeuralGTR utilise le moteur vocal le plus privé possible :

| Moteur | Quand | Où va l’audio |
| --- | --- | --- |
| Whisper sur cet ordinateur | quand vous faites tourner NeuralGTR vous-même avec un serveur Whisper | il reste sur cet ordinateur |
| Whisper dans votre navigateur | dans l’application de bureau, et dans les navigateurs sans reconnaissance vocale | nulle part : il tourne sur votre appareil |
| La reconnaissance vocale de votre navigateur | sinon | le service vocal de l’éditeur de votre navigateur (Google dans Chrome, Apple dans Safari) |

Les réponses parlées du mode vocal et la détection de la parole tournent toujours dans votre navigateur : le texte des réponses n’est donc jamais envoyé ailleurs pour être lu à voix haute. Le micro n’enregistre qu’après que vous avez appuyé dessus.
