<h1 align="center">NeuralGTR</h1>

<p align="center">
  <b>Um app de IA de código aberto que conversa, programa, pesquisa na web e usa o seu computador por você.</b><br>
  Comece uma tarefa de programação na sua mesa e depois acompanhe e aprove pelo celular.
</p>

<p align="center">
  <a href="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="Licença: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh-Hans.md">简体中文</a></p>

<p align="center">
  <a href="https://neuralgtr.com/download">Download</a> ·
  <a href="#recursos">Recursos</a> ·
  <a href="#início-rápido">Início rápido</a> ·
  <a href="docs/README.md">Documentação</a> ·
  <a href="CONTRIBUTING.md">Como contribuir</a>
</p>

<p align="center">
  <img alt="NeuralGTR Desktop em uso: um gráfico feito por um modelo neste computador, o seletor de modelos, uma resposta com pesquisa na web e fontes, o Code corrigindo dois testes que falhavam, e Configurações → Modelos" src="docs/images/demo.gif" width="100%">
</p>

O **NeuralGTR** funciona com qualquer modelo: um que roda no seu próprio computador, sua própria chave de um provedor ou de qualquer
servidor compatível com a OpenAI, ou um modelo hospedado. É gratuito, privado por padrão e não precisa de conta.
→ [Direção do produto](docs/product/direction.md)

## Recursos

