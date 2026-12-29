---
title: NeuralGTR para Chrome
description: Deixe o NeuralGTR usar seu próprio navegador para ler páginas, clicar, digitar e preencher formulários, e converse com ele no painel lateral do Chrome.
section: apps
order: 20
reviewed: 2026-11-30
sources: docs/product/browser-extension.md
translated: c8dedf98449d37c1
---

O **NeuralGTR para Chrome** permite que os chats, o NeuralGTR Code e o `ngtr` usem seu próprio navegador: abrir páginas, lê-las, clicar, digitar e preencher formulários, como você, conectado onde você já está. Ele também adiciona um chat do NeuralGTR ao painel lateral do Chrome, ao lado da página em que você está. Funciona com qualquer modelo que consiga chamar ferramentas.

## Disponibilidade

A extensão chega em breve à Chrome Web Store. Até lá, desenvolvedores podem compilá-la a partir do [código-fonte](https://github.com/NeuralGTR/NeuralGTR) e carregá-la sem compactação no Chrome ou no Edge 125 ou mais recente.

## Como usar

Depois de conectada, peça em palavras simples: "veja o status do meu pedido em example.com" ou "preencha este formulário com meus dados". Você também pode começar uma mensagem com `/browser`.

- Tudo acontece em um grupo de abas chamado **NeuralGTR**. Abas fora dele nunca são tocadas.
- A aba em que ele está trabalhando brilha em azul, e um cursor azul próprio mostra onde ele clica e digita. Seu mouse continua sendo seu.
- **Pausar o NeuralGTR**, no menu **Mais** do painel lateral, para tudo de uma vez. A barra "está depurando este navegador" do Chrome faz o mesmo.

## Configurações

Escolha **Configurações** no menu **Mais** do painel lateral para mudar o idioma e o tema da extensão, o modelo padrão, suas próprias instruções para o chat, a tecla que envia uma mensagem, e sua conta e servidor. Lá você também pode exportar ou excluir os chats do painel lateral.

## O que ele pergunta e o que ele nunca faz

Por padrão, ele age no próprio grupo de abas sem perguntar, e o modelo é instruído a confirmar com você antes de qualquer coisa com efeito no mundo real: comprar, enviar, publicar, excluir ou alterar uma conta.

Páginas podem esconder instruções feitas para manipular uma IA. Para sites em que você não confia, você pode:

- ativar **Perguntar antes de agir em um site novo** ou **Perguntar antes de cada ação** nas configurações da extensão, em **Sites**;
- adicionar o site a **Nunca usar**.

Ele nunca toca nas páginas do próprio navegador, em outras extensões, em arquivos locais, em endereços com uma senha neles nem no próprio app do NeuralGTR.
