---
title: Ejecuta modelos de IA en tu propio equipo
description: Descarga un modelo abierto y ejecútalo en local en la app de escritorio de NeuralGTR, para que tus chats nunca salgan de tu equipo. Qué tamaño cabe y cómo iniciar uno.
section: models
order: 0
reviewed: 2026-12-22
sources: docs/product/local-models.md, docs/product/local-models.md#a-local-api-for-other-apps, docs/product/providers.md
translated: 7356d32bb3882b42
---

Con un modelo local, NeuralGTR responde en tu propio equipo: tus chats nunca salen de él y funciona sin conexión. La [app de escritorio](/desktop-app) descarga y ejecuta los modelos por ti con llama.cpp.

## Consigue un modelo

Abre **Ajustes → Modelos → En este equipo**. De arriba abajo:

- **Este equipo**: su memoria, su gráfica y el espacio libre en disco. Cada tamaño de la página se valora con respecto a ellos.
- **Tus modelos**: los modelos que descargaste o añadiste, con **Iniciar**, **Detener** y quitar.
- **Ya en este equipo**: modelos que descargaron Ollama o LM Studio. **Usar** añade uno sin una segunda copia.
- **Recomendados para este equipo**: unos cuantos buenos modelos abiertos, cada uno en el tamaño que tendría en tu equipo, con la memoria que necesita. Los que caben llevan la marca **Recomendado**. **Obtener** lo descarga y lo inicia.
- **Buscar un modelo**: busca en Hugging Face cualquier modelo de chat en formato GGUF, incluidos los ajustes finos de la comunidad. **Tamaños** muestra todas las versiones de un modelo.
- **Añadir desde un archivo o un enlace**: elige un archivo `.gguf` del disco o pega un enlace de Hugging Face a uno.

NeuralGTR no aloja ni modifica estos modelos. Consulta la licencia de cada modelo en su página.

## ¿Cabrá?

Un modelo necesita memoria para su archivo y para el chat que lee. Como regla general:

| Equipo | Cabe un modelo de aproximadamente |
| --- | --- |
| Mac con Apple silicon | el 60 % de la memoria (el 70 % por encima de 36 GB) |
| PC con tarjeta gráfica | el 90 % de la memoria de la tarjeta |
| Sin tarjeta gráfica | el 60 % de la memoria |

Un modelo demasiado grande nunca se bloquea: se marca como **Puede ir lento** o **Puede no caber**, con lo que necesita. NeuralGTR elige la mejor versión (cuantización) que cabe y le da el chat más largo que permite tu memoria.

## Úsalo

Tus modelos aparecen primero en el selector de modelos como **Este Mac: nombre** (o **Este equipo: nombre**). Elige uno y envía un mensaje: se carga solo y se descarga tras 30 minutos sin uso. **Descargar los modelos sin usar** cambia ese tiempo. Se pueden cargar varios a la vez mientras haya memoria. Mientras un modelo se ejecuta, la cabecera del chat muestra **1 modelo en ejecución**, con **Detener** y **Detener todos**. Los modelos se detienen cuando cierras la app.

**Respuestas más rápidas** está activado para cada modelo: escribe varias palabras a la vez cuando puede, con las mismas respuestas. Las ediciones de un texto son las que más ganan.

**Medir la velocidad**, debajo de un modelo, mide lo rápido que lee una instrucción y escribe una respuesta en este equipo, en tokens por segundo, para que puedas comparar tamaños y ajustes.

## Tu propia versión de un modelo

En **Tus modelos**, **Crear tu propio modelo** da a un modelo de este ordenador un nombre, instrucciones tuyas y, si quieres, ajustes propios y un adaptador (un archivo LoRA en GGUF). Aparece en el selector de modelos y en la API local como cualquier otro, y sin adaptador no usa más memoria. **Guardar para compartir** lo pone en un archivo para otra persona; necesita el mismo modelo base, y la app ofrece descargarlo.

## Voz, transcripción y decisiones

Algunos modelos no chatean: leen texto en voz alta, transcriben grabaciones o eligen una respuesta y dicen cuánta seguridad tienen. **Voz, transcripción y decisiones**, en los mismos ajustes, reúne buenas opciones. **Probar** bajo uno de ellos te deja usarlo al momento, y un interruptor lo convierte en la voz o la entrada de voz de toda la app, así tus grabaciones se quedan en este ordenador.

## MLX en un Mac

En un Mac con Apple silicon también puedes obtener modelos en el formato de MLX: cambia **Buscar un modelo** a **MLX**. El primero instala el motor MLX, de unos 450 MB. El formato normal (GGUF) es igual de rápido o más para la mayoría de los usos.

Con MLX, **Recordar conversaciones en el disco** (desactivado al principio) guarda lo que el modelo ha leído, para que un chat largo siga más rápido tras descargarlo de la memoria. Tus mensajes forman parte de esos archivos; los chats privados nunca se guardan, y **Borrar** los elimina todos.

## Búsqueda web con un modelo local

El modelo y tu chat se quedan en tu equipo. Si busca en la web, las palabras de búsqueda van al servidor de búsqueda de NeuralGTR, o al buscador que elijas ([Búsqueda web](/web-search#in-the-desktop-app)).

## ¿Ya usas Ollama o LM Studio?

Sus modelos aparecen en **Ya en este equipo**. Para chatear a través de la app en ejecución, conéctala como proveedor personalizado: consulta [Usa tu propio proveedor](/providers#local-servers).

## Úsalos en tu editor u otras herramientas

**API local para otras apps** está en **Ajustes → Modelos → En este equipo**. Con ella activada, tus modelos locales responden a otros programas de este equipo en `http://127.0.0.1:11800/v1`, en el formato de OpenAI o de Anthropic, con una clave que muestra la app. Copia el bloque de tu herramienta (`OPENAI_BASE_URL` y `OPENAI_API_KEY`, o `ANTHROPIC_BASE_URL` y `ANTHROPIC_API_KEY`) y usa el id de un modelo de **Tus modelos** como nombre del modelo. Una petición carga el modelo que nombra.

Está activada desde el principio a partir de la versión 0.8.0; en las anteriores la activas tú. Solo escucha en este equipo y rechaza las páginas web salvo que las añadas a la lista. Cualquiera con la clave puede usar tus modelos desde este equipo; **Nueva clave** la sustituye.

## Límites actuales

- Las descargas solo vienen de Hugging Face, de una en una.
- Con el motor MLX, los modelos solo chatean: sin voz, transcripción ni adaptadores.

## Desde tu teléfono

[Local Anywhere](/local-anywhere) permite que tu teléfono o cualquier navegador chatee con los modelos de este equipo.
