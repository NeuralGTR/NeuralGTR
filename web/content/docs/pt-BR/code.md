---
title: NeuralGTR Code
description: "Um agente de programação que trabalha em uma pasta do seu computador: ele lê, edita, executa comandos e testes, mostra cada alteração como um diff e funciona com qualquer modelo."
section: code
order: 0
reviewed: 2026-11-30
sources: docs/product/code.md
translated: 19bc85961e9cc097
---

O **NeuralGTR Code** é um agente de programação no [app para desktop](/desktop-app). Dê a ele uma tarefa em uma pasta do seu computador e ele lê o código, edita arquivos, executa comandos e testes, e mostra cada alteração para você. Funciona com qualquer modelo que consiga chamar ferramentas: um local, seu próprio provedor ou um hospedado. Ele também está em um terminal, como [ngtr](/vscode-and-ngtr).

## Comece uma sessão

1. Abra **Code** na barra lateral (**Cmd+Shift+C**).
2. **Abrir pastas…** escolhe um projeto, ou **Começar sem uma pasta** cria um novo.
3. Descreva a tarefa, escolha um modelo e um modo, e envie.

A linha abaixo da caixa de mensagem diz para onde a tarefa vai, como nos chats. Com um modelo local, seu código nunca sai do seu computador.

## Modos

| Modo | O que ele faz sem perguntar |
| --- | --- |
| **Perguntar antes** (padrão) | Lê. Edições e comandos são perguntados. |
| **Edição automática** | Lê, edita e executa comandos. Exclusões são perguntadas. |
| **Totalmente automático** | Tudo, menos commits e acesso ao computador. |
| **Plano** | Só lê e termina com um plano para você aprovar com **Aprovar e começar**. |

Quando ele pergunta, você pode **Permitir** uma vez, **Sempre permitir** (um comando neste projeto, ou todas as edições da sessão) ou **Recusar**. Detalhes em [Permissões e o sandbox](/code-permissions).

## Enquanto ele trabalha

- Cada edição aparece como um diff, e cada comando mostra a saída.
- Envie uma mensagem enquanto ele trabalha para direcioná-lo; ele a lê entre um passo e outro.
- Várias sessões podem rodar no mesmo projeto ao mesmo tempo. A barra lateral diz o que cada uma está fazendo.

## Revisar, desfazer e fazer commit

- **Alterações**, no Inspetor, mostra todos os arquivos que a sessão alterou.
- **Voltar**, abaixo de qualquer mensagem, volta para antes dela; **Desfazer todas as alterações desta sessão** volta ao início.
- **Fazer commit de tudo** faz o commit com a sua mensagem. O agente nunca faz commit por conta própria e nunca faz push para o seu branch padrão.

## Instruções do projeto

Coloque um arquivo `AGENTS.md` no seu projeto dizendo como compilar, testar e trabalhar nele. O Code o lê antes de qualquer coisa em todas as sessões.
