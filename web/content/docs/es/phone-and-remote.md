---
title: Code en tu teléfono y en otros navegadores
description: Empareja tu teléfono u otro navegador con la app de escritorio para seguir, responder y dirigir sesiones de NeuralGTR Code lejos de tu mesa, con cifrado de extremo a extremo.
section: code
order: 30
reviewed: 2026-11-30
sources: docs/product/phone.md, docs/product/remote.md
translated: 1d40cd0f74970130
---

Puedes seguir una sesión de NeuralGTR Code desde tu teléfono, o manejar Code en tu equipo desde un navegador en otro sitio. La conexión pasa por un relé, cifrada de extremo a extremo: el relé transmite los mensajes, pero no puede leerlos. Para chatear con los modelos locales de tu equipo desde el teléfono, consulta [Local Anywhere](/local-anywhere).

## Niveles de acceso

Cada teléfono o navegador emparejado recibe uno de tres:

| Nivel | Puede |
| --- | --- |
| **Solo observar** | seguir las sesiones |
| **Responder y dirigir** | además, responder a las preguntas del agente y enviar mensajes a una sesión en curso |
| **Control total** | además, iniciar sesiones y trabajar en todo el espacio de trabajo de Code |

Puedes cambiar el nivel de un dispositivo, o quitarlo, cuando quieras. Tu equipo comprueba él mismo cada petición de un dispositivo emparejado.

## Emparejar un teléfono

En la app de escritorio, abre **Ajustes → Code → Teléfonos y navegadores**, escribe la dirección del relé, elige el nivel de acceso y escanea el código QR con el teléfono. El teléfono recibe una página, no una app, y puede mostrar notificaciones cuando una sesión te necesita.

## Usar Code desde otro navegador

Con los dos con la sesión iniciada en la misma cuenta:

1. En la app de escritorio, activa **Conectar a través de tu cuenta** en **Ajustes → Code → Teléfonos y navegadores**.
2. En el navegador, abre **Code**, pulsa **Code en remoto** y elige tu equipo.
3. Tu equipo pregunta en su propio cuadro de diálogo y muestra un código de seis dígitos que el navegador también muestra. Elige el nivel de acceso, o **No permitir**.

Tu código y tus archivos se quedan en tu equipo; el navegador solo muestra lo que hace la sesión.
