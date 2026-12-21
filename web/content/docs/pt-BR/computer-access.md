---
title: Acesso ao computador e controle da tela
description: No app para desktop, deixe o modelo executar comandos, trabalhar com arquivos em qualquer lugar do seu computador e usar seus apps, com uma pergunta antes de cada comando.
section: code
order: 20
reviewed: 2026-11-30
sources: docs/product/code.md#computer-access, docs/product/code.md#screen-control
translated: 6df93a82efbdb9cb
---

No [app para desktop](/desktop-app), os chats e o Code podem ir além da pasta do projeto quando você pede: instalar uma ferramenta, ler um arquivo em Downloads ou clicar por um app para você. Nenhum dos dois funciona na web nem em chats compartilhados.

## Acesso ao computador

O modelo pode executar um comando no terminal, ler e gravar arquivos em qualquer lugar do seu computador, abrir um link no seu navegador, usar a área de transferência e fazer uma captura de tela.

**Cada chamada é perguntada** em uma janela do próprio app, mostrando exatamente o que vai rodar ou qual arquivo. Não existe "sempre permitir" para comandos ou gravações. Suas pastas privadas, como `~/.ssh`, precisam de uma marcação extra para aquele comando.

Para desativar:

| Onde | Como |
| --- | --- |
| Uma sessão do Code | **Inspetor → Visão geral → Projeto → Computador** |
| Chats | **Configurações → Chat → Acesso ao computador** |

## Controle da tela

Com o controle da tela, o modelo faz uma captura de tela e depois clica, digita, rola e pressiona teclas nos seus apps, no macOS, no Windows e no Linux.

- Na primeira vez, o app pergunta uma vez se deve permitir. Depois disso, seu pedido é a autorização.
- Ative **Perguntar antes de usar cada app** para ser perguntado a cada app. No Linux com Wayland, cada ação é perguntada.
- Ele nunca age nas janelas do próprio NeuralGTR nem em gerenciadores de senhas, e só olha terminais e configurações do sistema.
- Enquanto ele trabalha, uma barra permite **Pausar** ou **Parar** a qualquer momento.

**Configurações → Ferramentas → Controle da tela** o desativa ou ativa.
