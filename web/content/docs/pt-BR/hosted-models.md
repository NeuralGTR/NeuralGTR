---
title: Modelos abertos hospedados
description: Os modelos abertos que o NeuralGTR roda de graça nos próprios servidores, o que acontece com seus chats com eles e a cota de uso.
section: models
order: 20
reviewed: 2026-11-30
sources: docs/product/web.md#hosted-open-models, docs/product/accounts.md#usage-allowance, docs/product/direction.md
translated: f27356047c573013
---

O NeuralGTR roda alguns modelos abertos nos próprios servidores, para que você comece a conversar sem uma chave nem um computador potente. Eles são gratuitos.

## Quais modelos

Modelos abertos feitos por outros, de famílias como Qwen, Gemma, Mistral e gpt-oss. Eles aparecem em **Modelos abertos hospedados** no seletor, cada um com o próprio nome e quem o fez. Um deles é o padrão para novos chats, e outro para o Code. Cada modelo é informado do próprio nome e nunca diz ser outro.

## Para onde seus chats vão

Para os nossos servidores, onde o modelo os responde. Eles rodam em servidores que controlamos, não pelo serviço de IA de outra empresa. Não treinamos com os seus chats, e o texto das mensagens não é gravado nos logs do nosso servidor. Veja [Privacidade](/privacy).

## A primeira resposta pode demorar

Para manter a hospedagem gratuita, o servidor de um modelo desliga quando ninguém o está usando. A primeira mensagem depois de um período parado espera enquanto ele inicia, e o chat mostra **Iniciando a GPU…** nesse meio-tempo. Depois disso, as respostas são rápidas.

## A cota de uso

Como a hospedagem custa dinheiro, os modelos hospedados têm uma cota, contada em tempo de modelo: quanto tempo o modelo gasta nas suas respostas. Uma resposta curta leva alguns segundos; um documento longo ou uma tarefa do Code leva minutos. Ela é contada em qualquer período de cinco horas e em qualquer semana, e visitantes têm uma menor. A maioria das pessoas nunca chega nela. Se você chegar, o app avisa quando ela volta a ficar livre.

Suas próprias chaves de provedor e os modelos locais não têm cota.
