---
title: Use seu próprio provedor
description: Conecte sua própria chave de API da OpenAI, Anthropic, Gemini, OpenRouter e outros, ou qualquer servidor compatível com OpenAI, como o Ollama, com todos os recursos do NeuralGTR.
section: models
order: 10
reviewed: 2026-11-30
sources: docs/product/providers.md
translated: 2a793c3b1b876194
---

Você pode usar o NeuralGTR com sua própria chave de um provedor de IA, ou com qualquer servidor que fale a API da OpenAI. Todos os recursos funcionam com eles: pesquisa na web, memória, arquivos, respostas visuais, voz e Code.

## Conectar um provedor

1. Abra **Configurações → Modelos**, ou a opção de conectar sua própria chave de API no seletor de modelo.
2. Escolha um provedor e cole sua chave de API.
3. Toque em **Testar conexão** para conferir a chave e ver os modelos, e depois salve.

Os modelos aparecem no seletor em **Seus próprios modelos**, em um grupo para essa conexão.

## Provedores compatíveis

Mais de 40 provedores têm uma entrada pronta, entre eles OpenAI, Anthropic, Google Gemini, DeepSeek, xAI, Mistral, Groq, Cerebras, Together AI, Fireworks AI, OpenRouter, Hugging Face, NVIDIA, DeepInfra, Moonshot (Kimi), Alibaba Cloud (Qwen), Z.ai, Cohere, Azure AI Foundry e Vercel AI Gateway, além de servidores locais como Ollama, LM Studio, vLLM, llama.cpp, LiteLLM e Jan. Digite na busca de provedores para encontrar um. **Servidor personalizado** aceita qualquer outro servidor compatível com OpenAI.

Em **Avançado** você pode limitar quais modelos aparecem e adicionar cabeçalhos extras (um `Name: value` por linha), como o id de uma organização.

**Usar um modelo que a lista não mostra:** digite o id dele na caixa do seletor e escolha **Usar … com** a sua conexão.

Entrar com uma assinatura de chat em vez de uma chave de API não é oferecido: esses provedores só permitem isso nos próprios apps.

## Onde sua chave fica

Você escolhe por conexão:

- **Este dispositivo**: a chave fica no seu navegador. Ela vai junto com cada pedido e só é usada naquele pedido; o servidor nunca a guarda.
- **Conta** (com a conta conectada): a chave é criptografada no servidor com sua própria chave. Ela nunca volta para o navegador; você vê só os últimos quatro caracteres.

Você pode remover uma chave a qualquer momento.

## Para onde seus chats vão

Um chat com um dos seus modelos vai direto para esse provedor, com sua chave, e vale a política de dados dele. As promessas de privacidade do NeuralGTR cobrem o app e os modelos que hospedamos, não o que um provedor externo faz. O botão do modelo sempre mostra o nome do provedor, e o NeuralGTR nunca escolhe um modelo externo por você.

Chats com sua própria chave não contam na cota dos modelos hospedados.

## Servidores locais

Para usar o Ollama ou o LM Studio, adicione uma conexão **Servidor personalizado** com o endereço dele, por exemplo `http://localhost:11434/v1` para o Ollama. Endereços locais funcionam no app para desktop e quando você mesmo executa o NeuralGTR; o app web hospedado não alcança o seu computador. No app para desktop você também pode [rodar modelos diretamente](/local-models).
