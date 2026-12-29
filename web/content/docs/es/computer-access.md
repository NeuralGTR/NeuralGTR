---
title: Acceso al equipo y control de la pantalla
description: En la app de escritorio, deja que el modelo ejecute comandos, trabaje con archivos en cualquier parte de tu equipo y use tus apps, con una pregunta antes de cada comando.
section: code
order: 20
reviewed: 2026-11-30
sources: docs/product/code.md#computer-access, docs/product/code.md#screen-control
translated: 6df93a82efbdb9cb
---

En la [app de escritorio](/desktop-app), los chats y Code pueden ir más allá de la carpeta del proyecto cuando se lo pides: instalar una herramienta, leer un archivo de Descargas o recorrer una app por ti. Ninguna de las dos cosas funciona en la web ni en los chats compartidos.

## Acceso al equipo

El modelo puede ejecutar un comando en la terminal, leer y escribir archivos en cualquier parte de tu equipo, abrir un enlace en tu navegador, usar el portapapeles y hacer una captura de pantalla.

**Cada llamada se pregunta** en un cuadro de diálogo de la propia app, que muestra exactamente qué se va a ejecutar o qué archivo. No hay «permitir siempre» para comandos ni escrituras. Tus carpetas privadas, como `~/.ssh`, necesitan una casilla más para ese comando concreto.

Para desactivarlo:

| Dónde | Cómo |
| --- | --- |
| Una sesión de Code | **Inspector → Resumen → Proyecto → Equipo** |
| Chats | **Ajustes → Chat → Acceso al equipo** |

## Control de la pantalla

Con el control de la pantalla, el modelo hace una captura de pantalla y luego hace clic, escribe, se desplaza y pulsa teclas en tus apps, en macOS, Windows y Linux.

- La primera vez, la app pregunta una vez si lo permites. Después, tu petición es la autorización.
- Activa **Preguntar antes de usar cada app** para que te pregunte por cada app. En Linux con Wayland se pregunta cada acción.
- Nunca actúa en las ventanas del propio NeuralGTR ni en gestores de contraseñas, y en las terminales y los ajustes del sistema solo mira.
- Mientras trabaja, una barra te permite **Pausar** o **Detener** cuando quieras.

**Ajustes → Herramientas → Control de la pantalla** lo desactiva o lo activa.
