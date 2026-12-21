---
title: ngtr e VS Code
description: Converse e programe no terminal com o ngtr, entre na sua conta, adicione seus próprios modelos e abra-o ao lado do VS Code, Cursor ou VSCodium.
section: apps
order: 30
reviewed: 2026-12-07
sources: docs/product/code.md#ngtr, docs/product/vscode.md
translated: 0d85195359362342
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

## No VS Code

Pressione **Cmd+Alt+G** (**Ctrl+Alt+G** no Windows e no Linux), ou rode **NeuralGTR: Open ngtr with this file** na Paleta de Comandos. O `ngtr` abre em um terminal ao lado do editor, na pasta do seu projeto, com o arquivo aberto ou as linhas selecionadas já na caixa de mensagem.

Ele precisa do VS Code 1.146 ou mais recente. Editores baseados no VS Code, como Cursor, VSCodium e Windsurf, funcionam do mesmo jeito.
