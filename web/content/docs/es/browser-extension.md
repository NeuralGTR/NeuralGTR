---
title: NeuralGTR para Chrome
description: Deja que NeuralGTR use tu propio navegador para leer páginas, hacer clic, escribir y rellenar formularios, y chatea con él en el panel lateral de Chrome.
section: apps
order: 20
reviewed: 2026-11-30
sources: docs/product/browser-extension.md
translated: c8dedf98449d37c1
---

**NeuralGTR para Chrome** permite que los chats, NeuralGTR Code y `ngtr` usen tu propio navegador: abrir páginas, leerlas, hacer clic, escribir y rellenar formularios, como tú, con las sesiones que ya tienes iniciadas. También añade un chat de NeuralGTR al panel lateral de Chrome, junto a la página en la que estás. Funciona con cualquier modelo que pueda llamar a herramientas.

## Disponibilidad

La extensión llegará pronto a la Chrome Web Store. Hasta entonces, los desarrolladores pueden compilarla desde el [código fuente](https://github.com/NeuralGTR/NeuralGTR) y cargarla descomprimida en Chrome o Edge 125 o posterior.

## Cómo usarla

Una vez conectada, pide las cosas con tus palabras: «mira el estado de mi pedido en example.com» o «rellena este formulario con mis datos». También puedes empezar un mensaje con `/browser`.

- Todo ocurre en un grupo de pestañas llamado **NeuralGTR**. Las pestañas de fuera nunca se tocan.
- La pestaña en la que trabaja brilla en azul, y su propio cursor azul muestra dónde hace clic y escribe. Tu ratón sigue siendo tuyo.
- **Pausar NeuralGTR** en el menú **Más** del panel lateral lo detiene todo a la vez. La barra de Chrome que dice que se está depurando el navegador hace lo mismo.

## Ajustes

Elige **Ajustes** en el menú **Más** del panel lateral para cambiar el idioma y el tema de la extensión, el modelo predeterminado, tus propias instrucciones para el chat, la tecla que envía un mensaje, y tu cuenta y servidor. Ahí también puedes exportar o eliminar los chats del panel lateral.

## Qué pregunta y qué no hace nunca

Por defecto actúa en su grupo de pestañas sin preguntar, y al modelo se le indica que te consulte antes de cualquier cosa con efectos reales: comprar, enviar, publicar, borrar o cambiar una cuenta.

Las páginas pueden esconder instrucciones pensadas para manipular a una IA. Para los sitios que te generen dudas, puedes:

- activar **Preguntar antes de actuar en un sitio nuevo** o **Preguntar antes de cada acción** en los ajustes de la extensión, en **Sitios**;
- añadir el sitio a **No usar nunca**.

Nunca toca las páginas propias del navegador, otras extensiones, los archivos locales, las direcciones que llevan una contraseña ni la propia app de NeuralGTR.
