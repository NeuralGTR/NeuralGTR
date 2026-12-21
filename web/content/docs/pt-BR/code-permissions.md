---
title: Permissões e o sandbox
description: O que o NeuralGTR Code pode fazer sem perguntar, as regras de permissão e o sandbox opcional que mantém os comandos dentro da pasta do seu projeto.
section: code
order: 10
reviewed: 2026-11-30
sources: docs/product/code.md#permissions, docs/product/code.md#turning-the-sandbox-on-or-off, docs/product/code.md#permission-rules
translated: 8c39d0250efecb46
---

O NeuralGTR Code roda no seu computador, então você decide o que ele pode fazer. Três coisas trabalham juntas: o modo da sessão, suas regras de permissão e o sandbox.

## Modos

**Perguntar antes** pergunta antes de cada edição e comando; **Edição automática** e **Totalmente automático** fazem mais por conta própria; **Plano** só lê. Veja [Modos](/code#modes). Em todos os modos, commits e o [acesso ao computador](/computer-access) são sempre perguntados.

## Regras de permissão

**Sempre permitir** em uma pergunta salva uma regra, como "permitir `npm test` neste projeto". Você pode ver e editar as regras, de permitir ou negar, para cada projeto e para você. Quando as regras discordam, vale a última que corresponde: as regras do projeto, depois as suas, depois as da sua equipe.

## O sandbox

O sandbox vem desativado: os comandos rodam como você, como no seu próprio terminal, então coisas como commits assinados e `git push` por SSH funcionam. Ative-o por projeto com **Sandbox para comandos** no menu do projeto, ou com a chave **Sandbox** no Inspetor.

| | Sandbox desativado (padrão) | Sandbox ativado |
| --- | --- | --- |
| Onde os comandos rodam | como você | limitados ao projeto e a pastas temporárias |
| Suas chaves (`~/.ssh`, chaveiros) | legíveis | ilegíveis |
| Rede | ativada | a chave **Rede** do projeto |

Ele funciona no macOS, no Linux (com bubblewrap) e no Windows. Desativá-lo de novo é perguntado em uma janela do próprio app, então o agente não consegue fazer isso sozinho.

## Código em que você não confia

Arquivos e páginas da web podem esconder instruções feitas para manipular uma IA. Com o sandbox desativado, **Edição automática** e **Totalmente automático** executam qualquer comando sem perguntar, então uma instrução dessas poderia executar um como você. Para código em que você não confia, use **Perguntar antes** ou ative o sandbox.

Os comandos nunca recebem as chaves do app nem as dos seus provedores, em nenhum dos casos.