| | |
| --- | --- |
| **Qualquer modelo** | Modelos locais com llama.cpp, e MLX em Macs (qualquer GGUF do Hugging Face, no tamanho que cabe no seu computador, ou os que o Ollama e o LM Studio já têm; carregados quando você os usa e abertos ao seu editor por uma API local; leem imagens, falam e transcrevem; suas próprias versões com instruções e adaptadores; `ngtr launch` inicia o Claude Code, o Codex e outras ferramentas de programação com eles; em um servidor sem o app, com `ngtr models serve` ou uma imagem Docker), suas próprias chaves (OpenAI, Anthropic, Gemini, OpenRouter e mais 40) ou qualquer servidor compatível com a OpenAI. → [Modelos locais](docs/product/local-models.md) · [Provedores](docs/product/providers.md) |
| **Chat** | Pesquisa na web com citações, arquivos e pastas anexados, projetos com seus próprios arquivos, instruções e memória (ligados a pastas do Code), bases de conhecimento com seus próprios documentos, predefinições de modelo, memória entre chats, gráficos e tabelas nas respostas, modo de voz, skills. → [App web](docs/product/web.md) · [Pesquisa](docs/product/search.md) · [Memória](docs/product/memory.md) |
| **NeuralGTR Code** | Um agente de programação em uma pasta do seu computador: um mapa do projeto e os próprios comandos de teste e build desde o início, comandos em sandbox, diffs e git (blame, conflitos, `gh` para pull requests e CI; reescritas de histórico sempre perguntadas), modo de plano, subagentes, MCP, plugins do npm ou Git, um terminal de verdade, menções a arquivos com `@`; também o `ngtr` em um terminal, dentro do Zed ou JetBrains, servido ao seu navegador (`ngtr serve`) e em projetos por SSH ou no WSL. → [Code](docs/product/code.md) |
| **Conectores** | Notion, Linear, GitHub, Sentry e mais 40 apps com um clique, ou qualquer servidor MCP; e o NeuralGTR como servidor MCP para o Claude e outros apps de IA (`ngtr mcp serve`). → [Conectores](docs/product/connectors.md) |
| **App para desktop** | macOS, Windows e Linux, com modelos locais, acesso ao computador e controle da tela (um app em segundo plano ou a tela inteira); e também um navegador integrado que você divide com o agente, sessões em abas e janelas, prévia de arquivos, temas e atalhos do seu jeito. Um app nativo, escrito em Rust. → [Download](https://neuralgtr.com/download) · [Desktop](docs/product/desktop-core.md) |
| **Em todo lugar** | App web instalável, uma extensão para o Chrome, VS Code e seu celular pareado com o desktop: acompanhe o Code ou converse com os modelos locais do seu computador (Local Anywhere), e convide amigos ou uma equipe para usá-los com um limite diário. → [Extensão](docs/product/browser-extension.md) · [VS Code](docs/product/vscode.md) · [Celular](docs/product/phone.md) · [Local Anywhere](docs/product/local-anywhere.md) |
| **Contas (opcionais)** | Chaves de acesso, login com o Google, sincronização criptografada entre dispositivos, chats compartilhados e links de sessões do Code, modelos compartilhados com outras contas (seu servidor ou sua chave, com um limite diário por pessoa), chats agendados, redefinição de senha e alertas de segurança por e-mail. → [Contas](docs/product/accounts.md) · [Sincronização](docs/product/sync.md) · [E-mail](docs/product/mail.md) |
| **Hospedagem** | Tudo no Modal, com uma GPU que escala até zero; um console de administração no seu próprio host, com estatísticas de uso próprias. → [Hospedagem](docs/operations/hosting.md) · [Administração](docs/product/admin.md) · [Estatísticas de uso](docs/product/analytics.md) |

## Início rápido

**[Baixe o app para desktop](https://neuralgtr.com/download)** para macOS, Windows ou Linux ([vem do app anterior?](https://docs.neuralgtr.com/moving)), ou use o NeuralGTR no navegador em
[neuralgtr.com/app](https://neuralgtr.com/app).

Para rodar a partir do código-fonte, você precisa do Node.js. Depois adicione um modelo em **Configurações → Modelos**: sua própria chave de API ou um servidor local como o Ollama ou
o LM Studio ([Traga seu próprio modelo](docs/product/providers.md)). O app para desktop roda modelos locais e pesquisa na web sem nenhuma configuração.

```bash
cd web && npm install && npm run dev   # the app at http://localhost:3000/app
```

O `ngtr`, com o NeuralGTR Code e chats em um terminal (`ngtr login` para sua conta, `ngtr models add` para seus próprios modelos), se instala pelo npm ou pelo Homebrew
([ngtr](docs/product/code.md#ngtr)):

```bash
npm install -g @neuralgtr/ngtr
brew install neuralgtr/tap/ngtr
```

<details>
<summary><b>App para desktop, extensões e mais comandos</b></summary>

```bash
(cd web && npm install) && (cd desktop && npm install && npm run web && npm run build)   # NeuralGTR Desktop, que também precisa do Rust: primeiro o que roda por trás da janela
cd app && cargo run --release -p ngtr-native -- --node "$(command -v node)" --app-host "$PWD/../desktop/dist/app-host.js" --data "$HOME/ngtr-native"   # depois o app
cd desktop && npm run cli && node build/cli/ngtr.cjs    # ngtr in a terminal
cd extension && npm install && npm run build            # Chrome extension: load extension/dist unpacked
cd vscode && npm ci && npm run build                    # VS Code extension
```

Todos os comandos, com o que cada um faz: [AGENTS.md](AGENTS.md#commands). Serviços opcionais (pesquisa na web,
pesquisa em documentos, voz): [App web](docs/product/web.md).
</details>

## Documentação

| | |
| --- | --- |
| **[O app](docs/README.md#the-app)** | app web, desktop, provedores, pesquisa, memória, contas, sincronização, extensões |
| **[Operação](docs/README.md#operations)** | hospedagem, serviços, segurança |
| **[Projeto](docs/README.md#project)** | decisões, roadmap |

## Como contribuir

Veja o [CONTRIBUTING.md](CONTRIBUTING.md). Correções de bugs e issues com a etiqueta [`help wanted`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22)
são as mais bem-vindas (comece pelas [`good first issue`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22));
converse antes sobre trabalhos maiores. Quem contribui assina o [Contrato de Licença de Contribuidor](CLA.md) uma vez,
no primeiro pull request. Relate problemas de segurança de forma privada: [SECURITY.md](SECURITY.md).

### Colaboradores

Obrigado a todas as pessoas que tornaram o NeuralGTR melhor. → [Todos os colaboradores](https://neuralgtr.com/contributors)

<a href="https://github.com/NeuralGTR/NeuralGTR/graphs/contributors">
  <img alt="As pessoas que contribuíram para o NeuralGTR" src="https://contrib.rocks/image?repo=NeuralGTR/NeuralGTR&max=100&columns=12">
</a>

<p align="center">
  <a href="https://discord.gg/GC95BDGfcW" title="Discord"><img alt="Discord" src="https://img.shields.io/badge/-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  <a href="https://x.com/neuralgtr" title="X"><img alt="X" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=x&logoColor=white"></a>
  <a href="https://www.instagram.com/neuralgtr" title="Instagram"><img alt="Instagram" src="https://img.shields.io/badge/-E4405F?style=for-the-badge&logo=instagram&logoColor=white"></a>
  <a href="https://www.tiktok.com/@neuralgtr_" title="TikTok"><img alt="TikTok" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=tiktok&logoColor=white"></a>
  <a href="https://www.youtube.com/@neuralgtr" title="YouTube"><img alt="YouTube" src="https://img.shields.io/badge/-FF0000?style=for-the-badge&logo=youtube&logoColor=white"></a>
</p>

## Licença

Copyright (c) 2026 Cemal Shabinas. [GNU AGPL v3.0](LICENSE) (`AGPL-3.0-only`). O nome e o logotipo do NeuralGTR
não são cobertos pela licença: forks são bem-vindos com um nome próprio ([política de marcas](TRADEMARKS.md)).
