---
title: Voz
description: Dicta mensajes con el botón del micrófono o conversa en voz alta con el modo de voz. Adónde va tu audio con cada motor de voz.
section: features
order: 20
reviewed: 2026-12-27
sources: docs/product/desktop-core.md, docs/product/web.md#voice-input, docs/product/web.md#voice-mode, docs/product/web.md#privacy-of-speech-features
translated: ded0e917976a6d64
---

Puedes hablar en lugar de escribir: el botón del micrófono convierte tu voz en texto en el cuadro de mensaje, y el modo de voz te permite mantener una conversación hablada.

## Modo de voz

Pulsa el botón de la onda en el cuadro de mensaje (aparece mientras el cuadro está vacío). Habla con naturalidad: nota cuándo has terminado y responde en voz alta. Habla por encima para interrumpirlo, o toca el círculo; **Terminar** detiene el modo de voz. En un navegador, la primera vez descarga una voz natural, que luego funciona ahí.

La app de escritorio necesita algo en tu equipo que pueda transcribir la voz: consigue un modelo de transcripción en **Ajustes → Modelos → En este equipo**, o ejecuta un servidor Whisper. Responde con el modelo de voz que elegiste ahí, o con la voz propia de tu equipo. En Linux es eSpeak NG, si está instalado.

## Adónde va tu audio

NeuralGTR usa el motor de voz más privado que puede:

| Motor | Cuándo | Adónde va el audio |
| --- | --- | --- |
| Un modelo de transcripción o Whisper en este equipo | en la app de escritorio, y cuando ejecutas NeuralGTR tú mismo con un servidor Whisper | se queda en ese equipo |
| Whisper en tu navegador | en navegadores sin reconocimiento de voz | a ningún sitio: funciona en tu dispositivo |
| El reconocimiento de voz de tu navegador | en los demás casos | al servicio de voz del fabricante de tu navegador (Google en Chrome, Apple en Safari) |

Las respuestas habladas y la detección de voz del modo de voz funcionan en tu navegador o, en la app de escritorio, en tu equipo, así que el texto de las respuestas nunca se envía a ningún sitio para leerlo en voz alta. El micrófono solo graba después de que lo pulses.
