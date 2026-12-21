---
title: Privacidade
description: O que o NeuralGTR faz com seus chats: onde ficam, para onde vão com cada tipo de modelo, o que é criptografado e o que nunca fazemos.
section: privacy
order: 0
reviewed: 2026-12-10
sources: docs/product/direction.md, docs/product/sync.md, docs/product/providers.md
translated: 247a84c5bda56670
---

O NeuralGTR é privado por padrão. Esta página diz com clareza o que acontece com seus chats, inclusive os limites.

## Para onde seus chats vão

Depende do modelo escolhido, e o botão do modelo sempre mostra qual é:

| Modelo | Para onde vai um chat |
| --- | --- |
| **Neste computador** (app para desktop) | Para lugar nenhum. Ele nunca sai do seu computador. Se pesquisar na web, os termos da pesquisa vão para o mecanismo de busca ([Pesquisa na web](/web-search#in-the-desktop-app)). |
| **Seu computador, pelo celular** ([Local Anywhere](/local-anywhere)) | Para o seu computador, com criptografia de ponta a ponta. Nosso relay o repassa e não consegue lê-lo. |
| **Seu próprio provedor** | Direto para essa empresa, com sua chave. Vale a política de dados dela. |
| **Modelos abertos hospedados** | Para os nossos servidores, onde o modelo o responde. Eles rodam em servidores que controlamos, não pelo serviço de IA de outra empresa. |

## O que prometemos

- **Não precisa de conta.** Convidados conversam sem conta, e seus chats ficam no navegador deles.
- **Não treinamos com seus chats.**
- **O texto das mensagens não é gravado nos logs do nosso servidor.**
- **Os dados sincronizados são criptografados** com uma chave só sua quando você entra na conta.
- **Chats privados nunca saem do seu dispositivo**, nem para sincronizar.
- **O código é aberto** (AGPL-3.0), e você pode hospedar o app inteiro, modelos inclusive.

## O que a criptografia faz e não faz

Seus chats, memórias e configurações sincronizados são criptografados no nosso servidor com sua própria chave, o que os protege se o banco de dados ou um backup for lido. É criptografia no servidor: o servidor em execução pode descriptografá-los para devolvê-los a você, e vê cada mensagem enquanto a repassa ao modelo. Se você quer um chat que nunca chega a nenhum servidor, use um [modelo local](/local-models) em um chat privado.

## Suas próprias chaves

Chaves de provedores são segredos: ficam no seu navegador ou criptografadas na sua conta, nunca vão para logs e nunca voltam para o seu navegador depois de salvas. Veja [Use seu próprio provedor](/providers#where-your-key-is-kept).

## Voz

Qual mecanismo de fala ouve sua voz depende do seu navegador e da sua configuração. Veja [Voz](/voice#where-your-audio-goes).
