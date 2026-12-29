---
title: O app para desktop
description: "NeuralGTR Desktop para macOS, Windows e Linux: modelos locais, NeuralGTR Code, acesso ao computador e controle da tela. Disponibilidade e primeira execução."
section: apps
order: 10
reviewed: 2026-12-22
sources: docs/product/desktop.md
translated: 115837126d54e671
---

O NeuralGTR Desktop é a principal forma de usar o NeuralGTR: o espaço de trabalho inteiro como um app no seu computador, mais o que um navegador não consegue fazer.

## Disponibilidade

Baixe para macOS (13 ou mais recente), Windows (10 ou mais recente) e Linux na [página de download](https://neuralgtr.com/download). No Mac, você também pode instalar com o Homebrew: `brew install --cask neuralgtr/tap/neuralgtr`.

O app se mantém atualizado sozinho. No macOS e no Windows, ele baixa uma nova versão em segundo plano e pergunta antes de reiniciar, para que nada do que está rodando seja interrompido. No Linux, ele avisa quando sai uma nova versão e abre o download dela; instale por cima da antiga, e seus chats e configurações continuam. **Verificar atualizações…** no menu do app verifica na hora. O instalador do Windows ainda não tem assinatura de código, então o Windows pode mostrar um aviso na primeira vez: escolha **Mais informações → Executar assim mesmo**.

## O que ele adiciona ao app web

- **[Modelos locais](/local-models)**: baixe um modelo e rode no seu computador, para que os chats nunca saiam dele.
- **[NeuralGTR Code](/code)**: um agente de programação que trabalha em uma pasta do seu computador.
- **[Acesso ao computador e controle da tela](/computer-access)**: o modelo pode executar comandos, ler e gravar arquivos e usar seus apps, com o seu OK.
- **[Seu celular e outros navegadores](/phone-and-remote)**: acompanhe e direcione sessões do Code longe da sua mesa.
- **Um navegador integrado**: abra qualquer site ao lado da sua sessão do Code, com abas e logins salvos, e deixe o agente usar um site depois que você permitir. As opções ficam em **Configurações → Navegador**.
- **Abas e janelas para o Code**: mantenha várias sessões abertas em abas ou mova uma para a própria janela.
- **Prévia de arquivos**: PDF, Word, Excel, PowerPoint, imagens e texto abrem dentro do app.
- **Sua aparência e suas teclas**: escolha um tema em **Configurações → Aparência** e mude os atalhos em **Configurações → Atalhos de teclado**.
- Sem conta: o app roda inteiro no seu computador. Entrar é opcional e adiciona os provedores e a sincronização da sua conta.

## Primeira execução

Na primeira vez que abre, o app pergunta **Onde seus chats devem rodar?**

| Opção | O que acontece | Para onde as mensagens vão |
| --- | --- | --- |
| **Neste computador** (recomendado) | Um modelo recomendado para o seu computador é baixado e iniciado com um clique | Para lugar nenhum: ficam no seu computador |
| **Com sua própria chave de API** | Você conecta um provedor | Para esse provedor, sob os termos dele |
| **Modelos hospedados do NeuralGTR** | Os chats usam o modelo hospedado padrão | Para os nossos servidores, para serem respondidas |

Você pode mudar de ideia a qualquer momento no seletor de modelos.

## Solução de problemas

**Ajuda → Solução de problemas** tem os logs e um relatório de bug privado. Veja [Solução de problemas](/troubleshooting).
