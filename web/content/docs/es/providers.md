---
title: Usa tu propio proveedor
description: Conecta tu propia clave de API de OpenAI, Anthropic, Gemini, OpenRouter y más, o cualquier servidor compatible con OpenAI como Ollama, y úsala con todas las funciones de NeuralGTR.
section: models
order: 10
reviewed: 2026-11-30
sources: docs/product/providers.md
translated: 2a793c3b1b876194
---

Puedes usar NeuralGTR con tu propia clave de un proveedor de IA, o con cualquier servidor que hable la API de OpenAI. Todas las funciones van con ellos: búsqueda web, memoria, archivos, respuestas visuales, voz y Code.

## Conecta un proveedor

1. Abre **Ajustes → Modelos**, o **Conecta tu propia clave de API** en el selector de modelos.
2. Elige un proveedor y pega tu clave de API.
3. Pulsa **Probar conexión** para comprobarla y ver sus modelos, y luego guarda.

Sus modelos aparecen en el selector en **Tus propios modelos**, en un grupo para esa conexión.

## Proveedores compatibles

Más de 40 proveedores tienen una entrada preparada, entre ellos OpenAI, Anthropic, Google Gemini, DeepSeek, xAI, Mistral, Groq, Cerebras, Together AI, Fireworks AI, OpenRouter, Hugging Face, NVIDIA, DeepInfra, Moonshot (Kimi), Alibaba Cloud (Qwen), Z.ai, Cohere, Azure AI Foundry y Vercel AI Gateway, y servidores locales como Ollama, LM Studio, vLLM, llama.cpp, LiteLLM y Jan. Escribe en **Buscar proveedores** para encontrar uno. **Personalizado** acepta cualquier otro servidor compatible con OpenAI.

En **Avanzado** puedes limitar qué modelos se muestran y añadir cabeceras extra (una `Name: value` por línea), como el id de una organización.

**Usar un modelo que la lista no muestra:** escribe su id en el cuadro del selector y elige **Usar … con** tu conexión.

No se ofrece iniciar sesión con una suscripción de chat en lugar de una clave de API: esos proveedores solo lo permiten en sus propias apps.

## Dónde se guarda tu clave

Lo eliges para cada conexión:

- **Este dispositivo**: la clave se queda en tu navegador. Se envía con cada petición y solo se usa para esa petición; el servidor nunca la guarda.
- **Cuenta** (con la sesión iniciada): la clave se cifra con tu propia clave en el servidor. Nunca se devuelve al navegador; solo ves sus últimos cuatro caracteres.

Puedes quitar una clave en cualquier momento.

## Adónde van tus chats

Un chat con uno de tus modelos va directamente a ese proveedor con tu clave, y se aplica la política de datos del propio proveedor. Las promesas de privacidad de NeuralGTR cubren la app y los modelos que alojamos, no lo que haga un proveedor externo. El botón del modelo siempre muestra el nombre del proveedor, y NeuralGTR nunca elige un modelo externo por ti.

Los chats con tu propia clave no cuentan para el margen de uso de los modelos alojados.

## Servidores locales

Para usar Ollama o LM Studio, añade una conexión **Personalizado** con su dirección, por ejemplo `http://localhost:11434/v1` para Ollama. Las direcciones locales funcionan en la app de escritorio y cuando ejecutas NeuralGTR tú mismo; la app web alojada no puede llegar a tu equipo. En la app de escritorio también puedes [ejecutar modelos directamente](/local-models).
