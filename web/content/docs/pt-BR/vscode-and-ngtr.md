---
title: ngtr e VS Code
description: Converse e programe no terminal com o ngtr, entre na sua conta, adicione seus próprios modelos e abra-o ao lado do VS Code, Cursor ou VSCodium.
section: apps
order: 30
reviewed: 2026-12-22
sources: docs/product/code.md#ngtr, docs/product/code.md#in-your-editor-ngtr-acp, docs/product/remote.md#a-server-ngtr-serve, docs/product/remote.md#projects-over-ssh-and-in-wsl, docs/product/vscode.md, docs/product/local-models.md#starting-a-coding-tool-on-your-local-models
translated: c98b357b263fe554
---

O `ngtr` é o [NeuralGTR Code](/code) no terminal: o mesmo agente, as mesmas ferramentas e regras de segurança do app para desktop, na pasta em que você o inicia. Ele também faz chats simples com `ngtr chat`. A extensão do VS Code o abre ao lado do seu editor.

## Disponibilidade

O `ngtr` vem com o app para desktop, ou pode ser instalado sozinho com `npm install -g @neuralgtr/ngtr` ou `brew install neuralgtr/tap/ngtr`. Ele precisa do Node.js 22 ou mais recente. A extensão do VS Code chega em breve; até lá, desenvolvedores podem compilá-la a partir do [código-fonte](https://github.com/NeuralGTR/NeuralGTR).

## Usando o ngtr

```bash
ngtr                                 # falar com o agente nesta pasta
ngtr -p "fix the failing test"       # uma tarefa; a resposta é impressa e ele sai
ngtr -c                              # continuar a última sessão nesta pasta
ngtr stats                           # sessões, tokens e custo nesta pasta
ngtr chat                            # um chat simples com um modelo (ngtr chat -p "…" para uma pergunta)
git diff | ngtr chat "review this"   # a entrada redirecionada vai junto com a pergunta
```

## Sua conta e seus próprios modelos

De início, o `ngtr` usa o neuralgtr.com como convidado, como o app no navegador. `ngtr login` o conecta à sua conta pelo navegador, para que ele use os modelos, chaves e cota da sua conta; `ngtr logout` o desconecta. A sessão dele pode conversar e programar, mas não pode alterar sua conta.

`ngtr models add` adiciona seus próprios modelos. O `ngtr` os chama direto do seu computador, então as chaves nunca saem dele, e um servidor de modelos no seu computador também funciona:

```bash
ngtr models add anthropic                         # pede sua chave sem mostrá-la
ngtr models add http://127.0.0.1:11434/v1 --name ollama
ngtr models                                       # todos os modelos que o ngtr pode usar
```

Opções úteis:

| Opção | O que faz |
| --- | --- |
| `--model <id>` | O modelo a usar. |
| `--mode <mode>` | `ask` (padrão), `auto-edit`, `full-auto` ou `plan`. Veja [Permissões e o sandbox](/code-permissions). |
| `--sandbox` | Rodar comandos no sandbox. |
| `--server <url>` | Outro servidor NeuralGTR, como um que você hospeda. |
| `--standalone` | Sem servidor NeuralGTR: usa as chaves de provedores do seu ambiente. |
| `--file <path>` | Anexar um arquivo à primeira mensagem. |
| `--language <id>` | O idioma do `ngtr` nesta execução. `/language` dentro do `ngtr` muda o idioma de forma permanente. |

`ngtr -p "…" --output-format json` imprime um único resultado em JSON no final, para scripts e CI.

## Modelos locais em outras ferramentas

Com **API local para outros apps** ativada no app para desktop, `ngtr launch` inicia outra ferramenta de programação com um [modelo local](/local-models), sem mudar as configurações dela: Claude Code, Codex, opencode, Copilot CLI, Aider e outras. Rode sozinho para escolher na lista, ou diga a ferramenta, como em `ngtr launch codex`. **Use seus modelos em outros apps**, em **Configurações → Modelos**, mostra a mesma lista com um comando para copiar.

## No seu editor, em um navegador ou em outro computador

`ngtr acp` executa o agente dentro do Zed, de um IDE da JetBrains ou de outro editor que fale o Agent Client Protocol. No aplicativo de desktop, **Configurações → Code → Use o Code no seu editor** tem a configuração para copiar.

`ngtr serve` abre o Code em um navegador a partir de um computador ou servidor sem janela. O terminal mostra o endereço e um código de uso único para liberar o seu navegador. Ele só responde nesse computador, a menos que você diga o contrário.

`ngtr ssh` trabalha em um projeto de outro computador com a sua própria configuração de SSH, e `ngtr wsl` em uma distribuição do WSL no Windows. No aplicativo de desktop, use **Abrir em outro computador** no Code. Você é consultado antes de qualquer instalação lá, e os modelos são os configurados naquele computador.

```bash
ngtr serve                # esta pasta: http://127.0.0.1:4790
ngtr ssh devbox ~/site    # em outro computador
```

## No VS Code

Pressione **Cmd+Alt+G** (**Ctrl+Alt+G** no Windows e no Linux), ou rode **NeuralGTR: Open ngtr with this file** na Paleta de Comandos. O `ngtr` abre em um terminal ao lado do editor, na pasta do seu projeto, com o arquivo aberto ou as linhas selecionadas já na caixa de mensagem.

Ele precisa do VS Code 1.146 ou mais recente. Editores baseados no VS Code, como Cursor, VSCodium e Windsurf, funcionam do mesmo jeito.

Seus modelos locais também podem responder no chat do próprio VS Code, pela mesma extensão. Rode **NeuralGTR: Definir a chave da API local** na Paleta de Comandos e cole a chave que o app para desktop mostra; os modelos aparecem no seletor do chat.
