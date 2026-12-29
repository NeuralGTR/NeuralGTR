---
title: Elegir un modelo
description: "Cómo funciona el selector de modelos: modelos locales, tus propios proveedores y modelos abiertos alojados, qué te dice cada fila y cuál elegir."
section: start
order: 10
reviewed: 2026-12-10
sources: docs/product/web.md#model-picker, docs/product/web.md#model-presets, docs/product/web.md#try-with-another-model, docs/product/web.md#hosted-open-models
translated: 19bd5c76e7472089
---

Cada chat de NeuralGTR se ejecuta con un modelo que eliges tú. El selector los muestra todos en un mismo lugar y dice adónde va cada chat.

## Abre el selector

Haz clic en el botón del modelo, debajo del cuadro de mensaje. En un teléfono, toca el título en la parte superior del chat. Escribe en el cuadro del selector para filtrar la lista.

## Los tres grupos

- **En este equipo** (app de escritorio): modelos que se ejecutan en tu propio equipo. Privados y sin conexión: nada sale del equipo. Debajo puedes iniciar un modelo descargado u obtener uno recomendado para tu equipo. Consulta [Modelos locales](/local-models).
- **Tus propios modelos**: los modelos de los proveedores que conectaste con tu propia clave, un grupo por conexión. Los chats con ellos van directamente a esa empresa, bajo sus condiciones. Consulta [Usa tu propio proveedor](/providers).
- **Modelos abiertos alojados**: modelos abiertos creados por otros que NeuralGTR ejecuta en sus propios servidores. Consulta [Modelos alojados](/hosted-models).

## Preajustes

Un preajuste es un modelo guardado con un nombre, sus propias instrucciones, opciones y bases de conocimiento, como un «Asesor de redacción» que siempre responde teniendo en cuenta tu guía de estilo. Crea uno en **Ajustes → Modelos → Preajustes**. Los preajustes aparecen primero en el selector, en **Tus preajustes**, y el botón del modelo muestra el nombre del preajuste mientras está elegido. Si eliges un modelo normal, sales del preajuste.

## Prueba otro modelo en una respuesta

Debajo de la última respuesta, junto a **Regenerar**, haz clic en **Probar con otro modelo** y elige uno. Responde a la misma pregunta, y las flechas ‹ 1/2 › alternan entre las dos respuestas, cada una con el nombre del modelo que la escribió. El modelo que elijas recibe el chat, así que mira en la lista dónde se ejecuta. Tu chat sigue con el modelo que tenía. Los chats compartidos no tienen este botón.

## Cómo leer una fila

Cada modelo muestra:

1. Su nombre y su creador, con una etiqueta **Mejor para** cuando es el mejor clasificado para chat, programación o imágenes.
2. Una línea sobre lo que hace bien.
3. Una breve línea de datos: **Imágenes** si puede leer imágenes, **Vídeo** si puede ver vídeos, **Rápido** para los modelos que escriben deprisa, y el tamaño de su ventana de contexto.

## ¿Cuál elijo?

| Si quieres | Elige |
| --- | --- |
| Chats que nunca salgan de tu equipo | un modelo **En este equipo** |
| Los modelos de frontera más nuevos | **Tus propios modelos** con una clave de proveedor |
| Algo gratis que simplemente funcione | el modelo alojado predeterminado |
| Programar | un modelo marcado **Mejor para programar** |

El modelo que eliges se queda elegido para tus próximos chats. NeuralGTR nunca te cambia por su cuenta al modelo de otra empresa: un chat solo va a un proveedor externo después de que elijas uno de sus modelos.
