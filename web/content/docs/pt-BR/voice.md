---
title: Voz
description: Dite mensagens com o botão do microfone, ou converse em voz com o modo de voz. Para onde vai o seu áudio em cada mecanismo de fala.
section: features
order: 20
reviewed: 2026-12-27
sources: docs/product/desktop-core.md, docs/product/web.md#voice-input, docs/product/web.md#voice-mode, docs/product/web.md#privacy-of-speech-features
translated: ded0e917976a6d64
---

Você pode falar em vez de digitar: o botão do microfone transforma a fala em texto na caixa de mensagem, e o modo de voz permite uma conversa falada.

## Modo de voz

Toque no botão de onda sonora na caixa de mensagem (ele aparece enquanto a caixa está vazia). Fale naturalmente: ele percebe quando você terminou e responde em voz alta. Fale por cima para interromper, ou toque no círculo; **Encerrar** para o modo de voz. Em um navegador, ele baixa uma voz natural na primeira vez, que depois roda ali.

O app para desktop precisa de algo no seu computador que transcreva a fala: baixe um modelo de transcrição em **Configurações → Modelos → Neste computador** ou rode um servidor Whisper. Ele responde com o modelo de fala que você escolheu ali ou com a voz do próprio computador. No Linux, é o eSpeak NG, se estiver instalado.

## Para onde vai o seu áudio

O NeuralGTR usa o mecanismo de fala mais privado que puder:

| Mecanismo | Quando | Para onde vai o áudio |
| --- | --- | --- |
| Um modelo de transcrição ou Whisper neste computador | no app para desktop e quando você mesmo executa o NeuralGTR com um servidor Whisper | fica naquele computador |
| Whisper no seu navegador | em navegadores sem reconhecimento de fala | para lugar nenhum: roda no seu dispositivo |
| O reconhecimento de fala do seu navegador | nos demais casos | o serviço de fala de quem faz o seu navegador (Google no Chrome, Apple no Safari) |

As respostas faladas e a detecção de fala do modo de voz rodam no seu navegador ou, no app para desktop, no seu computador, então o texto das respostas nunca é enviado a lugar algum para ser falado. O microfone só grava depois que você o toca.
