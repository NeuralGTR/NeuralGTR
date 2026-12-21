---
title: Permisos y el sandbox
description: Qué puede hacer NeuralGTR Code sin preguntar, las reglas de permisos y el sandbox opcional que mantiene los comandos dentro de la carpeta de tu proyecto.
section: code
order: 10
reviewed: 2026-11-30
sources: docs/product/code.md#permissions, docs/product/code.md#turning-the-sandbox-on-or-off, docs/product/code.md#permission-rules
translated: 8c39d0250efecb46
---

NeuralGTR Code funciona en tu equipo, así que tú decides qué puede hacer. Tres cosas trabajan juntas: el modo de la sesión, tus reglas de permisos y el sandbox.

## Modos

**Preguntar primero** pregunta antes de cada edición y cada comando; **Edición automática** y **Automático total** hacen más por su cuenta; **Plan** solo lee. Consulta [Modos](/code#modes). En todos los modos, los commits y el [acceso al equipo](/computer-access) se preguntan siempre.

## Reglas de permisos

**Permitir siempre** en una pregunta guarda una regla, como «permitir `npm test` en este proyecto». Puedes ver y editar las reglas, de permitir o denegar, de cada proyecto y las tuyas propias. Cuando las reglas no coinciden, gana la última que encaja: las del proyecto, luego las tuyas y luego las de tu equipo de trabajo.

## El sandbox

El sandbox está desactivado por defecto: los comandos se ejecutan como tú, igual que en tu propia terminal, así que funcionan cosas como los commits firmados y `git push` por SSH. Actívalo por proyecto con **Sandbox para los comandos** en el menú del proyecto, o con el interruptor **Sandbox** del Inspector.

| | Sandbox desactivado (por defecto) | Sandbox activado |
| --- | --- | --- |
| Dónde se ejecutan los comandos | como tú | limitados al proyecto y a carpetas temporales |
| Tus claves (`~/.ssh`, llaveros) | se pueden leer | no se pueden leer |
| Red | activada | el interruptor **Red** del proyecto |

Funciona en macOS, Linux (con bubblewrap) y Windows. Para desactivarlo de nuevo, la app pregunta en su propio cuadro de diálogo, así que el agente no puede hacerlo por su cuenta.

## Código del que no te fías

Los archivos y las páginas web pueden esconder instrucciones pensadas para manipular a una IA. Con el sandbox desactivado, **Edición automática** y **Automático total** ejecutan cualquier comando sin preguntar, así que una instrucción así podría ejecutar uno como si fueras tú. Para código del que no te fías, usa **Preguntar primero** o activa el sandbox.

En ningún caso los comandos reciben las claves de la app ni las de tus proveedores.
