---
title: Voice
description: Dictate messages with the mic button, or talk back and forth with voice mode. Where your audio goes for each speech engine.
section: features
order: 20
reviewed: 2026-11-30
sources: docs/product/web.md#voice-input, docs/product/web.md#voice-mode, docs/product/web.md#privacy-of-speech-features
---

You can speak instead of typing: the mic button turns speech into text in the message box, and voice mode lets you have a spoken conversation.

## Voice mode

Press the waveform button in the message box (it shows while the box is empty). Talk naturally: it notices when you've finished and answers out loud. Talk over it to interrupt, or tap the circle; **End** stops voice mode. The first time, it downloads a natural voice that then runs in your browser.

## Where your audio goes

NeuralGTR uses the most private speech engine it can:

| Engine | When | Where the audio goes |
| --- | --- | --- |
| Whisper on this computer | when you run NeuralGTR yourself with a Whisper server | stays on that computer |
| Whisper in your browser | in the desktop app, and browsers without speech recognition | nowhere: it runs on your device |
| Your browser's speech recognition | otherwise | your browser maker's speech service (Google in Chrome, Apple in Safari) |

Voice mode's spoken answers and speech detection always run in your browser, so the text of the answers is never sent anywhere to be spoken. The mic only records after you press it.
