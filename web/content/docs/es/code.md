---
title: NeuralGTR Code
description: Un agente de programación que trabaja en una carpeta de tu equipo: lee, edita, ejecuta comandos y pruebas, muestra cada cambio como un diff y funciona con cualquier modelo.
section: code
order: 0
reviewed: 2026-11-30
sources: docs/product/code.md
translated: 19bc85961e9cc097
---

**NeuralGTR Code** es un agente de programación en la [app de escritorio](/desktop-app). Dale una tarea en una carpeta de tu equipo y lee el código, edita archivos, ejecuta comandos y pruebas, y te muestra cada cambio. Funciona con cualquier modelo que pueda llamar a herramientas: uno local, tu propio proveedor o uno alojado. También está en la terminal como [ngtr](/vscode-and-ngtr).

## Iniciar una sesión

1. Abre **Code** en la barra lateral (**Cmd+Shift+C**).
2. **Abrir carpetas…** elige un proyecto, o **Empezar sin carpeta** crea uno nuevo.
3. Describe la tarea, elige un modelo y un modo, y envíala.

La línea bajo el cuadro de mensaje indica adónde va la tarea, como en los chats. Con un modelo local, tu código nunca sale de tu equipo.

## Modos

| Modo | Qué hace sin preguntar |
| --- | --- |
| **Preguntar primero** (por defecto) | Lee. Las ediciones y los comandos se preguntan. |
| **Edición automática** | Lee, edita y ejecuta comandos. Los borrados se preguntan. |
| **Automático total** | Todo salvo los commits y el acceso al equipo. |
| **Plan** | Solo lee, y termina con un plan que apruebas con **Aprobar y empezar**. |

Cuando pregunta, puedes **Permitir** una vez, **Permitir siempre** (un comando en este proyecto, o todas las ediciones de la sesión) o **Rechazar**. Los detalles están en [Permisos y el sandbox](/code-permissions).

## Mientras trabaja

- Cada edición se muestra como un diff, y cada comando muestra su salida.
- Envía un mensaje mientras trabaja para dirigirlo; lo lee entre un paso y otro.
- Puede haber varias sesiones a la vez en un mismo proyecto. La barra lateral indica qué hace cada una.

## Revisar, deshacer y hacer commit

- **Cambios** en el Inspector muestra cada archivo que cambió la sesión.
- **Retroceder** bajo cualquier mensaje vuelve a antes de él; **Deshacer todos los cambios de esta sesión** vuelve al principio.
- **Hacer commit de todo** hace un commit con tu mensaje. El agente nunca hace commits por su cuenta, y nunca hace push a tu rama principal.

## Instrucciones del proyecto

Pon un archivo `AGENTS.md` en tu proyecto con cómo compilarlo, probarlo y trabajar en él. Code lo lee antes que nada en cada sesión.
