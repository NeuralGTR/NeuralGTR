---
title: Use os modelos do seu computador pelo celular
description: O Local Anywhere permite que seu celular ou qualquer navegador converse com os modelos de IA do seu próprio computador, com criptografia de ponta a ponta e nada para instalar no celular.
section: models
order: 1
reviewed: 2026-12-10
sources: docs/product/local-anywhere.md
translated: adbecf365748d9cb
---

Com o **Local Anywhere**, seu computador roda o modelo e você conversa pelo celular, por um tablet ou pelo navegador de outro computador. Ele precisa da versão 0.2.0 ou mais recente do [app para desktop](/desktop-app). Se você não vê a configuração, atualize o app.

## Conecte um celular

1. No app para desktop, abra **Configurações → Modelos → Neste computador** e baixe um [modelo local](/local-models).
2. Na mesma página, o **Local Anywhere** vem ativado desde o início a partir da versão 0.8.0. Em uma versão mais antiga, ative-o. Ninguém entra antes de você conectar ou permitir um dispositivo.
3. Pressione **Conectar um celular ou navegador** e escaneie o código com a câmera do celular.
4. No celular, toque em **Começar a conversar**. Os modelos do seu computador estão no menu de modelos.

Conectado à mesma conta nos dois? Pule o código: abra **Configurações → Modelos → Seus computadores** no navegador, pressione **Conectar** e permita no computador quando os dois mostrarem os mesmos seis dígitos.

## Mantenha o computador alcançável

O computador precisa estar ligado, sem repouso, com o NeuralGTR aberto; a janela pode estar fechada. Ative **Manter este computador ligado** para alcançá-lo a qualquer hora. Fechar a tampa de um notebook ainda o coloca em repouso.

Se você bloquear o celular durante uma resposta, o computador a termina e você continua lendo quando voltar.

## O que um dispositivo conectado pode fazer

Ele pode conversar com os modelos locais daquele computador e nada mais: nenhum arquivo, nenhuma sessão do Code, nenhuma chave de API. Remova um dispositivo a qualquer momento em **Dispositivos conectados**.

As mensagens entre os dois têm criptografia de ponta a ponta. Elas passam pelo nosso relay, que não consegue lê-las; ele vê quando os dois estão conectados e quanto enviam. Depois, os chats são salvos como qualquer outro chat naquele navegador, então são sincronizados se você estiver conectado. Use um chat **Privado** para deixar um de fora da sincronização.

## Bom saber

- Arquivos e bases de conhecimento são pesquisados por palavras, não por significado, para que o texto deles não seja enviado a um servidor para isso.
- Chats agendados não podem usar esses modelos.
- Até 10 dispositivos podem estar conectados a um computador.
