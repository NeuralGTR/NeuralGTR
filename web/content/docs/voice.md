---
title: Voice
description: Dictate messages with the mic button, or talk back and forth with voice mode. Where your audio goes for each speech engine.
section: features
order: 20
reviewed: 2026-12-27
sources: docs/product/desktop-core.md, docs/product/web.md#voice-input, docs/product/web.md#voice-mode, docs/product/web.md#privacy-of-speech-features
---

You can speak instead of typing: the mic button turns speech into text in the message box, and voice mode lets you have a spoken conversation.

## Voice mode

Press the waveform button in the message box (it shows while the box is empty). Talk naturally: it notices when you've finished and answers out loud. Talk over it to interrupt, or tap the circle; **End** stops voice mode. In a browser, it downloads a natural voice the first time, which then runs there.

The desktop app needs something on your computer that can write down speech: get a transcription model in **Settings → Models → On this computer**, or run a Whisper server. It answers with the speech model you picked there, or with your computer's own voice. On Linux that is eSpeak NG, if it is installed.

## Where your audio goes

NeuralGTR uses the most private speech engine it can:

| Engine | When | Where the audio goes |
| --- | --- | --- |
| A transcription model or Whisper on this computer | in the desktop app, and when you run NeuralGTR yourself with a Whisper server | stays on that computer |
| Whisper in your browser | in browsers without speech recognition | nowhere: it runs on your device |
| Your browser's speech recognition | otherwise | your browser maker's speech service (Google in Chrome, Apple in Safari) |

Voice mode's spoken answers and speech detection run in your browser or, in the desktop app, on your computer, so the text of the answers is never sent anywhere to be spoken. The mic only records after you press it.
