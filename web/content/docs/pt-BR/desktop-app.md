---
title: O app para desktop
description: "NeuralGTR Desktop para macOS, Windows e Linux: modelos locais, NeuralGTR Code, acesso ao computador e controle da tela. Disponibilidade e primeira execução."
section: apps
order: 10
reviewed: 2026-12-29
sources: docs/product/desktop-core.md
translated: 07cba5d31e1c9bca
---

O NeuralGTR Desktop é a principal forma de usar o NeuralGTR: o espaço de trabalho inteiro como um app no seu computador, mais o que um navegador não consegue fazer.

## Disponibilidade

Baixe na [página de download](https://neuralgtr.com/download). Ele roda em processadores Intel, AMD e Arm. No Mac, você também pode instalar com o Homebrew: `brew install --cask neuralgtr/tap/neuralgtr`. No Windows, você pode fazer isso com o winget: `winget install NeuralGTR.NeuralGTR`.

| Sistema | Precisa de | Arquivo |
| --- | --- | --- |
| Mac | macOS 13.5 ou mais recente | `.dmg`, um para Apple silicon e um para Intel |
| Windows | Windows 10 (versão 1809) ou mais recente | instalador |
| Linux | Ubuntu 22.04, Debian 12, Fedora 36 ou mais recente; em Arm, Ubuntu 24.04, Debian 13, Fedora 40 ou mais recente | `.deb`, `.rpm`, AppImage, `.tar.xz`, Flatpak, Snap ou uma receita para o Arch |

O instalador do Windows ainda não é assinado, então o Windows pode mostrar um aviso na primeira vez: escolha **Mais informações → Executar assim mesmo**. Se o **Controle Inteligente de Aplicativos** (Smart App Control) estiver ativado no Windows 11, ele pode bloquear o instalador, e o Windows não permite exceção para um único app. A página de download mostra o SHA-256 do arquivo, para você conferir se tem o certo.

O Flatpak e, no Ubuntu 24.04 ou mais recente, o AppImage e o `.tar.xz` pedem sua senha para configurar o navegador integrado, e de novo quando uma atualização traz uma versão nova dele. Até lá, os sites abrem no seu próprio navegador.

## Atualizações

- **Mac, Windows e AppImage:** o app baixa uma nova versão em segundo plano e a instala quando você o fecha, ou na hora se você escolher **Reiniciar agora**. Nada do que está rodando é interrompido sem perguntar.
- **`.deb` e `.rpm`:** as novas versões chegam com as atualizações do seu sistema. Instalar o pacote adiciona nosso repositório para isso.
- **`.tar.xz`, Flatpak, Snap e Arch:** o app avisa quando sai uma nova versão, e você a instala por cima da que tem.

Um AppImage ou o `.tar.xz` não adiciona nada ao seu sistema por conta própria. **Configurações → Geral → Mostrar no menu de aplicativos** coloca o NeuralGTR lá e permite que ele abra os links dele.

Uma nova versão chega a todos em cerca de uma semana. **Verificar atualizações…** no menu do app (no menu **Arquivo** no Windows e no Linux) traz a versão na hora.

## O que ele adiciona ao app web

- **[Modelos locais](/local-models)**: baixe um modelo e rode no seu computador, para que os chats nunca saiam dele.
- **[NeuralGTR Code](/code)**: um agente de programação que trabalha em uma pasta do seu computador.
- **[Acesso ao computador e controle da tela](/computer-access)**: o modelo pode executar comandos, ler e gravar arquivos e usar seus apps, com o seu OK.
- **[Seu celular e outros navegadores](/phone-and-remote)**: acompanhe e direcione sessões do Code longe da sua mesa.
- **Um navegador integrado**: abra qualquer site ao lado da sua sessão do Code, com abas e logins salvos, e deixe o agente usar um site depois que você permitir. As opções ficam em **Configurações → Navegador**. Vídeos que um site oferece só em MP4 ainda não são reproduzidos em Macs com processador Intel.
- **Abas e janelas para o Code**: mantenha várias sessões abertas em abas ou mova uma para a própria janela.
- **Prévia de arquivos**: PDF, Word, Excel, PowerPoint, imagens e texto abrem dentro do app.
- **Pronto quando você entra no computador**: **Configurações → Geral → Abrir ao iniciar sessão** abre o app para você. Fica desativado até você ativar.
- **Sua aparência e suas teclas**: escolha um tema em **Configurações → Aparência** e mude os atalhos em **Configurações → Atalhos de teclado**.
- Sem conta: o app roda inteiro no seu computador. Entrar é opcional e adiciona os provedores e a sincronização da sua conta.

## Primeira execução

Na primeira vez que abre, o app se configura em algumas etapas curtas:

1. **A aparência**: sistema, claro, escuro ou um tema de cor.
2. **Com ou sem conta**: você não precisa de uma. Ela mantém seus chats iguais em todos os seus dispositivos, com uma cópia caso este computador seja perdido, e adiciona chats agendados e compartilhados. Você escolhe o que pode ser salvo nela antes de entrar.
3. **O que está ativado** (desde a versão 0.8.0): Local Anywhere, a API local para outros apps, a memória, a busca automática na web, o acesso ao computador e as estatísticas de uso, cada um com seu botão.
4. **Onde seus chats rodam**:

| Opção | O que acontece | Para onde as mensagens vão |
| --- | --- | --- |
| **Neste computador** (recomendado) | Um modelo recomendado para o seu computador é baixado e iniciado com um clique | Para lugar nenhum: ficam no seu computador |
| **Com sua própria chave de API** | Você conecta um provedor | Para esse provedor, sob os termos dele |
| **Modelos hospedados do NeuralGTR** | Os chats usam o modelo hospedado padrão | Para os nossos servidores, para serem respondidas |

Você pode mudar de ideia a qualquer momento: o modelo no seletor de modelos e o resto em **Configurações**.

## No Linux com Wayland

O app roda pelo XWayland, que a maioria dos ambientes de desktop tem. Sem ele, os diagramas, as prévias de HTML e o Python nos chats são mostrados pelo navegador integrado, depois de configurado. Em uma tela com escala como 125%, o texto pode parecer um pouco borrado.

## Solução de problemas

**Ajuda → Solução de problemas** tem os logs e um relatório de bug privado. Veja [Solução de problemas](/troubleshooting).
