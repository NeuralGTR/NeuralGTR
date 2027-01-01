---
title: Solução de problemas
description: Resolva problemas comuns do NeuralGTR: primeiras respostas lentas, um provedor que não conecta, modelos locais que não iniciam, e como fazer um relatório de bug privado.
section: help
order: 0
reviewed: 2026-12-27
sources: docs/operations/troubleshooting.md, docs/product/web.md#waiting, docs/product/providers.md
translated: 1417d714e640d6b5
---

A maioria dos problemas tem solução rápida. Se o seu não está aqui, um relatório de bug nos ajuda a encontrá-lo.

## A primeira resposta demora

Os modelos hospedados desligam quando ninguém os usa. Depois de um tempo parado, a primeira mensagem espera um deles iniciar, e o chat mostra **Iniciando a GPU…**. As respostas seguintes são rápidas. Com seu próprio provedor, o chat mostra que está aguardando o provedor; se demorar, confira a página de status do provedor.

## Um provedor não conecta

- Toque em **Testar conexão** em **Configurações → Modelos** para ver o erro do próprio provedor.
- Confira se a chave está válida e tem crédito no provedor.
- Para um servidor local como o Ollama, confira se ele está rodando e use o app para desktop: o app web hospedado não alcança o seu computador.

## "Você atingiu o limite"

Os modelos hospedados têm uma cota de uso. A mensagem diz quando ela é liberada. Suas próprias chaves de provedores e os modelos locais não têm cota ([Modelos hospedados](/hosted-models#the-usage-allowance)).

## Um modelo local não inicia

O app para desktop traz seu próprio llama.cpp, então não é preciso instalar nada. Se o app disser que o llama-server está faltando, reinstale o app pela [página de download](/desktop-app). Se um modelo estiver marcado como **Pode não caber**, tente um menor ([Modelos locais](/local-models#will-it-fit)).

## Um vídeo MP4 não é reproduzido no Linux

O navegador integrado reproduz vídeos MP4 com o FFmpeg instalado no seu computador. Instale-o e reinicie o aplicativo:

- **Ubuntu e Debian:** `sudo apt install ffmpeg`
- **Fedora:** o FFmpeg próprio dele não inclui H.264, usado pela maioria dos vídeos MP4. Ative o [RPM Fusion](https://rpmfusion.org/Configuration) e depois `sudo dnf install libavcodec-freeworld`
- **openSUSE:** FFmpeg do repositório [Packman](https://en.opensuse.org/Additional_package_repositories)
- **Arch:** `sudo pacman -S ffmpeg`

## Em uma rede corporativa

Erros como `unable to get local issuer certificate` significam que um proxy ou um certificado da empresa está no caminho. O app para desktop e o `ngtr` podem usar o proxy e os certificados da sua rede.

## Logs e relatórios de bug

| | App para desktop | `ngtr` |
| --- | --- | --- |
| Logs | **Ajuda → Solução de problemas → Mostrar logs** | `ngtr debug logs` |
| Relatório de bug | **Ajuda → Solução de problemas → Salvar relatório de bug…** | `ngtr debug report` |

Os logs guardam só erros e avisos, nunca o que você ou o modelo escreveram, e nunca chaves. Um relatório de bug é um arquivo salvo no seu computador, nunca enviado. Ele deixa de fora seus chats, arquivos e chaves, e esconde seu nome de usuário, endereços de e-mail e tokens. Leia-o antes de anexá-lo a uma issue.
