---
title: Rode modelos de IA no seu próprio computador
description: Baixe um modelo aberto e rode-o localmente no app para desktop do NeuralGTR, para que seus chats nunca saiam do seu computador. Qual tamanho cabe e como iniciar um.
section: models
order: 0
reviewed: 2026-12-22
sources: docs/product/local-models.md, docs/product/local-models.md#a-local-api-for-other-apps, docs/product/providers.md
translated: 7356d32bb3882b42
---

Com um modelo local, o NeuralGTR responde no seu próprio computador: seus chats nunca saem dele, e tudo funciona offline. O [app para desktop](/desktop-app) baixa e roda os modelos para você com o llama.cpp.

## Obter um modelo

Abra **Configurações → Modelos → Neste computador**. De cima para baixo:

- **Este computador**: a memória, a placa de vídeo e o espaço livre em disco. Todo tamanho na página é avaliado em relação a eles.
- **Seus modelos**: modelos que você baixou ou adicionou, com **Iniciar**, **Parar** e remover.
- **Já neste computador**: modelos que o Ollama ou o LM Studio baixaram. **Usar** adiciona um sem fazer uma segunda cópia.
- **Recomendados para este computador**: alguns bons modelos abertos, cada um no tamanho que o seu computador receberia, com a memória de que precisa. Os que cabem são marcados como **Recomendado**. **Baixar** baixa e inicia o modelo.
- **Encontrar um modelo**: pesquise no Hugging Face qualquer modelo de chat no formato GGUF, inclusive fine-tunes da comunidade. **Tamanhos** lista todas as versões de um modelo.
- **Adicionar de um arquivo ou link**: escolha um arquivo `.gguf` no disco, ou cole um link do Hugging Face para um.

O NeuralGTR não hospeda nem altera esses modelos. Confira a licença de cada modelo na página dele.

## Vai caber?

Um modelo precisa de memória para o arquivo e para o chat que ele lê. Como regra geral:

| Computador | Um modelo cabe em cerca de |
| --- | --- |
| Mac com Apple Silicon | 60% da memória (70% acima de 36 GB) |
| PC com placa de vídeo | 90% da memória da placa |
| Sem placa de vídeo | 60% da memória |

Um modelo grande demais nunca é bloqueado: ele é marcado como **Pode ficar lento** ou **Pode não caber**, com quanto precisa. O NeuralGTR escolhe a melhor versão (quantização) que cabe e dá a ela o chat mais longo que sua memória permite.

## Usar

Seus modelos aparecem primeiro no seletor de modelo como **Este Mac: nome** (ou **Este computador: nome**). Escolha um e envie uma mensagem: ele carrega sozinho e é descarregado após 30 minutos sem uso. **Descarregar modelos sem uso** muda esse tempo. Vários podem ficar carregados ao mesmo tempo enquanto houver memória. Enquanto um modelo roda, o cabeçalho do chat mostra **1 modelo rodando**, com **Parar** e **Parar todos**. Os modelos param quando você fecha o app.

Os modelos ficam na pasta do próprio app. Para guardá-los em outro lugar, por exemplo em um disco maior, use **Pasta dos modelos** → **Alterar** em **Configurações → Modelos locais**. Os novos downloads vão para lá. Os modelos que você já tem ficam onde estão e continuam funcionando.

**Respostas mais rápidas** vem ligado em cada modelo: ele escreve várias palavras de uma vez quando pode, com as mesmas respostas. Edições em um texto são as que mais ganham.

**Medir velocidade**, abaixo de um modelo, mede a rapidez com que ele lê um prompt e escreve uma resposta neste computador, em tokens por segundo, para você comparar tamanhos e configurações.

## Sua própria versão de um modelo

Em **Seus modelos**, **Criar seu próprio modelo** dá a um modelo deste computador um nome, instruções suas e, se quiser, configurações próprias e um adaptador (um arquivo LoRA em GGUF). Ele aparece no seletor de modelos e na API local como qualquer outro, e sem adaptador não usa mais memória. **Salvar para compartilhar** o coloca em um arquivo para outra pessoa; ela precisa do mesmo modelo base, e o app oferece baixá-lo.

## Fala, transcrição e decisões

Alguns modelos não conversam: leem texto em voz alta, transcrevem gravações ou escolhem uma resposta e dizem quanta certeza têm. **Voz, transcrição e decisões**, nas mesmas configurações, lista boas opções. **Testar** embaixo de um deles permite usá-lo na hora, e um botão faz dele a voz ou a entrada de voz do app inteiro, então suas gravações ficam neste computador.

## MLX no Mac

Em um Mac com Apple Silicon você também pode obter modelos no formato MLX: mude **Encontrar um modelo** para **MLX**. O primeiro instala o motor MLX, cerca de 450 MB. O formato normal (GGUF) é tão rápido quanto ou mais rápido na maioria dos usos.

Com MLX, **Lembrar conversas no disco** (desativado no início) guarda o que o modelo leu, para um chat longo continuar mais rápido depois que ele é descarregado. Suas mensagens fazem parte desses arquivos; chats privados nunca são guardados, e **Limpar** apaga tudo.

## Pesquisa na web com um modelo local

O modelo e o seu chat ficam no seu computador. Se ele pesquisar na web, os termos da pesquisa vão para o servidor de pesquisa do NeuralGTR, ou para o mecanismo de busca que você escolher ([Pesquisa na web](/web-search#in-the-desktop-app)).

## Já usa o Ollama ou o LM Studio?

Os modelos deles aparecem em **Já neste computador**. Para conversar pelo app em execução, conecte-o como provedor personalizado: veja [Use seu próprio provedor](/providers#local-servers).

## Usar no seu editor ou em outras ferramentas

**API local para outros apps** fica em **Configurações → Modelos → Neste computador**. Com ela ativada, seus modelos locais respondem a outros programas deste computador em `http://127.0.0.1:11800/v1`, no formato da OpenAI ou da Anthropic, com uma chave que o app mostra. Copie o bloco da sua ferramenta (`OPENAI_BASE_URL` e `OPENAI_API_KEY`, ou `ANTHROPIC_BASE_URL` e `ANTHROPIC_API_KEY`) e use o id de um modelo de **Seus modelos** como nome do modelo. Um pedido carrega o modelo que ele indica.

Ela vem ativada desde o início a partir da versão 0.8.0; nas anteriores, é você quem ativa. Ela escuta só neste computador e recusa páginas web, a menos que você as liste. Qualquer pessoa com a chave pode usar seus modelos neste computador; **Nova chave** a substitui.

## Limites atuais

- Os downloads vêm só do Hugging Face, um de cada vez.
- No mecanismo MLX, os modelos só conversam: sem fala, transcrição ou adaptadores.

## Pelo celular

O [Local Anywhere](/local-anywhere) permite que seu celular ou qualquer navegador converse com os modelos deste computador.
