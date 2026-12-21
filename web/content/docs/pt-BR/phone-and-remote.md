---
title: Code no celular e em outros navegadores
description: Pareie seu celular ou outro navegador com o app para desktop para acompanhar, responder e direcionar sessões do NeuralGTR Code longe da sua mesa, com criptografia de ponta a ponta.
section: code
order: 30
reviewed: 2026-11-30
sources: docs/product/phone.md, docs/product/remote.md
translated: 1d40cd0f74970130
---

Você pode acompanhar uma sessão do NeuralGTR Code pelo celular, ou comandar o Code no seu computador a partir de outro navegador. A conexão passa por um relay, com criptografia de ponta a ponta: o relay repassa as mensagens, mas não consegue lê-las. Para conversar com os modelos locais do seu computador pelo celular, veja [Local Anywhere](/local-anywhere).

## Níveis de acesso

Cada celular ou navegador pareado recebe um de três níveis:

| Nível | Ele pode |
| --- | --- |
| **Só acompanhar** | acompanhar as sessões |
| **Responder e direcionar** | também responder às perguntas do agente e enviar mensagens para uma sessão em andamento |
| **Controle total** | também iniciar sessões e trabalhar no espaço de trabalho completo do Code |

Você pode mudar o nível de um dispositivo, ou removê-lo, a qualquer momento. O seu computador confere por conta própria cada pedido de um dispositivo pareado.

## Parear um celular

No app para desktop, abra **Configurações → Code → Celulares e navegadores**, digite o endereço do relay, escolha o nível de acesso e leia o QR code com o celular. O celular recebe uma página, não um app, e pode mostrar notificações quando uma sessão precisar de você.

## Usar o Code em outro navegador

Com os dois conectados à mesma conta:

1. No app para desktop, ative **Conectar pela sua conta** em **Configurações → Code → Celulares e navegadores**.
2. No navegador, abra o **Code**, toque em **Code remoto** e escolha o seu computador.
3. O seu computador pergunta em uma janela própria, mostrando um código de seis dígitos que o navegador também mostra. Escolha o nível de acesso, ou **Não permitir**.

Seu código e seus arquivos ficam no seu computador; o navegador só mostra o que a sessão faz.
