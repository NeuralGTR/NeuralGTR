---
title: Como escolher um modelo
description: "Como funciona o seletor de modelos: modelos locais, seus próprios provedores e modelos abertos hospedados, o que cada linha mostra e qual escolher."
section: start
order: 10
reviewed: 2026-12-10
sources: docs/product/web.md#model-picker, docs/product/web.md#model-presets, docs/product/web.md#try-with-another-model, docs/product/web.md#hosted-open-models
translated: 19bd5c76e7472089
---

Todo chat no NeuralGTR roda em um modelo que você escolhe. O seletor mostra todos em um só lugar e diz para onde cada chat vai.

## Abra o seletor

Clique no botão do modelo abaixo da caixa de mensagem. No celular, toque no título no alto do chat. Digite na caixa do seletor para filtrar a lista.

## Os três grupos

- **Neste computador** (app para desktop): modelos rodando no seu próprio computador. Privados e offline: nada sai do computador. Abaixo deles, você pode iniciar um modelo baixado ou receber a recomendação de um para o seu computador. Veja [Modelos locais](/local-models).
- **Seus próprios modelos**: os modelos dos provedores que você conectou com sua própria chave, um grupo por conexão. Chats com eles vão direto para essa empresa, sob os termos dela. Veja [Traga seu próprio provedor](/providers).
- **Modelos abertos hospedados**: modelos abertos feitos por outros que o NeuralGTR roda nos próprios servidores. Veja [Modelos hospedados](/hosted-models).

## Predefinições

Uma predefinição é um modelo salvo com um nome, instruções próprias, opções e bases de conhecimento, como um "Coach de escrita" que sempre responde levando em conta seu guia de estilo. Crie uma em **Configurações → Modelos → Predefinições**. As predefinições aparecem primeiro no seletor, em **Suas predefinições**, e o botão do modelo mostra o nome da predefinição enquanto ela está escolhida. Escolher um modelo simples sai da predefinição.

## Tente outro modelo em uma resposta

Abaixo da última resposta, ao lado de **Gerar de novo**, clique em **Tentar com outro modelo** e escolha um. Ele responde à mesma pergunta, e as setas ‹ 1/2 › alternam entre as duas respostas, cada uma com o nome do modelo que a escreveu. O modelo escolhido recebe o chat, então confira na lista onde ele roda. Seu chat continua com o modelo que tinha. Chats compartilhados não têm esse botão.

## Como ler uma linha

Cada modelo mostra:

1. O nome e quem o fez, com uma etiqueta **Melhor para** quando ele fica em primeiro lugar em chat, programação ou imagens.
2. Uma linha sobre o que ele faz bem.
3. Uma linha curta de fatos: **Imagens** se ele consegue ler imagens, **Vídeo** se consegue assistir a vídeos, **Rápido** para modelos que escrevem depressa, e o tamanho da janela de contexto.

## Qual devo escolher?

| Se você quer | Escolha |
| --- | --- |
| Chats que nunca saem do seu computador | um modelo **Neste computador** |
| Os modelos de ponta mais novos | **Seus próprios modelos** com uma chave de provedor |
| Algo gratuito que simplesmente funciona | o modelo hospedado padrão |
| Código | um modelo marcado **Melhor para programação** |

O modelo que você escolhe continua escolhido nos próximos chats. O NeuralGTR nunca troca você para o modelo de outra empresa por conta própria: um chat só vai para um provedor externo depois que você escolhe um dos modelos dele.
